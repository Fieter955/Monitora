"use client";

import {useMemo, useState} from "react";
import {Icon} from "@/components/icons";
import {EmptyState, StatusBadge} from "@/components/status";
import {
  dataTableClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import type {AlertResolutionRecord} from "@/lib/types";

interface ResolutionHistoryProps {
  resolutions: AlertResolutionRecord[];
  loading: boolean;
}

/** Tabel riwayat alert yang sudah ditindaklanjuti beserta opsi penyelesaian dan catatannya. */
export function ResolutionHistory({resolutions, loading}: ResolutionHistoryProps) {
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return resolutions;
    return resolutions.filter((item) => {
      const optionHit = item.selected_options.some((opt) =>
        opt.title.toLowerCase().includes(q),
      );
      return (
        optionHit ||
        item.alert_name.toLowerCase().includes(q) ||
        item.alert_code.toLowerCase().includes(q) ||
        item.target_label.toLowerCase().includes(q) ||
        item.instance.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q) ||
        item.resolved_by_name.toLowerCase().includes(q)
      );
    });
  }, [resolutions, search]);

  return (
    <section className={panelClasses} aria-labelledby="resolution-history-title">
      <div className={`${panelHeaderClasses} flex-wrap`}>
        <div>
          <h2 id="resolution-history-title" className={panelTitleClasses}>
            Riwayat Penyelesaian Alert
          </h2>
          <p className={panelSubtitleClasses}>
            Catatan tindakan perbaikan yang disimpan petugas untuk setiap gangguan
          </p>
        </div>

        <div className="relative w-full max-w-[280px]">
          <Icon
            name="search"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
          />
          <input
            type="search"
            className={`${inputClasses} pl-9 h-8 text-[13px]`}
            placeholder="Cari target, masalah, atau petugas…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="min-h-32 flex items-center justify-center p-6 text-ink-600">
          Memuat riwayat penyelesaian…
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Belum ada riwayat penyelesaian"
          description="Tindakan penyelesaian alert yang disimpan akan tercatat otomatis di sini"
        />
      ) : (
        <div className={tableWrapClasses}>
          <table className={dataTableClasses}>
            <thead>
              <tr>
                <th scope="col" className={thClasses}>
                  Waktu Selesai
                </th>
                <th scope="col" className={thClasses}>
                  Alert / Masalah
                </th>
                <th scope="col" className={thClasses}>
                  Target
                </th>
                <th scope="col" className={thClasses}>
                  Tindakan Penyelesaian
                </th>
                <th scope="col" className={thClasses}>
                  Catatan
                </th>
                <th scope="col" className={thClasses}>
                  Petugas
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id} className={tableRowClasses}>
                  <td className={`${tdClasses} whitespace-nowrap tabular-nums text-[13px] text-ink-700`}>
                    {new Intl.DateTimeFormat("id-ID", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(item.resolved_at))}
                  </td>
                  <td className={tdClasses}>
                    <span className={tablePrimaryClasses}>{item.alert_name}</span>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      <StatusBadge status={item.severity} />
                      {item.alert_code && (
                        <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11px] text-ink-600">
                          {item.alert_code}
                        </code>
                      )}
                    </div>
                  </td>
                  <td className={tdClasses}>
                    <span className={tablePrimaryClasses}>
                      {item.target_label || item.instance || "—"}
                    </span>
                    {item.instance && item.instance !== item.target_label && (
                      <code className="block font-mono text-[12px] text-ink-500 mt-0.5">
                        {item.instance}
                      </code>
                    )}
                  </td>
                  <td className={tdClasses}>
                    {item.selected_options.length > 0 ? (
                      <ul className="m-0 pl-4 grid gap-1 text-[13px] text-ink-800">
                        {item.selected_options.map((opt, idx) => (
                          <li key={`${item.id}-opt-${idx}`}>{opt.title}</li>
                        ))}
                      </ul>
                    ) : (
                      <span className={tableSecondaryClasses}>Hanya catatan manual</span>
                    )}
                  </td>
                  <td className={`${tdClasses} max-w-[260px]`}>
                    {item.notes ? (
                      <span className="text-[13px] text-ink-700 whitespace-pre-line">
                        {item.notes}
                      </span>
                    ) : (
                      <span className="text-ink-400">—</span>
                    )}
                  </td>
                  <td className={`${tdClasses} whitespace-nowrap text-[13px] font-medium text-ink-800`}>
                    {item.resolved_by_name || "Admin"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
