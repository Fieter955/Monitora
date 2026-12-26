"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {api} from "@/lib/api";
import {useMonitoraDataRefresh} from "@/lib/events";
import type {
  TelemetryDashboard,
  TelemetryPanel,
  TelemetryRangeKey,
  TelemetrySeries,
} from "@/lib/types";

const RANGE_SECONDS: Record<TelemetryRangeKey, number> = {
  "15m": 900,
  "1h": 3600,
  "6h": 21_600,
  "24h": 86_400,
  "7d": 604_800,
  "30d": 2_592_000,
  "90d": 7_776_000,
  custom: 604_800,
};

function mergePanelDelta(
  prevPanel: TelemetryPanel,
  deltaPanel: TelemetryPanel,
  cutoffUnix: number,
): TelemetryPanel {
  if (deltaPanel.timestamps.length === 0) {
    const keepStart = prevPanel.timestamps.findIndex((ts) => ts >= cutoffUnix);
    if (keepStart <= 0) return prevPanel;
    return {
      ...prevPanel,
      timestamps: prevPanel.timestamps.slice(keepStart),
      series: prevPanel.series.map((s) => ({
        ...s,
        values: s.values.slice(keepStart),
      })),
    };
  }

  const tsIndex = new Map<number, number>();
  const mergedTs: number[] = [];
  for (const ts of prevPanel.timestamps) {
    if (ts >= cutoffUnix && !tsIndex.has(ts)) {
      tsIndex.set(ts, mergedTs.length);
      mergedTs.push(ts);
    }
  }
  for (const ts of deltaPanel.timestamps) {
    if (ts >= cutoffUnix && !tsIndex.has(ts)) {
      tsIndex.set(ts, mergedTs.length);
      mergedTs.push(ts);
    }
  }
  mergedTs.sort((a, b) => a - b);

  const prevSeriesMap = new Map(prevPanel.series.map((s) => [s.key, s]));
  const deltaSeriesMap = new Map(deltaPanel.series.map((s) => [s.key, s]));
  const allKeys = Array.from(new Set([...prevSeriesMap.keys(), ...deltaSeriesMap.keys()]));

  const mergedSeries: TelemetrySeries[] = allKeys.map((key) => {
    const base = deltaSeriesMap.get(key) ?? prevSeriesMap.get(key)!;
    const prevSeries = prevSeriesMap.get(key);
    const deltaSeries = deltaSeriesMap.get(key);
    const valueByTs = new Map<number, number | null>();
    if (prevSeries) {
      prevPanel.timestamps.forEach((ts, idx) => {
        if (ts >= cutoffUnix) valueByTs.set(ts, prevSeries.values[idx] ?? null);
      });
    }
    if (deltaSeries) {
      deltaPanel.timestamps.forEach((ts, idx) => {
        if (ts >= cutoffUnix) valueByTs.set(ts, deltaSeries.values[idx] ?? null);
      });
    }
    const values = mergedTs.map((ts) => valueByTs.get(ts) ?? null);
    const finite = values.filter((v): v is number => v != null && Number.isFinite(v));
    return {
      ...base,
      values,
      last: finite.length > 0 ? finite[finite.length - 1] : base.last,
      mean:
        finite.length > 0
          ? Number((finite.reduce((acc, v) => acc + v, 0) / finite.length).toFixed(2))
          : base.mean,
      min: finite.length > 0 ? Math.min(...finite) : base.min,
      max: finite.length > 0 ? Math.max(...finite) : base.max,
    };
  });

  return {
    ...deltaPanel,
    timestamps: mergedTs,
    series: mergedSeries,
  };
}

function mergeDashboardDelta(
  previous: TelemetryDashboard,
  delta: TelemetryDashboard,
): TelemetryDashboard {
  const cutoff = delta.end_unix - RANGE_SECONDS[delta.range_key];
  const deltaPanelMap = new Map(delta.panels.map((p) => [p.id, p]));
  const panels = previous.panels.map((prevPanel) => {
    const nextDelta = deltaPanelMap.get(prevPanel.id);
    return nextDelta ? mergePanelDelta(prevPanel, nextDelta, cutoff) : prevPanel;
  });
  return {
    ...previous,
    available: delta.available,
    checked_at: delta.checked_at,
    end_unix: delta.end_unix,
    start_unix: Math.max(previous.start_unix, cutoff),
    panels,
    message: delta.message,
  };
}

function appendQueryParam(path: string, key: string, value: number | string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
}

/**
 * Mengambil dan menyinkronkan data telemetri Prometheus secara adaptif:
 * polling delta tiap 15 detik di mode Live, otomatis jeda saat tab tersembunyi,
 * dan membatalkan permintaan usang dengan AbortController.
 */
export function useLiveTelemetry({
  endpoint,
  rangeKey,
  liveEnabled = true,
  enabled = true,
}: {
  endpoint: string | null;
  rangeKey: TelemetryRangeKey;
  liveEnabled?: boolean;
  enabled?: boolean;
}) {
  const [data, setData] = useState<TelemetryDashboard | null>(null);
  const [loading, setLoading] = useState(Boolean(endpoint && enabled));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestDataRef = useRef<TelemetryDashboard | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    latestDataRef.current = data;
  }, [data]);

  const fetchSnapshot = useCallback(
    async (mode: "full" | "delta") => {
      if (!endpoint || !enabled) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const current = latestDataRef.current;
      const lastTs =
        mode === "delta" && current?.available
          ? current.panels.reduce((maxTs, panel) => {
              const last = panel.timestamps[panel.timestamps.length - 1] ?? 0;
              return Math.max(maxTs, last);
            }, 0)
          : 0;

      const canDelta =
        mode === "delta" &&
        current != null &&
        current.available &&
        lastTs > 0 &&
        (rangeKey === "15m" || rangeKey === "1h");

      const targetPath = canDelta ? appendQueryParam(endpoint, "since_unix", lastTs) : endpoint;
      if (mode === "full") {
        setLoading((prev) => prev || current == null);
      } else {
        setRefreshing(true);
      }

      try {
        const next = await api<TelemetryDashboard>(targetPath, {signal: controller.signal});
        if (controller.signal.aborted) return;
        setError(null);
        setData((prev) => (canDelta && prev ? mergeDashboardDelta(prev, next) : next));
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError((err as Error).message || "Gagal memuat data telemetri");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [enabled, endpoint, rangeKey],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!endpoint || !enabled) {
        setData(null);
        setLoading(false);
        return;
      }
      latestDataRef.current = null;
      setLoading(true);
      void fetchSnapshot("full");
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [enabled, endpoint, fetchSnapshot]);

  useEffect(() => {
    if (!endpoint || !enabled || !liveEnabled || rangeKey === "custom") return;
    const intervalMs =
      rangeKey === "15m" || rangeKey === "1h"
        ? 15_000
        : rangeKey === "6h" || rangeKey === "24h"
          ? 30_000
          : 60_000;

    let timer: number | null = null;
    const startTimer = () => {
      if (timer != null) window.clearInterval(timer);
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchSnapshot(rangeKey === "15m" || rangeKey === "1h" ? "delta" : "full");
        }
      }, intervalMs);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot(rangeKey === "15m" || rangeKey === "1h" ? "delta" : "full");
        startTimer();
      } else if (timer != null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    startTimer();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (timer != null) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, endpoint, fetchSnapshot, liveEnabled, rangeKey]);

  const refreshNow = useCallback(() => {
    void fetchSnapshot("full");
  }, [fetchSnapshot]);

  useMonitoraDataRefresh(() => {
    if (endpoint && enabled) {
      void fetchSnapshot("full");
    }
  });

  return {data, loading, refreshing, error, refreshNow};
}
