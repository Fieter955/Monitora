"use client";

import {useCallback, useEffect, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  definitionListClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import type {ReportPeriod, ReportSummary, User} from "@/lib/types";

const PERIOD_OPTIONS: Array<{key: ReportPeriod; label: string}> = [
  {key: "24h", label: "24 Jam Terakhir"},
  {key: "7d", label: "7 Hari Terakhir"},
  {key: "30d", label: "30 Hari Terakhir"},
];

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return "—";
  if (seconds < 60) return `${seconds} dtk`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} mnt`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}j ${remMins}m` : `${hrs} jam`;
}

function formatPct(val: number | null | undefined): string {
  if (val == null) return "—";
  return `${val.toFixed(val >= 99.9 ? 2 : 1)}%`;
}

export default function ReportsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [period, setPeriod] = useState<ReportPeriod>("7d");
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const today = new Intl.DateTimeFormat("id-ID", {dateStyle: "long"}).format(new Date());

  const loadReport = useCallback(async (targetPeriod: ReportPeriod) => {
    setLoading(true);
    setError("");
    try {
      const [me, summary] = await Promise.all([
        api<User>("/auth/me"),
        api<ReportSummary>(`/reports/summary?period=${targetPeriod}`),
      ]);
      setUser(me);
      setReport(summary);
    } catch {
      setError("Gagal memuat ringkasan laporan SLA & insiden.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReport(period), 0);
    return () => window.clearTimeout(timer);
  }, [loadReport, period]);

  const isAdmin = user?.role === "admin";
  const periodLabel = PERIOD_OPTIONS.find((p) => p.key === period)?.label ?? period;

  return (
    <>
      {/* Header cetak resmi untuk ekspor PDF A4 */}
      <div className="hidden print:block mb-6 pb-4 border-b-2 border-navy-900">
        <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-ink-600">
          Balai Teknik Pantai — Monitoring Infrastruktur TI
        </p>
        <h1 className="mt-1 mb-0 text-[22px] font-bold text-ink-900">
          Laporan SLA, Kapasitas &amp; Riwayat Insiden ({periodLabel})
        </h1>
        <p className="mt-1 mb-0 text-[12px] text-ink-600">
          Dicetak pada {today}
          {report
            ? ` · Rentang data sejak ${new Intl.DateTimeFormat("id-ID", {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(report.period_start))}`
            : ""}
        </p>
      </div>

      <div className="print:hidden">
        <PageHeader
          eyebrow="Dokumentasi & Evaluasi"
          title="Laporan SLA & Insiden"
          description="Pantau persentase ketersediaan (uptime), beban rata-rata/puncak, dan rekap gangguan untuk bahan evaluasi pimpinan"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={buttonClasses()}
                onClick={() => window.print()}
              >
                <Icon name="printer" />
                Cetak / Simpan PDF
              </button>
              <a
                className={buttonClasses({variant: "primary"})}
                href={`/api/v1/reports/status.csv?period=${period}`}
              >
                <Icon name="download" />
                Unduh CSV ({period})
              </a>
            </div>
          }
        />
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className={segmentedTrackClasses} role="group" aria-label="Pilih periode laporan">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setPeriod(opt.key)}
              className={segmentedItemClasses(period === opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={buttonClasses({size: "sm"})}
          onClick={() => void loadReport(period)}
          disabled={loading}
        >
          <Icon name="refresh" className={loading ? "animate-spin" : undefined} />
          {loading ? "Memuat…" : "Perbarui Data"}
        </button>
      </div>

      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Gagal memuat laporan" description={error} />
      )}
      {report && !report.prometheus_available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Data historis Prometheus sementara tidak tersedia"
          description={report.message ?? "Daftar perangkat dan rekap insiden dari database tetap ditampilkan."}
        />
      )}

      {/* Kartu KPI Eksekutif */}
      <section
        className={cn(
          panelClasses,
          "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line",
        )}
        aria-label="Ringkasan KPI periode laporan"
      >
        <div className="p-4 bg-surface">
          <span className="block text-[12.5px] font-medium text-ink-600">Rata-rata SLA Uptime</span>
          <strong
            className={cn(
              "mt-1.5 block text-[26px] font-semibold tabular-nums leading-none",
              report?.average_uptime_percent != null && report.average_uptime_percent < 99
                ? report.average_uptime_percent < 95
                  ? "text-danger"
                  : "text-warning"
                : "text-ink-900",
            )}
          >
            {loading ? "—" : formatPct(report?.average_uptime_percent)}
          </strong>
        </div>
        <div className="p-4 bg-surface">
          <span className="block text-[12.5px] font-medium text-ink-600">Target SLA ≥ 99%</span>
          <strong className="mt-1.5 block text-[26px] font-semibold tabular-nums leading-none text-success">
            {loading ? "—" : `${report?.healthy_sla_count ?? 0}/${report?.total_targets ?? 0}`}
          </strong>
        </div>
        <div className="p-4 bg-surface">
          <span className="block text-[12.5px] font-medium text-ink-600">Insiden ({period})</span>
          <strong className="mt-1.5 block text-[26px] font-semibold tabular-nums leading-none text-ink-900">
            {loading ? "—" : String(report?.total_incidents ?? 0)}
          </strong>
          {!loading && report && (
            <small className="mt-1 block text-[11.5px] text-ink-500">
              {report.open_incidents} aktif · {report.resolved_incidents} pulih
            </small>
          )}
        </div>
        <div className="p-4 bg-surface">
          <span className="block text-[12.5px] font-medium text-ink-600">Rata-rata Pulih (MTTR)</span>
          <strong className="mt-1.5 block text-[26px] font-semibold tabular-nums leading-none text-ink-900">
            {loading ? "—" : formatDuration(report?.mttr_seconds)}
          </strong>
        </div>
      </section>

      {/* Tabel SLA & Kapasitas */}
      <section className={cn(panelClasses, "mb-5")} aria-labelledby="sla-table-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="sla-table-title" className={panelTitleClasses}>
              Ketersediaan (SLA) &amp; Kapasitas — {periodLabel}
            </h2>
            <p className={panelSubtitleClasses}>
              Dihitung dari histori metrik Prometheus/Thanos dan rekaman insiden Monitora
            </p>
          </div>
        </div>
        {loading && !report ? (
          <div className="p-8 text-center text-ink-600">Menghitung metrik SLA…</div>
        ) : !report || report.devices.length === 0 ? (
          <EmptyState
            title="Belum ada target laporan"
            description="Tambahkan perangkat atau layanan website untuk mulai merekam histori SLA"
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Layanan / Perangkat</th>
                  <th className={thClasses}>SLA Uptime</th>
                  <th className={thClasses}>SLA VM / Web</th>
                  <th className={thClasses}>CPU (Rata / Puncak)</th>
                  <th className={thClasses}>Memori</th>
                  <th className={thClasses}>Disk</th>
                  <th className={thClasses}>Latensi Web</th>
                  <th className={cn(thClasses, "text-right")}>Insiden</th>
                </tr>
              </thead>
              <tbody>
                {report.devices.map((row) => (
                  <tr key={row.device_id} className={tableRowClasses}>
                    <td className={tdClasses}>
                      <strong className={tablePrimaryClasses}>{row.name}</strong>
                      {isAdmin && (
                        <span className="block text-[11.5px] text-ink-500">
                          {row.address || row.kind}
                          {row.location ? ` · ${row.location}` : ""}
                        </span>
                      )}
                    </td>
                    <td className={tdClasses}>
                      <span
                        className={cn(
                          "inline-flex items-center px-2 py-0.5 rounded-md text-[12px] font-semibold tabular-nums",
                          row.in_maintenance
                            ? "bg-blue-50 text-blue-800 border border-blue-200"
                            : row.uptime_percent == null
                              ? "bg-surface-subtle text-ink-600"
                              : row.uptime_percent >= 99
                                ? "bg-success-bg text-success"
                                : row.uptime_percent >= 95
                                  ? "bg-warning-bg text-warning"
                                  : "bg-danger-bg text-danger",
                        )}
                      >
                        {row.in_maintenance ? "Pemeliharaan" : formatPct(row.uptime_percent)}
                      </span>
                    </td>
                    <td className={cn(tdClasses, "text-[12.5px] tabular-nums text-ink-700")}>
                      {row.vm_uptime_percent != null || row.web_uptime_percent != null
                        ? `VM: ${formatPct(row.vm_uptime_percent)} · Web: ${formatPct(row.web_uptime_percent)}`
                        : "—"}
                    </td>
                    <td className={cn(tdClasses, "tabular-nums")}>
                      {row.avg_cpu_percent != null || row.max_cpu_percent != null
                        ? `${formatPct(row.avg_cpu_percent)} / ${formatPct(row.max_cpu_percent)}`
                        : "—"}
                    </td>
                    <td className={cn(tdClasses, "tabular-nums")}>{formatPct(row.avg_memory_percent)}</td>
                    <td className={cn(tdClasses, "tabular-nums")}>
                      <span
                        className={cn(
                          row.disk_percent != null && row.disk_percent >= 85 && "font-semibold text-danger",
                        )}
                      >
                        {formatPct(row.disk_percent)}
                      </span>
                    </td>
                    <td className={cn(tdClasses, "tabular-nums")}>
                      {row.avg_web_latency_ms != null ? `${row.avg_web_latency_ms} ms` : "—"}
                    </td>
                    <td className={cn(tdClasses, "text-right tabular-nums font-medium")}>
                      {row.incident_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Tabel Rekap Insiden */}
      <section className={cn(panelClasses, "mb-5")} aria-labelledby="incident-table-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="incident-table-title" className={panelTitleClasses}>
              Rekap Insiden &amp; Pemulihan ({report?.incidents.length ?? 0})
            </h2>
            <p className={panelSubtitleClasses}>
              Daftar gangguan yang terjadi atau masih aktif selama {periodLabel.toLowerCase()}
            </p>
          </div>
        </div>
        {!report || report.incidents.length === 0 ? (
          <EmptyState
            title="Tidak ada insiden tercatat pada periode ini"
            description="Seluruh target yang terpantau tidak mencatat insiden pada rentang waktu yang dipilih"
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Insiden</th>
                  <th className={thClasses}>Status</th>
                  <th className={thClasses}>Waktu Mulai</th>
                  <th className={thClasses}>Durasi</th>
                  <th className={thClasses}>Catatan Penanganan</th>
                </tr>
              </thead>
              <tbody>
                {report.incidents.map((inc) => (
                  <tr key={inc.id} className={tableRowClasses}>
                    <td className={tdClasses}>
                      <strong className={tablePrimaryClasses}>{inc.title}</strong>
                      {isAdmin && inc.location_path && (
                        <span className="block text-[11.5px] text-ink-500">{inc.location_path}</span>
                      )}
                    </td>
                    <td className={tdClasses}>
                      <span
                        className={cn(
                          "inline-flex items-center px-2 py-0.5 rounded-md text-[12px] font-medium",
                          inc.status === "open"
                            ? "bg-danger-bg text-danger"
                            : "bg-success-bg text-success",
                        )}
                      >
                        {inc.status === "open" ? "Aktif" : "Pulih"}
                      </span>
                    </td>
                    <td className={cn(tdClasses, "text-[12.5px] tabular-nums whitespace-nowrap")}>
                      {new Intl.DateTimeFormat("id-ID", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(inc.started_at))}
                    </td>
                    <td className={cn(tdClasses, "tabular-nums")}>
                      {formatDuration(inc.duration_seconds)}
                    </td>
                    <td className={cn(tdClasses, "text-[12.5px] text-ink-700")}>
                      {inc.resolution_notes || inc.root_cause_category || "Belum dicatat"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isAdmin && (
        <section
          className="mt-4 grid grid-cols-[48px_minmax(0,1fr)_auto] max-[780px]:grid-cols-[40px_1fr] items-center gap-4 p-5 max-[620px]:p-4 bg-surface border border-blue-600/25 rounded-card shadow-card print:hidden"
          aria-labelledby="ai-shift-report-title"
        >
          <span
            className="size-12 max-[780px]:size-10 grid place-items-center text-white bg-gradient-to-br from-navy-900 to-blue-700 rounded-lg shadow-xs"
            aria-hidden="true"
          >
            <Icon name="sparkles" className="w-5 h-5" />
          </span>
          <div>
            <h2 id="ai-shift-report-title" className="m-0 text-[16px] font-semibold text-ink-900">
              Ringkasan Piket &amp; Eksekutif (AI)
            </h2>
            <p className="mt-1 mb-0 text-ink-600 text-[13px] leading-5">
              Susun laporan singkat siap salin ke WhatsApp/Telegram berisi status ISP, akar masalah
              RCA, performa website/disk, validasi alert, dan rekap stok cadangan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-[780px]:col-span-full">
            <button
              type="button"
              className={cn(buttonClasses({variant: "primary"}), "max-[620px]:w-full")}
              onClick={() =>
                openMonitoraAssistant({
                  newSession: true,
                  context: {page: "/laporan"},
                  prompt:
                    "Buatkan Laporan Piket Harian (24 jam terakhir) yang ringkas dan siap langsung disalin ke WhatsApp/Telegram pimpinan BTP, lengkap dengan status ISP, klaster akar masalah (RCA), performa website/disk >= 75%, alert tervalidasi, stok cadangan, dan prioritas tindak lanjut.",
                })
              }
            >
              <Icon name="sparkles" className="w-4 h-4" />
              Laporan Harian (24 Jam)
            </button>
            <button
              type="button"
              className={cn(buttonClasses({variant: "default"}), "max-[620px]:w-full")}
              onClick={() =>
                openMonitoraAssistant({
                  newSession: true,
                  context: {page: "/laporan"},
                  prompt:
                    "Buatkan Ringkasan Eksekutif Mingguan (7 hari terakhir) yang ringkas dan siap disalin ke WhatsApp/Telegram pimpinan BTP, mencakup kesehatan infrastruktur, performa website, risiko kapasitas disk >= 75%, akar masalah aktif, dan kesiapan stok cadangan.",
                })
              }
            >
              Laporan Mingguan (7 Hari)
            </button>
          </div>
        </section>
      )}

      <section className={cn(panelClasses, "mt-5 print:hidden")} aria-labelledby="report-notes-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="report-notes-title" className={panelTitleClasses}>
              Catatan Laporan
            </h2>
            <p className={panelSubtitleClasses}>Panduan membaca data evaluasi berkala</p>
          </div>
        </div>
        <div className={panelBodyClasses}>
          <dl className={definitionListClasses}>
            <div>
              <dt>SLA VM / Web</dt>
              <dd>
                Untuk layanan VM dengan URL website aktif, kolom ini memisahkan ketersediaan server
                VM dan ketersediaan HTTP website secara berdampingan
              </dd>
            </div>
            <div>
              <dt>Ekspor PDF</dt>
              <dd>
                Gunakan tombol Cetak / Simpan PDF lalu pilih tujuan &quot;Save as PDF&quot; (layout A4
                otomatis menyembunyikan sidebar &amp; tombol navigasi)
              </dd>
            </div>
            <div>
              <dt>Ekspor CSV</dt>
              <dd>Format CSV UTF-8 lengkap dengan angka SLA, puncak beban, dan jumlah insiden</dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
