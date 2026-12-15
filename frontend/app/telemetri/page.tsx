"use client";

import {Suspense, useEffect, useMemo, useState} from "react";
import {useRouter, useSearchParams} from "next/navigation";
import {PageHeader} from "@/components/app-shell";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {Icon} from "@/components/icons";
import {EmptyState, MetricBar} from "@/components/status";
import {
  Notice,
  SectionDividerHeader,
  buttonClasses,
  iconButtonClasses,
  inputClasses,
  liveToggleClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
  tabBarClasses,
  tabItemClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {
  HYPERVISOR_OPTIONS,
  groupByPhysicalHost,
  hypervisorPlatformLabel,
} from "@/lib/hypervisor-groups";
import type {
  Device,
  HypervisorFilter,
  ServiceLoadLevel,
  TelemetryCategory,
  TelemetryPanel,
  TelemetryRangeKey,
  User,
} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";

const RANGE_OPTIONS: Array<{key: TelemetryRangeKey; label: string}> = [
  {key: "15m", label: "Live 15m"},
  {key: "1h", label: "1 Jam"},
  {key: "6h", label: "6 Jam"},
  {key: "24h", label: "24 Jam"},
  {key: "7d", label: "7 Hari"},
  {key: "30d", label: "30 Hari"},
];

const LOAD_BADGE_MAP: Record<ServiceLoadLevel, {label: string; classes: string}> = {
  normal: {label: "Normal", classes: "text-success bg-success-bg"},
  busy: {label: "Mulai Padat", classes: "text-warning bg-warning-bg"},
  full: {label: "Penuh", classes: "text-danger bg-danger-bg"},
  down: {label: "Gangguan", classes: "text-danger bg-danger-bg"},
  unknown: {label: "Menunggu", classes: "text-ink-600 bg-surface-subtle"},
};

const FULL_WIDTH_PANELS = new Set([
  "service-network",
  "service-web-latency",
  "overview-network",
  "linux-network",
  "linux-uptime",
  "windows-network",
  "windows-uptime",
  "network-gateway-wan",
  "network-snmp-traffic",
]);

function parseCategory(raw: string | null, isAdmin: boolean): TelemetryCategory {
  if (isAdmin && raw === "network") return "network";
  return "services";
}

function parseRange(raw: string | null): TelemetryRangeKey {
  if (raw === "15m" || raw === "1h" || raw === "6h" || raw === "24h" || raw === "7d" || raw === "30d") {
    return raw;
  }
  return "6h";
}

function parseHypervisor(raw: string | null, isAdmin: boolean): HypervisorFilter {
  if (!isAdmin) return "all";
  if (raw === "esxi" || raw === "proxmox" || raw === "other") return raw;
  return "all";
}

function formatGb(val: number | null): string {
  if (val == null) return "—";
  return new Intl.NumberFormat("id-ID", {maximumFractionDigits: 1}).format(val);
}

const NETWORK_KIND_ORDER: Record<string, number> = {
  hypervisor: 0,
  router: 1,
  switch: 2,
  access_point: 3,
};

const NETWORK_KIND_LABEL: Record<string, string> = {
  hypervisor: "Server Fisik / Hypervisor",
  router: "Router / Gateway",
  switch: "Switch",
  access_point: "Access Point",
};

interface GroupedTelemetrySection {
  key: string;
  title: string;
  description: string;
  countLabel: string;
  icon: "devices" | "globe" | "telemetry" | "topology";
  emptyTitle: string;
  emptyDescription: string;
  panels: Array<{originalId: string; panel: TelemetryPanel}>;
}

function slicePanelsForSection(
  sourcePanels: TelemetryPanel[],
  sectionKey: string,
  matchesSeries: (deviceId: number | null) => boolean,
): Array<{originalId: string; panel: TelemetryPanel}> {
  const result: Array<{originalId: string; panel: TelemetryPanel}> = [];
  for (const panel of sourcePanels) {
    const series = panel.series.filter((s) => matchesSeries(s.device_id));
    if (series.length === 0) continue;
    result.push({
      originalId: panel.id,
      panel: {
        ...panel,
        id: `${sectionKey}:${panel.id}`,
        series,
      },
    });
  }
  return result;
}

function TelemetryContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [devices, setDevices] = useState<Device[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [selectedInterface, setSelectedInterface] = useState<string>("");

  useEffect(() => {
    void Promise.all([api<Device[]>("/devices"), api<User>("/auth/me")]).then(
      ([deviceData, currentUser]) => {
        setDevices(deviceData);
        setUser(currentUser);
      },
    );
  }, []);

  const isAdmin = user?.role === "admin";
  const category = parseCategory(searchParams.get("tab"), isAdmin);
  const rangeKey = parseRange(searchParams.get("range"));
  const rawHost = isAdmin ? (searchParams.get("host") ?? "all") : "all";
  const selectedParentDeviceId = rawHost.startsWith("host:") ? Number(rawHost.slice(5)) : null;
  const hypervisor = parseHypervisor(rawHost, isAdmin);
  const hostFilterValue = selectedParentDeviceId != null ? rawHost : hypervisor;
  const rawDeviceId = searchParams.get("device");
  const selectedDeviceId = rawDeviceId && /^\d+$/.test(rawDeviceId) ? Number(rawDeviceId) : null;

  const physicalHosts = useMemo(
    () => devices.filter((d) => d.kind === "hypervisor"),
    [devices],
  );

  const filteredDevices = useMemo(() => {
    const active = devices.filter((d) => d.is_active && d.prometheus_job !== "none");
    if (category === "network") {
      return active.filter((d) =>
        ["hypervisor", "router", "switch", "access_point"].includes(d.kind),
      );
    }
    const serviceDevices = active.filter((d) =>
      ["linux_server", "windows_server", "website"].includes(d.kind),
    );
    if (!isAdmin) return serviceDevices;
    if (selectedParentDeviceId != null) {
      return serviceDevices.filter((d) => d.parent_device_id === selectedParentDeviceId);
    }
    if (hypervisor === "all") return serviceDevices;
    if (hypervisor === "other") {
      return serviceDevices.filter((d) => !d.hypervisor_host && d.parent_device_id == null);
    }
    return serviceDevices.filter((d) => d.hypervisor_host === hypervisor);
  }, [category, devices, hypervisor, isAdmin, selectedParentDeviceId]);

  const effectiveDeviceId = useMemo(() => {
    if (selectedDeviceId == null) return null;
    return filteredDevices.some((d) => d.id === selectedDeviceId) ? selectedDeviceId : null;
  }, [filteredDevices, selectedDeviceId]);

  const endpoint = useMemo(() => {
    if (!user) return null;
    const params = new URLSearchParams({category, range_key: rangeKey});
    if (effectiveDeviceId != null) params.set("device_id", String(effectiveDeviceId));
    if (isAdmin && category === "services") {
      if (selectedParentDeviceId != null) {
        params.set("parent_device_id", String(selectedParentDeviceId));
      } else if (hypervisor !== "all") {
        params.set("hypervisor", hypervisor);
      }
    }
    if (isAdmin && category === "network" && selectedInterface) {
      params.set("interface", selectedInterface);
    }
    return `/monitoring/telemetry?${params.toString()}`;
  }, [
    category,
    effectiveDeviceId,
    hypervisor,
    isAdmin,
    rangeKey,
    selectedInterface,
    selectedParentDeviceId,
    user,
  ]);

  const {data, loading, refreshing, error, refreshNow} = useLiveTelemetry({
    endpoint,
    rangeKey,
    liveEnabled,
    enabled: Boolean(endpoint),
  });

  function updateQuery(next: {
    tab?: TelemetryCategory;
    range?: TelemetryRangeKey;
    device?: number | null;
    host?: string;
  }) {
    const params = new URLSearchParams(searchParams.toString());
    if (next.tab !== undefined) {
      params.set("tab", next.tab);
      if (next.tab !== category) {
        params.delete("device");
        params.delete("host");
        setSelectedInterface("");
      }
    }
    if (next.range !== undefined) params.set("range", next.range);
    if (next.host !== undefined) {
      if (next.host === "all") params.delete("host");
      else params.set("host", next.host);
      params.delete("device");
    }
    if (next.device !== undefined) {
      if (next.device == null) params.delete("device");
      else params.set("device", String(next.device));
    }
    router.replace(`/telemetri?${params.toString()}`, {scroll: false});
  }

  const selectedServiceCard = useMemo(
    () =>
      effectiveDeviceId != null
        ? (data?.services ?? []).find((card) => card.device_id === effectiveDeviceId) ?? null
        : null,
    [data?.services, effectiveDeviceId],
  );

  const shouldGroupDropdown =
    isAdmin && category === "services" && hostFilterValue === "all";
  const shouldGroupByHost = shouldGroupDropdown && effectiveDeviceId === null;
  const shouldGroupNetworkByDevice =
    isAdmin && category === "network" && effectiveDeviceId === null;
  const shouldRenderGroupedSections = shouldGroupByHost || shouldGroupNetworkByDevice;

  const groupedDeviceOptions = useMemo(() => {
    if (!shouldGroupDropdown) return [];
    return groupByPhysicalHost(
      filteredDevices,
      physicalHosts,
      (d) => (d.kind === "website" ? null : d.parent_device_id),
      (d) => (d.kind === "website" ? "" : d.hypervisor_host),
    );
  }, [filteredDevices, physicalHosts, shouldGroupDropdown]);

  const groupedTelemetrySections = useMemo<GroupedTelemetrySection[]>(() => {
    const sourcePanels = data?.panels ?? [];

    if (shouldGroupByHost) {
      const hostBuckets = groupByPhysicalHost(
        filteredDevices,
        physicalHosts,
        (d) => (d.kind === "website" ? null : d.parent_device_id),
        (d) => (d.kind === "website" ? "" : d.hypervisor_host),
      );
      return hostBuckets.map((bucket) => {
        const bucketDeviceIds = new Set(bucket.items.map((item) => item.id));
        const panels = slicePanelsForSection(
          sourcePanels,
          bucket.key,
          (deviceId) => deviceId != null && bucketDeviceIds.has(deviceId),
        );
        return {
          key: bucket.key,
          title: bucket.label,
          description: bucket.description,
          countLabel: `${bucket.items.length} layanan`,
          icon: (bucket.isOther ? "globe" : "devices") as "globe" | "devices",
          emptyTitle: "Belum ada data grafik untuk server ini",
          emptyDescription:
            "Layanan terdaftar pada server ini belum mengirim sampel metrik pada rentang waktu terpilih",
          panels,
        };
      });
    }

    if (shouldGroupNetworkByDevice) {
      const sortedNetworkDevices = [...filteredDevices].sort((a, b) => {
        const orderDiff = (NETWORK_KIND_ORDER[a.kind] ?? 9) - (NETWORK_KIND_ORDER[b.kind] ?? 9);
        if (orderDiff !== 0) return orderDiff;
        return a.name.localeCompare(b.name, "id-ID");
      });
      const knownIds = new Set(sortedNetworkDevices.map((d) => d.id));

      const sections: GroupedTelemetrySection[] = sortedNetworkDevices.map((dev) => {
        const panels = slicePanelsForSection(
          sourcePanels,
          `net-${dev.id}`,
          (deviceId) => deviceId === dev.id,
        );
        const kindLabel = NETWORK_KIND_LABEL[dev.kind] ?? dev.kind;
        const metaParts = [kindLabel, dev.address, dev.location].filter(Boolean);
        return {
          key: `net-${dev.id}`,
          title: dev.name,
          description: metaParts.join(" · "),
          countLabel: `${panels.length} grafik`,
          icon: "topology",
          emptyTitle: "Belum ada data grafik untuk perangkat ini",
          emptyDescription:
            "Perangkat jaringan ini belum mengirim sampel metrik pada rentang waktu terpilih",
          panels,
        };
      });

      const unmappedPanels = slicePanelsForSection(
        sourcePanels,
        "net-other",
        (deviceId) => deviceId == null || !knownIds.has(deviceId),
      );
      if (unmappedPanels.length > 0) {
        sections.push({
          key: "net-other",
          title: "Perangkat Jaringan Lainnya",
          description: "Metrik target yang belum terpetakan ke daftar perangkat",
          countLabel: `${unmappedPanels.length} grafik`,
          icon: "topology",
          emptyTitle: "Belum ada data grafik",
          emptyDescription: "",
          panels: unmappedPanels,
        });
      }

      return sections;
    }

    return [];
  }, [data?.panels, filteredDevices, physicalHosts, shouldGroupByHost, shouldGroupNetworkByDevice]);

  return (
    <>
      <PageHeader
        eyebrow="Grafik & tren historis"
        title={isAdmin ? "Telemetri Grafik & Jaringan" : "Grafik Performa Website"}
        description={
          isAdmin
            ? "Analisis grafik tren CPU, memori, respon website, serta trafik SNMP perangkat jaringan"
            : "Pemantauan grafik beban prosesor, memori, trafik data, dan waktu respon website"
        }
        actions={
          <>
            <button
              type="button"
              className={liveToggleClasses(liveEnabled)}
              onClick={() => setLiveEnabled((prev) => !prev)}
              aria-pressed={liveEnabled}
              title={liveEnabled ? "Jeda pembaruan otomatis" : "Aktifkan pembaruan otomatis"}
            >
              <span
                className={cn(
                  "size-2 rounded-full shrink-0",
                  liveEnabled ? "bg-success" : "bg-ink-500/50",
                )}
                aria-hidden="true"
              />
              <span>{liveEnabled ? "Live · 15 dtk" : "Live dijeda"}</span>
            </button>
            <button
              type="button"
              className={iconButtonClasses("border border-line-strong bg-surface")}
              onClick={refreshNow}
              disabled={refreshing}
              aria-label="Perbarui grafik sekarang"
              title="Perbarui grafik"
            >
              <Icon name="refresh" className={refreshing ? "animate-spin" : undefined} />
            </button>
          </>
        }
      />

      {isAdmin && (
        <div className={tabBarClasses} role="tablist" aria-label="Kategori telemetri">
          <button
            type="button"
            role="tab"
            aria-selected={category === "services"}
            onClick={() => updateQuery({tab: "services"})}
            className={tabItemClasses(category === "services")}
          >
            Layanan Website
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={category === "network"}
            onClick={() => updateQuery({tab: "network"})}
            className={tabItemClasses(category === "network")}
          >
            Perangkat Jaringan
          </button>
        </div>
      )}

      <section
        className="mb-5 flex flex-wrap items-center justify-between gap-3"
        aria-label="Filter dan rentang waktu telemetri"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && category === "services" && (
            <select
              className={cn(inputClasses, "w-auto min-w-[172px] bg-surface")}
              aria-label="Filter server induk"
              value={hostFilterValue}
              onChange={(e) => updateQuery({host: e.target.value})}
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

          <select
            className={cn(inputClasses, "w-auto min-w-[220px] max-w-[300px] bg-surface")}
            aria-label={category === "network" ? "Filter perangkat jaringan" : "Filter website"}
            value={effectiveDeviceId ?? ""}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedInterface("");
              updateQuery({device: val ? Number(val) : null});
            }}
          >
            <option value="">
              {category === "network" ? "Semua perangkat jaringan" : "Semua layanan website"}
            </option>
            {shouldGroupDropdown
              ? groupedDeviceOptions.map((group) => (
                  <optgroup key={group.key} label={group.label}>
                    {group.items.map((d) => (
                      <option key={d.id} value={d.id}>
                        {`${d.web_name || d.name} (${d.address})`}
                      </option>
                    ))}
                  </optgroup>
                ))
              : filteredDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isAdmin
                      ? `${d.web_name || d.name} (${d.address})`
                      : d.web_name || d.name}
                  </option>
                ))}
          </select>

          {isAdmin && category === "network" && (
            <select
              className={cn(inputClasses, "w-auto min-w-[196px] bg-surface")}
              aria-label="Interface SNMP"
              value={selectedInterface}
              onChange={(e) => setSelectedInterface(e.target.value)}
            >
              <option value="">Top 6 interface tersibuk</option>
              {(data?.available_interfaces ?? []).map((iface) => (
                <option key={iface} value={iface}>
                  {iface}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className={segmentedTrackClasses} role="group" aria-label="Rentang waktu">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => updateQuery({range: opt.key})}
                className={segmentedItemClasses(rangeKey === opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {data && (
            <span className="text-[12px] leading-4 text-ink-500 font-mono tabular-nums whitespace-nowrap">
              {data.step_seconds} dtk ·{" "}
              {new Intl.DateTimeFormat("id-ID", {timeStyle: "medium"}).format(
                new Date(data.checked_at),
              )}
            </span>
          )}
        </div>
      </section>

      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Gagal memuat telemetri" description={error} />
      )}
      {data && !data.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Prometheus belum dapat dihubungi"
          description={data.message ?? "Periksa layanan Prometheus pada server monitoring"}
        />
      )}

      {selectedServiceCard && (
        <section
          className="mb-5 px-5 py-3.5 bg-surface border border-line rounded-card shadow-card grid gap-3"
          aria-label="Ringkasan layanan terpilih"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h2 className="m-0 text-[15px] font-semibold text-ink-900 truncate">
                {selectedServiceCard.service_name}
              </h2>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-md text-[12px] font-medium leading-4",
                  LOAD_BADGE_MAP[selectedServiceCard.load_level].classes,
                )}
              >
                {LOAD_BADGE_MAP[selectedServiceCard.load_level].label}
              </span>
              <span className="text-[12px] text-ink-500 truncate">
                {selectedServiceCard.status_summary}
              </span>
            </div>
            <button
              type="button"
              className={buttonClasses({size: "sm"})}
              onClick={() => updateQuery({device: null})}
            >
              Tampilkan semua
            </button>
          </div>

          <div className="grid grid-cols-3 max-[760px]:grid-cols-1 gap-4">
            <MetricBar compact label="CPU" value={selectedServiceCard.cpu_percent} />
            <MetricBar compact label="Memori" value={selectedServiceCard.memory_percent} />
            <MetricBar
              compact
              label={
                selectedServiceCard.storage_total_gb != null
                  ? `Penyimpanan (${formatGb(selectedServiceCard.storage_used_gb)}/${formatGb(selectedServiceCard.storage_total_gb)} GB)`
                  : "Penyimpanan"
              }
              value={selectedServiceCard.storage_used_percent}
            />
          </div>

          {isAdmin && selectedServiceCard.partitions.length > 0 && (
            <details className="pt-2 border-t border-line">
              <summary className="text-[12px] font-medium text-ink-600 cursor-pointer hover:text-ink-900">
                Rincian partisi ({selectedServiceCard.partitions.length})
              </summary>
              <div className="mt-2.5 grid grid-cols-3 max-[980px]:grid-cols-2 max-[620px]:grid-cols-1 gap-3">
                {selectedServiceCard.partitions.map((bar) => (
                  <MetricBar compact key={bar.label} label={bar.mount_or_volume} value={bar.used_percent} />
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      {loading && !data ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Menyiapkan grafik telemetri…</div>
        </section>
      ) : shouldRenderGroupedSections ? (
        groupedTelemetrySections.length === 0 ? (
          <section className={panelClasses}>
            <EmptyState
              title="Belum ada grafik pada kategori ini"
              description="Pastikan layanan website atau perangkat pada kategori ini aktif dan terdaftar"
            />
          </section>
        ) : (
          <div
            className="grid gap-8"
            aria-label={
              category === "network"
                ? "Grafik telemetri per perangkat jaringan"
                : "Grafik telemetri per server induk"
            }
          >
            {groupedTelemetrySections.map((section) => (
              <section key={section.key} aria-label={section.title}>
                <SectionDividerHeader
                  title={section.title}
                  description={section.description}
                  countLabel={section.countLabel}
                  icon={section.icon}
                />
                {section.panels.length === 0 ? (
                  <div className={panelClasses}>
                    <EmptyState
                      title={section.emptyTitle}
                      description={section.emptyDescription}
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 max-[980px]:grid-cols-1 gap-5">
                    {section.panels.map(({originalId, panel}) => (
                      <div
                        key={panel.id}
                        className={cn(
                          panelClasses,
                          FULL_WIDTH_PANELS.has(originalId) && "col-span-full",
                        )}
                      >
                        <div className={panelHeaderClasses}>
                          <div>
                            <h3 className={panelTitleClasses}>{panel.title}</h3>
                            <p className={panelSubtitleClasses}>{panel.subtitle}</p>
                          </div>
                        </div>
                        <div className={panelBodyClasses}>
                          <UPlotChart panel={panel} height={240} syncKey={`telemetri-${category}`} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="grid grid-cols-2 max-[980px]:grid-cols-1 gap-5">
          {data?.panels.map((panel) => (
            <section
              key={panel.id}
              className={cn(panelClasses, FULL_WIDTH_PANELS.has(panel.id) && "col-span-full")}
            >
              <div className={panelHeaderClasses}>
                <div>
                  <h2 className={panelTitleClasses}>{panel.title}</h2>
                  <p className={panelSubtitleClasses}>{panel.subtitle}</p>
                </div>
              </div>
              <div className={panelBodyClasses}>
                <UPlotChart panel={panel} height={240} syncKey={`telemetri-${category}`} />
              </div>
            </section>
          ))}

          {data && data.available && data.panels.length === 0 && (
            <section className={cn(panelClasses, "col-span-full")}>
              <EmptyState
                title="Belum ada grafik pada kategori ini"
                description="Pastikan layanan website atau perangkat pada kategori ini aktif dan terdaftar"
              />
            </section>
          )}
        </div>
      )}
    </>
  );
}

export default function TelemetryPage() {
  return (
    <Suspense
      fallback={<div className="p-8 text-ink-600">Memuat halaman telemetri…</div>}
    >
      <TelemetryContent />
    </Suspense>
  );
}
