"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AutoTriageBanner } from "@/components/alerts/auto-triage-banner";
import { PageHeader } from "@/components/app-shell";
import { kindLabels } from "@/components/device-wizard-drawer";
import { Icon } from "@/components/icons";
import { EmptyState, MetricBar, StatusBadge } from "@/components/status";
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
import { api, formatBytes, formatUptime } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useMonitoraDataRefresh } from "@/lib/events";
import { getDeviceHierarchy, locationPathForId } from "@/lib/location-map";
import type {
  AlertItem,
  AutoTriageSnapshot,
  Device,
  Location,
  MonitoringSummary,
  Topology,
  User,
} from "@/lib/types";

export default function DashboardPage() {
  const [user, setUser] = useState<User | null>(null);
  const [summary, setSummary] = useState<MonitoringSummary | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [triage, setTriage] = useState<AutoTriageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const [meData, summaryData, deviceData, locationData, alertData, topologyData] =
        await Promise.all([
          api<User>("/auth/me"),
          api<MonitoringSummary>("/monitoring/summary"),
          api<Device[]>("/devices"),
          api<Location[]>("/locations"),
          api<AlertItem[]>("/monitoring/alerts"),
          api<Topology>("/topology"),
        ]);
      setUser(meData);
      setSummary(summaryData);
      setDevices(deviceData);
      setLocations(locationData);
      setAlerts(alertData);
      setTopology(topologyData);
      if (meData.role === "admin" && (summaryData.firing_alerts > 0 || alertData.length > 0)) {
        const triageData = await api<AutoTriageSnapshot>("/ai/triage/active").catch(() => null);
        setTriage(triageData);
      } else {
        setTriage(null);
      }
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

  useMonitoraDataRefresh(() => {
    void loadData(true);
  });

  const metrics = useMemo(
    () => new Map(summary?.devices.map((item) => [item.device_id, item])),
    [summary],
  );
  const isAdmin = user?.role === "admin";
  const monitorableDevices = useMemo(
    () =>
      devices.filter(
        (device) =>
          device.is_active &&
          !device.archived_at &&
          device.prometheus_job !== "none" &&
          device.prometheus_target !== "not-monitored",
      ),
    [devices],
  );
  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const device of monitorableDevices) {
      if (device.kind === "website" || Boolean(device.web_name)) continue;
      const key = deviceTypeKey(device);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [monitorableDevices]);
  const problemNodes =
    topology?.nodes.filter((node) => node.status === "critical" || node.status === "warning") ??
    [];

  return (
    <>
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
            className={buttonClasses({ size: "sm" })}
            onClick={() => void loadData(true)}
            disabled={refreshing}
          >
            <Icon name="refresh" className={refreshing ? "animate-spin" : undefined} />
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
          title="Ada perangkat atau website yang tidak terjangkau"
          description={`Periksa koneksi atau layanan pada ${summary.offline_devices} perangkat & website berstatus offline`}
        />
      )}

      {isAdmin && triage && triage.incidents.length > 0 && (
        <AutoTriageBanner snapshot={triage} compact />
      )}

      <section
        className={cn(
          panelClasses,
          "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line",
        )}
        aria-label="Statistik singkat"
      >
        <SummaryCell
          label="Perangkat & Website dipantau"
          value={loading ? "—" : String(summary?.total_devices ?? 0)}
          tone="neutral"
          href={isAdmin ? "/perangkat" : "/website"}
        />
        <SummaryCell
          label="Online"
          value={loading ? "—" : String(summary?.online_devices ?? 0)}
          tone="success"
          href={isAdmin ? "/perangkat?status=online" : "/website"}
        />
        <SummaryCell
          label="Offline"
          value={loading ? "—" : String(summary?.offline_devices ?? 0)}
          tone={(summary?.offline_devices ?? 0) > 0 ? "danger" : "neutral"}
          href={isAdmin ? "/perangkat?status=offline" : "/website"}
        />
        <SummaryCell
          label="Alert aktif"
          value={loading ? "—" : String(summary?.firing_alerts ?? 0)}
          tone={(summary?.firing_alerts ?? 0) > 0 ? "warning" : "neutral"}
          href="/alert"
        />
      </section>

      <section className={panelClasses} aria-labelledby="server-health-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="server-health-title" className={panelTitleClasses}>
              {isAdmin ? "Kesehatan Perangkat Jaringan & Website" : "Kesehatan layanan website"}
            </h2>
            <p className={panelSubtitleClasses}>Diperbarui otomatis setiap 30 detik</p>
          </div>
          <Link className={panelLinkClasses} href={isAdmin ? "/perangkat" : "/website"}>
            {isAdmin ? "Kelola perangkat" : "Lihat semua website"}
          </Link>
        </div>
        {monitorableDevices.length === 0 ? (
          <EmptyState
            title={isAdmin ? "Belum ada perangkat atau website" : "Belum ada layanan website"}
            description={
              isAdmin
                ? "Tambahkan perangkat atau website pertama yang bisa dimonitoring melalui menu Perangkat atau Website"
                : "Belum ada layanan website yang terdaftar untuk dipantau"
            }
          />
        ) : (
          <div className="grid">
            {monitorableDevices.map((device) => {
              const metric = metrics.get(device.id);
              const isWebService = device.kind === "website" || Boolean(device.web_name);
              const isDuplicateType =
                !isWebService && (typeCounts.get(deviceTypeKey(device)) ?? 0) > 1;
              const mapLocation = formatMapLocation(device, locations);
              const typeLabel = [kindLabels[device.kind], device.model_name?.trim()]
                .filter(Boolean)
                .join(" · ");
              return (
                <article
                  className="grid grid-cols-[minmax(180px,1.05fr)_minmax(240px,1.55fr)_110px] max-[620px]:grid-cols-[1fr_auto] gap-5 max-[620px]:gap-3 items-center px-5 max-[620px]:px-4 py-3.5 border-b border-line last:border-b-0 transition-colors duration-150 hover:bg-[#f8fafc]"
                  key={device.id}
                >
                  <div className="min-w-0">
                    <Link
                      href={
                        isWebService || !isAdmin
                          ? `/website?device=${device.id}`
                          : `/perangkat?device=${device.id}`
                      }
                      className="no-underline text-inherit"
                    >
                      <strong className="block font-medium text-[14px] text-ink-900 cursor-pointer hover:text-blue-700 hover:underline truncate">
                        {device.web_name || device.name}
                      </strong>
                    </Link>
                    {isWebService ? (
                      <span className="block text-ink-500 text-[12px] leading-4 mt-0.5 truncate">
                        {isAdmin ? `Layanan Website · ${device.address}` : "Layanan Website"}
                      </span>
                    ) : isDuplicateType ? (
                      <div className="mt-0.5 space-y-0.5">
                        <span className="block text-ink-500 text-[12px] leading-4 truncate">
                          {typeLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-surface-subtle px-1.5 py-0.5 text-[11.5px] font-medium text-ink-700 border border-line max-w-full truncate">
                          Lokasi peta: {mapLocation || device.location || "Belum ditempatkan di peta (Stok)"}
                        </span>
                      </div>
                    ) : (
                      <span className="block text-ink-500 text-[12px] leading-4 mt-0.5 truncate">
                        {mapLocation || device.location || device.address}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 max-[360px]:grid-cols-1 gap-3 max-[620px]:gap-2 max-[620px]:col-span-full max-[620px]:row-start-2">
                    <MetricBar compact label="CPU" value={metric?.cpu_percent ?? null} />
                    <MetricBar compact label="Memori" value={metric?.memory_percent ?? null} />
                    <MetricBar compact label="Disk" value={metric?.disk_percent ?? null} />
                  </div>
                  <div className="justify-self-end text-right">
                    <StatusBadge
                      status={metric?.in_maintenance ? "warning" : metric?.status ?? "unknown"}
                      label={
                        metric?.in_maintenance
                          ? "Pemeliharaan"
                          : metric?.diagnosis_scope === "web_down_vm_ok" ||
                              metric?.diagnosis_scope === "both_down" ||
                              metric?.diagnosis_scope === "vm_down" ||
                              metric?.diagnosis_scope === "external_down"
                            ? metric.diagnosis_label || undefined
                            : undefined
                      }
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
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
  href,
}: {
  label: string;
  value: string;
  tone: "neutral" | "success" | "danger" | "warning";
  href?: string;
}) {
  const content = (
    <>
      <div className="flex items-center justify-between gap-2 text-ink-600 text-[13px] font-medium leading-4">
        <span className="leading-4">{label}</span>
        <span
          className={cn("size-2 rounded-full shrink-0", summaryDotClasses[tone])}
          aria-hidden="true"
        />
      </div>
      <strong className="text-[26px] max-[620px]:text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink-900">
        {value}
      </strong>
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="px-5 py-4 max-[620px]:p-3.5 bg-surface flex flex-col justify-between gap-2 no-underline text-inherit t-press hover:bg-surface-subtle"
      >
        {content}
      </Link>
    );
  }

  return (
    <div className="px-5 py-4 max-[620px]:p-3.5 bg-surface flex flex-col justify-between gap-2">
      {content}
    </div>
  );
}

function deviceTypeKey(device: Device): string {
  const cleanModel = (device.model_name ?? "").trim().toLowerCase();
  return cleanModel ? `${device.kind}::${cleanModel}` : device.kind;
}

function formatMapLocation(device: Device, locations: Location[]): string {
  if (device.room_id == null) return "";
  const hierarchy = getDeviceHierarchy(device.room_id, locations);
  const parts = [hierarchy.building?.name, hierarchy.floor?.name, hierarchy.room?.name].filter(
    Boolean,
  );
  if (parts.length > 0) return parts.join(" · ");
  return locationPathForId(device.room_id, locations).join(" · ");
}

function internetTitle(cause: NonNullable<MonitoringSummary["internet_health"]>["cause"]) {
  if (cause === "lan_or_router") return "Gateway lokal bermasalah";
  if (cause === "wan_link") return "Link WAN MikroTik terputus";
  if (cause === "isp_upstream") return "Gangguan ISP terindikasi";
  if (cause === "dns") return "Layanan DNS bermasalah";
  if (cause === "https") return "Pemeriksaan HTTPS bermasalah";
  return "Diagnosis internet belum lengkap";
}
