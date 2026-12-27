"use client";

import {Suspense, useEffect, useMemo, useState} from "react";
import Link from "next/link";
import {useRouter, useSearchParams} from "next/navigation";
import {PageHeader} from "@/components/app-shell";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {Icon} from "@/components/icons";
import {InfoTip} from "@/components/info-tip";
import {EmptyState} from "@/components/status";
import {
  Notice,
  SectionDividerHeader,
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
} from "@/components/ui";
import {api, formatBytes} from "@/lib/api";
import {cn} from "@/lib/cn";
import {useMonitoraDataRefresh} from "@/lib/events";
import {formatSystemNoticeMessage, getPanelReadingHint} from "@/lib/layperson-ui";
import {FULL_WIDTH_PANELS, RANGE_OPTIONS, parseRange} from "@/lib/telemetry-ui";
import type {
  Device,
  MountedArchiveSummaryResponse,
  TelemetryPanel,
  TelemetryRangeKey,
  TelemetrySeries,
  User,
} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";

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

const SNMP_PORT_PANEL_IDS = new Set(["network-snmp-traffic", "network-snmp-errors"]);

interface PanelPortContext {
  filteredPanel: TelemetryPanel;
  panelInterfaces: string[];
  activePort: string | null;
  portMode: "wan" | "lan" | "all" | "none";
}

interface GroupedTelemetrySection {
  key: string;
  device: Device | null;
  title: string;
  description: string;
  countLabel: string;
  emptyTitle: string;
  emptyDescription: string;
  panels: Array<{originalId: string; device: Device | null; context: PanelPortContext}>;
}

function extractInterfaceFromSeries(series: TelemetrySeries): string {
  const parts = series.key.split("|");
  return parts.length >= 3 && parts[2] ? parts[2].trim() : "";
}

function isWanLikeInterface(ifName: string, device: Device | null): boolean {
  const lower = ifName.trim().toLowerCase();
  if (!lower) return false;
  if (device?.wan_if_name && device.wan_if_name.trim().toLowerCase() === lower) {
    return true;
  }
  const hasIspSlot = (device?.port_occupancy ?? []).some(
    (slot) => slot.state === "isp" && slot.if_name.trim().toLowerCase() === lower,
  );
  if (hasIspSlot) return true;
  return /(\bwan\b|\bisp\b|indihome|biznet|icon\+|astinet|telkom|starlink)/i.test(ifName);
}

function pickPrimaryInterface(interfaces: string[], device: Device | null): string | null {
  if (interfaces.length === 0) return null;

  const wanName = device?.wan_if_name?.trim().toLowerCase();
  if (wanName) {
    const exactWan = interfaces.find((iface) => iface.trim().toLowerCase() === wanName);
    if (exactWan) return exactWan;
  }

  const ispSlot = (device?.port_occupancy ?? []).find((slot) => slot.state === "isp" && slot.if_name);
  if (ispSlot) {
    const matchSlot = interfaces.find(
      (iface) => iface.trim().toLowerCase() === ispSlot.if_name.trim().toLowerCase(),
    );
    if (matchSlot) return matchSlot;
  }

  const wanByPattern = interfaces.find((iface) => isWanLikeInterface(iface, device));
  if (wanByPattern) return wanByPattern;

  const primaryPortPattern = interfaces.find((iface) =>
    /^(ether1|eth0|ge-0\/0\/0|gi0\/0|sfp-?sfpplus1|sfp1)\b/i.test(iface),
  );
  if (primaryPortPattern) return primaryPortPattern;

  const physicalFallback = interfaces.find(
    (iface) => !/^(lo|loopback|bridge|vlan|docker|veth|br-)/i.test(iface),
  );
  return physicalFallback ?? interfaces[0];
}

function sortInterfacesWithWanFirst(interfaces: string[], device: Device | null): string[] {
  return [...interfaces].sort((a, b) => {
    const aWan = isWanLikeInterface(a, device) ? 0 : 1;
    const bWan = isWanLikeInterface(b, device) ? 0 : 1;
    if (aWan !== bWan) return aWan - bWan;
    return a.localeCompare(b, "id-ID", {numeric: true});
  });
}

function resolvePanelPortContext(
  panel: TelemetryPanel,
  originalId: string,
  device: Device | null,
  selectedInterface: string,
  perDevicePortOverride: Record<number, string>,
): PanelPortContext {
  if (!SNMP_PORT_PANEL_IDS.has(originalId)) {
    return {
      filteredPanel: panel,
      panelInterfaces: [],
      activePort: null,
      portMode: "none",
    };
  }

  const uniqueIfaces = Array.from(
    new Set(panel.series.map(extractInterfaceFromSeries).filter(Boolean)),
  );
  if (uniqueIfaces.length === 0) {
    return {
      filteredPanel: panel,
      panelInterfaces: [],
      activePort: null,
      portMode: "none",
    };
  }

  const panelInterfaces = sortInterfacesWithWanFirst(uniqueIfaces, device);
  const override = device != null ? perDevicePortOverride[device.id] : undefined;

  let activePort: string | null = null;
  if (override === "__all__") {
    activePort = null;
  } else if (override && panelInterfaces.includes(override)) {
    activePort = override;
  } else if (selectedInterface === "__all__" || selectedInterface === "__top6__") {
    activePort = null;
  } else if (selectedInterface !== "__auto__") {
    activePort = panelInterfaces.includes(selectedInterface)
      ? selectedInterface
      : pickPrimaryInterface(panelInterfaces, device);
  } else {
    activePort = pickPrimaryInterface(panelInterfaces, device);
  }

  if (activePort == null) {
    const subtitle =
      selectedInterface === "__top6__" && !override
        ? "6 port paling sibuk"
        : `Semua port aktif (${panelInterfaces.length} port)`;
    return {
      filteredPanel: {...panel, subtitle},
      panelInterfaces,
      activePort: null,
      portMode: "all",
    };
  }

  const filteredSeries = panel.series.filter(
    (series) => extractInterfaceFromSeries(series) === activePort,
  );
  const finalSeries = filteredSeries.length > 0 ? filteredSeries : panel.series;
  const wanFlag = isWanLikeInterface(activePort, device);

  return {
    filteredPanel: {
      ...panel,
      subtitle: wanFlag
        ? `Fokus port ${activePort} · Jalur Internet/ISP`
        : `Fokus port ${activePort} · Jaringan lokal (LAN)`,
      series: finalSeries,
    },
    panelInterfaces,
    activePort,
    portMode: wanFlag ? "wan" : "lan",
  };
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

function TelemetryPanelCard({
  originalId,
  device,
  context,
  selectedInterface,
  headingLevel,
  onPickPort,
}: {
  originalId: string;
  device: Device | null;
  context: PanelPortContext;
  selectedInterface: string;
  headingLevel: "h2" | "h3";
  onPickPort: (deviceId: number | null, portValue: string) => void;
}) {
  const {filteredPanel, panelInterfaces, activePort, portMode} = context;
  const isTrafficPanel = originalId === "network-snmp-traffic";
  const showPortControls = isTrafficPanel && panelInterfaces.length > 0;
  const Heading = headingLevel;

  const directionLegend =
    portMode === "wan"
      ? {inLabel: "Download dari Internet", outLabel: "Upload ke Internet"}
      : portMode === "lan"
        ? {inLabel: "Data dari Perangkat Kantor", outLabel: "Data ke Perangkat Kantor"}
        : {inLabel: "Data Masuk Port", outLabel: "Data Keluar Port"};

  const readingHint = getPanelReadingHint(originalId, filteredPanel.unit);

  return (
    <section
      className={cn(panelClasses, FULL_WIDTH_PANELS.has(originalId) && "col-span-full")}
    >
      <div className={panelHeaderClasses}>
        <div>
          <Heading className={panelTitleClasses}>{filteredPanel.title}</Heading>
          <p className={panelSubtitleClasses}>{filteredPanel.subtitle}</p>
          {readingHint && !showPortControls && (
            <p className="mt-1 mb-0 text-[11.5px] leading-4 text-blue-700/90">{readingHint}</p>
          )}
        </div>
        {showPortControls && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pilih port grafik">
            {panelInterfaces.map((iface) => {
              const isSelected = activePort === iface;
              const isWan = isWanLikeInterface(iface, device);
              const matchedSlot = (device?.port_occupancy ?? []).find(
                (slot) =>
                  slot.if_name.trim().toLowerCase() === iface.trim().toLowerCase() &&
                  Boolean(slot.occupant_device_name),
              );
              const occupantName = matchedSlot?.occupant_device_name?.trim() || "";
              return (
                <button
                  key={iface}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onPickPort(device?.id ?? null, iface)}
                  className={cn(
                    "h-7 px-2.5 rounded-md border text-[12px] font-medium cursor-pointer whitespace-nowrap transition-[color,background-color,border-color] duration-150 ease-[var(--ease-tactile)] t-press",
                    isSelected
                      ? "bg-navy-900 text-white border-navy-900"
                      : "bg-surface text-ink-700 border-line-strong hover:bg-surface-subtle hover:text-ink-900",
                  )}
                >
                  <span>{iface}</span>
                  {occupantName && (
                    <span className={cn("ml-1 text-[11px]", isSelected ? "text-aqua-300" : "text-ink-500")}>
                      · {occupantName}
                    </span>
                  )}
                  {isWan && (
                    <span className={cn("ml-1 text-[11px]", isSelected ? "text-aqua-300" : "text-blue-700")}>
                      · Internet/ISP
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={activePort === null && selectedInterface !== "__top6__"}
              onClick={() => onPickPort(device?.id ?? null, "__all__")}
              className={cn(
                "h-7 px-2.5 rounded-md border text-[12px] font-medium cursor-pointer whitespace-nowrap transition-[color,background-color,border-color] duration-150 ease-[var(--ease-tactile)] t-press",
                activePort === null && selectedInterface !== "__top6__"
                  ? "bg-navy-900 text-white border-navy-900"
                  : "bg-surface text-ink-600 border-line hover:bg-surface-subtle hover:text-ink-900",
              )}
            >
              Semua Port
            </button>
          </div>
        )}
      </div>

      <div className={panelBodyClasses}>
        {showPortControls && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-surface-subtle border border-line text-[12px] leading-5 text-ink-700 flex items-center gap-1.5 flex-wrap">
            {portMode === "wan" && activePort ? (
              <span>
                Jalur Internet ({activePort}): Garis Hijau = Download dari Internet · Garis Oranye = Upload ke Internet.
              </span>
            ) : portMode === "lan" && activePort ? (
              <span>
                Port Lokal ({activePort}): Garis Hijau = Data dari Perangkat Kantor · Garis Oranye = Data ke Perangkat Kantor.
              </span>
            ) : (
              <span>
                Menampilkan semua port sekaligus. Pilih salah satu tombol port di kanan atas agar grafik arah data terpisah lebih jelas.
              </span>
            )}
            <InfoTip
              label="Download dan Upload"
              align="left"
              content="Download = data masuk dari internet ke kantor (misalnya membuka website atau mengunduh file). Upload = data keluar dari kantor ke internet (misalnya mengirim lampiran atau rapat video)."
            />
          </div>
        )}
        <UPlotChart
          panel={filteredPanel}
          height={240}
          syncKey="telemetri-network"
          directionLegend={isTrafficPanel ? directionLegend : undefined}
        />
      </div>
    </section>
  );
}

function TelemetryContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [devices, setDevices] = useState<Device[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [selectedInterface, setSelectedInterface] = useState<string>("__auto__");
  const [perDevicePortOverride, setPerDevicePortOverride] = useState<Record<number, string>>({});
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date(Date.now() - 30 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [mountedArchives, setMountedArchives] = useState<MountedArchiveSummaryResponse | null>(
    null,
  );

  const urlStartParam = searchParams.get("start");
  const urlEndParam = searchParams.get("end");

  useEffect(() => {
    if (urlStartParam && /^\d{4}-\d{2}-\d{2}$/.test(urlStartParam)) {
      setCustomStartDate(urlStartParam);
    }
    if (urlEndParam && /^\d{4}-\d{2}-\d{2}$/.test(urlEndParam)) {
      setCustomEndDate(urlEndParam);
    }
  }, [urlEndParam, urlStartParam]);

  useEffect(() => {
    void Promise.all([
      api<Device[]>("/devices"),
      api<User>("/auth/me"),
      api<MountedArchiveSummaryResponse>("/archives/mounted-summary").catch(() => null),
    ]).then(([deviceData, currentUser, mountedData]) => {
      setDevices(deviceData);
      setUser(currentUser);
      setMountedArchives(mountedData);
    });
  }, []);

  useMonitoraDataRefresh(() => {
    void api<Device[]>("/devices").then(setDevices);
  });

  const isAdmin = user?.role === "admin";
  const rangeKey = parseRange(searchParams.get("range"));
  const rawDeviceId = searchParams.get("device");
  const selectedDeviceId = rawDeviceId && /^\d+$/.test(rawDeviceId) ? Number(rawDeviceId) : null;

  const filteredDevices = useMemo(
    () =>
      devices.filter(
        (d) =>
          d.is_active &&
          !d.archived_at &&
          d.prometheus_job !== "none" &&
          ["router", "switch", "access_point", "hypervisor"].includes(d.kind),
      ),
    [devices],
  );

  const effectiveDeviceId = useMemo(() => {
    if (selectedDeviceId == null) return null;
    return filteredDevices.some((d) => d.id === selectedDeviceId) ? selectedDeviceId : null;
  }, [filteredDevices, selectedDeviceId]);

  const effectiveDevice = useMemo(
    () => filteredDevices.find((d) => d.id === effectiveDeviceId) ?? null,
    [filteredDevices, effectiveDeviceId],
  );

  const snmpDeviceCount = useMemo(
    () => filteredDevices.filter((d) => d.prometheus_job === "snmp").length,
    [filteredDevices],
  );

  const endpoint = useMemo(() => {
    if (!isAdmin) return null;
    const category =
      effectiveDevice?.kind === "hypervisor" && effectiveDevice.prometheus_job === "node"
        ? "linux"
        : effectiveDevice?.kind === "hypervisor" && effectiveDevice.prometheus_job === "windows"
          ? "windows"
          : "network";
    const params = new URLSearchParams({category, range_key: rangeKey});
    if (effectiveDeviceId != null) params.set("device_id", String(effectiveDeviceId));
    if (category === "network" && selectedInterface === "__top6__") {
      params.set("interface", "__top6__");
    }
    if (rangeKey === "custom") {
      const startSec = Math.floor(new Date(`${customStartDate}T00:00:00`).getTime() / 1000);
      const endSec = Math.floor(new Date(`${customEndDate}T23:59:59`).getTime() / 1000);
      if (Number.isFinite(startSec) && Number.isFinite(endSec) && startSec < endSec) {
        params.set("start_unix", String(startSec));
        params.set("end_unix", String(endSec));
      } else {
        return null;
      }
    }
    return `/monitoring/telemetry?${params.toString()}`;
  }, [
    customEndDate,
    customStartDate,
    effectiveDevice,
    effectiveDeviceId,
    isAdmin,
    rangeKey,
    selectedInterface,
  ]);

  const {data, loading, refreshing, error, refreshNow} = useLiveTelemetry({
    endpoint,
    rangeKey,
    liveEnabled,
    enabled: Boolean(endpoint),
  });

  function updateQuery(next: {range?: TelemetryRangeKey; device?: number | null}) {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("tab");
    params.delete("host");
    if (next.range !== undefined) params.set("range", next.range);
    if (next.device !== undefined) {
      if (next.device == null) params.delete("device");
      else params.set("device", String(next.device));
    }
    const qs = params.toString();
    router.replace(qs ? `/telemetri?${qs}` : "/telemetri", {scroll: false});
  }

  function handlePickPortPill(deviceId: number | null, portValue: string) {
    if (effectiveDeviceId != null || snmpDeviceCount <= 1 || deviceId == null) {
      setPerDevicePortOverride({});
      setSelectedInterface(portValue);
      return;
    }
    setPerDevicePortOverride((prev) => ({...prev, [deviceId]: portValue}));
  }

  const shouldGroupNetworkByDevice = isAdmin && effectiveDeviceId === null;

  const groupedTelemetrySections = useMemo<GroupedTelemetrySection[]>(() => {
    if (!shouldGroupNetworkByDevice) return [];
    const sourcePanels = data?.panels ?? [];
    const sortedNetworkDevices = [...filteredDevices].sort((a, b) => {
      const orderDiff = (NETWORK_KIND_ORDER[a.kind] ?? 9) - (NETWORK_KIND_ORDER[b.kind] ?? 9);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name, "id-ID");
    });
    const knownIds = new Set(sortedNetworkDevices.map((d) => d.id));

    const sections: GroupedTelemetrySection[] = sortedNetworkDevices.map((dev) => {
      const sliced = slicePanelsForSection(
        sourcePanels,
        `net-${dev.id}`,
        (deviceId) => deviceId === dev.id,
      );
      const panels = sliced.map(({originalId, panel}) => ({
        originalId,
        device: dev,
        context: resolvePanelPortContext(
          panel,
          originalId,
          dev,
          selectedInterface,
          perDevicePortOverride,
        ),
      }));
      const kindLabel = NETWORK_KIND_LABEL[dev.kind] ?? dev.kind;
      const metaParts = [kindLabel, dev.address, dev.location].filter(Boolean);
      return {
        key: `net-${dev.id}`,
        device: dev,
        title: dev.name,
        description: metaParts.join(" · "),
        countLabel: `${panels.length} grafik`,
        emptyTitle: "Belum ada data grafik untuk perangkat ini",
        emptyDescription:
          "Perangkat jaringan ini belum mengirim sampel metrik pada rentang waktu terpilih",
        panels,
      };
    });

    const unmappedSliced = slicePanelsForSection(
      sourcePanels,
      "net-other",
      (deviceId) => deviceId == null || !knownIds.has(deviceId),
    );
    if (unmappedSliced.length > 0) {
      const panels = unmappedSliced.map(({originalId, panel}) => ({
        originalId,
        device: null,
        context: resolvePanelPortContext(
          panel,
          originalId,
          null,
          selectedInterface,
          perDevicePortOverride,
        ),
      }));
      sections.push({
        key: "net-other",
        device: null,
        title: "Perangkat Jaringan Lainnya",
        description: "Metrik target yang belum terpetakan ke daftar perangkat",
        countLabel: `${panels.length} grafik`,
        emptyTitle: "Belum ada data grafik",
        emptyDescription: "",
        panels,
      });
    }

    return sections;
  }, [data, filteredDevices, perDevicePortOverride, selectedInterface, shouldGroupNetworkByDevice]);

  const singleDevicePanels = useMemo(() => {
    if (shouldGroupNetworkByDevice) return [];
    return (data?.panels ?? []).map((panel) => ({
      originalId: panel.id,
      device: effectiveDevice,
      context: resolvePanelPortContext(
        panel,
        panel.id,
        effectiveDevice,
        selectedInterface,
        perDevicePortOverride,
      ),
    }));
  }, [data, effectiveDevice, perDevicePortOverride, selectedInterface, shouldGroupNetworkByDevice]);

  const trafficContexts = useMemo(() => {
    if (shouldGroupNetworkByDevice) {
      return groupedTelemetrySections.flatMap((section) =>
        section.panels
          .filter((item) => item.originalId === "network-snmp-traffic")
          .map((item) => item.context),
      );
    }
    return singleDevicePanels
      .filter((item) => item.originalId === "network-snmp-traffic")
      .map((item) => item.context);
  }, [groupedTelemetrySections, shouldGroupNetworkByDevice, singleDevicePanels]);

  const trafficExtremes = useMemo(() => {
    let dlMax: number | null = null;
    let dlMin: number | null = null;
    let ulMax: number | null = null;
    let ulMin: number | null = null;
    for (const ctx of trafficContexts) {
      for (const s of ctx.filteredPanel.series) {
        if (s.label.startsWith("Masuk · ")) {
          if (s.max != null) dlMax = dlMax == null ? s.max : Math.max(dlMax, s.max);
          if (s.min != null) dlMin = dlMin == null ? s.min : Math.min(dlMin, s.min);
        } else if (s.label.startsWith("Keluar · ")) {
          if (s.max != null) ulMax = ulMax == null ? s.max : Math.max(ulMax, s.max);
          if (s.min != null) ulMin = ulMin == null ? s.min : Math.min(ulMin, s.min);
        }
      }
    }
    if (dlMax == null && ulMax == null) return null;
    const singleMode =
      trafficContexts.length === 1 ? trafficContexts[0].portMode : "all";
    const labels =
      singleMode === "wan"
        ? {
            inMax: "Download dari Internet Tertinggi",
            inMin: "Download dari Internet Terendah",
            outMax: "Upload ke Internet Tertinggi",
            outMin: "Upload ke Internet Terendah",
          }
        : singleMode === "lan"
          ? {
              inMax: "Data dari Perangkat Kantor Tertinggi",
              inMin: "Data dari Perangkat Kantor Terendah",
              outMax: "Data ke Perangkat Kantor Tertinggi",
              outMin: "Data ke Perangkat Kantor Terendah",
            }
          : {
              inMax: "Data Masuk Port Tertinggi",
              inMin: "Data Masuk Port Terendah",
              outMax: "Data Keluar Port Tertinggi",
              outMin: "Data Keluar Port Terendah",
            };
    return {dlMax, dlMin, ulMax, ulMin, labels};
  }, [trafficContexts]);

  if (user && !isAdmin) {
    return (
      <>
        <PageHeader
          eyebrow="Grafik & tren historis"
          title="Grafik Perangkat Jaringan"
          description="Halaman grafik perangkat jaringan hanya tersedia untuk administrator"
        />
        <section className={panelClasses}>
          <EmptyState
            title="Akses terbatas untuk administrator"
            description="Untuk melihat grafik performa website, gunakan tombol Lihat Grafik pada halaman Website"
          />
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Grafik & tren historis"
        title="Grafik Perangkat Jaringan"
        description="Pantau grafik tren pemakaian internet (Download/Upload), CPU, dan memori perangkat jaringan"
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

      {mountedArchives && mountedArchives.mounted_count > 0 && (
        <Notice
          tone="info"
          mark="i"
          role="status"
          title={`${mountedArchives.mounted_count} paket data arsip lama sedang ditampilkan di grafik`}
          description={
            <>
              Data arsip tergabung otomatis ke grafik:{" "}
              {mountedArchives.archives.map((a) => a.label).join(", ")}.{" "}
              <Link href="/pengaturan?tab=archives" className="underline font-medium">
                Kelola atau lepas di Pengaturan
              </Link>
              .
            </>
          }
        />
      )}

      <section
        className="mb-5 flex flex-wrap items-center justify-between gap-3"
        aria-label="Filter dan rentang waktu telemetri"
      >
        <div className="flex flex-wrap items-center gap-2.5 max-[640px]:w-full">
          <select
            className={cn(
              inputClasses,
              "w-auto min-w-[220px] max-w-[300px] max-[640px]:w-full max-[640px]:min-w-0 max-[640px]:max-w-none bg-surface",
            )}
            aria-label="Filter perangkat jaringan"
            value={effectiveDeviceId ?? ""}
            onChange={(e) => {
              const val = e.target.value;
              setPerDevicePortOverride({});
              setSelectedInterface("__auto__");
              updateQuery({device: val ? Number(val) : null});
            }}
          >
            <option value="">Semua perangkat jaringan</option>
            {filteredDevices.map((d) => (
              <option key={d.id} value={d.id}>
                {`${d.name} (${d.address})`}
              </option>
            ))}
          </select>

          <select
            className={cn(
              inputClasses,
              "w-auto min-w-[224px] max-[640px]:w-full max-[640px]:min-w-0 bg-surface",
            )}
            aria-label="Pilih lubang port jaringan"
            value={selectedInterface}
            onChange={(e) => {
              setPerDevicePortOverride({});
              setSelectedInterface(e.target.value);
            }}
          >
            <option value="__auto__">Otomatis · Jalur Internet Utama</option>
            <option value="__all__">Semua lubang port aktif</option>
            <option value="__top6__">6 port paling sibuk</option>
            {(data?.available_interfaces ?? []).map((iface) => {
              const lower = iface.trim().toLowerCase();
              const candidates = effectiveDevice ? [effectiveDevice] : filteredDevices;
              let labelSuffix = "";
              for (const dev of candidates) {
                const slot = (dev.port_occupancy ?? []).find(
                  (s) => s.if_name.trim().toLowerCase() === lower,
                );
                if (isWanLikeInterface(iface, dev)) {
                  labelSuffix = "Jalur Internet/ISP";
                  break;
                }
                if (slot?.occupant_device_name?.trim()) {
                  labelSuffix = slot.occupant_device_name.trim();
                  break;
                }
                if (slot?.if_alias?.trim() && slot.if_alias.trim().toLowerCase() !== lower) {
                  labelSuffix = slot.if_alias.trim();
                  break;
                }
              }
              return (
                <option key={iface} value={iface}>
                  {labelSuffix ? `${iface} · ${labelSuffix}` : iface}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 max-[640px]:w-full">
          <div
            className={cn(segmentedTrackClasses, "max-w-full flex-nowrap overflow-x-auto")}
            role="group"
            aria-label="Rentang waktu"
          >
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
            <button
              type="button"
              onClick={() => {
                setLiveEnabled(false);
                updateQuery({range: "custom"});
              }}
              className={segmentedItemClasses(rangeKey === "custom")}
            >
              Pilih Tanggal
            </button>
          </div>

          {rangeKey === "custom" && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <input
                type="date"
                aria-label="Tanggal mulai"
                className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] bg-surface")}
                value={customStartDate}
                max={customEndDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
              />
              <span className="text-ink-500">s.d.</span>
              <input
                type="date"
                aria-label="Tanggal selesai"
                className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] bg-surface")}
                value={customEndDate}
                min={customStartDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
              />
            </div>
          )}

          {data && (
            <span
              className="text-[12px] leading-4 text-ink-500 font-mono tabular-nums whitespace-nowrap"
              title={`Resolusi data tiap ${data.step_seconds} detik`}
            >
              Diperbarui{" "}
              {new Intl.DateTimeFormat("id-ID", {timeStyle: "short"}).format(
                new Date(data.checked_at),
              )}
            </span>
          )}
        </div>
      </section>

      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Gagal memuat grafik" description={error} />
      )}
      {data && !data.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Mesin pemantau belum terhubung"
          description={formatSystemNoticeMessage(data.message, isAdmin)}
        />
      )}

      {trafficExtremes && (
        <section
          className={cn(
            panelClasses,
            "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line",
          )}
          aria-label="Ringkasan Trafik Tertinggi dan Terendah"
        >
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">
              {trafficExtremes.labels.inMax}
            </span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-emerald-700">
              {trafficExtremes.dlMax != null ? formatBytes(trafficExtremes.dlMax) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">
              {trafficExtremes.labels.inMin}
            </span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-ink-800">
              {trafficExtremes.dlMin != null ? formatBytes(trafficExtremes.dlMin) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">
              {trafficExtremes.labels.outMax}
            </span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-orange-700">
              {trafficExtremes.ulMax != null ? formatBytes(trafficExtremes.ulMax) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">
              {trafficExtremes.labels.outMin}
            </span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-ink-800">
              {trafficExtremes.ulMin != null ? formatBytes(trafficExtremes.ulMin) : "—"}
            </strong>
          </div>
        </section>
      )}

      {loading && !data ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Menyiapkan grafik…</div>
        </section>
      ) : shouldGroupNetworkByDevice ? (
        groupedTelemetrySections.length === 0 ? (
          <section className={panelClasses}>
            <EmptyState
              title="Belum ada grafik perangkat jaringan"
              description="Pastikan perangkat jaringan aktif dan terdaftar dengan metode monitoring SNMP atau host"
            />
          </section>
        ) : (
          <div className="grid gap-8" aria-label="Grafik telemetri per perangkat jaringan">
            {groupedTelemetrySections.map((section) => (
              <section key={section.key} aria-label={section.title}>
                <SectionDividerHeader
                  title={section.title}
                  description={section.description}
                  countLabel={section.countLabel}
                  icon="topology"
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
                    {section.panels.map(({originalId, device, context}) => (
                      <TelemetryPanelCard
                        key={context.filteredPanel.id}
                        originalId={originalId}
                        device={device}
                        context={context}
                        selectedInterface={selectedInterface}
                        headingLevel="h3"
                        onPickPort={handlePickPortPill}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="grid grid-cols-2 max-[980px]:grid-cols-1 gap-5">
          {singleDevicePanels.map(({originalId, device, context}) => (
            <TelemetryPanelCard
              key={context.filteredPanel.id}
              originalId={originalId}
              device={device}
              context={context}
              selectedInterface={selectedInterface}
              headingLevel="h2"
              onPickPort={handlePickPortPill}
            />
          ))}

          {data && data.available && data.panels.length === 0 && (
            <section className={cn(panelClasses, "col-span-full")}>
              <EmptyState
                title="Belum ada grafik pada perangkat ini"
                description="Pastikan perangkat jaringan aktif dan telah mengirim sampel metrik pada rentang waktu terpilih"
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
      fallback={<div className="p-8 text-ink-600">Memuat grafik jaringan…</div>}
    >
      <TelemetryContent />
    </Suspense>
  );
}
