"use client";

import Link from "next/link";
import {useRouter, useSearchParams} from "next/navigation";
import {Suspense, useCallback, useEffect, useMemo, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {MaintenanceModal} from "@/components/maintenance-modal";
import {EmptyState, MetricBar} from "@/components/status";
import {ServiceDetailView} from "@/components/telemetry/service-detail-view";
import {
  Notice,
  SectionDividerHeader,
  buttonClasses,
  iconButtonClasses,
  inputClasses,
  panelClasses,
  tabBarClasses,
  tabItemClasses,
} from "@/components/ui";
import {WebServiceDrawer} from "@/components/web-service-drawer";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {useMonitoraDataRefresh} from "@/lib/events";
import {groupByPhysicalHost} from "@/lib/hypervisor-groups";
import {LOAD_BADGE_MAP, formatGb, formatRemainingMaintenance} from "@/lib/telemetry-ui";
import type {
  Device,
  HypervisorFilter,
  TelemetryServiceCard,
  User,
} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";

function isServiceDevice(device: Device): boolean {
  return ["linux_server", "windows_server", "website"].includes(device.kind);
}

type WebsiteTab = "active" | "archived";

function WebsitePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [devices, setDevices] = useState<Device[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<WebsiteTab>("active");
  const [hostFilter, setHostFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Device | null | undefined>(undefined);
  const [maintenanceTarget, setMaintenanceTarget] = useState<Device | null>(null);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const rawDeviceParam = searchParams.get("device");
  const initialDeviceParam =
    rawDeviceParam && /^\d+$/.test(rawDeviceParam) ? Number(rawDeviceParam) : null;
  const [selectedChartDeviceId, setSelectedChartDeviceId] = useState<number | null>(
    initialDeviceParam,
  );

  function closeChartDetail() {
    setSelectedChartDeviceId(null);
    if (searchParams.get("device")) {
      router.replace("/website", {scroll: false});
    }
  }

  const loadMetadata = useCallback(async () => {
    const currentUser = await api<User>("/auth/me");
    setUser(currentUser);
    const deviceData = await api<Device[]>(
      currentUser.role === "admin" ? "/devices?include_archived=true" : "/devices",
    );
    setDevices(deviceData);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMetadata(), 0);
    return () => window.clearTimeout(timer);
  }, [loadMetadata]);

  useMonitoraDataRefresh(() => {
    void loadMetadata();
  });

  const isAdmin = user?.role === "admin";
  const activeDevices = useMemo(() => devices.filter((d) => !d.archived_at), [devices]);
  const archivedWebDevices = useMemo(
    () => devices.filter((d) => Boolean(d.archived_at) && isServiceDevice(d)),
    [devices],
  );
  const physicalHosts = useMemo(
    () => activeDevices.filter((d) => d.kind === "hypervisor"),
    [activeDevices],
  );

  const selectedParentDeviceId = hostFilter.startsWith("host:")
    ? Number(hostFilter.slice(5))
    : null;
  const hypervisor: HypervisorFilter =
    selectedParentDeviceId == null &&
    (hostFilter === "esxi" || hostFilter === "proxmox" || hostFilter === "other")
      ? hostFilter
      : "all";

  const endpoint = useMemo(() => {
    if (!user) return null;
    const params = new URLSearchParams({category: "services", range_key: "1h"});
    if (isAdmin && selectedParentDeviceId != null) {
      params.set("parent_device_id", String(selectedParentDeviceId));
    } else if (isAdmin && hypervisor !== "all") {
      params.set("hypervisor", hypervisor);
    }
    return `/monitoring/telemetry?${params.toString()}`;
  }, [hypervisor, isAdmin, selectedParentDeviceId, user]);

  const {data, loading, refreshing, error, refreshNow} = useLiveTelemetry({
    endpoint,
    rangeKey: "1h",
    liveEnabled: true,
    enabled: Boolean(endpoint),
  });

  const deviceById = useMemo(
    () => new Map<number, Device>(devices.map((item) => [item.id, item])),
    [devices],
  );

  const mergedCards = useMemo(() => {
    const baseCards = data?.services ?? [];
    const seenIds = new Set(baseCards.map((c) => c.device_id));
    const fallbackCards: TelemetryServiceCard[] = [];

    for (const dev of activeDevices) {
      if (!isServiceDevice(dev) || seenIds.has(dev.id)) continue;
      if (isAdmin && selectedParentDeviceId != null) {
        if (dev.parent_device_id !== selectedParentDeviceId) continue;
      } else if (isAdmin && hypervisor !== "all") {
        if (hypervisor === "other" && (dev.hypervisor_host || dev.parent_device_id != null)) continue;
        if (hypervisor !== "other" && dev.hypervisor_host !== hypervisor) continue;
      }
      const inMaint = Boolean(formatRemainingMaintenance(dev.maintenance_until));
      fallbackCards.push({
        device_id: dev.id,
        service_name: dev.web_name || dev.name,
        load_level: inMaint ? "maintenance" : "unknown",
        status_summary: inMaint
          ? dev.maintenance_reason || "Sedang dalam jendela pemeliharaan terjadwal"
          : dev.is_active
            ? "Menunggu data metrik"
            : "Pemantauan dijeda",
        cpu_percent: null,
        memory_percent: null,
        storage_used_percent: null,
        storage_used_gb: null,
        storage_total_gb: null,
        vm_online: null,
        web_online: null,
        web_http_status: null,
        web_latency_ms: null,
        ssl_expiry_days: null,
        diagnosis_scope: inMaint ? "maintenance" : "unknown",
        diagnosis_label: inMaint ? "Pemeliharaan" : "Menunggu Data",
        maintenance_until: inMaint ? dev.maintenance_until : null,
        maintenance_reason: inMaint ? dev.maintenance_reason : "",
        vm_name: isAdmin ? dev.name : null,
        os_kind: isAdmin ? (dev.kind as TelemetryServiceCard["os_kind"]) : null,
        hypervisor_host: isAdmin ? dev.hypervisor_host : null,
        parent_device_id: isAdmin ? dev.parent_device_id : null,
        address: isAdmin ? dev.address : null,
        web_url: isAdmin ? dev.web_url : null,
        partitions: [],
      });
    }

    const combined = [...baseCards, ...fallbackCards];
    const query = search.trim().toLowerCase();
    if (!query) return combined;
    return combined.filter((card) => {
      if (card.service_name.toLowerCase().includes(query)) return true;
      if (isAdmin && card.address?.toLowerCase().includes(query)) return true;
      if (isAdmin && card.web_url?.toLowerCase().includes(query)) return true;
      if (isAdmin && card.vm_name?.toLowerCase().includes(query)) return true;
      return false;
    });
  }, [activeDevices, data?.services, hypervisor, isAdmin, search, selectedParentDeviceId]);

  const shouldGroupByHost = isAdmin && hostFilter === "all";

  const groupedCards = useMemo(() => {
    if (!shouldGroupByHost) return [];
    return groupByPhysicalHost(
      mergedCards,
      physicalHosts,
      (card) => (card.os_kind === "website" ? null : card.parent_device_id),
      (card) => (card.os_kind === "website" ? "" : card.hypervisor_host),
    );
  }, [mergedCards, physicalHosts, shouldGroupByHost]);

  async function archiveWebsite(card: TelemetryServiceCard) {
    if (
      !window.confirm(
        `Arsipkan layanan website "${card.service_name}"? Data historis tetap tersimpan di database dan dapat dipulihkan dari tab Arsip.`,
      )
    ) {
      return;
    }
    setActionError("");
    try {
      await api(`/devices/${card.device_id}`, {method: "DELETE"});
      setMessage(`Layanan "${card.service_name}" telah dipindahkan ke tab Arsip.`);
      await Promise.all([loadMetadata(), refreshNow()]);
    } catch (reason) {
      setActionError(reason instanceof ApiError ? reason.message : "Gagal mengarsipkan layanan.");
    }
  }

  async function restoreWebsite(dev: Device) {
    setActionError("");
    try {
      await api(`/devices/${dev.id}/restore`, {method: "POST"});
      setMessage(`Layanan "${dev.web_name || dev.name}" berhasil dipulihkan.`);
      await Promise.all([loadMetadata(), refreshNow()]);
    } catch (reason) {
      setActionError(reason instanceof ApiError ? reason.message : "Gagal memulihkan layanan.");
    }
  }

  async function deleteWebsitePermanent(dev: Device) {
    if (
      !window.confirm(
        `Hapus PERMANEN layanan "${dev.web_name || dev.name}"? Tindakan ini tidak dapat dibatalkan.`,
      )
    ) {
      return;
    }
    setActionError("");
    try {
      await api(`/devices/${dev.id}/permanent`, {method: "DELETE"});
      setMessage(`Layanan "${dev.web_name || dev.name}" telah dihapus permanen.`);
      await loadMetadata();
    } catch (reason) {
      setActionError(reason instanceof ApiError ? reason.message : "Gagal menghapus permanen.");
    }
  }

  function renderServiceCard(card: TelemetryServiceCard) {
    const badge = LOAD_BADGE_MAP[card.load_level];
    const storageLabel =
      card.storage_total_gb != null
        ? `Penyimpanan (${formatGb(card.storage_used_gb)}/${formatGb(card.storage_total_gb)} GB)`
        : "Penyimpanan";
    const hostLabel =
      card.hypervisor_host === "esxi"
        ? "ESXi"
        : card.hypervisor_host === "proxmox"
          ? "Proxmox"
          : "Fisik";
    const osLabel =
      card.os_kind === "linux_server"
        ? "Linux"
        : card.os_kind === "windows_server"
          ? "Windows"
          : "Web Eksternal";
    const dev = deviceById.get(card.device_id);
    const isExternal = card.os_kind === "website" || dev?.kind === "website";
    const hasWebProbe =
      Boolean(card.web_url) ||
      Boolean(dev?.web_url) ||
      card.web_online !== null ||
      isExternal;
    const metaLine = isAdmin
      ? isExternal
        ? [osLabel, card.web_url || card.address].filter(Boolean).join(" · ")
        : [hostLabel, osLabel, card.address].filter(Boolean).join(" · ")
      : card.status_summary;
    const hasIssue =
      card.load_level === "down" ||
      card.load_level === "full" ||
      card.load_level === "busy";
    const alertHref = `/alert?device=${card.device_id}`;
    const maintLeft = formatRemainingMaintenance(card.maintenance_until ?? dev?.maintenance_until);

    const badgeText =
      card.load_level === "maintenance"
        ? maintLeft
          ? `Pemeliharaan · ${maintLeft}`
          : "Pemeliharaan"
        : card.diagnosis_scope === "web_down_vm_ok" ||
            card.diagnosis_scope === "both_down" ||
            card.diagnosis_scope === "vm_down" ||
            card.diagnosis_scope === "external_down" ||
            card.diagnosis_scope === "ssl_expiring"
          ? card.diagnosis_label || badge.label
          : badge.label;

    return (
      <article
        key={card.device_id}
        role={hasIssue ? "link" : undefined}
        tabIndex={hasIssue ? 0 : undefined}
        onClick={hasIssue ? () => router.push(alertHref) : undefined}
        onKeyDown={
          hasIssue
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  router.push(alertHref);
                }
              }
            : undefined
        }
        className={cn(
          "min-w-0 overflow-hidden p-5 max-[640px]:p-4 rounded-card border border-line bg-surface shadow-card grid grid-cols-[minmax(0,1fr)] gap-4 content-between transition-colors duration-150 hover:border-[#b8c4d0]",
          hasIssue && "cursor-pointer",
        )}
      >
        <div className="min-w-0 grid grid-cols-[minmax(0,1fr)] gap-3">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <h3 className="m-0 text-[15px] font-semibold text-ink-900 truncate">
                {card.service_name}
              </h3>
              <p
                className={cn(
                  "m-0 text-[12px] leading-4 text-ink-500 mt-1 truncate",
                  isAdmin && "font-mono tabular-nums",
                )}
                title={card.vm_name ?? card.status_summary}
              >
                {metaLine}
              </p>
              {(hasIssue || card.load_level === "maintenance") && isAdmin && (
                <p
                  className={cn(
                    "m-0 text-[12px] leading-4 mt-1 font-medium truncate",
                    card.load_level === "down"
                      ? "text-danger"
                      : card.load_level === "maintenance"
                        ? "text-blue-800"
                        : "text-warning",
                  )}
                >
                  {card.status_summary}
                </p>
              )}
            </div>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11.5px] font-medium leading-4 whitespace-nowrap shrink-0",
                badge.classes,
              )}
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current shrink-0" />
              {badgeText}
            </span>
          </div>

          {/* Indikator pemisahan diagnosis 2 lapis: VM/Server vs Aplikasi Web + SSL */}
          <div className="flex flex-wrap items-center gap-1.5">
            {!isExternal && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11.5px] font-medium",
                  card.vm_online === true
                    ? "bg-success-bg/70 text-success border-success/25"
                    : card.vm_online === false
                      ? "bg-danger-bg text-danger border-danger/30"
                      : "bg-surface-subtle text-ink-600 border-line",
                )}
              >
                VM: {card.vm_online === true ? "Aktif" : card.vm_online === false ? "Mati" : "—"}
              </span>
            )}
            {hasWebProbe ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11.5px] font-medium tabular-nums",
                  card.web_online === true
                    ? "bg-success-bg/70 text-success border-success/25"
                    : card.web_online === false
                      ? "bg-danger-bg text-danger border-danger/30"
                      : "bg-surface-subtle text-ink-600 border-line",
                )}
              >
                Web:{" "}
                {card.web_online === true
                  ? `${card.web_http_status ? `HTTP ${card.web_http_status}` : "OK"}${
                      card.web_latency_ms != null ? ` · ${card.web_latency_ms} ms` : ""
                    }`
                  : card.web_online === false
                    ? card.web_http_status
                      ? `Gagal (${card.web_http_status})`
                      : "Mati"
                    : "Menunggu"}
              </span>
            ) : (
              isAdmin && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-dashed border-line-strong text-[11px] text-ink-500">
                  URL Web belum diisi
                </span>
              )
            )}
            {card.ssl_expiry_days != null && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11.5px] font-medium tabular-nums",
                  card.ssl_expiry_days <= 0
                    ? "bg-danger-bg text-danger border-danger/30"
                    : card.ssl_expiry_days < 14
                      ? "bg-warning-bg text-warning border-warning/30"
                      : "bg-surface-subtle text-ink-600 border-line",
                )}
              >
                SSL: {card.ssl_expiry_days <= 0 ? "Kedaluwarsa" : `${Math.floor(card.ssl_expiry_days)} hari`}
              </span>
            )}
          </div>

          {!isExternal && (
            <div className="min-w-0 grid grid-cols-[minmax(0,1fr)] gap-2.5">
              <MetricBar compact label="CPU" value={card.cpu_percent} />
              <MetricBar compact label="Memori" value={card.memory_percent} />
              <MetricBar compact label={storageLabel} value={card.storage_used_percent} />
            </div>
          )}
        </div>

        <div className="min-w-0 flex items-center justify-between gap-2 pt-3 border-t border-line">
          <div className="flex items-center gap-3 flex-wrap">
            {hasIssue && (
              <Link
                href={alertHref}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 py-1.5 -my-1.5 text-[13px] font-medium text-ink-900 no-underline hover:text-blue-700 hover:underline hover:underline-offset-4"
              >
                <span>Lihat Masalah</span>
                <Icon name="arrow-right" />
              </Link>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedChartDeviceId(card.device_id);
              }}
              className="inline-flex items-center gap-1.5 py-1.5 -my-1.5 text-[13px] font-medium text-blue-700 bg-transparent border-0 p-0 cursor-pointer hover:underline hover:underline-offset-4"
            >
              <span>Lihat Grafik</span>
              {!hasIssue && <Icon name="arrow-right" />}
            </button>
          </div>
          {isAdmin && dev && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className={iconButtonClasses(
                  cn(
                    "size-8 max-[640px]:size-10",
                    maintLeft && "text-blue-700 bg-blue-50 border border-blue-200",
                  ),
                )}
                aria-label={`Mode pemeliharaan ${card.service_name}`}
                title="Mode pemeliharaan"
                onClick={(e) => {
                  e.stopPropagation();
                  setMaintenanceTarget(dev);
                }}
              >
                <Icon name="wrench" />
              </button>
              <button
                type="button"
                className={iconButtonClasses("size-8 max-[640px]:size-10")}
                aria-label={`Edit ${card.service_name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setEditing(dev);
                }}
              >
                <Icon name="edit" />
              </button>
              <button
                type="button"
                className={iconButtonClasses("size-8 max-[640px]:size-10")}
                aria-label={`Arsipkan ${card.service_name}`}
                title="Arsipkan"
                onClick={(e) => {
                  e.stopPropagation();
                  void archiveWebsite(card);
                }}
              >
                <Icon name="archive" />
              </button>
            </div>
          )}
        </div>
      </article>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Layanan Aplikasi"
        title="Layanan Website"
        description={
          isAdmin
            ? "Pantau kesehatan VM & aplikasi web (HTTP/SSL) secara terpisah agar akar gangguan langsung jelas"
            : "Pantau ketersediaan dan beban kapasitas setiap layanan website kantor"
        }
        actions={
          <>
            <button
              type="button"
              className={iconButtonClasses("border border-line-strong bg-surface")}
              onClick={() => void Promise.all([loadMetadata(), refreshNow()])}
              disabled={refreshing}
              aria-label="Perbarui daftar website"
              title="Perbarui data"
            >
              <Icon name="refresh" className={refreshing ? "animate-spin" : undefined} />
            </button>
            {isAdmin && (
              <button
                type="button"
                className={buttonClasses({variant: "primary"})}
                onClick={() => setEditing(null)}
              >
                <Icon name="plus" />
                Tambah Website
              </button>
            )}
          </>
        }
      />

      {message && <Notice role="status" title="Layanan website diperbarui" description={message} />}
      {actionError && (
        <Notice tone="danger" mark="!" role="alert" title="Tindakan gagal" description={actionError} />
      )}
      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Gagal memuat layanan" description={error} />
      )}
      {data && !data.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Prometheus belum dapat dihubungi"
          description={data.message ?? "Daftar website tetap ditampilkan, menunggu koneksi metrik"}
        />
      )}

      {selectedChartDeviceId != null ? (
        <ServiceDetailView
          deviceId={selectedChartDeviceId}
          fallbackTitle={
            deviceById.get(selectedChartDeviceId)?.web_name ||
            deviceById.get(selectedChartDeviceId)?.name
          }
          isAdmin={isAdmin}
          onClose={closeChartDetail}
        />
      ) : (
        <>
          {isAdmin && (
            <div className={tabBarClasses} role="tablist" aria-label="Status layanan website">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "active"}
                className={tabItemClasses(activeTab === "active")}
                onClick={() => setActiveTab("active")}
              >
                Aktif ({mergedCards.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "archived"}
                className={tabItemClasses(activeTab === "archived")}
                onClick={() => setActiveTab("archived")}
              >
                Arsip ({archivedWebDevices.length})
              </button>
            </div>
          )}

          {activeTab === "archived" && isAdmin ? (
            archivedWebDevices.length === 0 ? (
              <section className={panelClasses}>
                <EmptyState
                  title="Arsip website kosong"
                  description="Layanan website yang diarsipkan akan tersimpan di sini beserta historinya"
                />
              </section>
            ) : (
              <section className="grid grid-cols-[repeat(auto-fill,minmax(min(310px,100%),1fr))] gap-4">
                {archivedWebDevices.map((dev) => (
                  <article
                    key={dev.id}
                    className="p-5 rounded-card border border-line bg-surface shadow-card grid gap-3"
                  >
                    <div>
                      <h3 className="m-0 text-[15px] font-semibold text-ink-900">
                        {dev.web_name || dev.name}
                      </h3>
                      <p className="m-0 mt-1 text-[12px] text-ink-500 font-mono">
                        {dev.kind === "website" ? "Website Eksternal" : dev.kind} ·{" "}
                        {dev.web_url || dev.address}
                      </p>
                      <small className="block mt-1 text-[11.5px] text-ink-500">
                        Diarsipkan:{" "}
                        {dev.archived_at
                          ? new Intl.DateTimeFormat("id-ID", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(dev.archived_at))
                          : "-"}
                      </small>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-line">
                      <button
                        type="button"
                        className={buttonClasses({variant: "primary", size: "sm"})}
                        onClick={() => void restoreWebsite(dev)}
                      >
                        <Icon name="refresh" className="w-3.5 h-3.5" />
                        Pulihkan
                      </button>
                      <button
                        type="button"
                        className={buttonClasses({variant: "danger", size: "sm"})}
                        onClick={() => void deleteWebsitePermanent(dev)}
                      >
                        <Icon name="trash" className="w-3.5 h-3.5" />
                        Hapus Permanen
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            )
          ) : (
            <>
              <section
                className="mb-4 flex flex-wrap items-center justify-between gap-3"
                aria-label="Filter layanan website"
              >
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0 max-[620px]:w-full">
                  <div className="relative min-w-[200px] flex-1 max-w-[320px] max-[620px]:min-w-0 max-[620px]:max-w-none max-[620px]:w-full">
                    <Icon
                      name="search"
                      className="text-ink-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    />
                    <input
                      type="text"
                      className={cn(inputClasses, "pl-9 bg-surface")}
                      aria-label="Cari layanan website"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={isAdmin ? "Cari nama, URL, VM, atau IP" : "Cari nama layanan"}
                    />
                  </div>

                  {isAdmin && (
                    <select
                      className={cn(
                        inputClasses,
                        "w-auto min-w-[180px] max-[620px]:w-full max-[620px]:min-w-0 bg-surface",
                      )}
                      aria-label="Filter server induk"
                      value={hostFilter}
                      onChange={(e) => setHostFilter(e.target.value)}
                    >
                      <option value="all">Semua server induk</option>
                      {physicalHosts.map((host) => (
                        <option key={host.id} value={`host:${host.id}`}>
                          {host.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <p className="m-0 text-[13px] text-ink-500 tabular-nums">
                  {mergedCards.length} layanan · urut prioritas gangguan
                </p>
              </section>

              {loading && !data ? (
                <section className={panelClasses}>
                  <div className="p-8 text-center text-ink-600">Memuat layanan website…</div>
                </section>
              ) : mergedCards.length === 0 ? (
                <section className={panelClasses}>
                  <EmptyState
                    title="Belum ada layanan website"
                    description={
                      isAdmin
                        ? 'Klik "Tambah Website" untuk mendaftarkan VM website atau website eksternal pertama'
                        : "Belum ada layanan website yang terdaftar atau cocok dengan pencarian"
                    }
                  />
                </section>
              ) : shouldGroupByHost ? (
                <div className="grid gap-8" aria-label="Daftar layanan website per server induk">
                  {groupedCards.map((group) => (
                    <section key={group.key} aria-label={group.label}>
                      <SectionDividerHeader
                        title={group.isOther ? "Website Eksternal / Tanpa Induk" : group.label}
                        description={
                          group.isOther
                            ? "Layanan web di hosting luar atau cloud (dipantau melalui HTTP/SSL)"
                            : group.description
                        }
                        countLabel={`${group.items.length} layanan`}
                        icon={group.isOther ? "globe" : "devices"}
                        actions={
                          group.hostDevice ? (
                            <Link
                              href={`/perangkat?device=${group.hostDevice.id}`}
                              className="text-[12px] font-semibold text-blue-700 no-underline hover:underline"
                            >
                              Detail Server →
                            </Link>
                          ) : undefined
                        }
                      />
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4">
                        {group.items.map(renderServiceCard)}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <section
                  className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4"
                  aria-label="Daftar layanan website"
                >
                  {mergedCards.map(renderServiceCard)}
                </section>
              )}
            </>
          )}
        </>
      )}

      {editing !== undefined && (
        <WebServiceDrawer
          device={editing}
          physicalHosts={physicalHosts}
          onClose={() => setEditing(undefined)}
          onSaved={async (text) => {
            setEditing(undefined);
            setMessage(text);
            await Promise.all([loadMetadata(), refreshNow()]);
          }}
        />
      )}

      {maintenanceTarget && (
        <MaintenanceModal
          device={{
            id: maintenanceTarget.id,
            name: maintenanceTarget.web_name || maintenanceTarget.name,
            maintenance_until: maintenanceTarget.maintenance_until,
            maintenance_reason: maintenanceTarget.maintenance_reason,
          }}
          onClose={() => setMaintenanceTarget(null)}
          onUpdated={async (_updated, text) => {
            setMaintenanceTarget(null);
            setMessage(text);
            await Promise.all([loadMetadata(), refreshNow()]);
          }}
        />
      )}
    </>
  );
}

export default function WebsitePage() {
  return (
    <Suspense fallback={<div className="p-8 text-ink-600">Memuat layanan website…</div>}>
      <WebsitePageContent />
    </Suspense>
  );
}
