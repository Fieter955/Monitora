"use client";

import Link from "next/link";
import {useRouter, useSearchParams} from "next/navigation";
import {Suspense, useCallback, useEffect, useMemo, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState, MetricBar} from "@/components/status";
import {ServiceDetailView} from "@/components/telemetry/service-detail-view";
import {
  Notice,
  SectionDividerHeader,
  buttonClasses,
  iconButtonClasses,
  inputClasses,
  panelClasses,
} from "@/components/ui";
import {WebServiceDrawer} from "@/components/web-service-drawer";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {
  HYPERVISOR_OPTIONS,
  groupByPhysicalHost,
  hypervisorPlatformLabel,
} from "@/lib/hypervisor-groups";
import {LOAD_BADGE_MAP, formatGb} from "@/lib/telemetry-ui";
import type {
  Device,
  DeviceMetric,
  HypervisorFilter,
  MonitoringSummary,
  TelemetryServiceCard,
  User,
} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";

function isServiceDevice(device: Device): boolean {
  return ["linux_server", "windows_server", "website"].includes(device.kind);
}

function WebsitePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [devices, setDevices] = useState<Device[]>([]);
  const [summary, setSummary] = useState<MonitoringSummary | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [hostFilter, setHostFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Device | null | undefined>(undefined);
  const [message, setMessage] = useState("");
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
    const [deviceData, currentUser] = await Promise.all([
      api<Device[]>("/devices"),
      api<User>("/auth/me"),
    ]);
    setDevices(deviceData);
    setUser(currentUser);
    if (currentUser.role === "admin") {
      api<MonitoringSummary>("/monitoring/summary")
        .then(setSummary)
        .catch(() => null);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMetadata(), 0);
    return () => window.clearTimeout(timer);
  }, [loadMetadata]);

  const isAdmin = user?.role === "admin";
  const physicalHosts = useMemo(
    () => devices.filter((d) => d.kind === "hypervisor"),
    [devices],
  );
  const hostMetricsById = useMemo(
    () => new Map<number, DeviceMetric>(summary?.devices.map((item) => [item.device_id, item])),
    [summary],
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

    for (const dev of devices) {
      if (!isServiceDevice(dev) || seenIds.has(dev.id)) continue;
      if (isAdmin && selectedParentDeviceId != null) {
        if (dev.parent_device_id !== selectedParentDeviceId) continue;
      } else if (isAdmin && hypervisor !== "all") {
        if (hypervisor === "other" && (dev.hypervisor_host || dev.parent_device_id != null)) continue;
        if (hypervisor !== "other" && dev.hypervisor_host !== hypervisor) continue;
      }
      fallbackCards.push({
        device_id: dev.id,
        service_name: dev.web_name || dev.name,
        load_level: "unknown",
        status_summary: dev.is_active ? "Menunggu data metrik" : "Pemantauan dijeda",
        cpu_percent: null,
        memory_percent: null,
        storage_used_percent: null,
        storage_used_gb: null,
        storage_total_gb: null,
        web_online: null,
        web_latency_ms: null,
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
      if (isAdmin && card.vm_name?.toLowerCase().includes(query)) return true;
      return false;
    });
  }, [data?.services, devices, hypervisor, isAdmin, search, selectedParentDeviceId]);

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
        `Arsipkan layanan website "${card.service_name}"? Data historis tetap tersimpan di database.`,
      )
    ) {
      return;
    }
    await api(`/devices/${card.device_id}`, {method: "DELETE"});
    setMessage(`Layanan "${card.service_name}" telah diarsipkan`);
    await Promise.all([loadMetadata(), refreshNow()]);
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
          : "Web";
    const metaLine = isAdmin
      ? [card.os_kind !== "website" ? hostLabel : null, osLabel, card.address]
          .filter(Boolean)
          .join(" · ")
      : card.status_summary;
    const dev = deviceById.get(card.device_id);
    const hasIssue =
      card.load_level === "down" ||
      card.load_level === "full" ||
      card.load_level === "busy";
    const alertHref = `/alert?device=${card.device_id}`;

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
          "p-5 rounded-card border border-line bg-surface shadow-card grid gap-4 content-between transition-colors duration-150 hover:border-[#b8c4d0]",
          hasIssue && "cursor-pointer",
        )}
      >
        <div className="grid gap-3.5">
          <div className="flex items-start justify-between gap-3">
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
              {hasIssue && isAdmin && (
                <p className="m-0 text-[12px] leading-4 mt-1 font-medium text-ink-600 truncate">
                  {card.status_summary}
                </p>
              )}
            </div>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[12px] font-medium leading-4 whitespace-nowrap shrink-0",
                badge.classes,
              )}
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current shrink-0" />
              {badge.label}
            </span>
          </div>

          {card.os_kind !== "website" && (
            <div className="grid gap-2.5">
              <MetricBar compact label="CPU" value={card.cpu_percent} />
              <MetricBar compact label="Memori" value={card.memory_percent} />
              <MetricBar compact label={storageLabel} value={card.storage_used_percent} />
            </div>
          )}

          {card.web_online !== null && (
            <div className="flex items-center justify-between text-[12px] leading-4">
              <span className="text-ink-500">Respon HTTP</span>
              <strong className="inline-flex items-center gap-1.5 font-medium tabular-nums text-ink-800">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full shrink-0",
                    card.web_online ? "bg-success" : "bg-danger",
                  )}
                />
                {card.web_online
                  ? `Online${card.web_latency_ms != null ? ` · ${card.web_latency_ms} ms` : ""}`
                  : "Tidak dapat diakses"}
              </strong>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-3 border-t border-line">
          <div className="flex items-center gap-3 flex-wrap">
            {hasIssue && (
              <Link
                href={alertHref}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-900 no-underline hover:text-blue-700 hover:underline hover:underline-offset-4"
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
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-blue-700 bg-transparent border-0 p-0 cursor-pointer hover:underline hover:underline-offset-4"
            >
              <span>Lihat Grafik</span>
              {!hasIssue && <Icon name="arrow-right" />}
            </button>
          </div>
          {isAdmin && dev && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className={iconButtonClasses("size-8")}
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
                className={iconButtonClasses("size-8")}
                aria-label={`Arsipkan ${card.service_name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void archiveWebsite(card);
                }}
              >
                <Icon name="trash" />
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
            ? "Kelola layanan website kantor, kapasitas penyimpanan, dan posisi server induk"
            : "Pantau kondisi, beban kapasitas, dan kecepatan respon setiap layanan website kantor"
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
                disabled={physicalHosts.length === 0}
                title={
                  physicalHosts.length === 0
                    ? "Daftarkan Server Fisik di menu Perangkat terlebih dahulu"
                    : "Tambah layanan VM website"
                }
              >
                <Icon name="plus" />
                Tambah Website
              </button>
            )}
          </>
        }
      />

      {message && <Notice role="status" title="Layanan website diperbarui" description={message} />}
      {isAdmin && user && physicalHosts.length === 0 && (
        <Notice
          tone="warning"
          mark="!"
          title="Belum ada Server Fisik induk di menu Perangkat"
          description="Setiap VM website wajib terhubung ke Server Fisik yang terdaftar. Daftarkan Server Fisik (Proxmox / ESXi) terlebih dahulu."
          action={
            <Link className={buttonClasses({variant: "primary", size: "sm"})} href="/perangkat">
              Daftarkan Server Fisik →
            </Link>
          }
        />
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
          <section
            className="mb-4 flex flex-wrap items-center justify-between gap-3"
            aria-label="Filter layanan website"
          >
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
              <div className="relative min-w-[220px] flex-1 max-w-[320px]">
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
                  placeholder={isAdmin ? "Cari nama, VM, atau IP" : "Cari nama layanan"}
                />
              </div>

              {isAdmin && (
                <select
                  className={cn(inputClasses, "w-auto min-w-[180px] bg-surface")}
                  aria-label="Filter server induk"
                  value={hostFilter}
                  onChange={(e) => setHostFilter(e.target.value)}
                >
                  <option value="all">Semua server induk</option>
                  {physicalHosts.length > 0 && (
                    <optgroup label="Server Fisik Terdaftar">
                      {physicalHosts.map((host) => (
                        <option key={host.id} value={`host:${host.id}`}>
                          {host.name} ({hypervisorPlatformLabel(host.hypervisor_host)})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Kelompok Platform">
                    {HYPERVISOR_OPTIONS.filter((opt) => opt.key !== "all").map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              )}
            </div>

            <p className="m-0 text-[13px] text-ink-500 tabular-nums">
              {mergedCards.length} layanan · urut beban tertinggi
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
                    ? 'Klik "Tambah Website" untuk mendaftarkan VM atau URL website pertama'
                    : "Belum ada layanan website yang terdaftar atau cocok dengan pencarian"
                }
              />
            </section>
          ) : shouldGroupByHost ? (
            <div className="grid gap-8" aria-label="Daftar layanan website per server induk">
              {groupedCards.map((group) => {
                const hostMetric = group.hostDevice
                  ? hostMetricsById.get(group.hostDevice.id)
                  : undefined;
                const hostSummaryText = group.hostDevice
                  ? [
                      group.description,
                      hostMetric
                        ? `Host: ${hostMetric.status === "online" ? "Online" : hostMetric.status === "offline" ? "Offline" : "Menunggu"}`
                        : null,
                      hostMetric?.cpu_percent != null ? `CPU ${hostMetric.cpu_percent}%` : null,
                      hostMetric?.memory_percent != null ? `RAM ${hostMetric.memory_percent}%` : null,
                      hostMetric?.disk_percent != null ? `Disk ${hostMetric.disk_percent}%` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : group.description;

                return (
                  <section key={group.key} aria-label={group.label}>
                    <SectionDividerHeader
                      title={group.label}
                      description={hostSummaryText}
                      countLabel={`${group.items.length} layanan`}
                      icon={group.isOther ? "globe" : "devices"}
                      actions={
                        group.hostDevice ? (
                          <Link
                            href={`/perangkat?device=${group.hostDevice.id}`}
                            className="text-[12px] font-semibold text-blue-700 no-underline hover:underline"
                          >
                            Detail Host →
                          </Link>
                        ) : undefined
                      }
                    />
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-4">
                      {group.items.map(renderServiceCard)}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <section
              className="grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-4"
              aria-label="Daftar layanan website"
            >
              {mergedCards.map(renderServiceCard)}
            </section>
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
