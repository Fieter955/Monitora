"use client";

import {useCallback, useEffect, useState} from "react";
import {rootCauseLabel} from "@/components/alerts/postmortem-modal";
import {EmptyState} from "@/components/status";
import {
  buttonClasses,
  dataTableClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {IncidentRecordItem, IncidentRecordPage} from "@/lib/types";

function formatDuration(seconds: number | null): string {
  if (seconds == null || seconds < 0) return "—";
  if (seconds < 60) return `${seconds} dtk`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} mnt`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  if (hours < 24) return remMin ? `${hours}j ${remMin}m` : `${hours} jam`;
  const days = Math.floor(hours / 24);
  return `${days}h ${hours % 24}j`;
}

interface IncidentHistoryPanelProps {
  refreshSignal: number;
  onEditPostmortem: (item: IncidentRecordItem) => void;
}

/**
 * Tab Riwayat Insiden & Post-Mortem untuk meninjau insiden aktif/selesai, durasi downtime,
 * perangkat sering berulang, dan mengelola catatan solusi nyata.
 */
export function IncidentHistoryPanel({
  refreshSignal,
  onEditPostmortem,
}: IncidentHistoryPanelProps) {
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "resolved">("all");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<IncidentRecordPage | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const params = new URLSearchParams({status: statusFilter, limit: "50"});
    if (search.trim()) params.set("search", search.trim());
    try {
      const page = await api<IncidentRecordPage>(`/ai/incidents?${params.toString()}`);
      setData(page);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [load, refreshSignal]);

  const items = data?.items ?? [];

  return (
    <section className={panelClasses} aria-labelledby="incident-history-title">
      <div className={panelHeaderClasses}>
        <div>
          <h2 id="incident-history-title" className={panelTitleClasses}>
            Riwayat Gangguan &amp; Catatan Solusi
          </h2>
          <p className={panelSubtitleClasses}>
            Otomatis merekam waktu mulai dan pulihnya gangguan agar sistem mengingat solusi yang pernah berhasil
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-[640px]:w-full">
          <div className="inline-flex rounded-lg border border-line bg-surface-subtle p-0.5">
            {(["all", "open", "resolved"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={cn(
                  "px-2.5 py-1 max-[640px]:min-h-9 max-[640px]:px-3 rounded-md text-[12px] font-medium border-0 cursor-pointer transition-colors",
                  statusFilter === st
                    ? "bg-surface text-ink-950 shadow-xs"
                    : "bg-transparent text-ink-600 hover:text-ink-900",
                )}
              >
                {st === "all" ? "Semua" : st === "open" ? "Aktif" : "Selesai"}
              </button>
            ))}
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari perangkat / lokasi / solusi…"
            className={cn(inputClasses, "h-8 w-[220px] max-[640px]:w-full text-[12.5px]")}
          />
        </div>
      </div>

      {loading && !data ? (
        <div className="min-h-32 flex items-center justify-center p-6 text-ink-600">
          Memuat riwayat insiden…
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="Belum ada riwayat gangguan"
          description="Riwayat gangguan akan tercatat otomatis ketika terjadi masalah aktif."
        />
      ) : (
        <>
          <div className={cn(tableWrapClasses, "max-[760px]:hidden")}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th scope="col" className={thClasses}>Gangguan &amp; Lokasi</th>
                  <th scope="col" className={thClasses}>Status</th>
                  <th scope="col" className={thClasses}>Waktu &amp; Durasi</th>
                  <th scope="col" className={thClasses}>Catatan Penyebab &amp; Solusi</th>
                  <th scope="col" className={thClasses}>
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className={tableRowClasses}>
                    <td className={tdClasses}>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={tablePrimaryClasses}>{item.title}</span>
                        {item.past_occurrences_30d > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300/60 text-[10.5px] font-semibold text-amber-800 tabular-nums">
                            {item.past_occurrences_30d}x / 30h
                          </span>
                        )}
                      </div>
                      <span className="block text-[12px] text-ink-500 mt-0.5">
                        {item.location_path || "Lokasi belum tercatat"}
                        {item.downstream_count > 0 ? ` · ${item.downstream_count} ikut terdampak` : ""}
                      </span>
                    </td>
                    <td className={tdClasses}>
                      <span
                        className={cn(
                          "inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border",
                          item.status === "open"
                            ? "bg-danger-bg text-danger border-danger/25"
                            : "bg-success-bg text-success border-success/25",
                        )}
                      >
                        {item.status === "open" ? "Aktif" : "Pulih"}
                      </span>
                    </td>
                    <td className={tdClasses}>
                      <span className="block text-[12.5px] text-ink-800 tabular-nums">
                        {new Intl.DateTimeFormat("id-ID", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(item.started_at))}
                      </span>
                      <span className="block text-[11.5px] text-ink-500 tabular-nums">
                        Durasi: {item.status === "open" ? "berlangsung" : formatDuration(item.duration_seconds)}
                      </span>
                    </td>
                    <td className={tdClasses}>
                      {item.resolution_notes ? (
                        <div className="max-w-[320px] space-y-0.5">
                          {item.root_cause_category && (
                            <span className="inline-block text-[11px] font-semibold text-blue-700">
                              {rootCauseLabel(item.root_cause_category)}
                            </span>
                          )}
                          <p className="m-0 text-[12.5px] text-ink-700 line-clamp-2">
                            {item.resolution_notes}
                          </p>
                        </div>
                      ) : (
                        <span className="text-[12px] text-ink-500 italic">Belum dicatat</span>
                      )}
                    </td>
                    <td className={tdClasses}>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          onClick={() => onEditPostmortem(item)}
                        >
                          {item.resolution_notes ? "Edit Catatan" : "Catat Solusi"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="hidden max-[760px]:grid divide-y divide-line">
            {items.map((item) => (
              <article key={`mobile-inc-${item.id}`} className="p-4 grid gap-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="font-semibold text-[14px] leading-5 text-ink-900 break-words">
                        {item.title}
                      </strong>
                      {item.past_occurrences_30d > 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300/60 text-[10.5px] font-semibold text-amber-800 tabular-nums">
                          {item.past_occurrences_30d}x / 30h
                        </span>
                      )}
                    </div>
                    <span className="block text-[12px] text-ink-500 mt-0.5 break-words">
                      {item.location_path || "Lokasi belum tercatat"}
                      {item.downstream_count > 0 ? ` · ${item.downstream_count} ikut terdampak` : ""}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "inline-flex shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold border",
                      item.status === "open"
                        ? "bg-danger-bg text-danger border-danger/25"
                        : "bg-success-bg text-success border-success/25",
                    )}
                  >
                    {item.status === "open" ? "Aktif" : "Pulih"}
                  </span>
                </div>

                <div className="text-[12.5px] text-ink-600 tabular-nums">
                  {new Intl.DateTimeFormat("id-ID", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(item.started_at))}
                  {" · "}
                  Durasi: {item.status === "open" ? "berlangsung" : formatDuration(item.duration_seconds)}
                </div>

                <div className="text-[12.5px] text-ink-700 break-words">
                  {item.resolution_notes ? (
                    <div className="space-y-0.5">
                      {item.root_cause_category && (
                        <span className="inline-block text-[11.5px] font-semibold text-blue-700">
                          {rootCauseLabel(item.root_cause_category)}
                        </span>
                      )}
                      <p className="m-0 leading-snug">{item.resolution_notes}</p>
                    </div>
                  ) : (
                    <span className="text-[12px] text-ink-500 italic">Penyebab &amp; solusi belum dicatat</span>
                  )}
                </div>

                <div className="flex justify-end pt-2 border-t border-line/70">
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"}, "max-[420px]:w-full")}
                    onClick={() => onEditPostmortem(item)}
                  >
                    {item.resolution_notes ? "Edit Catatan" : "Catat Solusi"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
