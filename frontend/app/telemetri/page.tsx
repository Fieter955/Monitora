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
import {api, formatBytes} from "@/lib/api";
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
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date(Date.now() - 30 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );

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
  }, [customEndDate, customStartDate, effectiveDevice, effectiveDeviceId, isAdmin, rangeKey, selectedInterface]);

  const {data, loading, refreshing, error, refreshNow} = useLiveTelemetry({
    endpoint,
    rangeKey,
    liveEnabled,
    enabled: Boolean(endpoint),
  });

  const trafficExtremes = useMemo(() => {
    const trafficPanels = (data?.panels ?? []).filter((p) => p.id.includes("snmp-traffic"));
    let dlMax: number | null = null;
    let dlMin: number | null = null;
    let ulMax: number | null = null;
    let ulMin: number | null = null;
    for (const panel of trafficPanels) {
      for (const s of panel.series) {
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
    return {dlMax, dlMin, ulMax, ulMin};
  }, [data?.panels]);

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

      {trafficExtremes && (
        <section
          className={cn(panelClasses, "mb-5 grid grid-cols-4 max-[820px]:grid-cols-2 divide-x divide-line max-[820px]:divide-x-0 max-[820px]:gap-px max-[820px]:bg-line")}
          aria-label="Ringkasan Upload dan Download Tertinggi Terendah"
        >
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">Download (Masuk) Tertinggi</span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-emerald-700">
              {trafficExtremes.dlMax != null ? formatBytes(trafficExtremes.dlMax) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">Download (Masuk) Terendah</span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-ink-800">
              {trafficExtremes.dlMin != null ? formatBytes(trafficExtremes.dlMin) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">Upload (Keluar) Tertinggi</span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-orange-700">
              {trafficExtremes.ulMax != null ? formatBytes(trafficExtremes.ulMax) : "—"}
            </strong>
          </div>
          <div className="p-3.5 bg-surface">
            <span className="block text-[11.5px] text-ink-500">Upload (Keluar) Terendah</span>
            <strong className="mt-1 block text-[18px] font-semibold font-mono tabular-nums text-ink-800">
              {trafficExtremes.ulMin != null ? formatBytes(trafficExtremes.ulMin) : "—"}
            </strong>
          </div>
        </section>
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
