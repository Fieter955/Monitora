"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AutoTriageBanner } from "@/components/alerts/auto-triage-banner";
import { PageHeader } from "@/components/app-shell";
import { kindLabels } from "@/components/device-wizard-drawer";
import { Icon } from "@/components/icons";
import { InfoTip } from "@/components/info-tip";
import { EmptyState, MetricBar, StatusBadge } from "@/components/status";
import {
  CopyFeedbackIcon,
  Notice,
  buttonClasses,
  panelClasses,
  panelHeaderClasses,
  panelLinkClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useMonitoraDataRefresh, useSimpleViewMode } from "@/lib/events";
import {
  buildWhatsAppIssueText,
  formatSystemNoticeMessage,
  summarizeDeviceCapacity,
} from "@/lib/layperson-ui";
import { getDeviceHierarchy, locationPathForId } from "@/lib/location-map";
import { formatDiagnosisLabel } from "@/lib/telemetry-ui";
import type {
  AlertItem,
  AutoTriageSnapshot,
  Device,
  DeviceMetric,
  Location,
  MonitoringSummary,
  Topology,
  User,
} from "@/lib/types";

function isServiceItem(device: Device): boolean {
  return (
    device.kind === "website" ||
    device.kind === "linux_server" ||
    device.kind === "windows_server" ||
    Boolean(device.web_name)
  );
}

function isAgentWarnWebOk(metric?: DeviceMetric): boolean {
  return metric?.diagnosis_scope === "vm_down" && metric?.web_online === true;
}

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
  const [healthFilter, setHealthFilter] = useState<"all" | "issues" | "website" | "network">("all");
  const [copiedDeviceId, setCopiedDeviceId] = useState<number | null>(null);
  const [simpleView] = useSimpleViewMode();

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
  const isTechView = isAdmin && !simpleView;
  const monitorableDevices = useMemo(
    () =>
      devices.filter(
        (device) =>
          device.is_active &&
          !device.archived_at &&
          device.prometheus_job !== "none" &&
          device.prometheus_target !== "not-monitored" &&
          (isTechView || isServiceItem(device)),
      ),
    [devices, isTechView],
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

  const hasIssueForDevice = useCallback(
    (deviceId: number) => {
      const m = metrics.get(deviceId);
      if (!m) return false;
      if (isAgentWarnWebOk(m)) return true;
      if (m.status === "offline") return true;
      if (
        (m.cpu_percent != null && m.cpu_percent >= 75) ||
        (m.memory_percent != null && m.memory_percent >= 75) ||
        (m.disk_percent != null && m.disk_percent >= 75)
      ) {
        return true;
      }
      return false;
    },
    [metrics],
  );

  const displayStats = useMemo(() => {
    if (isTechView || !isAdmin) {
      return {
        total: summary?.total_devices ?? 0,
        online: summary?.online_devices ?? 0,
        offline: summary?.offline_devices ?? 0,
        alerts: summary?.firing_alerts ?? 0,
      };
    }
    const serviceIds = new Set(monitorableDevices.map((d) => d.id));
    let online = 0;
    let offline = 0;
    for (const d of monitorableDevices) {
      const m = metrics.get(d.id);
      if (!m) continue;
      if (m.status === "offline" && !isAgentWarnWebOk(m)) offline += 1;
      else if (m.status === "online" || isAgentWarnWebOk(m)) online += 1;
    }
    const serviceAlerts = alerts.filter(
      (a) =>
        (a.device_id != null && serviceIds.has(a.device_id)) ||
        a.alert_code === "GangguanISP" ||
        a.alert_code === "GangguanDNS",
    ).length;
    return {
      total: monitorableDevices.length,
      online,
      offline,
      alerts: serviceAlerts,
    };
  }, [alerts, isAdmin, isTechView, metrics, monitorableDevices, summary]);

  async function handleCopyDeviceWa(device: Device, metric?: DeviceMetric) {
    const issueTitle = isAgentWarnWebOk(metric)
      ? "Pantauan Mesin Virtual (VM) Terputus (Web Aktif)"
      : metric?.status === "offline"
        ? "Layanan Website Tidak Bisa Diakses"
        : "Beban Kapasitas Layanan Mulai Padat";
    const severity =
      metric?.status === "offline" && !isAgentWarnWebOk(metric) ? "critical" : "warning";
    const detail = isAgentWarnWebOk(metric)
      ? "Halaman website masih bisa dibuka normal, namun pantauan Mesin Virtual (VM) perlu diperiksa."
      : metric?.status === "offline"
        ? "Halaman website atau Mesin Virtual (VM) terdeteksi tidak merespons."
        : "Pemakaian prosesor, memori (RAM), atau penyimpanan mulai padat (≥75%).";
    const text = buildWhatsAppIssueText({
      serviceName: device.web_name || device.name,
      issueTitle,
      severity,
      detail,
      webUrl: device.web_url,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDeviceId(device.id);
      window.setTimeout(
        () => setCopiedDeviceId((prev) => (prev === device.id ? null : prev)),
        1800,
      );
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  }

  const sortedMonitorableDevices = useMemo(() => {
    const rank = (device: Device): number => {
      const m = metrics.get(device.id);
      if (!m) return 4;
      if (isAgentWarnWebOk(m)) return 1;
      if (m.status === "offline") return 0;
      if (
        (m.cpu_percent != null && m.cpu_percent >= 75) ||
        (m.memory_percent != null && m.memory_percent >= 75) ||
        (m.disk_percent != null && m.disk_percent >= 75)
      ) {
        return 1;
      }
      if (m.in_maintenance) return 2;
      if (m.status === "online") return 3;
      return 4;
    };
    return [...monitorableDevices].sort((a, b) => {
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return (a.web_name || a.name).localeCompare(b.web_name || b.name, "id-ID");
    });
  }, [metrics, monitorableDevices]);

  const filterCounts = useMemo(() => {
    let issues = 0;
    let website = 0;
    let network = 0;
    for (const d of sortedMonitorableDevices) {
      if (hasIssueForDevice(d.id)) issues += 1;
      if (d.kind === "website" || Boolean(d.web_name)) website += 1;
      else network += 1;
    }
    return {all: sortedMonitorableDevices.length, issues, website, network};
  }, [hasIssueForDevice, sortedMonitorableDevices]);

  const visibleMonitorableDevices = useMemo(() => {
    if (!isTechView || healthFilter === "all") return sortedMonitorableDevices;
    if (healthFilter === "issues") {
      return sortedMonitorableDevices.filter((d) => hasIssueForDevice(d.id));
    }
    if (healthFilter === "website") {
      return sortedMonitorableDevices.filter((d) => d.kind === "website" || Boolean(d.web_name));
    }
    return sortedMonitorableDevices.filter((d) => d.kind !== "website" && !d.web_name);
  }, [hasIssueForDevice, healthFilter, isTechView, sortedMonitorableDevices]);

  const showAdminHealthTabs = isTechView && filterCounts.website > 0 && filterCounts.network > 0;

  return (
    <>
      <PageHeader
        eyebrow="Operasional hari ini"
        title={isTechView ? "Ringkasan Infrastruktur" : "Ringkasan Layanan"}
        description={
          isTechView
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

      {!loading &&
        summary?.available &&
        displayStats.offline === 0 &&
        displayStats.alerts === 0 &&
        (!summary.internet_health || summary.internet_health.status === "healthy") && (
          <div
            role="status"
            className="mb-5 px-4 py-3 rounded-card border border-success/25 bg-success-bg/65 flex items-center gap-2.5 text-[13.5px] text-ink-900"
          >
            <span className="size-2.5 rounded-full bg-success shrink-0" aria-hidden="true" />
            <span>
              {isTechView
                ? summary.internet_health?.status === "healthy"
                  ? `Internet kantor lancar & semua layanan normal — seluruh ${displayStats.total} perangkat & website yang dipantau aktif tanpa gangguan.`
                  : `Semua layanan berjalan normal — seluruh ${displayStats.total} perangkat & website yang dipantau aktif tanpa gangguan.`
                : summary.internet_health?.status === "healthy"
                  ? `Internet kantor lancar & semua layanan normal — seluruh ${displayStats.total} layanan website yang dipantau aktif tanpa gangguan.`
                  : `Semua layanan berjalan normal — seluruh ${displayStats.total} layanan website yang dipantau aktif tanpa gangguan.`}
            </span>
          </div>
        )}
      {!loading &&
        summary?.available &&
        summary.internet_health?.status === "healthy" &&
        (displayStats.offline > 0 || displayStats.alerts > 0) && (
          <div
            role="status"
            className="mb-4 px-4 py-2.5 rounded-card border border-success/25 bg-success-bg/50 flex items-center gap-2 text-[13px] text-ink-800"
          >
            <span className="size-2 rounded-full bg-success shrink-0" aria-hidden="true" />
            <span>
              <strong>Internet kantor (ISP) lancar</strong> — kendala di bawah ini berasal dari{" "}
              {isTechView ? "perangkat atau layanan tertentu" : "layanan website tertentu"}, bukan jalur
              internet utama.
            </span>
          </div>
        )}
      {!loading &&
        summary?.available &&
        displayStats.alerts > 0 &&
        displayStats.offline === 0 &&
        (!isTechView || !triage || triage.incidents.length === 0) && (
          <Notice
            tone="warning"
            mark="!"
            role="status"
            title={`${displayStats.alerts} peringatan layanan aktif`}
            description="Beberapa layanan mulai padat atau melewati batas aman. Buka menu Gangguan & Peringatan untuk melihat langkah penanganannya."
          />
        )}
      {summary && !summary.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Data monitoring belum tersedia"
          description={formatSystemNoticeMessage(summary.message, isTechView)}
        />
      )}
      {summary?.internet_health && summary.internet_health.status !== "healthy" && (
        <Notice
          tone={summary.internet_health.status === "critical" ? "danger" : "warning"}
          mark="!"
          role="alert"
          title={internetTitle(summary.internet_health.cause)}
          description={
            isTechView
              ? `${summary.internet_health.summary} Pemantauan perangkat lokal & Mesin Virtual (VM) di dalam kantor tetap berjalan.`
              : summary.internet_health.summary
          }
        />
      )}
      {summary && displayStats.offline > 0 && (!isTechView || problemNodes.length === 0) && (
        <Notice
          tone="danger"
          mark="!"
          role="alert"
          title={
            isTechView
              ? "Ada perangkat atau website yang tidak terjangkau"
              : "Ada layanan website yang tidak bisa diakses"
          }
          description={
            isTechView
              ? `Periksa koneksi atau layanan pada ${displayStats.offline} perangkat & website berstatus offline`
              : `Sebanyak ${displayStats.offline} layanan website saat ini tidak bisa dibuka. Teruskan ke Tim IT melalui tombol Salin ke WA.`
          }
        />
      )}

      {isTechView && triage && triage.incidents.length > 0 && (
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
          label={isTechView ? "Perangkat & Website dipantau" : "Layanan Website Dipantau"}
          hint={!isTechView ? "Total aplikasi web aktif" : undefined}
          value={loading ? "—" : String(displayStats.total)}
          tone="neutral"
          href={isTechView ? "/perangkat" : "/website"}
        />
        <SummaryCell
          label={isTechView ? "Online" : "Normal & Aktif"}
          hint={!isTechView ? "Dapat dibuka lancar" : undefined}
          value={loading ? "—" : String(displayStats.online)}
          tone="success"
          href={isTechView ? "/perangkat?status=online" : "/website"}
        />
        <SummaryCell
          label={isTechView ? "Offline" : "Tidak Bisa Diakses"}
          hint={!isTechView ? "Website berhenti / mati" : undefined}
          value={loading ? "—" : String(displayStats.offline)}
          tone={displayStats.offline > 0 ? "danger" : "neutral"}
          href={isTechView ? "/perangkat?status=offline" : "/website"}
        />
        <SummaryCell
          label={isTechView ? "Gangguan aktif" : "Perlu Perhatian"}
          hint={!isTechView ? "Peringatan dini (masih aktif)" : undefined}
          value={loading ? "—" : String(displayStats.alerts)}
          tone={displayStats.alerts > 0 ? "warning" : "neutral"}
          href="/alert"
        />
      </section>

      <section className={panelClasses} aria-labelledby="server-health-title">
        <div className={cn(panelHeaderClasses, "flex-wrap")}>
          <div>
            <h2 id="server-health-title" className={panelTitleClasses}>
              {isTechView ? "Kesehatan Perangkat Jaringan & Website" : "Kesehatan layanan website"}
            </h2>
            <p className={cn(panelSubtitleClasses, "inline-flex items-center gap-1.5 flex-wrap")}>
              <span>Diperbarui otomatis setiap 30 detik · diurutkan dari yang perlu perhatian</span>
              <InfoTip
                label="cara membaca warna dan Mesin Virtual (VM)"
                align="left"
                content="Hijau (<75%) = Normal, Kuning (75–89%) = Mulai Padat / Perlu Perhatian, Merah (≥90% atau Offline) = Perlu Penanganan. Mesin Virtual (VM) adalah mesin komputer virtual di dalam Server Fisik tempat aplikasi website berjalan."
              />
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {showAdminHealthTabs && (
              <div
                className={segmentedTrackClasses}
                role="tablist"
                aria-label="Filter daftar kesehatan"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={healthFilter === "all"}
                  className={segmentedItemClasses(healthFilter === "all")}
                  onClick={() => setHealthFilter("all")}
                >
                  Semua ({filterCounts.all})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={healthFilter === "issues"}
                  className={segmentedItemClasses(healthFilter === "issues")}
                  onClick={() => setHealthFilter("issues")}
                >
                  Perlu Perhatian ({filterCounts.issues})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={healthFilter === "website"}
                  className={segmentedItemClasses(healthFilter === "website")}
                  onClick={() => setHealthFilter("website")}
                >
                  Website ({filterCounts.website})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={healthFilter === "network"}
                  className={segmentedItemClasses(healthFilter === "network")}
                  onClick={() => setHealthFilter("network")}
                >
                  Perangkat &amp; Server ({filterCounts.network})
                </button>
              </div>
            )}
            <Link className={panelLinkClasses} href={isTechView ? "/perangkat" : "/website"}>
              {isTechView ? "Kelola perangkat" : "Lihat semua website"}
            </Link>
          </div>
        </div>
        {monitorableDevices.length === 0 ? (
          <EmptyState
            title={isTechView ? "Belum ada perangkat atau website" : "Belum ada layanan website"}
            description={
              isTechView
                ? "Tambahkan perangkat atau website pertama yang bisa dimonitoring melalui menu Inventaris Perangkat atau Website"
                : "Belum ada layanan website yang terdaftar untuk dipantau"
            }
          />
        ) : visibleMonitorableDevices.length === 0 ? (
          <EmptyState
            title={
              healthFilter === "issues"
                ? "Tidak ada perangkat yang perlu perhatian"
                : "Tidak ada item pada filter ini"
            }
            description={
              healthFilter === "issues"
                ? "Semua perangkat dan layanan yang dipantau sedang dalam kondisi normal"
                : "Pilih filter Semua untuk melihat seluruh perangkat dan website"
            }
          />
        ) : (
          <div className="grid">
            {visibleMonitorableDevices.map((device) => {
              const metric = metrics.get(device.id);
              const isWebService = device.kind === "website" || Boolean(device.web_name);
              const isDuplicateType =
                !isWebService && (typeCounts.get(deviceTypeKey(device)) ?? 0) > 1;
              const mapLocation = formatMapLocation(device, locations);
              const typeLabel = [kindLabels[device.kind], device.model_name?.trim()]
                .filter(Boolean)
                .join(" · ");
              const hasResourceMetrics =
                metric?.cpu_percent != null ||
                metric?.memory_percent != null ||
                metric?.disk_percent != null;
              const isPingOnlyDevice =
                device.kind !== "website" &&
                !hasResourceMetrics &&
                (device.prometheus_job === "icmp" ||
                  ["access_point", "switch", "hub", "cctv", "other"].includes(device.kind));
              const openUrl = (device.web_url || "").trim();
              const canOpenUrl = /^https?:\/\//i.test(openUrl);
              const agentWarn = isAgentWarnWebOk(metric);
              const rowHasIssue = hasIssueForDevice(device.id);
              const capacity = !isTechView
                ? summarizeDeviceCapacity(
                    metric?.cpu_percent,
                    metric?.memory_percent,
                    metric?.disk_percent,
                  )
                : null;
              const customDiagnosisLabel =
                metric?.diagnosis_scope &&
                [
                  "web_down_vm_ok",
                  "both_down",
                  "vm_down",
                  "external_down",
                  "vm_resource",
                  "web_slow",
                  "ssl_expiring",
                ].includes(metric.diagnosis_scope)
                  ? formatDiagnosisLabel(metric.diagnosis_label)
                  : undefined;
              const badgeLabel = metric?.in_maintenance
                ? "Pemeliharaan"
                : customDiagnosisLabel ??
                  (!isTechView
                    ? metric?.status === "online"
                      ? "Normal"
                      : metric?.status === "offline"
                        ? "Gangguan"
                        : undefined
                    : undefined);
              return (
                <article
                  className="grid grid-cols-[minmax(180px,1.05fr)_minmax(240px,1.55fr)_auto] max-[620px]:grid-cols-[1fr_auto] gap-5 max-[620px]:gap-3 items-center px-5 max-[620px]:px-4 py-3.5 border-b border-line last:border-b-0 transition-colors duration-150 hover:bg-[#f8fafc]"
                  key={device.id}
                >
                  <div className="min-w-0">
                    <Link
                      href={
                        isWebService || !isTechView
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
                      <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="text-ink-500 text-[12px] leading-4 truncate">
                          {isTechView ? `Layanan Website · ${device.address}` : "Layanan Website"}
                        </span>
                        {canOpenUrl && (
                          <a
                            href={openUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-blue-700 no-underline hover:underline"
                          >
                            Buka ↗
                          </a>
                        )}
                      </div>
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
                  {!isTechView ? (
                    hasResourceMetrics && capacity ? (
                      capacity.level === "warning" || capacity.level === "danger" ? (
                        <div className="grid grid-cols-3 max-[360px]:grid-cols-1 gap-3 max-[620px]:gap-2 max-[620px]:col-span-full max-[620px]:row-start-2">
                          <MetricBar compact label="Prosesor" value={metric?.cpu_percent ?? null} />
                          <MetricBar compact label="Memori (RAM)" value={metric?.memory_percent ?? null} />
                          <MetricBar compact label="Penyimpanan" value={metric?.disk_percent ?? null} />
                        </div>
                      ) : (
                        <div className="max-[620px]:col-span-full max-[620px]:row-start-2 flex items-center">
                          <span
                            title={capacity.detail}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-success-bg/60 border border-success/25 text-[12px] font-medium text-success"
                          >
                            <span className="size-1.5 rounded-full bg-success shrink-0" aria-hidden="true" />
                            {capacity.label}
                          </span>
                        </div>
                      )
                    ) : agentWarn ? (
                      <div className="max-[620px]:col-span-full max-[620px]:row-start-2 flex items-center">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-warning-bg/70 border border-warning/30 text-[12px] text-warning font-medium">
                          Website tetap dapat dibuka · pantauan Mesin Virtual (VM) perlu dicek Tim IT
                        </span>
                      </div>
                    ) : (
                      <div className="max-[620px]:col-span-full max-[620px]:row-start-2 flex items-center">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-subtle border border-line text-[12px] text-ink-600">
                          Dipantau melalui keterbukaan alamat web &amp; keamanan HTTPS
                        </span>
                      </div>
                    )
                  ) : device.kind === "website" ? (
                    <div className="max-[620px]:col-span-full max-[620px]:row-start-2 flex items-center">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-subtle border border-line text-[12px] text-ink-600">
                        Website Eksternal · Dipantau melalui akses alamat web &amp; keamanan HTTPS
                      </span>
                    </div>
                  ) : isPingOnlyDevice ? (
                    <div className="max-[620px]:col-span-full max-[620px]:row-start-2 flex items-center">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-subtle border border-line text-[12px] text-ink-600">
                        {device.kind === "cctv"
                          ? "Kamera CCTV · Dipantau status koneksi & aliran video"
                          : "Dipantau status koneksi aktif (Online / Offline)"}
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 max-[360px]:grid-cols-1 gap-3 max-[620px]:gap-2 max-[620px]:col-span-full max-[620px]:row-start-2">
                      <MetricBar compact label="CPU" value={metric?.cpu_percent ?? null} />
                      <MetricBar compact label="Memori (RAM)" value={metric?.memory_percent ?? null} />
                      <MetricBar compact label="Penyimpanan" value={metric?.disk_percent ?? null} />
                    </div>
                  )}
                  <div className="justify-self-end flex flex-col items-end gap-1.5 text-right">
                    <StatusBadge
                      status={
                        metric?.in_maintenance || agentWarn
                          ? "warning"
                          : metric?.status ?? "unknown"
                      }
                      label={badgeLabel}
                    />
                    {!isTechView && rowHasIssue && (
                      <button
                        type="button"
                        className={buttonClasses({size: "sm"}, "h-7 px-2 text-[11.5px]")}
                        title="Salin ringkasan gangguan untuk diteruskan ke WhatsApp Tim IT"
                        onClick={() => void handleCopyDeviceWa(device, metric)}
                      >
                        <CopyFeedbackIcon
                          copied={copiedDeviceId === device.id}
                          className="w-3 h-3"
                        />
                        {copiedDeviceId === device.id ? "Tersalin" : "Salin ke WA Tim IT"}
                      </button>
                    )}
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
  hint,
  value,
  tone,
  href,
}: {
  label: string;
  hint?: string;
  value: string;
  tone: "neutral" | "success" | "danger" | "warning";
  href?: string;
}) {
  const content = (
    <>
      <div className="flex items-start justify-between gap-2 text-ink-600 text-[13px] font-medium leading-4">
        <span className="leading-4">
          {label}
          {hint && (
            <small className="block mt-0.5 text-[11.5px] font-normal text-ink-500 leading-3.5">
              {hint}
            </small>
          )}
        </span>
        <span
          className={cn("mt-0.5 size-2 rounded-full shrink-0", summaryDotClasses[tone])}
          aria-hidden="true"
        />
      </div>
      <div className="flex items-end justify-between gap-2">
        <strong className="text-[26px] max-[620px]:text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink-900">
          {value}
        </strong>
        {href && (
          <span
            aria-hidden="true"
            className="text-[12px] text-ink-400 transition-transform duration-150 group-hover:text-blue-700 group-hover:translate-x-0.5"
          >
            →
          </span>
        )}
      </div>
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="group px-5 py-4 max-[620px]:p-3.5 bg-surface flex flex-col justify-between gap-2 no-underline text-inherit t-press hover:bg-surface-subtle"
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
  if (cause === "lan_or_router") return "Router jaringan kantor bermasalah";
  if (cause === "wan_link") return "Jalur kabel internet utama terputus";
  if (cause === "isp_upstream") return "Gangguan dari penyedia internet (ISP)";
  if (cause === "dns") return "Gangguan pembacaan alamat internet (DNS)";
  if (cause === "https") return "Koneksi internet keluar terhambat (HTTPS)";
  return "Kondisi internet sedang diperiksa";
}
