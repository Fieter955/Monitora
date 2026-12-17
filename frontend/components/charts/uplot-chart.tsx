"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import {EmptyState} from "@/components/status";
import {formatBits, formatBytes, formatUptime} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {MetricUnit, TelemetryPanel} from "@/lib/types";

const SERIES_PALETTE = [
  "#1261a0",
  "#0e7490",
  "#16794c",
  "#b45309",
  "#c0281d",
  "#475569",
  "#0284c7",
  "#64748b",
];

const syncBusMap = new Map<string, ReturnType<typeof uPlot.sync>>();

function getSyncBus(key: string) {
  let bus = syncBusMap.get(key);
  if (!bus) {
    bus = uPlot.sync(key);
    syncBusMap.set(key, bus);
  }
  return bus;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Memformat angka metrik sesuai satuan telemetri Monitora. */
export function formatMetricValue(value: number | null | undefined, unit: MetricUnit): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (unit === "percent") return `${value.toFixed(1)}%`;
  if (unit === "Bps") return formatBytes(value);
  if (unit === "bps") return formatBits(value);
  if (unit === "ms") return value >= 1000 ? `${(value / 1000).toFixed(2)} dtk` : `${value.toFixed(1)} ms`;
  if (unit === "seconds") return formatUptime(value);
  if (unit === "state") return value >= 0.5 ? "Online" : "Offline";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatAxisTick(value: number, unit: MetricUnit): string {
  if (!Number.isFinite(value)) return "";
  if (unit === "percent") return `${Math.round(value)}%`;
  if (unit === "Bps") return formatBytes(value);
  if (unit === "bps") return formatBits(value);
  if (unit === "ms") return `${Math.round(value)} ms`;
  if (unit === "seconds") {
    const days = Math.floor(value / 86400);
    if (days >= 1) return `${days}h`;
    const hours = Math.floor(value / 3600);
    return `${hours}j`;
  }
  if (unit === "state") return value >= 0.5 ? "Up" : "Down";
  return Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value));
}

function formatReadoutTime(unixSeconds: number | null): string {
  if (unixSeconds == null) return "";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(unixSeconds * 1000));
}

/**
 * Pembungkus Canvas 2D uPlot untuk grafik time-series 60 FPS tanpa re-render Virtual DOM React.
 * Mendukung ResizeObserver responsif, cursor sync antar-panel, dan legenda interaktif.
 */
export function UPlotChart({
  panel,
  height = 240,
  syncKey = "monitora-telemetry",
  compact = false,
}: {
  panel: TelemetryPanel;
  height?: number;
  syncKey?: string;
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<uPlot | null>(null);
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const seriesSignature = useMemo(
    () => `${panel.id}|${panel.unit}|${height}|${syncKey}|${panel.series.map((s) => s.key).join(",")}`,
    [height, panel.id, panel.series, panel.unit, syncKey],
  );

  const alignedData = useMemo<uPlot.AlignedData>(() => {
    const ts = panel.timestamps;
    const ys = panel.series.map((s) =>
      ts.map((_, idx) => {
        const val = s.values[idx];
        return val == null || !Number.isFinite(val) ? null : val;
      }),
    );
    return [ts, ...ys] as uPlot.AlignedData;
  }, [panel.series, panel.timestamps]);

  const alignedDataRef = useRef<uPlot.AlignedData>(alignedData);

  useEffect(() => {
    alignedDataRef.current = alignedData;
    if (chartRef.current && alignedData[0].length > 0) {
      chartRef.current.setData(alignedData, true);
    }
  }, [alignedData]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || panel.timestamps.length === 0 || panel.series.length === 0) {
      chartRef.current?.destroy();
      chartRef.current = null;
      return;
    }

    const syncBus = syncKey ? getSyncBus(syncKey) : null;
    const seriesConfigs: uPlot.Series[] = [
      {label: "Waktu"},
      ...panel.series.map((s, idx) => {
        const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
        return {
          label: s.label,
          stroke: color,
          fill: hexToRgba(color, 0.05),
          width: 1.75,
          spanGaps: false,
          points: {show: false},
        };
      }),
    ];

    const opts: uPlot.Options = {
      width: Math.max(el.clientWidth, 260),
      height,
      legend: {show: false},
      padding: [8, 12, 0, 0],
      cursor: {
        drag: {x: true, y: false},
        sync: syncBus
          ? {
              key: syncBus.key,
              setSeries: true,
              scales: ["x", null],
            }
          : undefined,
      },
      scales: {
        x: {time: true},
        y: {
          auto: true,
          range: (_u, dataMin, dataMax) => {
            const minVal = panel.min_value ?? dataMin;
            let maxVal = panel.max_value ?? dataMax;
            if (maxVal <= minVal) maxVal = minVal + 1;
            if (panel.unit === "percent" && panel.max_value === 100) {
              return [0, 100];
            }
            return [minVal, maxVal * 1.08];
          },
        },
      },
      axes: [
        {
          stroke: "#6b7280",
          grid: {stroke: "#edf1f5", width: 1},
          ticks: {stroke: "#dce3ec", width: 1},
          font: '11px "IBM Plex Mono", ui-monospace, monospace',
        },
        {
          stroke: "#6b7280",
          size: compact ? 52 : 64,
          grid: {stroke: "#edf1f5", width: 1},
          ticks: {stroke: "#dce3ec", width: 1},
          font: '11px "IBM Plex Mono", ui-monospace, monospace',
          values: (_u, splits) => splits.map((val) => formatAxisTick(val, panel.unit)),
        },
      ],
      series: seriesConfigs,
      hooks: {
        setCursor: [
          (u) => {
            const idx = u.cursor.idx;
            setHoverIdx(typeof idx === "number" ? idx : null);
          },
        ],
      },
    };

    const chart = new uPlot(opts, alignedDataRef.current, el);
    chartRef.current = chart;

    const ro = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width;
      if (nextWidth && nextWidth > 0 && chartRef.current) {
        chartRef.current.setSize({width: Math.floor(nextWidth), height});
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.destroy();
      chartRef.current = null;
      setHoverIdx(null);
    };
    // Sengaja hanya membuat ulang instance Canvas saat struktur seri/skala berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesSignature, compact]);

  useEffect(() => {
    if (!chartRef.current) return;
    panel.series.forEach((s, idx) => {
      chartRef.current?.setSeries(idx + 1, {show: !hiddenKeys.has(s.key)});
    });
  }, [hiddenKeys, panel.series]);

  if (panel.timestamps.length === 0 || panel.series.length === 0) {
    return (
      <EmptyState
        title="Belum ada sampel metrik"
        description="Prometheus belum memiliki data pada rentang waktu atau filter ini"
      />
    );
  }

  const activeTime =
    hoverIdx != null && hoverIdx >= 0 && hoverIdx < panel.timestamps.length
      ? panel.timestamps[hoverIdx]
      : null;

  function toggleSeries(key: string) {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="min-w-0">
      {(activeTime != null || panel.series.length > 1) && (
        <div className="flex items-center justify-between gap-2 min-h-5 mb-1 text-[12px] leading-4 text-ink-500 font-mono tabular-nums">
          <span>{activeTime != null ? formatReadoutTime(activeTime) : ""}</span>
          {panel.series.length > 1 && (
            <span>
              {panel.series.length - hiddenKeys.size}/{panel.series.length} seri
            </span>
          )}
        </div>
      )}
      <div ref={containerRef} className="w-full overflow-hidden" />
      <div
        className={cn(
          "mt-3 border border-line rounded-lg overflow-x-auto overflow-y-auto",
          compact ? "max-h-32" : "max-h-56",
        )}
      >
        <table className="w-full border-collapse bg-surface text-[12px]">
          <thead className="sticky top-0 z-10 bg-surface-subtle border-b border-line">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-ink-500 whitespace-nowrap">
                Seri
              </th>
              <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap">
                Saat Ini
              </th>
              {!compact && (
                <>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                    Rata-rata
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                    Maks
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {panel.series.map((s, idx) => {
              const color = SERIES_PALETTE[idx % SERIES_PALETTE.length];
              const hidden = hiddenKeys.has(s.key);
              const hoveredVal =
                hoverIdx != null && hoverIdx >= 0 && hoverIdx < s.values.length
                  ? s.values[hoverIdx]
                  : s.last;
              return (
                <tr
                  key={s.key}
                  onClick={() => toggleSeries(s.key)}
                  className={cn(
                    "border-b border-line last:border-b-0 cursor-pointer transition-colors duration-150 hover:bg-[#f8fafc]",
                    hidden && "opacity-45",
                  )}
                  title="Klik untuk sembunyikan/tampilkan seri pada grafik"
                >
                  <td className="px-3 py-1.5 align-middle">
                    <button
                      type="button"
                      aria-pressed={!hidden}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSeries(s.key);
                      }}
                      className="flex items-center gap-2 w-full text-left bg-transparent border-0 p-0 cursor-pointer"
                    >
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-[2px]"
                        style={{backgroundColor: color}}
                      />
                      <span
                        className={cn(
                          "font-medium text-ink-700 break-words",
                          hidden && "line-through",
                        )}
                      >
                        {s.label}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums font-medium text-ink-900 whitespace-nowrap align-middle">
                    {formatMetricValue(hoveredVal, panel.unit)}
                  </td>
                  {!compact && (
                    <>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[560px]:hidden">
                        {formatMetricValue(s.mean, panel.unit)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[560px]:hidden">
                        {formatMetricValue(s.max, panel.unit)}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
