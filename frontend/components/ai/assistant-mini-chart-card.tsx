"use client";

import Link from "next/link";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {Icon} from "@/components/icons";
import type {AiChartArtifact} from "@/lib/types";

/**
 * Kartu mini-grafik time-series Prometheus interaktif di dalam balon percakapan Asisten AI.
 */
export function AssistantMiniChartCard({
  chart,
  syncKey,
}: {
  chart: AiChartArtifact;
  syncKey: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)] space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-ink-900 truncate">{chart.title}</div>
          {chart.subtitle && (
            <div className="text-[11px] text-ink-500 truncate">{chart.subtitle}</div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-600/20 text-blue-700 font-mono text-[10.5px] font-medium">
            {chart.range_key}
          </span>
          <Link
            href={chart.link_href}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-navy-900 no-underline"
            title="Buka halaman grafik lengkap"
          >
            <span>Buka</span>
            <Icon name="external" className="w-3 h-3" />
          </Link>
        </div>
      </div>

      <UPlotChart panel={chart.panel} height={165} syncKey={syncKey} compact />
    </div>
  );
}
