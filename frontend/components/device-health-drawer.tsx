"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {MaintenanceModal} from "@/components/maintenance-modal";
import {SetupDoctorModal} from "@/components/perangkat/setup-doctor-modal";
import {
  DrawerScrim,
  buttonClasses,
  definitionListClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  eyebrowClasses,
  iconButtonClasses,
  mutedClasses,
} from "@/components/ui";
import {api, formatBits} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import {hypervisorPlatformLabel} from "@/lib/hypervisor-groups";
import {formatRemainingMaintenance} from "@/lib/telemetry-ui";
import type {Device, DeviceHealth, DeviceMetric, MonitoringSummary, NetworkPort} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";
import {Icon} from "./icons";
import {EmptyState, StatusBadge} from "./status";

const healthLabels = {
  healthy: "Sehat",
  warning: "Perlu perhatian",
  critical: "Bermasalah",
  unknown: "Belum diketahui",
};

export function DeviceHealthDrawer({
  device,
  allDevices = [],
  isAdmin = true,
  onSelectDevice,
  onClose,
}: {
  device: Device | null;
  allDevices?: Device[];
  isAdmin?: boolean;
  onSelectDevice?: (device: Device) => void;
  onClose: () => void;
}) {
  const [health, setHealth] = useState<DeviceHealth | null>(null);
  const [hostMetric, setHostMetric] = useState<DeviceMetric | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [doctorOpen, setDoctorOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [maintOverride, setMaintOverride] = useState<{
    deviceId: number;
    until: string | null;
    reason: string;
  } | null>(null);

  const telemetryEndpoint =
    device && device.prometheus_job !== "none"
      ? `/monitoring/devices/${device.id}/telemetry?range_key=1h`
      : null;
  const {data: telemetry, loading: telemetryLoading} = useLiveTelemetry({
    endpoint: telemetryEndpoint,
    rangeKey: "1h",
    liveEnabled: Boolean(telemetryEndpoint),
    enabled: Boolean(telemetryEndpoint),
  });

  useEffect(() => {
    const initial = window.setTimeout(() => {
      setHealth(null);
      setHostMetric(null);
      setAdvanced(false);
      setDoctorOpen(false);
      if (device) {
        void api<DeviceHealth>(`/devices/${device.id}/health`).then(setHealth);
        if (device.kind === "hypervisor") {
          void api<MonitoringSummary>("/monitoring/summary")
            .then((summary) => {
              setHostMetric(summary.devices.find((m) => m.device_id === device.id) ?? null);
            })
            .catch(() => null);
        }
      }
    }, 0);
    return () => window.clearTimeout(initial);
  }, [device]);

  if (!device) return null;
  const activeMaintUntil =
    maintOverride && maintOverride.deviceId === device.id
      ? maintOverride.until
      : (device.maintenance_until ?? null);
  const activeMaintReason =
    maintOverride && maintOverride.deviceId === device.id
      ? maintOverride.reason
      : (device.maintenance_reason ?? "");
  const maintLeft = formatRemainingMaintenance(activeMaintUntil);
  const status = health?.status ?? "unknown";
  const hasSetupWarning =
    status === "unknown" ||
    Boolean(
      health?.issues.some((item) =>
        ["monitoring_data_stale", "monitoring_unavailable"].includes(item.code),
      ),
    );
  const telemetryUrl = getTelemetryDeviceUrl(device);
  const hostedVms =
    device.kind === "hypervisor"
      ? allDevices.filter(
          (item) =>
            item.parent_device_id === device.id &&
            ["linux_server", "windows_server", "website"].includes(item.kind),
        )
      : [];

  return (
    <>
      <DrawerScrim label="Tutup detail perangkat" onClick={onClose} />
      <aside className={drawerClasses()} role="dialog" aria-modal="true" aria-labelledby="health-title">
        <header className={drawerHeaderClasses()}>
          <div>
            <p className={eyebrowClasses}>Kondisi perangkat</p>
            <h2 id="health-title" className={drawerTitleClasses()}>
              {device.name}
            </h2>
            <p className={drawerSubtitleClasses()}>{device.location || device.address}</p>
          </div>
          <button className={iconButtonClasses()} aria-label="Tutup" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className={drawerBodyClasses()}>
          <div className="p-4 bg-blue-50 border border-[#c4dff2] rounded-lg">
            {maintLeft && (
              <div className="mb-3 px-3 py-2 rounded-md bg-white border border-blue-200 text-[12.5px] text-blue-900">
                <strong>Mode Pemeliharaan Aktif ({maintLeft})</strong>
                {activeMaintReason ? ` — ${activeMaintReason}` : " — Alert & Telegram ditahan sementara."}
              </div>
            )}
            <StatusBadge
              status={maintLeft ? "warning" : status === "healthy" ? "online" : status}
              label={maintLeft ? "Pemeliharaan" : healthLabels[status]}
            />
            <p className="mt-3 mb-1 text-[14px]">{health?.reason || summaryFor(status)}</p>
            <small className="text-ink-500 text-[12px] tabular-nums">
              Terakhir diperiksa: {formatDate(health?.checked_at)}
            </small>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Link
                className={buttonClasses({variant: "primary"})}
                href={telemetryUrl}
                onClick={onClose}
              >
                <Icon name="telemetry" />
                <span>Buka Analisis Lengkap</span>
              </Link>
              {isAdmin && (
                <button
                  type="button"
                  className={buttonClasses(
                    {variant: "default"},
                    maintLeft
                      ? "border-blue-300 text-blue-800 bg-blue-100/70 hover:bg-blue-100"
                      : "border-line-strong text-ink-800 bg-surface hover:bg-surface-subtle",
                  )}
                  onClick={() => setMaintenanceOpen(true)}
                >
                  <Icon name="wrench" className="w-4 h-4" />
                  <span>{maintLeft ? `Pemeliharaan (${maintLeft})` : "Mode Pemeliharaan"}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className={buttonClasses(
                    {variant: "default"},
                    hasSetupWarning
                      ? "border-warning/45 text-warning bg-warning-bg/80 hover:bg-warning-bg"
                      : "border-line-strong text-ink-800 bg-surface hover:bg-surface-subtle",
                  )}
                  onClick={() => setDoctorOpen(true)}
                >
                  <Icon name="check" className="w-4 h-4" />
                  <span>Diagnosa Setup &amp; SNMP</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className={buttonClasses(
                    {variant: "default"},
                    maintLeft
                      ? "border-blue-300 text-blue-800 bg-blue-100/70 hover:bg-blue-100"
                      : "border-line-strong text-ink-800 bg-surface hover:bg-surface-subtle",
                  )}
                  onClick={() => setMaintenanceOpen(true)}
                >
                  <Icon name="wrench" className="w-4 h-4" />
                  <span>{maintLeft ? `Pemeliharaan (${maintLeft})` : "Mode Pemeliharaan"}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className={buttonClasses(
                    {variant: "default"},
                    "border-blue-600/35 text-blue-700 bg-surface hover:bg-blue-50/70",
                  )}
                  onClick={() => {
                    const target = device;
                    onClose();
                    openMonitoraAssistant({
                      newSession: true,
                      context: {
                        page: "/perangkat",
                        device_id: target.id,
                        device_name: target.web_name || target.name,
                        location_name: target.location || undefined,
                      },
                      prompt: `Diagnosa kondisi "${target.web_name || target.name}". Jalankan uji koneksi live (live probe), cek jalur topologi hulu-hilir, dan tampilkan analisis bila ada anomali.`,
                    });
                  }}
                >
                  <Icon name="sparkles" className="w-4 h-4" />
                  <span>Diagnosa &amp; Uji Live (AI)</span>
                </button>
              )}
            </div>
          </div>

          {device.kind === "hypervisor" && (
            <section className="mt-6" aria-labelledby="host-overall-title">
              <div className="mb-3">
                <h3 id="host-overall-title" className="m-0 text-[15px] font-semibold">
                  Kondisi server fisik keseluruhan
                </h3>
                <p className="mt-0.5 mb-0 text-ink-500 text-[12px]">
                  Platform: {hypervisorPlatformLabel(device.hypervisor_host)} ·{" "}
                  {hostedVms.length} VM tertaut
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5 p-3 bg-surface-subtle border border-line rounded-lg text-center">
                <div>
                  <span className="block text-[11px] text-ink-500">CPU Host</span>
                  <strong className="text-[15px] font-bold text-ink-900 tabular-nums">
                    {hostMetric?.cpu_percent != null ? `${hostMetric.cpu_percent}%` : "—"}
                  </strong>
                </div>
                <div>
                  <span className="block text-[11px] text-ink-500">Memori Host</span>
                  <strong className="text-[15px] font-bold text-ink-900 tabular-nums">
                    {hostMetric?.memory_percent != null ? `${hostMetric.memory_percent}%` : "—"}
                  </strong>
                </div>
                <div>
                  <span className="block text-[11px] text-ink-500">Storage Host</span>
                  <strong className="text-[15px] font-bold text-ink-900 tabular-nums">
                    {hostMetric?.disk_percent != null ? `${hostMetric.disk_percent}%` : "—"}
                  </strong>
                </div>
              </div>

              <div className="mt-4">
                <h4 className="m-0 mb-2 text-[13px] font-semibold text-ink-900">
                  VM di server fisik ini ({hostedVms.length})
                </h4>
                {hostedVms.length === 0 ? (
                  <p className={cn(mutedClasses, "text-[12px]")}>
                    Belum ada VM yang ditautkan ke server fisik ini. Tautkan melalui menu Website.
                  </p>
                ) : (
                  <div className="grid gap-1.5">
                    {hostedVms.map((vm) => (
                      <div
                        key={vm.id}
                        className="flex items-center justify-between gap-2 p-2.5 bg-surface border border-line rounded-lg"
                      >
                        <div className="min-w-0">
                          <strong className="block text-[13px] font-semibold text-ink-900 truncate">
                            {vm.web_name || vm.name}
                          </strong>
                          <small className="block text-[11.5px] text-ink-500 truncate">
                            {vm.name} · {vm.address || vm.web_url}
                          </small>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {onSelectDevice ? (
                            <button
                              type="button"
                              className={buttonClasses({size: "sm"})}
                              onClick={() => onSelectDevice(vm)}
                            >
                              Detail
                            </button>
                          ) : (
                            <Link
                              href={`/website?device=${vm.id}`}
                              onClick={onClose}
                              className={buttonClasses({size: "sm"})}
                            >
                              Grafik
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="mt-6" aria-labelledby="drawer-telemetry-title">
            <div className="mb-3">
              <h3 id="drawer-telemetry-title" className="m-0 text-[15px] font-semibold">
                Tren performa (1 jam · Live 15 dtk)
              </h3>
              <p className="mt-0.5 mb-0 text-ink-500 text-[12px]">
                Grafik historis singkat langsung dari Prometheus
              </p>
            </div>
            {telemetryLoading && !telemetry ? (
              <p className={mutedClasses}>Memuat grafik performa…</p>
            ) : !telemetry?.available || telemetry.panels.length === 0 ? (
              <EmptyState
                title="Grafik belum tersedia"
                description={telemetry?.message || "Prometheus belum merekam sampel untuk perangkat ini"}
              />
            ) : (
              <div className="grid gap-4">
                {telemetry.panels.slice(0, 2).map((panel) => (
                  <div key={panel.id} className="p-3 bg-surface border border-line rounded-lg">
                    <p className="m-0 mb-2 text-[13px] font-medium text-ink-900">{panel.title}</p>
                    <UPlotChart
                      panel={panel}
                      height={145}
                      syncKey={`drawer-${device.id}`}
                      compact
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-6" aria-labelledby="physical-title">
            <h3 id="physical-title" className="m-0 mb-3 text-[15px] font-semibold">
              Lokasi fisik
            </h3>
            <dl className={cn(definitionListClasses, "text-[12px]")}>
              <div>
                <dt>Rak/patokan</dt>
                <dd>{device.physical_group || "Belum dicatat"}</dd>
              </div>
              <div>
                <dt>Posisi</dt>
                <dd>{device.physical_position || "Belum dicatat"}</dd>
              </div>
            </dl>
            <div className="mt-3">
              <Link
                className={buttonClasses({size: "sm"})}
                href={`/peta?device=${device.id}`}
                onClick={onClose}
              >
                <Icon name="map" />
                Lihat di denah
              </Link>
            </div>
          </section>

          <section className="mt-6" aria-labelledby="action-title">
            <h3 id="action-title" className="m-0 mb-3 text-[15px] font-semibold">
              Yang perlu diperiksa
            </h3>
            {!health ? (
              <p className={mutedClasses}>Memuat kondisi terbaru…</p>
            ) : health.issues.length === 0 ? (
              <EmptyState
                title="Tidak ada masalah aktif"
                description="Semua pemeriksaan yang tersedia dalam kondisi normal."
              />
            ) : (
              <div className="grid gap-2">
                {health.issues.map((issue, index) => (
                  <article
                    className={cn(
                      "grid grid-cols-[25px_1fr] gap-[10px] p-[11px] border border-l-[3px] rounded-[5px]",
                      issue.severity === "critical"
                        ? "text-[#762018] bg-danger-bg border-[#efbdb8] border-l-danger"
                        : "border-[#ead09a] border-l-warning bg-warning-bg",
                    )}
                    key={`${issue.code}-${issue.port_id}-${index}`}
                  >
                    <span
                      aria-hidden="true"
                      className="size-[22px] grid place-items-center border border-current rounded-full font-black"
                    >
                      !
                    </span>
                    <div>
                      <strong className="text-[13px] font-bold">{issue.title}</strong>
                      <p className="mt-[2px] mb-0 text-[12px]">{issue.detail}</p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {health && health.ports.length > 0 && (
            <section className="mt-6" aria-labelledby="ports-title">
              <div className="mb-3">
                <h3 id="ports-title" className="m-0 text-[15px] font-semibold">
                  Port dan koneksi
                </h3>
                <p className="mt-0.5 mb-0 text-ink-500 text-[13px]">
                  {health.ports.length} interface ditemukan
                </p>
              </div>
              <div className="grid border border-line rounded-lg overflow-hidden">
                {health.ports.map((port) => (
                  <PortRow port={port} key={port.id} />
                ))}
              </div>
            </section>
          )}

          <section className="mt-6">
            <button
              className="w-full flex justify-between py-3 text-blue-700 bg-transparent border-0 border-t border-line font-medium cursor-pointer"
              onClick={() => setAdvanced((value) => !value)}
              aria-expanded={advanced}
            >
              <span>Detail lanjutan</span>
              <span aria-hidden="true">{advanced ? "−" : "+"}</span>
            </button>
            {advanced && (
              <dl className={cn(definitionListClasses, "text-[12px]")}>
                <div>
                  <dt>Alamat</dt>
                  <dd>{device.address}</dd>
                </div>
                <div>
                  <dt>Level monitoring</dt>
                  <dd>{device.monitoring_level}</dd>
                </div>
                <div>
                  <dt>ID LibreNMS</dt>
                  <dd>{device.librenms_device_id ?? "—"}</dd>
                </div>
                <div>
                  <dt>Kemampuan</dt>
                  <dd>{Object.keys(device.capabilities).join(", ") || "Belum diaudit"}</dd>
                </div>
                <div>
                  <dt>Target Prometheus</dt>
                  <dd>
                    <code>{device.prometheus_target}</code>
                  </dd>
                </div>
              </dl>
            )}
          </section>
        </div>
      </aside>
      {doctorOpen && (
        <SetupDoctorModal
          device={device}
          onClose={() => setDoctorOpen(false)}
          onCloseParentDrawer={onClose}
        />
      )}
      {maintenanceOpen && (
        <MaintenanceModal
          device={{
            id: device.id,
            name: device.name,
            maintenance_until: activeMaintUntil,
            maintenance_reason: activeMaintReason,
          }}
          onClose={() => setMaintenanceOpen(false)}
          onUpdated={(updated) => {
            setMaintOverride({
              deviceId: updated.id,
              until: updated.maintenance_until ?? null,
              reason: updated.maintenance_reason ?? "",
            });
            setMaintenanceOpen(false);
          }}
        />
      )}
    </>
  );
}

function PortRow({port}: {port: NetworkPort}) {
  const conditionLabels: Record<string, string> = {
    healthy: "Aktif",
    normal_empty: "Kosong normal",
    disconnected: "Terputus",
    unexpected_active: "Asing aktif",
    unknown: "Belum diketahui",
  };
  return (
    <article
      className={cn(
        "grid grid-cols-[minmax(130px,1fr)_110px_auto] max-[620px]:grid-cols-[1fr_auto] gap-3 items-center p-3 border-b border-line last:border-0",
        port.condition === "disconnected" && "bg-danger-bg",
        port.condition === "unexpected_active" && "bg-warning-bg",
      )}
    >
      <div>
        <strong className="block font-medium text-[13px]">{port.name}</strong>
        <span className="block text-ink-500 text-[12px]">
          {port.expectation_label || port.alias || expectationLabel(port.expectation)}
        </span>
      </div>
      <div className="text-right max-[620px]:text-left tabular-nums">
        <strong className="block font-medium text-[13px]">
          {formatBits(Math.max(port.rx_bps ?? 0, port.tx_bps ?? 0))}
        </strong>
        <span className="block text-ink-500 text-[12px]">
          {port.utilization_percent == null ? "—" : `${port.utilization_percent}% kapasitas`}
        </span>
      </div>
      <StatusBadge
        className="max-[620px]:col-span-full max-[620px]:w-full"
        status={
          port.condition === "healthy"
            ? "online"
            : port.condition === "disconnected"
              ? "critical"
              : port.condition === "unexpected_active"
                ? "warning"
                : "unknown"
        }
        label={conditionLabels[port.condition] ?? port.condition}
      />
    </article>
  );
}

function expectationLabel(value: NetworkPort["expectation"]) {
  return value === "required"
    ? "Port wajib"
    : value === "spare"
      ? "Port cadangan"
      : "Diabaikan";
}

function summaryFor(status: DeviceHealth["status"]) {
  if (status === "healthy") return "Seluruh pemeriksaan yang tersedia berjalan normal.";
  if (status === "critical") return "Ada gangguan yang perlu segera ditindaklanjuti.";
  if (status === "warning") return "Ada perubahan yang perlu dikonfirmasi oleh tim IT.";
  return "Data monitoring perangkat belum tersedia.";
}

function formatDate(value: string | null | undefined) {
  return value
    ? new Intl.DateTimeFormat("id-ID", {dateStyle: "medium", timeStyle: "short"}).format(
        new Date(value),
      )
    : "belum tersedia";
}

function getTelemetryDeviceUrl(device: Device): string {
  if (["linux_server", "windows_server", "website"].includes(device.kind)) {
    return `/website?device=${device.id}`;
  }
  if (["router", "switch", "access_point", "hypervisor"].includes(device.kind)) {
    return `/telemetri?device=${device.id}`;
  }
  return "/telemetri";
}
