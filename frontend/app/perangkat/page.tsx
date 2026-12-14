"use client";

import Link from "next/link";
import {useCallback, useEffect, useMemo, useState} from "react";
import {AppShell, PageHeader} from "@/components/app-shell";
import {DeviceHealthDrawer} from "@/components/device-health-drawer";
import {DeviceWizardDrawer, kindLabels} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {EmptyState, StatusBadge} from "@/components/status";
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
import type {
  Device,
  DeviceMetric,
  Location,
  MonitoringSummary,
  SystemCapabilities,
  Topology,
  TopologyNode,
  User,
} from "@/lib/types";

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Device | null | undefined>(undefined);
  const [message, setMessage] = useState("");
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [summary, setSummary] = useState<MonitoringSummary | null>(null);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const [deviceData, me, locationData, capabilityData, summaryData, topologyData] =
        await Promise.all([
          api<Device[]>("/devices"),
          api<User>("/auth/me"),
          api<Location[]>("/locations"),
          api<SystemCapabilities>("/system/capabilities"),
          api<MonitoringSummary>("/monitoring/summary").catch(() => null),
          api<Topology>("/topology").catch(() => null),
        ]);
      setDevices(deviceData);
      setUser(me);
      setLocations(locationData);
      setCapabilities(capabilityData);
      if (summaryData) setSummary(summaryData);
      if (topologyData) setTopology(topologyData);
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

  const metricsById = useMemo(
    () => new Map<number, DeviceMetric>(summary?.devices.map((item) => [item.device_id, item])),
    [summary],
  );
  const topologyById = useMemo(
    () => new Map<number, TopologyNode>(topology?.nodes.map((node) => [node.id, node])),
    [topology],
  );
  const physicalDevices = useMemo(
    () =>
      devices.filter(
        (device) =>
          device.kind !== "website" &&
          !device.web_name &&
          !device.web_url &&
          !device.hypervisor_host,
      ),
    [devices],
  );

  async function remove(device: Device) {
    if (
      !window.confirm(
        `Arsipkan ${device.name}? Perangkat hilang dari operasi tetapi histori tetap disimpan.`,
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
      <AppShell>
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
      </AppShell>
    );
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Inventaris Fisik"
        title="Perangkat"
        description="Kelola perangkat jaringan dan server fisik (router, switch, AP, CCTV, server induk)"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link className={buttonClasses()} href="/website">
              <Icon name="globe" />
              Kelola Website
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
              Daftar perangkat jaringan & server fisik
            </h2>
            <p className={panelSubtitleClasses}>
              {physicalDevices.length} perangkat fisik dalam inventaris · diperbarui otomatis setiap 30 detik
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
            description="Tambahkan switch, router, AP, CCTV, server fisik, atau komputer client pertama"
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Perangkat</th>
                  <th className={thClasses}>Jenis</th>
                  <th className={thClasses}>Monitoring</th>
                  <th className={thClasses}>Lokasi</th>
                  <th className={thClasses}>Status</th>
                  {isAdmin && (
                    <th className={thClasses}>
                      <span className="sr-only">Tindakan</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {physicalDevices.map((device) => {
                  const deviceStatus = resolveDeviceStatus(
                    device,
                    metricsById.get(device.id),
                    topologyById.get(device.id),
                  );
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
                          {isAdmin
                            ? [device.web_name, device.asset_tag || device.address]
                                .filter(Boolean)
                                .join(" · ")
                            : device.asset_tag || "Layanan Web"}
                        </span>
                      </button>
                    </td>
                    <td className={tdClasses}>
                      <span>{isAdmin ? kindLabels[device.kind] : "Layanan Web"}</span>
                      {isAdmin && device.hypervisor_host && (
                        <span className="ml-2 inline-block px-2 py-0.5 rounded-md bg-surface-subtle text-ink-700 text-[12px] font-medium">
                          {device.hypervisor_host}
                        </span>
                      )}
                    </td>
                    <td className={tdClasses}>
                      <span className={tablePrimaryClasses}>
                        {monitoringLabel(device.monitoring_level)}
                      </span>
                      {isAdmin && (
                        <span className={tableSecondaryClasses}>
                          {[
                            Object.keys(device.capabilities).join(", ") || device.prometheus_job,
                            device.prometheus_target && device.prometheus_target !== "not-monitored"
                              ? device.prometheus_target
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </td>
                    <td className={tdClasses}>
                      {device.location || locationName(device.room_id, locations) || "—"}
                    </td>
                    <td className={tdClasses}>
                      <StatusBadge status={deviceStatus.status} label={deviceStatus.label} />
                    </td>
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
      <DeviceHealthDrawer device={selectedDevice} onClose={() => setSelectedDevice(null)} />
      {editing !== undefined && (
        <DeviceWizardDrawer
          device={editing}
          locations={locations}
          onClose={() => setEditing(undefined)}
          onSaved={async (text) => {
            setEditing(undefined);
            setMessage(text);
            await load();
          }}
        />
      )}
    </AppShell>
  );
}

function locationName(id: number | null, locations: Location[]) {
  return id ? locations.find((item) => item.id === id)?.name : "";
}

function monitoringLabel(level: string) {
  return level === "full"
    ? "Jaringan lengkap"
    : level === "stream"
      ? "Online + stream"
      : level === "limited"
        ? "Terbatas"
        : "Dasar";
}

function resolveDeviceStatus(
  device: Device,
  metric?: DeviceMetric,
  node?: TopologyNode,
): {status: string; label?: string} {
  if (!device.is_active) {
    return {status: "unknown", label: "Dinonaktifkan"};
  }
  if (metric?.status === "offline") {
    return {status: "offline"};
  }
  if (metric?.status === "online") {
    if (node?.status === "critical") return {status: "critical", label: "Bermasalah"};
    if (node?.status === "warning") return {status: "warning", label: "Perlu perhatian"};
    return {status: "online"};
  }
  if (node?.status === "healthy") return {status: "online"};
  if (node?.status === "warning") return {status: "warning", label: "Perlu perhatian"};
  if (node?.status === "critical") return {status: "offline"};
  return {status: "unknown"};
}
