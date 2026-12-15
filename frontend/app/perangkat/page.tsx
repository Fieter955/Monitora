"use client";

import Link from "next/link";
import {useCallback, useEffect, useMemo, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {DeviceHealthDrawer} from "@/components/device-health-drawer";
import {DeviceWizardDrawer, kindLabels} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  iconButtonClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tableActionsClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {hypervisorPlatformLabel} from "@/lib/hypervisor-groups";
import {locationPathForId} from "@/lib/location-map";
import type {Device, Location, SystemCapabilities, User} from "@/lib/types";

const NETWORK_PORT_KINDS = new Set(["router", "switch", "access_point", "hub"]);

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Device | null | undefined>(undefined);
  const [message, setMessage] = useState("");
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const [deviceData, me, locationData, capabilityData] = await Promise.all([
        api<Device[]>("/devices"),
        api<User>("/auth/me"),
        api<Location[]>("/locations"),
        api<SystemCapabilities>("/system/capabilities"),
      ]);
      setDevices(deviceData);
      setUser(me);
      setLocations(locationData);
      setCapabilities(capabilityData);
      if (!quiet) {
        const requested = Number(new URLSearchParams(window.location.search).get("device"));
        if (requested) setSelectedDevice(deviceData.find((item) => item.id === requested) ?? null);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  const deviceById = useMemo(
    () => new Map<number, Device>(devices.map((item) => [item.id, item])),
    [devices],
  );

  const usedPortsByDevice = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of devices) {
      if (item.uplink_type === "device" && item.uplink_device_id != null) {
        counts.set(item.uplink_device_id, (counts.get(item.uplink_device_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [devices]);

  const vmCountByHost = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of devices) {
      if (item.parent_device_id != null) {
        counts.set(item.parent_device_id, (counts.get(item.parent_device_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [devices]);

  const hasBuilding = useMemo(
    () => locations.some((location) => location.kind === "building"),
    [locations],
  );

  const physicalDevices = useMemo(
    () =>
      devices.filter(
        (device) =>
          device.kind !== "website" &&
          !device.web_name &&
          !device.web_url &&
          (device.kind === "hypervisor" || !device.hypervisor_host),
      ),
    [devices],
  );

  async function remove(device: Device) {
    if (
      !window.confirm(
        `Arsipkan ${device.name}? Perangkat hilang dari inventaris & peta tetapi histori tetap disimpan.`,
      )
    ) {
      return;
    }
    await api(`/devices/${device.id}`, {method: "DELETE"});
    setMessage(`${device.name} telah diarsipkan.`);
    await load();
  }

  const isAdmin = user?.role === "admin";
  if (user && !isAdmin) {
    return (
      <>
        <PageHeader
          eyebrow="Inventaris Fisik"
          title="Perangkat Jaringan & Server Fisik"
          description="Halaman manajemen perangkat fisik hanya tersedia untuk Administrator"
        />
        <Notice
          tone="warning"
          mark="!"
          title="Akses terbatas untuk Administrator"
          description="Gunakan menu Website atau Telemetri untuk memantau status layanan web"
        />
        <div className="mt-4">
          <Link className={buttonClasses({variant: "primary"})} href="/website">
            <Icon name="globe" />
            Buka Layanan Website
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Inventaris Fisik"
        title="Perangkat"
        description="Daftarkan seluruh perangkat fisik jaringan (router, switch, access point, hub, CCTV) serta server fisik penampung VM"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link className={buttonClasses()} href="/peta">
              <Icon name="map" />
              Buka Peta
            </Link>
            <button
              className={buttonClasses()}
              onClick={() => void load(true)}
              disabled={refreshing}
            >
              <Icon name="refresh" />
              {refreshing ? "Memperbarui…" : "Perbarui data"}
            </button>
            {isAdmin && (
              <button
                className={buttonClasses({variant: "primary"})}
                onClick={() => setEditing(null)}
                disabled={!hasBuilding}
                title={
                  hasBuilding
                    ? "Daftarkan perangkat fisik baru"
                    : "Buat minimal satu Gedung di menu Peta terlebih dahulu"
                }
              >
                <Icon name="plus" />
                Tambah perangkat
              </button>
            )}
          </div>
        }
      />

      {message && (
        <Notice role="status" title="Inventaris diperbarui" description={message} />
      )}

      {!loading && !hasBuilding && (
        <Notice
          tone="warning"
          mark="!"
          title="Peta Gedung belum didefinisikan"
          description="Perangkat hanya dapat ditambahkan setelah peta memiliki minimal satu Gedung agar perangkat terhubung dengan lokasi dan topologi LAN."
          action={
            <Link className={buttonClasses({variant: "primary", size: "sm"})} href="/peta">
              <Icon name="map" />
              Buat Gedung di Peta
            </Link>
          }
        />
      )}

      {capabilities?.deployment_profile === "windows_native" && (
        <Notice
          title="Mode Windows native"
          description="Monitoring host, website, ICMP, SNMP, ISP, dan Telemetri aktif"
        />
      )}

      <section className={panelClasses} aria-labelledby="device-table-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="device-table-title" className={panelTitleClasses}>
              Daftar perangkat jaringan &amp; server fisik
            </h2>
            <p className={panelSubtitleClasses}>
              {physicalDevices.length} perangkat fisik terdaftar · sinkron otomatis dengan Peta
            </p>
          </div>
        </div>
        {loading ? (
          <div className="min-h-[126px] flex items-center justify-center gap-3 p-6 text-ink-600 text-left">
            Memuat inventaris…
          </div>
        ) : physicalDevices.length === 0 ? (
          <EmptyState
            title="Inventaris perangkat fisik masih kosong"
            description={
              hasBuilding
                ? "Tambahkan router/MikroTik (yang terhubung ke ISP), switch, hub, access point, atau server fisik"
                : "Mulai dengan membuat Gedung & Ruangan pada menu Peta terlebih dahulu"
            }
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Perangkat</th>
                  <th className={thClasses}>Jenis &amp; Port</th>
                  <th className={thClasses}>Terhubung Ke</th>
                  <th className={thClasses}>Pemantauan</th>
                  <th className={thClasses}>Lokasi</th>
                  {isAdmin && (
                    <th className={thClasses}>
                      <span className="sr-only">Tindakan</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {physicalDevices.map((device) => {
                  const uplinkDevice =
                    device.uplink_type === "device" && device.uplink_device_id != null
                      ? deviceById.get(device.uplink_device_id)
                      : undefined;
                  const usedPorts = usedPortsByDevice.get(device.id) ?? 0;
                  const hostedVms = vmCountByHost.get(device.id) ?? 0;
                  const locationPath = device.room_id
                    ? locationPathForId(device.room_id, locations).join(" · ")
                    : device.location;
                  const isNetworkPortDevice = NETWORK_PORT_KINDS.has(device.kind);

                  return (
                    <tr key={device.id} className={tableRowClasses}>
                      <td className={tdClasses}>
                        <button
                          className="group block p-0 text-inherit bg-transparent border-0 text-left cursor-pointer"
                          onClick={() => setSelectedDevice(device)}
                        >
                          <span
                            className={cn(
                              tablePrimaryClasses,
                              "group-hover:text-blue-700 group-hover:underline",
                            )}
                          >
                            {device.name}
                          </span>
                          <span className={tableSecondaryClasses}>
                            {[
                              device.asset_tag,
                              device.prometheus_job === "none"
                                ? "Tidak dimonitor"
                                : device.address || "Tanpa IP",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </button>
                      </td>
                      <td className={tdClasses}>
                        <span className={tablePrimaryClasses}>
                          {kindLabels[device.kind] ?? device.kind}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          {device.kind === "hypervisor" && (
                            <span className="inline-block px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-[11px] font-semibold">
                              {hypervisorPlatformLabel(device.hypervisor_host)}
                              {hostedVms > 0 ? ` · ${hostedVms} VM` : ""}
                            </span>
                          )}
                          {isNetworkPortDevice && device.port_count != null && (
                            <span
                              className={cn(
                                "inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold tabular-nums",
                                usedPorts >= device.port_count
                                  ? "bg-warning-bg text-warning"
                                  : "bg-surface-subtle text-ink-700",
                              )}
                            >
                              {usedPorts}/{device.port_count} port terpakai
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={tdClasses}>
                        {device.uplink_type === "isp" ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-[12px] font-semibold">
                            ISP (Internet Utama)
                            <span
                              className={cn(
                                "px-1 py-0.5 rounded text-[10px] font-bold",
                                device.uplink_media === "fiber"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-red-100 text-red-700",
                              )}
                            >
                              {device.uplink_media === "fiber" ? "FO" : "LAN"}
                            </span>
                          </span>
                        ) : uplinkDevice ? (
                          <div>
                            <span className={tablePrimaryClasses}>{uplinkDevice.name}</span>
                            <span className={cn(tableSecondaryClasses, "inline-flex items-center gap-1.5")}>
                              <span>
                                {device.uplink_port_number
                                  ? `Port ${device.uplink_port_number}`
                                  : "Terhubung"}
                              </span>
                              <span
                                className={cn(
                                  "px-1 py-0.5 rounded text-[10px] font-bold",
                                  device.uplink_media === "fiber"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-red-100 text-red-700",
                                )}
                              >
                                {device.uplink_media === "fiber" ? "FO" : "LAN"}
                              </span>
                            </span>
                          </div>
                        ) : (
                          <span className="text-ink-500 text-[12.5px]">Belum dihubungkan</span>
                        )}
                      </td>
                      <td className={tdClasses}>
                        <span className={tablePrimaryClasses}>
                          {monitoringMethodLabel(device)}
                        </span>
                        {device.prometheus_job !== "none" &&
                          device.prometheus_target &&
                          device.prometheus_target !== "not-monitored" && (
                            <span className={tableSecondaryClasses}>
                              {device.prometheus_target}
                            </span>
                          )}
                      </td>
                      <td className={tdClasses}>{locationPath || "Belum dipetakan"}</td>
                      {isAdmin && (
                        <td className={tdClasses}>
                          <div className={tableActionsClasses}>
                            <a
                              className={iconButtonClasses()}
                              aria-label={`Cetak label ${device.name}`}
                              href={`/perangkat/${device.id}/label`}
                            >
                              <Icon name="external" />
                            </a>
                            <button
                              className={iconButtonClasses()}
                              aria-label={`Edit ${device.name}`}
                              onClick={() => setEditing(device)}
                            >
                              <Icon name="edit" />
                            </button>
                            <button
                              className={iconButtonClasses()}
                              aria-label={`Arsipkan ${device.name}`}
                              onClick={() => void remove(device)}
                            >
                              <Icon name="trash" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DeviceHealthDrawer
        device={selectedDevice}
        allDevices={devices}
        onSelectDevice={(next) => setSelectedDevice(next)}
        onClose={() => setSelectedDevice(null)}
      />

      {editing !== undefined && (
        <DeviceWizardDrawer
          device={editing}
          locations={locations}
          allDevices={devices}
          onClose={() => setEditing(undefined)}
          onSaved={async (text) => {
            setEditing(undefined);
            setMessage(text);
            await load();
          }}
        />
      )}
    </>
  );
}

function monitoringMethodLabel(device: Device): string {
  if (device.prometheus_job === "none") return "Tidak dimonitor";
  if (device.prometheus_job === "icmp") return "Online/Offline (Ping)";
  if (device.prometheus_job === "snmp") return "SNMP Lengkap";
  if (device.prometheus_job === "node") return "Agent Linux / Proxmox";
  if (device.prometheus_job === "windows") return "Agent Windows";
  if (device.prometheus_job === "cctv") return "Stream RTSP CCTV";
  return device.prometheus_job;
}
