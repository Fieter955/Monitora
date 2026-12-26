"use client";

import {useCallback, useEffect, useMemo, useState} from "react";
import Link from "next/link";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  definitionListClasses,
  inputClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
  tabBarClasses,
  tabItemClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {ApiError, api, formatBits} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import type {
  ConnectionReportResponse,
  IpActivityReportResponse,
  IpScanTriggerResponse,
  MountedArchiveSummaryResponse,
  OutageReportRow,
  ReportPeriod,
  ReportSummary,
  User,
} from "@/lib/types";

type ReportTab = "sla" | "connections" | "ip_activity";

const PERIOD_OPTIONS: Array<{key: ReportPeriod; label: string}> = [
  {key: "24h", label: "24 Jam"},
  {key: "7d", label: "7 Hari"},
  {key: "30d", label: "30 Hari"},
  {key: "90d", label: "3 Bulan"},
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

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("id-ID", {dateStyle: "medium", timeStyle: "short"}).format(
    new Date(iso),
  );
}

function OutageTable({
  title,
  subtitle,
  rows,
  emptyTitle,
}: {
  title: string;
  subtitle: string;
  rows: OutageReportRow[];
  emptyTitle: string;
}) {
  return (
    <section className={cn(panelClasses, "mb-5")}>
      <div className={panelHeaderClasses}>
        <div>
          <h2 className={panelTitleClasses}>{title} ({rows.length})</h2>
          <p className={panelSubtitleClasses}>{subtitle}</p>
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={emptyTitle} description="Tidak ada kejadian terputus yang tercatat pada periode ini." />
      ) : (
        <div className={tableWrapClasses}>
          <table className={dataTableClasses}>
            <thead>
              <tr>
                <th className={thClasses}>Sumber / Perangkat</th>
                <th className={thClasses}>Status</th>
                <th className={thClasses}>Mulai Terputus</th>
                <th className={thClasses}>Kembali Pulih</th>
                <th className={thClasses}>Durasi</th>
                <th className={thClasses}>Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ev) => (
                <tr key={ev.id} className={tableRowClasses}>
                  <td className={tdClasses}>
                    <strong className={tablePrimaryClasses}>{ev.device_name}</strong>
                    {ev.interface_name && (
                      <span className="block text-[11px] text-ink-500">{ev.interface_name}</span>
                    )}
                  </td>
                  <td className={tdClasses}>
                    <span
                      className={cn(
                        "inline-flex px-2 py-0.5 rounded-md text-[11.5px] font-semibold",
                        ev.status === "open" ? "bg-danger-bg text-danger" : "bg-success-bg text-success",
                      )}
                    >
                      {ev.status === "open" ? "Terputus" : "Pulih"}
                    </span>
                  </td>
                  <td className={cn(tdClasses, "text-[12px] tabular-nums whitespace-nowrap")}>{formatDateTime(ev.started_at)}</td>
                  <td className={cn(tdClasses, "text-[12px] tabular-nums whitespace-nowrap")}>{formatDateTime(ev.resolved_at)}</td>
                  <td className={cn(tdClasses, "tabular-nums")}>{formatDuration(ev.duration_seconds)}</td>
                  <td className={cn(tdClasses, "text-[12px] text-ink-700")}>{ev.summary || ev.cause_code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function ReportsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<ReportTab>("sla");
  const [period, setPeriod] = useState<ReportPeriod>("7d");
  const [startDate, setStartDate] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [connReport, setConnReport] = useState<ConnectionReportResponse | null>(null);
  const [ipReport, setIpReport] = useState<IpActivityReportResponse | null>(null);
  const [connSearch, setConnSearch] = useState("");
  const [ipEventFilter, setIpEventFilter] = useState<"all" | "ip_appeared" | "ip_disappeared" | "ip_reconnected">("all");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mountedArchives, setMountedArchives] = useState<MountedArchiveSummaryResponse | null>(
    null,
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const p = params.get("period");
    const s = params.get("start");
    const e = params.get("end");
    if (p === "24h" || p === "7d" || p === "30d" || p === "90d" || p === "custom") {
      setPeriod(p);
    }
    if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) setStartDate(s);
    if (e && /^\d{4}-\d{2}-\d{2}$/.test(e)) setEndDate(e);
    void api<MountedArchiveSummaryResponse>("/archives/mounted-summary")
      .then(setMountedArchives)
      .catch(() => null);
  }, []);

  const today = new Intl.DateTimeFormat("id-ID", {dateStyle: "long"}).format(new Date());
  const isAdmin = user?.role === "admin";

  const periodQueryString = useMemo(() => {
    const params = new URLSearchParams({period});
    if (period === "custom") {
      const s = Math.floor(new Date(`${startDate}T00:00:00`).getTime() / 1000);
      const e = Math.floor(new Date(`${endDate}T23:59:59`).getTime() / 1000);
      if (Number.isFinite(s) && Number.isFinite(e) && s < e) {
        params.set("start_unix", String(s));
        params.set("end_unix", String(e));
      }
    }
    return params.toString();
  }, [endDate, period, startDate]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const me = await api<User>("/auth/me");
      setUser(me);
      if (tab === "sla") {
        setReport(await api<ReportSummary>(`/reports/summary?${periodQueryString}`));
      } else if (tab === "connections" && me.role === "admin") {
        setConnReport(await api<ConnectionReportResponse>("/reports/connections"));
      } else if (tab === "ip_activity" && me.role === "admin") {
        setIpReport(
          await api<IpActivityReportResponse>(
            `/reports/ip-activity?${periodQueryString}&event_type=${ipEventFilter}`,
          ),
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat data laporan.");
    } finally {
      setLoading(false);
    }
  }, [ipEventFilter, periodQueryString, tab]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  async function handleScanIpNow() {
    setScanning(true);
    setError("");
    setMessage("");
    try {
      const res = await api<IpScanTriggerResponse>("/reports/ip-activity/scan", {method: "POST"});
      setMessage(res.message);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menjalankan scan ARP.");
    } finally {
      setScanning(false);
    }
  }

  const filteredConnRows = useMemo(() => {
    const q = connSearch.trim().toLowerCase();
    const list = connReport?.rows ?? [];
    if (!q) return list;
    return list.filter((r) =>
      `${r.device_name} ${r.address} ${r.location_path} ${r.parent_device_name} ${r.snmp_port_name}`
        .toLowerCase()
        .includes(q),
    );
  }, [connReport?.rows, connSearch]);

  const activeCsvHref =
    tab === "connections"
      ? "/api/v1/reports/connections.csv"
      : tab === "ip_activity"
        ? `/api/v1/reports/ip-activity.csv?${periodQueryString}&event_type=${ipEventFilter}`
        : `/api/v1/reports/status.csv?${periodQueryString}`;

  const printTitle =
    tab === "connections"
      ? "Laporan Pemetaan Koneksi Fisik (Tiap Perangkat Terhubung ke Mana)"
      : tab === "ip_activity"
        ? "Laporan Deteksi IP Baru & Kehilangan IP Lama di Balik Hub"
        : "Laporan SLA, Bandwidth & Riwayat Terputus (ISP vs Perangkat)";

  return (
    <>
      <div className="hidden print:block mb-6 pb-4 border-b-2 border-navy-900">
        <p className="m-0 text-[12px] font-semibold uppercase tracking-wider text-ink-600">
          Balai Teknik Pantai — Monitoring Infrastruktur TI
        </p>
        <h1 className="mt-1 mb-0 text-[22px] font-bold text-ink-900">{printTitle}</h1>
        <p className="mt-1 mb-0 text-[12px] text-ink-600">Dicetak pada {today}</p>
      </div>

      <div className="print:hidden">
        <PageHeader
          eyebrow="Dokumentasi & Evaluasi"
          title="Pusat Laporan Monitora"
          description="Evaluasi SLA/uptime, puncak Upload/Download, riwayat putus ISP vs perangkat, pemetaan colokan kabel, dan deteksi IP di balik Hub (CSV & PDF)"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={buttonClasses()} onClick={() => window.print()}>
                <Icon name="printer" />
                Cetak / Simpan PDF
              </button>
              <a className={buttonClasses({variant: "primary"})} href={activeCsvHref}>
                <Icon name="download" />
                Unduh CSV
              </a>
            </div>
          }
        />

        <div className={cn(tabBarClasses, "mb-4")} role="tablist" aria-label="Jenis laporan">
          <button type="button" role="tab" aria-selected={tab === "sla"} className={tabItemClasses(tab === "sla")} onClick={() => setTab("sla")}>
            SLA, Bandwidth &amp; Riwayat Putus
          </button>
          {isAdmin && (
            <button type="button" role="tab" aria-selected={tab === "connections"} className={tabItemClasses(tab === "connections")} onClick={() => setTab("connections")}>
              Pemetaan Koneksi Kabel
            </button>
          )}
          {isAdmin && (
            <button type="button" role="tab" aria-selected={tab === "ip_activity"} className={tabItemClasses(tab === "ip_activity")} onClick={() => setTab("ip_activity")}>
              Deteksi IP Baru &amp; Hilang (Hub)
            </button>
          )}
        </div>

        {tab !== "connections" && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className={segmentedTrackClasses} role="group" aria-label="Pilih periode laporan">
                {PERIOD_OPTIONS.map((opt) => (
                  <button key={opt.key} type="button" onClick={() => setPeriod(opt.key)} className={segmentedItemClasses(period === opt.key)}>
                    {opt.label}
                  </button>
                ))}
                <button type="button" onClick={() => setPeriod("custom")} className={segmentedItemClasses(period === "custom")}>
                  Pilih Tanggal
                </button>
              </div>
              {period === "custom" && (
                <div className="flex items-center gap-1.5 text-[12px]">
                  <input type="date" aria-label="Tanggal mulai" className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] bg-surface")} value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)} />
                  <span className="text-ink-500">s.d.</span>
                  <input type="date" aria-label="Tanggal selesai" className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] bg-surface")} value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              )}
            </div>
            <button type="button" className={buttonClasses({size: "sm"})} onClick={() => void loadData()} disabled={loading}>
              <Icon name="refresh" className={loading ? "animate-spin" : undefined} />
              {loading ? "Memuat…" : "Perbarui"}
            </button>
          </div>
        )}
      </div>

      {error && <Notice tone="danger" mark="!" role="alert" title="Gagal memuat laporan" description={error} />}
      {message && <Notice tone="info" mark="✓" role="status" title="Berhasil" description={message} />}
      {mountedArchives && mountedArchives.mounted_count > 0 && (
        <Notice
          tone="info"
          mark="i"
          role="status"
          title={`${mountedArchives.mounted_count} arsip historis NAS sedang aktif (di-mount)`}
          description={
            <>
              Data arsip tergabung otomatis ke laporan ini:{" "}
              {mountedArchives.archives.map((a) => a.label).join(", ")}.{" "}
              {isAdmin && (
                <Link href="/pengaturan?tab=archives" className="underline font-medium">
                  Kelola atau lepas di Pengaturan
                </Link>
              )}
            </>
          }
        />
      )}

      {tab === "sla" && (
        <>
          {report && !report.prometheus_available && (
            <Notice tone="warning" mark="!" role="status" title="Data historis Prometheus sementara tidak tersedia" description={report.message ?? "Daftar perangkat & riwayat putus dari database tetap ditampilkan."} />
          )}

          <section className={cn(panelClasses, "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line")}>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">Rata-rata SLA Uptime</span>
              <strong className="mt-1.5 block text-[24px] font-semibold tabular-nums text-ink-900">
                {loading ? "—" : formatPct(report?.average_uptime_percent)}
              </strong>
              {report?.resolution_used && (
                <small className="block text-[11px] text-ink-500">Resolusi: {report.resolution_used}</small>
              )}
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">Download Maks / Min</span>
              <strong className="mt-1.5 block text-[18px] font-semibold tabular-nums text-emerald-700">
                {report?.wan_download_max_bps != null ? formatBits(report.wan_download_max_bps) : "—"}
              </strong>
              <small className="block text-[11.5px] text-ink-500 tabular-nums">
                Min: {report?.wan_download_min_bps != null ? formatBits(report.wan_download_min_bps) : "—"}
              </small>
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">Upload Maks / Min</span>
              <strong className="mt-1.5 block text-[18px] font-semibold tabular-nums text-orange-700">
                {report?.wan_upload_max_bps != null ? formatBits(report.wan_upload_max_bps) : "—"}
              </strong>
              <small className="block text-[11.5px] text-ink-500 tabular-nums">
                Min: {report?.wan_upload_min_bps != null ? formatBits(report.wan_upload_min_bps) : "—"}
              </small>
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">Rata-rata Pulih (MTTR)</span>
              <strong className="mt-1.5 block text-[24px] font-semibold tabular-nums text-ink-900">
                {loading ? "—" : formatDuration(report?.mttr_seconds)}
              </strong>
              <small className="block text-[11px] text-ink-500">
                ISP: {report?.isp_outages?.length ?? 0}x · Perangkat: {report?.device_outages?.length ?? 0}x
              </small>
            </div>
          </section>

          <section className={cn(panelClasses, "mb-5")}>
            <div className={panelHeaderClasses}>
              <div>
                <h2 className={panelTitleClasses}>SLA, Beban &amp; Bandwidth Tertinggi/Terendah</h2>
                <p className={panelSubtitleClasses}>
                  Angka upload/download dihitung dari laju trafik interface SNMP perangkat pada rentang terpilih
                </p>
              </div>
            </div>
            {!report || report.devices.length === 0 ? (
              <EmptyState title="Belum ada target laporan" description="Tambahkan perangkat atau website terlebih dahulu" />
            ) : (
              <div className={tableWrapClasses}>
                <table className={dataTableClasses}>
                  <thead>
                    <tr>
                      <th className={thClasses}>Layanan / Perangkat</th>
                      <th className={thClasses}>SLA</th>
                      <th className={thClasses}>CPU (Rata/Maks)</th>
                      <th className={thClasses}>Memori / Disk</th>
                      {isAdmin && <th className={thClasses}>Download (Min / Maks)</th>}
                      {isAdmin && <th className={thClasses}>Upload (Min / Maks)</th>}
                      <th className={cn(thClasses, "text-right")}>Insiden</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.devices.map((row) => (
                      <tr key={row.device_id} className={tableRowClasses}>
                        <td className={tdClasses}>
                          <strong className={tablePrimaryClasses}>{row.name}</strong>
                          {isAdmin && <span className="block text-[11px] text-ink-500">{row.address || row.kind}</span>}
                        </td>
                        <td className={tdClasses}>{row.in_maintenance ? "Pemeliharaan" : formatPct(row.uptime_percent)}</td>
                        <td className={cn(tdClasses, "tabular-nums")}>{formatPct(row.avg_cpu_percent)} / {formatPct(row.max_cpu_percent)}</td>
                        <td className={cn(tdClasses, "tabular-nums")}>{formatPct(row.avg_memory_percent)} / {formatPct(row.disk_percent)}</td>
                        {isAdmin && (
                          <td className={cn(tdClasses, "tabular-nums text-[12px]")}>
                            {row.max_download_bps != null ? `${formatBits(row.min_download_bps ?? 0)} / ${formatBits(row.max_download_bps)}` : "—"}
                          </td>
                        )}
                        {isAdmin && (
                          <td className={cn(tdClasses, "tabular-nums text-[12px]")}>
                            {row.max_upload_bps != null ? `${formatBits(row.min_upload_bps ?? 0)} / ${formatBits(row.max_upload_bps)}` : "—"}
                          </td>
                        )}
                        <td className={cn(tdClasses, "text-right tabular-nums")}>{row.incident_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <OutageTable
            title="Riwayat Terputus dari ISP"
            subtitle="Catatan akurat waktu putus & pulih jalur internet utama / WAN"
            rows={report?.isp_outages ?? []}
            emptyTitle="Tidak ada kejadian terputus dari ISP"
          />

          <OutageTable
            title="Riwayat Terputus dari Perangkat Lain (Internal)"
            subtitle="Catatan putus & pulih router, switch, AP, server, atau website internal"
            rows={report?.device_outages ?? []}
            emptyTitle="Tidak ada perangkat internal tercatat terputus"
          />

          {isAdmin && (
            <section className={cn(panelClasses, "print:hidden p-4 flex flex-wrap items-center justify-between gap-3")}>
              <div>
                <h3 className="m-0 text-[15px] font-semibold text-ink-900">Ringkasan Piket &amp; Eksekutif (AI)</h3>
                <p className="m-0 text-[12.5px] text-ink-600">Susun laporan siap kirim ke WhatsApp atau Telegram pimpinan BTP.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClasses({variant: "primary", size: "sm"})} onClick={() => openMonitoraAssistant({newSession: true, context: {page: "/laporan"}, prompt: "Buatkan Laporan Piket Harian (24 jam terakhir) yang ringkas dan siap disalin ke WhatsApp/Telegram pimpinan BTP."})}>
                  <Icon name="sparkles" className="w-3.5 h-3.5" /> Laporan Harian
                </button>
                <button type="button" className={buttonClasses({size: "sm"})} onClick={() => openMonitoraAssistant({newSession: true, context: {page: "/laporan"}, prompt: "Buatkan Ringkasan Eksekutif Mingguan (7 hari terakhir) yang siap disalin ke WhatsApp/Telegram pimpinan BTP."})}>
                  Laporan Mingguan
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {tab === "connections" && isAdmin && (
        <section className={panelClasses}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Pemetaan Koneksi Fisik (&quot;Tiap Perangkat Nyolok Kemana Aja&quot;)</h2>
              <p className={panelSubtitleClasses}>
                Total {connReport?.total_devices ?? 0} perangkat · {connReport?.connected_count ?? 0} terhubung · {connReport?.unplugged_count ?? 0} belum terhubung
              </p>
            </div>
            <input
              className={cn(inputClasses, "w-[240px] max-[640px]:w-full print:hidden")}
              placeholder="Cari perangkat, IP, port…"
              value={connSearch}
              onChange={(e) => setConnSearch(e.target.value)}
            />
          </div>
          {filteredConnRows.length === 0 ? (
            <EmptyState title="Tidak ada data koneksi" description="Belum ada perangkat yang sesuai pencarian" />
          ) : (
            <div className={tableWrapClasses}>
              <table className={dataTableClasses}>
                <thead>
                  <tr>
                    <th className={thClasses}>Perangkat</th>
                    <th className={thClasses}>IP / Model</th>
                    <th className={thClasses}>Lokasi Ruangan</th>
                    <th className={thClasses}>Nyolok ke Induk / ISP</th>
                    <th className={thClasses}>Port &amp; Nama SNMP</th>
                    <th className={thClasses}>Media</th>
                    <th className={thClasses}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredConnRows.map((row) => (
                    <tr key={row.device_id} className={tableRowClasses}>
                      <td className={tdClasses}>
                        <strong className={tablePrimaryClasses}>{row.device_name}</strong>
                        <span className="block text-[11px] text-ink-500">{row.kind}</span>
                      </td>
                      <td className={tdClasses}>
                        <span className="font-mono text-[12px]">{row.address || "—"}</span>
                        {row.model_name && <span className="block text-[11px] text-ink-500">{row.model_name}</span>}
                      </td>
                      <td className={cn(tdClasses, "text-[12px]")}>{row.location_path}</td>
                      <td className={cn(tdClasses, "font-medium")}>{row.parent_device_name || "—"}</td>
                      <td className={cn(tdClasses, "font-mono text-[12px]")}>
                        {row.port_number ? `Port ${row.port_number}` : ""}
                        {row.snmp_port_name ? ` (${row.snmp_port_name})` : row.port_number ? "" : "—"}
                      </td>
                      <td className={tdClasses}>{row.media}</td>
                      <td className={tdClasses}>{row.link_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === "ip_activity" && isAdmin && (
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={cn(inputClasses, "w-auto bg-surface")}
                aria-label="Filter jenis event IP"
                value={ipEventFilter}
                onChange={(e) => setIpEventFilter(e.target.value as typeof ipEventFilter)}
              >
                <option value="all">Semua perubahan IP</option>
                <option value="ip_appeared">IP Baru Muncul</option>
                <option value="ip_disappeared">IP Hilang / Dicabut</option>
                <option value="ip_reconnected">IP Nyambung Kembali</option>
              </select>
            </div>
            <button type="button" className={buttonClasses({variant: "primary", size: "sm"})} disabled={scanning} onClick={() => void handleScanIpNow()}>
              <Icon name="refresh" className={scanning ? "animate-spin" : undefined} />
              {scanning ? "Memindai ARP…" : "Scan ARP Sekarang"}
            </button>
          </div>

          <section className={cn(panelClasses, "grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line")}>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">IP Terdeteksi Online</span>
              <strong className="mt-1 block text-[22px] font-semibold text-success tabular-nums">{ipReport?.online_endpoints ?? 0}</strong>
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">IP Sedang Terputus</span>
              <strong className="mt-1 block text-[22px] font-semibold text-danger tabular-nums">{ipReport?.disconnected_endpoints ?? 0}</strong>
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">IP Baru Muncul</span>
              <strong className="mt-1 block text-[22px] font-semibold text-blue-700 tabular-nums">{ipReport?.appeared_count ?? 0}</strong>
            </div>
            <div className="p-4 bg-surface">
              <span className="block text-[12px] text-ink-600">IP Hilang / Dicabut</span>
              <strong className="mt-1 block text-[22px] font-semibold text-warning tabular-nums">{ipReport?.disappeared_count ?? 0}</strong>
            </div>
          </section>

          <section className={panelClasses}>
            <div className={panelHeaderClasses}>
              <div>
                <h2 className={panelTitleClasses}>Riwayat Muncul &amp; Hilang IP di Balik Hub ({ipReport?.events.length ?? 0})</h2>
                <p className={panelSubtitleClasses}>
                  Dideteksi dari tabel ARP SNMP MikroTik + verifikasi ping ICMP. Hub unmanaged tidak melaporkan nomor lubang port fisiknya.
                </p>
              </div>
            </div>
            {!ipReport || ipReport.events.length === 0 ? (
              <EmptyState title="Belum ada perubahan IP tercatat" description="Pastikan port MikroTik sudah dicentang di menu Pengaturan lalu klik Scan ARP Sekarang" />
            ) : (
              <div className={tableWrapClasses}>
                <table className={dataTableClasses}>
                  <thead>
                    <tr>
                      <th className={thClasses}>Waktu</th>
                      <th className={thClasses}>Event</th>
                      <th className={thClasses}>IP / MAC / Vendor</th>
                      <th className={thClasses}>Jalur Port &amp; Hub</th>
                      <th className={thClasses}>Keterangan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ipReport.events.map((ev) => (
                      <tr key={ev.id} className={tableRowClasses}>
                        <td className={cn(tdClasses, "text-[12px] tabular-nums whitespace-nowrap")}>{formatDateTime(ev.occurred_at)}</td>
                        <td className={tdClasses}>
                          <span className={cn("inline-flex px-2 py-0.5 rounded text-[11px] font-semibold", ev.event_type === "ip_appeared" ? "bg-blue-50 text-blue-700" : ev.event_type === "ip_disappeared" ? "bg-danger-bg text-danger" : "bg-success-bg text-success")}>
                            {ev.event_type === "ip_appeared" ? "IP Baru" : ev.event_type === "ip_disappeared" ? "IP Hilang" : "Nyambung Lagi"}
                          </span>
                        </td>
                        <td className={tdClasses}>
                          <strong className="font-mono text-[12.5px]">{ev.ip_address}</strong>
                          <span className="block text-[11px] text-ink-500 font-mono">
                            {ev.mac_address || "—"} {ev.mac_vendor ? `· ${ev.mac_vendor}` : ""}
                          </span>
                        </td>
                        <td className={cn(tdClasses, "text-[12px]")}>
                          {ev.gateway_device_name} · {ev.port_name}
                          {ev.downstream_device_name ? ` → ${ev.downstream_device_name}` : ""}
                        </td>
                        <td className={cn(tdClasses, "text-[12px] text-ink-700")}>
                          {ev.detail}
                          {ev.offline_duration_seconds != null ? ` (sempat putus ${formatDuration(ev.offline_duration_seconds)})` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <section className={cn(panelClasses, "mt-5 print:hidden")}>
        <div className={panelBodyClasses}>
          <dl className={definitionListClasses}>
            <div>
              <dt>Ekspor PDF</dt>
              <dd>Klik <strong>Cetak / Simpan PDF</strong> lalu pilih tujuan &quot;Save as PDF&quot; (layout A4 otomatis merapikan tabel).</dd>
            </div>
            <div>
              <dt>Ekspor CSV</dt>
              <dd>Format UTF-8 BOM yang langsung rapi saat dibuka di Microsoft Excel.</dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
