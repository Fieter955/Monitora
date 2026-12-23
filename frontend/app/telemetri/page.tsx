"use client";

import {Suspense, useEffect, useMemo, useState} from "react";
import {useRouter, useSearchParams} from "next/navigation";
import {PageHeader} from "@/components/app-shell";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {Icon} from "@/components/icons";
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
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {useMonitoraDataRefresh} from "@/lib/events";
import {FULL_WIDTH_PANELS, RANGE_OPTIONS, parseRange} from "@/lib/telemetry-ui";
import type {
  Device,
  TelemetryPanel,
  TelemetryRangeKey,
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

interface GroupedTelemetrySection {
  key: string;
  title: string;
  description: string;
  countLabel: string;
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
    if (category === "network" && selectedInterface) params.set("interface", selectedInterface);
    return `/monitoring/telemetry?${params.toString()}`;
  }, [effectiveDevice, effectiveDeviceId, isAdmin, rangeKey, selectedInterface]);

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
        emptyTitle: "Belum ada data grafik",
        emptyDescription: "",
        panels: unmappedPanels,
      });
    }

    return sections;
  }, [data?.panels, filteredDevices, shouldGroupNetworkByDevice]);

  if (user && !isAdmin) {
    return (
      <>
        <PageHeader
          eyebrow="Grafik & tren historis"
          title="Telemetri Perangkat Jaringan"
          description="Halaman telemetri perangkat jaringan hanya tersedia untuk administrator"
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
        title="Telemetri Perangkat Jaringan"
        description="Analisis grafik tren CPU, memori, dan trafik SNMP perangkat jaringan"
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

      <section
        className="mb-5 flex flex-wrap items-center justify-between gap-3"
        aria-label="Filter dan rentang waktu telemetri"
      >
        <div className="flex flex-wrap items-center gap-2.5 max-[640px]:w-full">
          <select
            className={cn(inputClasses, "w-auto min-w-[220px] max-w-[300px] max-[640px]:w-full max-[640px]:min-w-0 max-[640px]:max-w-none bg-surface")}
            aria-label="Filter perangkat jaringan"
            value={effectiveDeviceId ?? ""}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedInterface("");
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
            className={cn(inputClasses, "w-auto min-w-[196px] max-[640px]:w-full max-[640px]:min-w-0 bg-surface")}
            aria-label="Interface SNMP"
            value={selectedInterface}
            onChange={(e) => setSelectedInterface(e.target.value)}
          >
            <option value="">Semua interface</option>
            <option value="__top6__">Top 6 interface tersibuk</option>
            {(data?.available_interfaces ?? []).map((iface) => (
              <option key={iface} value={iface}>
                {iface}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 max-[640px]:w-full">
          <div className={cn(segmentedTrackClasses, "max-w-full flex-nowrap overflow-x-auto")} role="group" aria-label="Rentang waktu">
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

      {loading && !data ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Menyiapkan grafik telemetri…</div>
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
                          <UPlotChart panel={panel} height={240} syncKey="telemetri-network" />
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
                <UPlotChart panel={panel} height={240} syncKey="telemetri-network" />
              </div>
            </section>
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
      fallback={<div className="p-8 text-ink-600">Memuat halaman telemetri…</div>}
    >
      <TelemetryContent />
    </Suspense>
  );
}
