"use client";

import Link from "next/link";
import {useCallback, useEffect, useMemo, useState} from "react";
import {AppShell, PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState, MetricBar, StatusBadge} from "@/components/status";
import {
  Notice,
  buttonClasses,
  definitionListClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelLinkClasses,
  panelSubtitleClasses,
  panelTitleClasses,
} from "@/components/ui";
import {api, formatBytes, formatUptime} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  AlertItem,
  Device,
  MonitoringSummary,
  Topology,
  User,
} from "@/lib/types";

export default function DashboardPage() {
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<MonitoringSummary | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const [meData, summaryData, deviceData, alertData, topologyData] =
        await Promise.all([
          api<User>("/auth/me"),
          api<MonitoringSummary>("/monitoring/summary"),
          api<Device[]>("/devices"),
          api<AlertItem[]>("/monitoring/alerts"),
          api<Topology>("/topology"),
        ]);
      setUser(meData);
      setSummary(summaryData);
      setDevices(deviceData);
      setAlerts(alertData);
      setTopology(topologyData);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void loadData(), 0);
    const timer = window.setInterval(() => void loadData(true), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [loadData]);

  const metrics = useMemo(
    () => new Map(summary?.devices.map((item) => [item.device_id, item])),
    [summary],
  );
  const isAdmin = user?.role === "admin";
  const activeDevices = devices.filter((device) => device.is_active);
  const problemNodes =
    topology?.nodes.filter((node) => node.status === "critical" || node.status === "warning") ??
    [];

  return (
    <AppShell>
      <PageHeader
        eyebrow="Operasional hari ini"
        title={isAdmin ? "Ringkasan Infrastruktur" : "Ringkasan Layanan"}
        description={
          isAdmin
            ? "Kondisi terkini server, perangkat jaringan, dan layanan yang dipantau"
            : "Kondisi terkini ketersediaan dan beban layanan website kantor"
        }
        actions={
          <button
            className={buttonClasses({size: "sm"})}
            onClick={() => void loadData(true)}
            disabled={refreshing}
          >
            <Icon name="refresh" />
            {refreshing ? "Memperbarui…" : "Perbarui"}
          </button>
        }
      />

      {summary && !summary.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Data monitoring belum tersedia"
          description={summary.message}
        />
      )}
      {summary?.internet_health && summary.internet_health.status !== "healthy" && (
        <Notice
          tone={summary.internet_health.status === "critical" ? "danger" : "warning"}
          mark="!"
          role="alert"
          title={internetTitle(summary.internet_health.cause)}
          description={`${summary.internet_health.summary} Monitoring LAN dan VM internal tetap berjalan`}
        />
      )}
      {summary && summary.offline_devices > 0 && problemNodes.length === 0 && (
        <Notice
          tone="danger"
          mark="!"
          role="alert"
          title="Ada perangkat yang tidak terjangkau"
          description={`Periksa koneksi atau exporter pada ${summary.offline_devices} perangkat berstatus offline`}
        />
      )}

      <section
        className={cn(
          panelClasses,
          "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line",
        )}
        aria-label="Statistik singkat"
      >
        <SummaryCell
          label="Perangkat dipantau"
          value={loading ? "—" : String(summary?.total_devices ?? 0)}
          tone="neutral"
        />
        <SummaryCell
          label="Online"
          value={loading ? "—" : String(summary?.online_devices ?? 0)}
          tone="success"
        />
        <SummaryCell
          label="Offline"
          value={loading ? "—" : String(summary?.offline_devices ?? 0)}
          tone={(summary?.offline_devices ?? 0) > 0 ? "danger" : "neutral"}
        />
        <SummaryCell
          label="Alert aktif"
          value={loading ? "—" : String(summary?.firing_alerts ?? 0)}
          tone={(summary?.firing_alerts ?? 0) > 0 ? "warning" : "neutral"}
        />
      </section>

      {problemNodes.length > 0 && (
        <section
          className="mb-5 px-5 py-3.5 bg-surface border border-line rounded-card shadow-card flex flex-wrap items-center justify-between gap-4"
          aria-labelledby="priority-title"
        >
          <div className="min-w-[200px]">
            <h2 id="priority-title" className="m-0 text-[15px] font-semibold text-ink-900">
              {problemNodes.length} perangkat perlu diperiksa
            </h2>
            <p className="mt-0.5 mb-0 text-ink-500 text-[12px] leading-4">
              Prioritas pemeriksaan berdasarkan status gangguan terbaru
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {problemNodes.slice(0, 3).map((node) => (
              <Link
                href={isAdmin ? `/peta?device=${node.id}` : `/telemetri?tab=services&device=${node.id}`}
                key={node.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-inherit bg-surface-subtle border border-line rounded-lg no-underline transition-colors duration-150 hover:border-line-strong hover:bg-blue-50"
              >
                <StatusBadge status={node.status} />
                <span className="text-[13px] font-medium text-ink-900 truncate max-w-[180px]">
                  {node.name}
                </span>
              </Link>
            ))}
          </div>
          <Link className={buttonClasses({size: "sm"})} href={isAdmin ? "/peta" : "/website"}>
            <Icon name={isAdmin ? "map" : "globe"} />
            {isAdmin ? "Buka Peta Lokasi" : "Buka Website"}
          </Link>
        </section>
      )}

      <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(290px,0.85fr)] max-[1050px]:grid-cols-1 gap-5 items-start">
        <section className={panelClasses} aria-labelledby="server-health-title">
          <div className={panelHeaderClasses}>
            <div>
              <h2 id="server-health-title" className={panelTitleClasses}>
                {isAdmin ? "Kesehatan perangkat" : "Kesehatan layanan website"}
              </h2>
              <p className={panelSubtitleClasses}>Diperbarui otomatis setiap 30 detik</p>
            </div>
            <Link className={panelLinkClasses} href={isAdmin ? "/perangkat" : "/website"}>
              {isAdmin ? "Kelola perangkat" : "Lihat semua website"}
            </Link>
          </div>
          {activeDevices.length === 0 ? (
            <EmptyState
              title={isAdmin ? "Belum ada perangkat" : "Belum ada layanan website"}
              description={
                isAdmin
                  ? "Tambahkan perangkat pertama melalui menu Perangkat atau Website"
                  : "Belum ada layanan website yang terdaftar untuk dipantau"
              }
            />
          ) : (
            <div className="grid">
              {activeDevices.slice(0, 8).map((device) => {
                const metric = metrics.get(device.id);
                return (
                  <article
                    className="grid grid-cols-[minmax(180px,1.05fr)_minmax(240px,1.55fr)_110px] max-[620px]:grid-cols-[1fr_auto] gap-5 max-[620px]:gap-3 items-center px-5 py-3.5 border-b border-line last:border-b-0"
                    key={device.id}
                  >
                    <div className="min-w-0">
                      <Link
                        href={
                          isAdmin
                            ? `/perangkat?device=${device.id}`
                            : `/telemetri?tab=services&device=${device.id}`
                        }
                        className="no-underline text-inherit"
                      >
                        <strong className="block font-medium text-[14px] text-ink-900 cursor-pointer hover:text-blue-700 hover:underline truncate">
                          {isAdmin ? device.name : device.web_name || device.name}
                        </strong>
                      </Link>
                      <span className="block text-ink-500 text-[12px] leading-4 mt-0.5 truncate">
                        {isAdmin ? device.location || device.address : "Layanan Website"}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-3 max-[620px]:col-span-full max-[620px]:row-start-2">
                      <MetricBar compact label="CPU" value={metric?.cpu_percent ?? null} />
                      <MetricBar compact label="Memori" value={metric?.memory_percent ?? null} />
                      <MetricBar compact label="Disk" value={metric?.disk_percent ?? null} />
                    </div>
                    <div className="justify-self-end">
                      <StatusBadge status={metric?.status ?? "unknown"} />
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <div className="space-y-5">
          <section className={panelClasses} aria-labelledby="alerts-title">
            <div className={panelHeaderClasses}>
              <div>
                <h2 id="alerts-title" className={panelTitleClasses}>
                  Alert terbaru
                </h2>
                <p className={panelSubtitleClasses}>{alerts.length} kondisi tercatat</p>
              </div>
              <Link className={panelLinkClasses} href="/alert">
                Lihat semua
              </Link>
            </div>
            {alerts.length === 0 ? (
              <EmptyState
                title="Tidak ada alert aktif"
                description="Belum ada kondisi yang memerlukan tindak lanjut"
              />
            ) : (
              <div className="grid">
                {alerts.slice(0, 5).map((alert, index) => (
                  <AlertRow key={`${alert.name}-${alert.instance}-${index}`} alert={alert} />
                ))}
              </div>
            )}
          </section>

          <section className={panelClasses} aria-labelledby="detail-title">
            <div className={panelHeaderClasses}>
              <div>
                <h2 id="detail-title" className={panelTitleClasses}>
                  Ringkasan teknis
                </h2>
                <p className={panelSubtitleClasses}>Metrik agregat pemantauan aktif</p>
              </div>
              <Link className={panelLinkClasses} href="/telemetri">
                Buka Telemetri
              </Link>
            </div>
            <div className={panelBodyClasses}>
              <dl className={definitionListClasses}>
                <div>
                  <dt>Terakhir diperiksa</dt>
                  <dd>
                    {summary
                      ? new Intl.DateTimeFormat("id-ID", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(summary.checked_at))
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>Data masuk</dt>
                  <dd>
                    {formatBytes(
                      summary?.devices.reduce(
                        (total, item) => total + (item.receive_bytes_per_second ?? 0),
                        0,
                      ) ?? null,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Uptime pertama</dt>
                  <dd>{formatUptime(summary?.devices[0]?.uptime_seconds ?? null)}</dd>
                </div>
              </dl>
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}

const summaryDotClasses: Record<"neutral" | "success" | "danger" | "warning", string> = {
  neutral: "bg-ink-500",
  success: "bg-success",
  danger: "bg-danger",
  warning: "bg-[#c37816]",
};

function SummaryCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "neutral" | "success" | "danger" | "warning";
}) {
  return (
    <div className="px-5 py-4 max-[620px]:p-3.5 bg-surface flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2 text-ink-600 text-[13px] font-medium leading-4">
        <span className="truncate">{label}</span>
        <span
          className={cn("size-2 rounded-full shrink-0", summaryDotClasses[tone])}
          aria-hidden="true"
        />
      </div>
      <strong className="text-[26px] max-[620px]:text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink-900">
        {value}
      </strong>
    </div>
  );
}

function AlertRow({alert}: {alert: AlertItem}) {
  return (
    <article className="grid grid-cols-[8px_minmax(0,1fr)] gap-3 px-5 py-3.5 border-b border-line last:border-b-0">
      <span
        className={cn(
          "size-2 mt-1.5 rounded-full",
          alert.severity === "critical" ? "bg-danger" : "bg-[#c37816]",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <strong className="block text-[13px] font-medium text-ink-900">{alert.name}</strong>
        <p className="my-0.5 text-ink-600 text-[12px] leading-4">{alert.summary || alert.instance}</p>
        <time className="text-ink-500 text-[12px] leading-4 tabular-nums">
          {alert.active_since
            ? new Intl.DateTimeFormat("id-ID", {dateStyle: "medium", timeStyle: "short"}).format(
                new Date(alert.active_since),
              )
            : "Waktu belum tersedia"}
        </time>
      </div>
    </article>
  );
}

function internetTitle(cause: NonNullable<MonitoringSummary["internet_health"]>["cause"]) {
  if (cause === "lan_or_router") return "Gateway lokal bermasalah";
  if (cause === "wan_link") return "Link WAN MikroTik terputus";
  if (cause === "isp_upstream") return "Gangguan ISP terindikasi";
  if (cause === "dns") return "Layanan DNS bermasalah";
  if (cause === "https") return "Pemeriksaan HTTPS bermasalah";
  return "Diagnosis internet belum lengkap";
}
