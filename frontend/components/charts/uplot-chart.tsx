"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import {EmptyState} from "@/components/status";
import {formatBits, formatBytes, formatUptime} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {MetricUnit, TelemetryPanel, TelemetrySeries} from "@/lib/types";

const DISTINCT_PORT_PALETTE = [
  "#0284c7", // Sky blue
  "#ea580c", // Vivid orange
  "#059669", // Emerald green
  "#e11d48", // Rose red
  "#7c3aed", // Violet
  "#0891b2", // Cyan
  "#d97706", // Amber
  "#4f46e5", // Indigo
  "#0d9488", // Teal
  "#dc2626", // Red
];

const INBOUND_SINGLE_COLOR = "#059669"; // Hijau zamrud (Download / Masuk)
const OUTBOUND_SINGLE_COLOR = "#ea580c"; // Oranye terang (Upload / Keluar)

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

interface SeriesMeta {
  color: string;
  dash: number[] | undefined;
  direction: "in" | "out" | "other";
  interfaceName: string;
}

function formatSeriesLabel(label: string): string {
  return label
    .replace(/^VM\s*·\s*/i, "Mesin Virtual (VM) · ")
    .replace(/\bVM\b/g, "Mesin Virtual (VM)");
}

function parseSeriesMeta(seriesList: TelemetrySeries[]): SeriesMeta[] {
  const hasIn = seriesList.some((s) => s.label.startsWith("Masuk · "));
  const hasOut = seriesList.some((s) => s.label.startsWith("Keluar · "));
  const isSingleTrafficPair = seriesList.length === 2 && hasIn && hasOut;

  const ifaceColorMap = new Map<string, string>();
  let colorCursor = 0;

  return seriesList.map((s, idx) => {
    const isIn =
      s.label.startsWith("Masuk · ") ||
      s.label.startsWith("Error In · ") ||
      s.label.startsWith("Discard In · ") ||
      s.label.startsWith("Paket Rusak Masuk · ") ||
      s.label.startsWith("Paket Dibuang Masuk · ");
    const isOut =
      s.label.startsWith("Keluar · ") ||
      s.label.startsWith("Error Out · ") ||
      s.label.startsWith("Discard Out · ") ||
      s.label.startsWith("Paket Rusak Keluar · ") ||
      s.label.startsWith("Paket Dibuang Keluar · ");
    const direction: "in" | "out" | "other" = isIn ? "in" : isOut ? "out" : "other";
    const keyParts = s.key.split("|");
    const rawIface = keyParts.length >= 3 && keyParts[2] ? keyParts[2] : "";
    const stripped = s.label
      .replace(
        /^(Masuk|Keluar|Error In|Error Out|Discard In|Discard Out|Paket Rusak Masuk|Paket Rusak Keluar|Paket Dibuang Masuk|Paket Dibuang Keluar|CPU|Memori|Storage|VM|Web)\s*·\s*/i,
        "",
      )
      .trim();
    const interfaceName = rawIface || stripped || s.label;

    if (isSingleTrafficPair) {
      return {
        color: isIn ? INBOUND_SINGLE_COLOR : OUTBOUND_SINGLE_COLOR,
        dash: undefined,
        direction,
        interfaceName,
      };
    }

    if (hasIn && hasOut && interfaceName) {
      let portColor = ifaceColorMap.get(interfaceName);
      if (!portColor) {
        portColor = DISTINCT_PORT_PALETTE[colorCursor % DISTINCT_PORT_PALETTE.length];
        ifaceColorMap.set(interfaceName, portColor);
        colorCursor += 1;
      }
      return {
        color: portColor,
        dash: isOut ? [6, 4] : undefined,
        direction,
        interfaceName,
      };
    }

    return {
      color: DISTINCT_PORT_PALETTE[idx % DISTINCT_PORT_PALETTE.length],
      dash: undefined,
      direction,
      interfaceName,
    };
  });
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
    if (days >= 1) return `${days} hr`;
    const hours = Math.floor(value / 3600);
    return `${hours} jam`;
  }
  if (unit === "state") return value >= 0.5 ? "Aktif" : "Mati";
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

interface HoverTooltipState {
  idx: number;
  focusedSeriesIdx: number | null;
  left: number;
  top: number;
  containerWidth: number;
}

/**
 * Pembungkus Canvas 2D uPlot untuk grafik time-series 60 FPS dengan warna Masuk/Keluar kontras tinggi,
 * floating tooltip port Ethernet mengikuti kursor mouse, statistik Min/Rata/Maks, dan cursor sync.
 */
export function UPlotChart({
  panel,
  height = 240,
  syncKey = "monitora-telemetry",
  compact = false,
  collapsibleStats = false,
  directionLegend,
}: {
  panel: TelemetryPanel;
  height?: number;
  syncKey?: string;
  compact?: boolean;
  collapsibleStats?: boolean;
  directionLegend?: {inLabel: string; outLabel: string};
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<uPlot | null>(null);
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  const [tooltip, setTooltip] = useState<HoverTooltipState | null>(null);
  const hiddenKeysRef = useRef<Set<string>>(hiddenKeys);

  useEffect(() => {
    hiddenKeysRef.current = hiddenKeys;
  }, [hiddenKeys]);

  const seriesMeta = useMemo(() => parseSeriesMeta(panel.series), [panel.series]);
  const hasTrafficPair = useMemo(
    () =>
      panel.series.some((s) => s.label.startsWith("Masuk · ")) &&
      panel.series.some((s) => s.label.startsWith("Keluar · ")),
    [panel.series],
  );

  const seriesSignature = useMemo(
    () =>
      `${panel.id}|${panel.unit}|${height}|${syncKey}|${panel.series.map((s) => s.key).join(",")}`,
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
  const panelSeriesRef = useRef<TelemetrySeries[]>(panel.series);

  useEffect(() => {
    alignedDataRef.current = alignedData;
    panelSeriesRef.current = panel.series;
    if (chartRef.current && alignedData[0].length > 0) {
      chartRef.current.setData(alignedData, true);
    }
  }, [alignedData, panel.series]);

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
        const meta = seriesMeta[idx];
        return {
          label: s.label,
          stroke: meta.color,
          fill: meta.dash ? "rgba(0,0,0,0)" : hexToRgba(meta.color, 0.08),
          width: meta.dash ? 2 : 2.25,
          dash: meta.dash,
          spanGaps: false,
          points: {show: false},
        };
      }),
    ];

    const opts: uPlot.Options = {
      width: Math.max(el.clientWidth, 260),
      height,
      legend: {show: false},
      padding: [10, 12, 0, 0],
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
            return [minVal, maxVal * 1.1];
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
          size: compact ? 54 : 66,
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
            const cLeft = u.cursor.left;
            const cTop = u.cursor.top;
            if (typeof idx !== "number" || idx < 0 || cLeft == null || cTop == null || cLeft < 0) {
              setTooltip(null);
              return;
            }
            const hidden = hiddenKeysRef.current;
            const sList = panelSeriesRef.current;
            let bestIdx: number | null = null;
            let bestDist = Number.POSITIVE_INFINITY;
            for (let i = 0; i < sList.length; i++) {
              if (hidden.has(sList[i].key)) continue;
              const rawVal = sList[i].values[idx];
              if (rawVal == null || !Number.isFinite(rawVal)) continue;
              const yPos = u.valToPos(rawVal, "y");
              const dist = Math.abs(yPos - cTop);
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
              }
            }
            setTooltip({
              idx,
              focusedSeriesIdx: bestIdx,
              left: u.bbox.left / devicePixelRatio + cLeft,
              top: u.bbox.top / devicePixelRatio + cTop,
              containerWidth: el.clientWidth,
            });
          },
        ],
      },
    };

    const chart = new uPlot(opts, alignedDataRef.current, el);
    chartRef.current = chart;

    const onMouseLeave = () => setTooltip(null);
    el.addEventListener("mouseleave", onMouseLeave);

    const ro = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width;
      if (nextWidth && nextWidth > 0 && chartRef.current) {
        chartRef.current.setSize({width: Math.floor(nextWidth), height});
      }
    });
    ro.observe(el);

    return () => {
      el.removeEventListener("mouseleave", onMouseLeave);
      ro.disconnect();
      chart.destroy();
      chartRef.current = null;
      setTooltip(null);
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
        title="Data grafik belum tersedia"
        description="Belum ada catatan data pemantauan pada rentang waktu atau filter yang dipilih"
      />
    );
  }

  const hoverIdx = tooltip?.idx ?? null;
  const focusedIdx = tooltip?.focusedSeriesIdx ?? null;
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

  const tooltipLeft =
    tooltip != null
      ? tooltip.left > tooltip.containerWidth * 0.56
        ? Math.max(8, tooltip.left - 248)
        : Math.min(Math.max(8, tooltip.left + 14), Math.max(8, tooltip.containerWidth - 242))
      : 0;
  const tooltipTop = tooltip != null ? Math.max(6, Math.min(tooltip.top - 12, height - 92)) : 0;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-5 mb-1.5 text-[11.5px] leading-4 text-ink-500">
        <div className="flex flex-wrap items-center gap-3">
          {activeTime != null ? (
            <span className="font-mono tabular-nums font-medium text-ink-700">
              {formatReadoutTime(activeTime)}
            </span>
          ) : (
            <span>
              {hasTrafficPair
                ? "Arahkan kursor ke garis untuk melihat nama port & laju data"
                : "Arahkan kursor ke grafik untuk melihat nilai pada tiap waktu"}
            </span>
          )}
          {hasTrafficPair && (
            <span className="inline-flex items-center gap-2 text-[11px] text-ink-600">
              <span className="inline-flex items-center gap-1">
                <i
                  className="inline-block w-3.5 h-[2.5px] rounded-full"
                  style={{
                    backgroundColor:
                      panel.series.length === 2 ? INBOUND_SINGLE_COLOR : "#334155",
                  }}
                />
                {directionLegend?.inLabel ?? "Masuk"}
              </span>
              <span className="inline-flex items-center gap-1">
                <i
                  className="inline-block w-3.5 h-0 border-t-[2.5px]"
                  style={{
                    borderColor:
                      panel.series.length === 2 ? OUTBOUND_SINGLE_COLOR : "#334155",
                    borderTopStyle: panel.series.length === 2 ? "solid" : "dashed",
                  }}
                />
                {directionLegend?.outLabel ?? "Keluar"}
              </span>
            </span>
          )}
        </div>
        {panel.series.length > 1 && (
          <span className="font-mono tabular-nums">
            {panel.series.length - hiddenKeys.size}/{panel.series.length} garis tampil
          </span>
        )}
      </div>

      <div className="relative w-full overflow-hidden">
        <div ref={containerRef} className="w-full" />
        {tooltip && focusedIdx != null && panel.series[focusedIdx] && !compact && (
          <div
            className="pointer-events-none absolute z-20 w-[232px] rounded-lg border border-line-strong bg-white/95 backdrop-blur-xs shadow-lg px-3 py-2 text-[11.5px]"
            style={{left: tooltipLeft, top: tooltipTop}}
          >
            <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-line">
              <span className="font-mono text-[10.5px] text-ink-500 tabular-nums">
                {formatReadoutTime(activeTime)}
              </span>
              {seriesMeta[focusedIdx].direction !== "other" && (
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wide",
                    seriesMeta[focusedIdx].direction === "in"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-orange-50 text-orange-700",
                  )}
                >
                  {seriesMeta[focusedIdx].direction === "in" ? "Masuk" : "Keluar"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span
                className="size-2.5 rounded-[2px] shrink-0"
                style={{backgroundColor: seriesMeta[focusedIdx].color}}
              />
              <span className="font-semibold text-ink-900 truncate">
                {formatSeriesLabel(seriesMeta[focusedIdx].interfaceName)}
              </span>
            </div>
            <div className="mt-1 font-mono text-[13px] font-bold text-ink-950 tabular-nums">
              {formatMetricValue(panel.series[focusedIdx].values[tooltip.idx], panel.unit)}
            </div>
          </div>
        )}
      </div>

      {collapsibleStats && !compact ? (
        <details className="mt-3 rounded-lg border border-line bg-surface-subtle/35 px-3 py-2">
          <summary className="text-[12px] font-medium text-ink-700 cursor-pointer select-none hover:text-ink-900">
            Lihat tabel angka rata-rata &amp; puncak
          </summary>
          <div className="mt-2 border border-line rounded-lg overflow-x-auto overflow-y-auto max-h-56">
            <table className="w-full border-collapse bg-surface text-[12px]">
              <thead className="sticky top-0 z-10 bg-surface-subtle border-b border-line">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-ink-500 whitespace-nowrap">
                    {hasTrafficPair ? "Port / Jalur" : "Indikator / Layanan"}
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap">
                    Saat Ini
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[640px]:hidden">
                    Terendah
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                    Rata-rata
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                    Tertinggi
                  </th>
                </tr>
              </thead>
              <tbody>
                {panel.series.map((s, idx) => {
                  const meta = seriesMeta[idx];
                  const hidden = hiddenKeys.has(s.key);
                  const isFocused = focusedIdx === idx;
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
                        isFocused && "bg-blue-50/80",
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
                            className="w-3.5 h-0 shrink-0 border-t-[3px]"
                            style={{
                              borderColor: meta.color,
                              borderTopStyle: meta.dash ? "dashed" : "solid",
                            }}
                          />
                          <span
                            className={cn(
                              "font-medium text-ink-700 break-words",
                              isFocused && "text-ink-950 font-semibold",
                              hidden && "line-through",
                            )}
                          >
                            {formatSeriesLabel(s.label)}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums font-medium text-ink-900 whitespace-nowrap align-middle">
                        {formatMetricValue(hoveredVal, panel.unit)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[640px]:hidden">
                        {formatMetricValue(s.min, panel.unit)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[560px]:hidden">
                        {formatMetricValue(s.mean, panel.unit)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[560px]:hidden">
                        {formatMetricValue(s.max, panel.unit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {panel.series.length > 1 && (
            <p className="mt-1.5 mb-0 text-[11px] text-ink-500">
              Tips: Klik nama garis pada tabel di atas untuk menyembunyikan atau menampilkannya kembali di grafik.
            </p>
          )}
        </details>
      ) : (
        <>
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
                    {hasTrafficPair ? "Port / Jalur" : "Indikator / Layanan"}
                  </th>
                  <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap">
                    Saat Ini
                  </th>
                  {!compact && (
                    <>
                      <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[640px]:hidden">
                        Terendah
                      </th>
                      <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                        Rata-rata
                      </th>
                      <th className="px-3 py-2 text-right font-medium text-ink-500 whitespace-nowrap max-[560px]:hidden">
                        Tertinggi
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {panel.series.map((s, idx) => {
                  const meta = seriesMeta[idx];
                  const hidden = hiddenKeys.has(s.key);
                  const isFocused = focusedIdx === idx;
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
                        isFocused && "bg-blue-50/80",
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
                            className="w-3.5 h-0 shrink-0 border-t-[3px]"
                            style={{
                              borderColor: meta.color,
                              borderTopStyle: meta.dash ? "dashed" : "solid",
                            }}
                          />
                          <span
                            className={cn(
                              "font-medium text-ink-700 break-words",
                              isFocused && "text-ink-950 font-semibold",
                              hidden && "line-through",
                            )}
                          >
                            {formatSeriesLabel(s.label)}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums font-medium text-ink-900 whitespace-nowrap align-middle">
                        {formatMetricValue(hoveredVal, panel.unit)}
                      </td>
                      {!compact && (
                        <>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink-600 whitespace-nowrap align-middle max-[640px]:hidden">
                            {formatMetricValue(s.min, panel.unit)}
                          </td>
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
          {!compact && panel.series.length > 1 && (
            <p className="mt-1.5 mb-0 text-[11px] text-ink-500">
              Tips: Klik nama garis pada tabel di atas untuk menyembunyikan atau menampilkannya kembali di grafik.
            </p>
          )}
        </>
      )}
    </div>
  );
}
