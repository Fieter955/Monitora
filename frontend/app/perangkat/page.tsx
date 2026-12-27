"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { DeviceHealthDrawer } from "@/components/device-health-drawer";
import { DeviceWizardDrawer, kindLabels } from "@/components/device-wizard-drawer";
import { Icon } from "@/components/icons";
import { MaintenanceModal } from "@/components/maintenance-modal";
import { DeviceImpactModal } from "@/components/perangkat/device-impact-modal";
import { ReplaceDeviceModal } from "@/components/perangkat/replace-device-modal";
import { EmptyState } from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  iconButtonClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tabBarClasses,
  tabItemClasses,
  tableActionsClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useMonitoraDataRefresh } from "@/lib/events";
import { locationPathForId } from "@/lib/location-map";
import { formatRemainingMaintenance } from "@/lib/telemetry-ui";
import type { Device, Location, User } from "@/lib/types";

const NETWORK_PORT_KINDS = new Set(["router", "switch", "access_point", "hub"]);

type InventoryTab = "all" | "mapped" | "stock" | "archived";
type MonitoringFilter = "all" | "monitored" | "unmonitored";

interface DeviceGroupRow {
  key: string;
  items: Device[];
  isGrouped: boolean;
  label: string;
  modelName: string;
  kind: Device["kind"];
  portCount: number | null;
}

function groupByModel(items: Device[]): DeviceGroupRow[] {
  const buckets = new Map<string, Device[]>();
  for (const item of items) {
    const cleanModel = (item.model_name ?? "").trim();
    const key = cleanModel
      ? `model:${item.kind}:${cleanModel.toLowerCase()}:${item.port_count ?? ""}`
      : `single:${item.id}`;
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  return Array.from(buckets.entries()).map(([key, groupItems]) => {
    const first = groupItems[0];
    const cleanModel = (first.model_name ?? "").trim();
    return {
      key,
      items: groupItems,
      isGrouped: Boolean(cleanModel) && groupItems.length > 1,
      label: cleanModel || first.name,
      modelName: cleanModel,
      kind: first.kind,
      portCount: first.port_count ?? null,
    };
  });
}

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<InventoryTab>("all");
  const [monitoringFilter, setMonitoringFilter] = useState<MonitoringFilter>("all");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<Device | null | undefined>(undefined);
  const [replacingDevice, setReplacingDevice] = useState<Device | null>(null);
  const [deletingImpactDevice, setDeletingImpactDevice] = useState<Device | null>(null);
  const [maintenanceDevice, setMaintenanceDevice] = useState<Device | null>(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const me = await api<User>("/auth/me");
      const [deviceData, locationData] = await Promise.all([
        api<Device[]>(me.role === "admin" ? "/devices?include_archived=true" : "/devices"),
        api<Location[]>("/locations"),
      ]);
      setDevices(deviceData);
      setUser(me);
      setLocations(locationData);
      if (!quiet) {
        const requested = Number(new URLSearchParams(window.location.search).get("device"));
        if (requested) setSelectedDevice(deviceData.find((item) => item.id === requested) ?? null);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useMonitoraDataRefresh(() => {
    void load(true);
  });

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
          !device.archived_at &&
          device.kind !== "website" &&
          !device.web_name &&
          !device.web_url &&
          (device.kind === "hypervisor" || !device.hypervisor_host),
      ),
    [devices],
  );

  const archivedPhysicalDevices = useMemo(
    () =>
      devices.filter(
        (device) =>
          Boolean(device.archived_at) &&
          device.kind !== "website" &&
          !device.web_name &&
          !device.web_url &&
          (device.kind === "hypervisor" || !device.hypervisor_host),
      ),
    [devices],
  );

  const mappedDevices = useMemo(
    () => physicalDevices.filter((d) => d.room_id != null),
    [physicalDevices],
  );

  const stockDevices = useMemo(
    () => physicalDevices.filter((d) => d.room_id == null),
    [physicalDevices],
  );

  const unpluggedDevices = useMemo(
    () =>
      mappedDevices.filter(
        (d) =>
          d.uplink_type === "" ||
          (d.uplink_type === "device" && d.uplink_device_id == null),
      ),
    [mappedDevices],
  );

  const childrenByDevice = useMemo(() => {
    const map = new Map<number, Device[]>();
    for (const item of devices) {
      if (item.archived_at || item.uplink_type !== "device" || item.uplink_device_id == null) {
        continue;
      }
      const list = map.get(item.uplink_device_id) ?? [];
      list.push(item);
      map.set(item.uplink_device_id, list);
    }
    return map;
  }, [devices]);

  const matchesMonitoringFilter = useCallback(
    (device: Device) => {
      if (monitoringFilter === "monitored") return device.prometheus_job !== "none";
      if (monitoringFilter === "unmonitored") return device.prometheus_job === "none";
      return true;
    },
    [monitoringFilter],
  );

  const filteredPhysicalDevices = useMemo(
    () => physicalDevices.filter(matchesMonitoringFilter),
    [physicalDevices, matchesMonitoringFilter],
  );
  const filteredMappedDevices = useMemo(
    () => mappedDevices.filter(matchesMonitoringFilter),
    [mappedDevices, matchesMonitoringFilter],
  );
  const filteredStockDevices = useMemo(
    () => stockDevices.filter(matchesMonitoringFilter),
    [stockDevices, matchesMonitoringFilter],
  );

  const allGroupedRows = useMemo(
    () => groupByModel(filteredPhysicalDevices),
    [filteredPhysicalDevices],
  );
  const stockGroupedRows = useMemo(
    () => groupByModel(filteredStockDevices),
    [filteredStockDevices],
  );

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function remove(device: Device) {
    setErrorMessage("");
    const hostedVms = vmCountByHost.get(device.id) ?? 0;
    if (device.kind === "hypervisor" && hostedVms > 0) {
      setErrorMessage(
        `Server fisik ${device.name} masih memiliki ${hostedVms} Mesin Virtual (VM) aktif. Hapus seluruh Mesin Virtual (VM) di menu Website terlebih dahulu.`,
      );
      return;
    }

    const children = childrenByDevice.get(device.id) ?? [];
    if (children.length > 0) {
      setDeletingImpactDevice(device);
      return;
    }

    if (
      !window.confirm(
        `Arsipkan ${device.name}? Perangkat hilang dari inventaris & peta tetapi histori tetap disimpan.`,
      )
    ) {
      return;
    }
    try {
      await api(`/devices/${device.id}`, { method: "DELETE" });
      setMessage(`${device.name} telah dipindahkan ke tab Arsip.`);
      await load();
    } catch (reason) {
      setErrorMessage(reason instanceof ApiError ? reason.message : "Gagal mengarsipkan perangkat.");
    }
  }

  async function restoreArchived(device: Device) {
    setErrorMessage("");
    try {
      await api(`/devices/${device.id}/restore`, { method: "POST" });
      setMessage(`${device.name} berhasil dipulihkan ke daftar Stok.`);
      await load();
    } catch (reason) {
      setErrorMessage(reason instanceof ApiError ? reason.message : "Gagal memulihkan perangkat.");
    }
  }

  async function deletePermanent(device: Device) {
    if (
      !window.confirm(
        `Hapus PERMANEN ${device.name}? Tindakan ini tidak dapat dibatalkan.`,
      )
    ) {
      return;
    }
    setErrorMessage("");
    try {
      await api(`/devices/${device.id}/permanent`, { method: "DELETE" });
      setMessage(`${device.name} telah dihapus permanen.`);
      await load();
    } catch (reason) {
      setErrorMessage(reason instanceof ApiError ? reason.message : "Gagal menghapus permanen.");
    }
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
          description="Gunakan menu Website atau Ringkasan untuk memantau status layanan web"
        />
        <div className="mt-4">
          <Link className={buttonClasses({ variant: "primary" })} href="/website">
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
        title="Inventaris Perangkat"
        description="Daftarkan seluruh perangkat fisik jaringan (router, switch, access point, hub, CCTV) serta server fisik penampung Mesin Virtual (VM)"
        actions={
          <div className="flex flex-wrap items-center gap-2">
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
                className={buttonClasses({ variant: "primary" })}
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
      {errorMessage && (
        <Notice tone="danger" mark="!" role="alert" title="Tindakan ditolak" description={errorMessage} />
      )}

      {!loading && unpluggedDevices.length > 0 && (
        <Notice
          tone="warning"
          mark="!"
          title={`${unpluggedDevices.length} perangkat di peta tidak terhubung ke sumber jaringan (nganggur)`}
          description="Perangkat yang kabelnya terlepas atau dicabut otomatis memicu alert resmi. Klik Edit pada perangkat terkait untuk mencolokkan kabel kembali."
          action={
            <Link className={buttonClasses({ size: "sm" })} href="/alert">
              Lihat di Gangguan →
            </Link>
          }
        />
      )}

      {!loading && (!hasBuilding || physicalDevices.length === 0) && (
        <section
          className={cn(panelClasses, "mb-5 p-5 max-[640px]:p-4")}
          aria-label="Panduan 3 langkah mulai cepat"
        >
          <div className="mb-3">
            <h2 className="m-0 text-[15px] font-semibold text-ink-900">
              Alur Mulai Cepat (3 Langkah)
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] text-ink-600">
              Ikuti urutan ini agar perangkat, kabel, dan layanan website saling terhubung otomatis.
            </p>
          </div>
          <div className="grid grid-cols-3 max-[820px]:grid-cols-1 gap-3">
            <Link
              href="/peta"
              className={cn(
                "p-3.5 rounded-lg border no-underline transition-colors",
                hasBuilding
                  ? "border-success/30 bg-success-bg/45 text-ink-900"
                  : "border-blue-600/35 bg-blue-50/60 text-ink-900 hover:bg-blue-50",
              )}
            >
              <strong className="block text-[13px] font-semibold">
                {hasBuilding ? "✓ " : "1. "}Buat Gedung &amp; Ruangan
              </strong>
              <span className="block mt-1 text-[12px] text-ink-600 leading-4">
                {hasBuilding
                  ? "Sudah tersedia — lanjut ke langkah 2"
                  : "Buka Denah Interaktif untuk membuat gedung pertama"}
              </span>
            </Link>
            <div
              className={cn(
                "p-3.5 rounded-lg border",
                physicalDevices.length > 0
                  ? "border-success/30 bg-success-bg/45 text-ink-900"
                  : hasBuilding
                    ? "border-blue-600/35 bg-blue-50/60 text-ink-900"
                    : "border-line bg-surface-subtle/60 text-ink-600",
              )}
            >
              <strong className="block text-[13px] font-semibold">
                {physicalDevices.length > 0 ? "✓ " : "2. "}Daftarkan Perangkat / Server Fisik
              </strong>
              <span className="block mt-1 text-[12px] leading-4">
                {physicalDevices.length > 0
                  ? `${physicalDevices.length} perangkat fisik sudah terdaftar`
                  : "Tambahkan router, switch, atau server fisik penampung Mesin Virtual (VM)"}
              </span>
            </div>
            <Link
              href="/website"
              className="p-3.5 rounded-lg border border-line bg-surface-subtle/60 text-ink-700 no-underline hover:bg-surface-subtle"
            >
              <strong className="block text-[13px] font-semibold text-ink-900">
                3. Daftarkan Website &amp; Mesin Virtual (VM)
              </strong>
              <span className="block mt-1 text-[12px] text-ink-600 leading-4">
                Pantau aplikasi web &amp; mesin virtual (VM) melalui menu Website
              </span>
            </Link>
          </div>
        </section>
      )}

      {!loading && !hasBuilding && (
        <Notice
          tone="warning"
          mark="!"
          title="Peta Gedung belum didefinisikan"
          description="Perangkat hanya dapat ditambahkan setelah peta memiliki minimal satu Gedung agar perangkat terhubung dengan lokasi dan topologi LAN."
          action={
            <Link className={buttonClasses({ variant: "primary", size: "sm" })} href="/peta">
              <Icon name="map" />
              Buat Gedung di Peta
            </Link>
          }
        />
      )}

      <div className={tabBarClasses} role="tablist" aria-label="Filter status penempatan perangkat">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "all"}
          className={tabItemClasses(activeTab === "all")}
          onClick={() => setActiveTab("all")}
        >
          Semua Perangkat ({physicalDevices.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "mapped"}
          className={tabItemClasses(activeTab === "mapped")}
          onClick={() => setActiveTab("mapped")}
        >
          Ada di Peta ({mappedDevices.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "stock"}
          className={tabItemClasses(activeTab === "stock")}
          onClick={() => setActiveTab("stock")}
        >
          Tidak Ada di Peta / Stok ({stockDevices.length})
        </button>
        {isAdmin && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "archived"}
            className={tabItemClasses(activeTab === "archived")}
            onClick={() => setActiveTab("archived")}
          >
            Arsip ({archivedPhysicalDevices.length})
          </button>
        )}
      </div>

      {activeTab === "archived" && isAdmin ? (
        <section className={panelClasses} aria-labelledby="archived-device-table-title">
          <div className={panelHeaderClasses}>
            <div>
              <h2 id="archived-device-table-title" className={panelTitleClasses}>
                Arsip Perangkat Fisik
              </h2>
              <p className={panelSubtitleClasses}>
                Perangkat yang dipulihkan akan masuk ke daftar Stok agar aman sebelum dipasang kembali
              </p>
            </div>
          </div>
          {archivedPhysicalDevices.length === 0 ? (
            <EmptyState
              title="Arsip perangkat kosong"
              description="Perangkat yang diarsipkan akan tersimpan di sini beserta historinya"
            />
          ) : (
            <div className={tableWrapClasses}>
              <table className={dataTableClasses}>
                <thead>
                  <tr>
                    <th className={thClasses}>Perangkat</th>
                    <th className={thClasses}>Jenis</th>
                    <th className={thClasses}>Alamat / IP</th>
                    <th className={thClasses}>Diarsipkan Pada</th>
                    <th className={cn(thClasses, "text-right")}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {archivedPhysicalDevices.map((dev) => (
                    <tr key={dev.id} className={tableRowClasses}>
                      <td className={tdClasses}>
                        <strong className={tablePrimaryClasses}>{dev.name}</strong>
                      </td>
                      <td className={tdClasses}>{kindLabels[dev.kind] ?? dev.kind}</td>
                      <td className={cn(tdClasses, "font-mono text-[13px]")}>{dev.address || "—"}</td>
                      <td className={tdClasses}>
                        {dev.archived_at
                          ? new Intl.DateTimeFormat("id-ID", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(dev.archived_at))
                          : "—"}
                      </td>
                      <td className={cn(tdClasses, tableActionsClasses)}>
                        <button
                          type="button"
                          className={buttonClasses({ variant: "primary", size: "sm" })}
                          onClick={() => void restoreArchived(dev)}
                        >
                          Pulihkan ke Stok
                        </button>
                        <button
                          type="button"
                          className={buttonClasses({ variant: "danger", size: "sm" })}
                          onClick={() => void deletePermanent(dev)}
                        >
                          Hapus Permanen
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
      <section className={panelClasses} aria-labelledby="device-table-title">
        <div className={cn(panelHeaderClasses, "flex-wrap")}>
          <div>
            <h2 id="device-table-title" className={panelTitleClasses}>
              {activeTab === "mapped"
                ? "Perangkat terpasang di Peta"
                : activeTab === "stock"
                  ? "Stok perangkat (Belum ada di Peta)"
                  : "Daftar perangkat jaringan & server fisik"}
            </h2>
            <p className={panelSubtitleClasses}>
              {activeTab === "mapped"
                ? `${filteredMappedDevices.length} perangkat terpasang · ditampilkan per unit sesuai lokasi peta`
                : activeTab === "stock"
                  ? `${filteredStockDevices.length} unit stok tersedia · unit dengan jenis & model sama digabung`
                  : `${filteredPhysicalDevices.length} perangkat fisik terdaftar · sinkron otomatis dengan Peta`}
            </p>
          </div>
          <div className="flex items-center gap-2 max-[620px]:w-full">
            <select
              className={cn(inputClasses, "w-auto min-w-[180px] max-[620px]:w-full max-[620px]:min-w-0 bg-surface")}
              aria-label="Filter status pemantauan"
              value={monitoringFilter}
              onChange={(e) => setMonitoringFilter(e.target.value as MonitoringFilter)}
            >
              <option value="all">Semua perangkat</option>
              <option value="monitored">Dipantau otomatis</option>
              <option value="unmonitored">Hanya catatan aset</option>
            </select>
          </div>
        </div>
        {loading ? (
          <div className="min-h-[126px] flex items-center justify-center gap-3 p-6 text-ink-600 text-left">
            Memuat inventaris…
          </div>
        ) : (activeTab === "mapped" ? filteredMappedDevices : activeTab === "stock" ? filteredStockDevices : filteredPhysicalDevices).length === 0 ? (
          <EmptyState
            title={
              monitoringFilter !== "all" &&
              (activeTab === "mapped" ? mappedDevices : activeTab === "stock" ? stockDevices : physicalDevices).length > 0
                ? "Tidak ada perangkat yang cocok"
                : activeTab === "stock"
                  ? "Belum ada stok perangkat"
                  : activeTab === "mapped"
                    ? "Belum ada perangkat terpasang di peta"
                    : "Inventaris perangkat fisik masih kosong"
            }
            description={
              monitoringFilter !== "all" &&
              (activeTab === "mapped" ? mappedDevices : activeTab === "stock" ? stockDevices : physicalDevices).length > 0
                ? "Tidak ada perangkat dengan status pemantauan yang dipilih pada tab ini"
                : hasBuilding
                  ? "Tambahkan perangkat fisik baru sebagai terpasang di peta atau simpan sebagai stok"
                  : "Mulai dengan membuat Gedung & Ruangan pada menu Peta terlebih dahulu"
            }
          />
        ) : (
          <>
            <div className={cn(tableWrapClasses, "max-[820px]:hidden")}>
              <table className={dataTableClasses}>
                <thead>
                  <tr>
                    <th className={thClasses}>Perangkat</th>
                    <th className={thClasses}>Jenis &amp; Port</th>
                    <th className={thClasses}>Terhubung Ke</th>
                    <th className={thClasses}>Pemantauan</th>
                    <th className={thClasses}>Lokasi / Status</th>
                    {isAdmin && (
                      <th className={thClasses}>
                        <span className="sr-only">Tindakan</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(activeTab === "mapped"
                    ? filteredMappedDevices.map((d) => ({
                      key: `mapped:${d.id}`,
                      items: [d],
                      isGrouped: false,
                      label: d.name,
                      modelName: d.model_name ?? "",
                      kind: d.kind,
                      portCount: d.port_count ?? null,
                    }))
                    : activeTab === "stock"
                      ? stockGroupedRows
                      : allGroupedRows
                  ).flatMap((group) => {
                    const isExpanded = expandedGroups.has(group.key);
                    if (group.isGrouped) {
                      const mappedInGroup = group.items.filter((i) => i.room_id != null).length;
                      const stockInGroup = group.items.length - mappedInGroup;
                      const firstStock = group.items.find((i) => i.room_id == null) ?? group.items[0];
                      const groupRow = (
                        <tr key={group.key} className={cn(tableRowClasses, "bg-[#fafbfc]")}>
                          <td className={tdClasses}>
                            <button
                              type="button"
                              className="group block p-0 text-inherit bg-transparent border-0 text-left cursor-pointer"
                              onClick={() => toggleGroup(group.key)}
                            >
                              <span className={cn(tablePrimaryClasses, "inline-flex items-center gap-2")}>
                                <span>{group.label}</span>
                                <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 text-[11px] font-bold tabular-nums">
                                  {group.items.length} unit
                                </span>
                              </span>
                              <span className={tableSecondaryClasses}>
                                {mappedInGroup > 0 && `${mappedInGroup} di Peta`}
                                {mappedInGroup > 0 && stockInGroup > 0 && " · "}
                                {stockInGroup > 0 && `${stockInGroup} Stok tersedia`}
                              </span>
                            </button>
                          </td>
                          <td className={tdClasses}>
                            <span className={tablePrimaryClasses}>
                              {kindLabels[group.kind] ?? group.kind}
                            </span>
                            {group.portCount != null && (
                              <span className={tableSecondaryClasses}>{group.portCount} port/unit</span>
                            )}
                          </td>
                          <td className={tdClasses}>
                            <span className="text-ink-500 text-[12.5px]">
                              {activeTab === "stock" ? "Belum dipasang (Stok)" : "Bervariasi per unit"}
                            </span>
                          </td>
                          <td className={tdClasses}>
                            <span className="text-ink-500 text-[12.5px]">
                              {isExpanded ? "Tampilkan rincian di bawah" : "Klik untuk lihat unit"}
                            </span>
                          </td>
                          <td className={tdClasses}>
                            <span className="inline-block px-2 py-0.5 rounded-md bg-surface-subtle text-ink-700 text-[12px] font-medium">
                              {activeTab === "stock" ? "Stok Gudang" : "Kelompok Model"}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className={tdClasses}>
                              <div className={tableActionsClasses}>
                                {stockInGroup > 0 && (
                                  <Link
                                    href={`/peta?placeStock=${firstStock.id}`}
                                    className={buttonClasses({ size: "sm" }, "no-underline")}
                                  >
                                    Pasang ke Peta
                                  </Link>
                                )}
                                <button
                                  type="button"
                                  className={buttonClasses({ size: "sm" })}
                                  onClick={() => toggleGroup(group.key)}
                                >
                                  {isExpanded ? "Tutup" : `Rincian (${group.items.length})`}
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                      if (!isExpanded) return [groupRow];
                      return [groupRow, ...group.items.map((device) => renderDeviceRow(device, true))];
                    }
                    return [renderDeviceRow(group.items[0], false)];
                  })}
                </tbody>
              </table>
            </div>

            <div className="hidden max-[820px]:grid divide-y divide-line">
              {(activeTab === "mapped"
                ? filteredMappedDevices.map((d) => ({
                  key: `mapped:${d.id}`,
                  items: [d],
                  isGrouped: false,
                  label: d.name,
                  modelName: d.model_name ?? "",
                  kind: d.kind,
                  portCount: d.port_count ?? null,
                }))
                : activeTab === "stock"
                  ? stockGroupedRows
                  : allGroupedRows
              ).flatMap((group) => {
                const isExpanded = expandedGroups.has(group.key);
                if (group.isGrouped) {
                  const mappedInGroup = group.items.filter((i) => i.room_id != null).length;
                  const stockInGroup = group.items.length - mappedInGroup;
                  const firstStock = group.items.find((i) => i.room_id == null) ?? group.items[0];
                  const groupCard = (
                    <article key={`m-group-${group.key}`} className="p-4 bg-[#fafbfc] grid gap-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          className="min-w-0 p-0 text-inherit bg-transparent border-0 text-left cursor-pointer"
                          onClick={() => toggleGroup(group.key)}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="font-semibold text-[14px] text-ink-900 break-words">
                              {group.label}
                            </strong>
                            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 text-[11px] font-bold tabular-nums">
                              {group.items.length} unit
                            </span>
                          </div>
                          <span className="block mt-0.5 text-[12px] text-ink-500">
                            {kindLabels[group.kind] ?? group.kind}
                            {group.portCount != null ? ` · ${group.portCount} port/unit` : ""}
                          </span>
                          <span className="block mt-0.5 text-[12px] text-ink-600">
                            {mappedInGroup > 0 && `${mappedInGroup} di Peta`}
                            {mappedInGroup > 0 && stockInGroup > 0 && " · "}
                            {stockInGroup > 0 && `${stockInGroup} Stok tersedia`}
                          </span>
                        </button>
                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-ink-700 text-[11.5px] font-medium">
                          {activeTab === "stock" ? "Stok" : "Model"}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-2 border-t border-line/70">
                        {isAdmin && stockInGroup > 0 && (
                          <Link
                            href={`/peta?placeStock=${firstStock.id}`}
                            className={buttonClasses({ size: "sm" }, "no-underline")}
                          >
                            Pasang ke Peta
                          </Link>
                        )}
                        <button
                          type="button"
                          className={buttonClasses({ size: "sm" })}
                          onClick={() => toggleGroup(group.key)}
                        >
                          {isExpanded ? "Tutup" : `Rincian (${group.items.length})`}
                        </button>
                      </div>
                    </article>
                  );
                  if (!isExpanded) return [groupCard];
                  return [groupCard, ...group.items.map((device) => renderDeviceMobileCard(device, true))];
                }
                return [renderDeviceMobileCard(group.items[0], false)];
              })}
            </div>
          </>
        )}
      </section>
      )}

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

      {replacingDevice && (
        <ReplaceDeviceModal
          device={replacingDevice}
          allDevices={devices}
          onClose={() => setReplacingDevice(null)}
          onReplaced={async (_res, text) => {
            setReplacingDevice(null);
            setMessage(text);
            await load();
          }}
        />
      )}

      {deletingImpactDevice && (
        <DeviceImpactModal
          mode="delete"
          device={deletingImpactDevice}
          childrenDevices={childrenByDevice.get(deletingImpactDevice.id) ?? []}
          onCancel={() => setDeletingImpactDevice(null)}
          onConfirm={async () => {
            await api(`/devices/${deletingImpactDevice.id}`, { method: "DELETE" });
            setMessage(`${deletingImpactDevice.name} telah dipindahkan ke tab Arsip.`);
            setDeletingImpactDevice(null);
            await load();
          }}
        />
      )}

      {maintenanceDevice && (
        <MaintenanceModal
          device={maintenanceDevice}
          onClose={() => setMaintenanceDevice(null)}
          onUpdated={async (_updated, text) => {
            setMaintenanceDevice(null);
            setMessage(text);
            await load();
          }}
        />
      )}
    </>
  );

  function renderDeviceRow(device: Device, indented: boolean) {
    const uplinkDevice =
      device.uplink_type === "device" && device.uplink_device_id != null
        ? deviceById.get(device.uplink_device_id)
        : undefined;
    const usedPorts = Math.max(
      usedPortsByDevice.get(device.id) ?? 0,
      device.active_port_count ?? 0,
    );
    const hostedVms = vmCountByHost.get(device.id) ?? 0;
    const isStock = device.room_id == null;
    const isUnplugged =
      !isStock &&
      (device.uplink_type === "" ||
        (device.uplink_type === "device" && device.uplink_device_id == null));
    const locationPath = device.room_id
      ? locationPathForId(device.room_id, locations).join(" · ")
      : "";
    const isNetworkPortDevice = NETWORK_PORT_KINDS.has(device.kind);
    const maintLeft = formatRemainingMaintenance(device.maintenance_until);

    return (
      <tr key={device.id} className={cn(tableRowClasses, indented && "bg-[#fcfdfe]")}>
        <td className={cn(tdClasses, indented && "pl-8")}>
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
          </button>
          {maintLeft && (
            <span className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-medium">
              Pemeliharaan · {maintLeft}
            </span>
          )}
        </td>
        <td className={tdClasses}>
          <span className={tablePrimaryClasses}>{kindLabels[device.kind] ?? device.kind}</span>
          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
            {device.kind === "hypervisor" && (
              <span className="inline-block px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-[11px] font-semibold">
                {hostedVms > 0 ? `${hostedVms} Mesin Virtual (VM) aktif` : "Penampung Mesin Virtual (VM)"}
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
          {isStock ? (
            <span className="text-ink-500 text-[12px]">Belum dipasang (Stok)</span>
          ) : device.uplink_type === "isp" ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-[12px] font-semibold">
              ISP (Internet Utama)
              <span
                title={device.uplink_media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                className={cn(
                  "px-1 py-0.5 rounded text-[10px] font-bold",
                  device.uplink_media === "fiber"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-red-100 text-red-700",
                )}
              >
                {device.uplink_media === "fiber" ? "Fiber" : "LAN"}
              </span>
            </span>
          ) : uplinkDevice ? (
            <div>
              <span className={tablePrimaryClasses}>{uplinkDevice.name}</span>
              <span className={cn(tableSecondaryClasses, "inline-flex items-center gap-1.5")}>
                <span>
                  {device.uplink_port_number ? `Port ${device.uplink_port_number}` : "Terhubung"}
                </span>
                <span
                  title={device.uplink_media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                  className={cn(
                    "px-1 py-0.5 rounded text-[10px] font-bold",
                    device.uplink_media === "fiber"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-red-100 text-red-700",
                  )}
                >
                  {device.uplink_media === "fiber" ? "Fiber" : "LAN"}
                </span>
              </span>
            </div>
          ) : isUnplugged ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 text-[11.5px] font-semibold">
              Tidak terhubung (Nganggur)
            </span>
          ) : (
            <span className="text-ink-500 text-[12.5px]">Belum dihubungkan</span>
          )}
        </td>
        <td className={tdClasses}>
          <span className={tablePrimaryClasses}>{monitoringMethodLabel(device)}</span>
          {device.prometheus_job !== "none" &&
            device.prometheus_target &&
            device.prometheus_target !== "not-monitored" && (
              <span className={tableSecondaryClasses}>{device.prometheus_target}</span>
            )}
        </td>
        <td className={tdClasses}>
          {isStock ? (
            isAdmin ? (
              <Link
                href={`/peta?placeStock=${device.id}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[12px] font-semibold no-underline hover:bg-blue-100"
              >
                Pilih lokasi di peta…
              </Link>
            ) : (
              <span className="inline-block px-2 py-0.5 rounded-md bg-surface-subtle text-ink-700 text-[12px] font-medium">
                Belum Dipakai di Peta
              </span>
            )
          ) : (
            <Link
              href={`/peta?device=${device.id}`}
              className="text-[12.5px] text-blue-700 no-underline hover:underline"
            >
              {locationPath || "Di Peta"}
            </Link>
          )}
        </td>
        {isAdmin && (
          <td className={tdClasses}>
            <div className={tableActionsClasses}>
              {isStock ? (
                <Link
                  href={`/peta?placeStock=${device.id}`}
                  className={buttonClasses({ size: "sm" }, "no-underline")}
                  title="Pilih lokasi di peta untuk memasang unit stok ini"
                >
                  Pasang ke Peta
                </Link>
              ) : (
                <button
                  className={buttonClasses({ size: "sm" })}
                  onClick={() => setReplacingDevice(device)}
                  title="Ganti perangkat ini dengan unit stok atau perangkat baru"
                >
                  Ganti
                </button>
              )}
              <button
                className={iconButtonClasses(
                  maintLeft ? "text-blue-700 bg-blue-50 border border-blue-200" : undefined,
                )}
                aria-label={`Mode pemeliharaan ${device.name}`}
                title="Mode pemeliharaan"
                onClick={() => setMaintenanceDevice(device)}
              >
                <Icon name="wrench" />
              </button>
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
                title="Arsipkan"
                onClick={() => void remove(device)}
              >
                <Icon name="archive" />
              </button>
            </div>
          </td>
        )}
      </tr>
    );
  }

  function renderDeviceMobileCard(device: Device, indented: boolean) {
    const uplinkDevice =
      device.uplink_type === "device" && device.uplink_device_id != null
        ? deviceById.get(device.uplink_device_id)
        : undefined;
    const usedPorts = Math.max(
      usedPortsByDevice.get(device.id) ?? 0,
      device.active_port_count ?? 0,
    );
    const hostedVms = vmCountByHost.get(device.id) ?? 0;
    const isStock = device.room_id == null;
    const isUnplugged =
      !isStock &&
      (device.uplink_type === "" ||
        (device.uplink_type === "device" && device.uplink_device_id == null));
    const locationPath = device.room_id
      ? locationPathForId(device.room_id, locations).join(" · ")
      : "";
    const isNetworkPortDevice = NETWORK_PORT_KINDS.has(device.kind);

    return (
      <article
        key={`m-dev-${device.id}`}
        className={cn(
          "p-4 grid gap-3",
          indented && "bg-[#fcfdfe] pl-6 border-l-2 border-l-blue-100",
        )}
      >
        <div className="flex items-start justify-between gap-2.5">
          <button
            type="button"
            className="min-w-0 p-0 text-inherit bg-transparent border-0 text-left cursor-pointer"
            onClick={() => setSelectedDevice(device)}
          >
            <strong className="block font-semibold text-[14px] leading-5 text-ink-900 hover:text-blue-700 hover:underline break-words">
              {device.name}
            </strong>
            {formatRemainingMaintenance(device.maintenance_until) && (
              <span className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-medium">
                Pemeliharaan · {formatRemainingMaintenance(device.maintenance_until)}
              </span>
            )}
          </button>
          {isStock ? (
            isAdmin ? (
              <Link
                href={`/peta?placeStock=${device.id}`}
                className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11.5px] font-semibold no-underline hover:bg-blue-100"
              >
                Stok · Pasang
              </Link>
            ) : (
              <span className="shrink-0 inline-block px-2 py-0.5 rounded-md bg-surface-subtle text-ink-700 text-[11.5px] font-medium">
                Stok
              </span>
            )
          ) : (
            <Link
              href={`/peta?device=${device.id}`}
              className="shrink-0 max-w-[48%] text-right text-[12px] font-medium text-blue-700 no-underline hover:underline break-words"
            >
              {locationPath || "Di Peta"}
            </Link>
          )}
        </div>

        <dl className="m-0 grid grid-cols-2 max-[380px]:grid-cols-1 gap-x-3 gap-y-2 text-[12.5px]">
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-ink-500">Jenis &amp; Port</dt>
            <dd className="m-0 mt-0.5 text-ink-900 font-medium">
              <span className="block">{kindLabels[device.kind] ?? device.kind}</span>
              <span className="inline-flex flex-wrap gap-1 mt-0.5">
                {device.kind === "hypervisor" && (
                  <span className="inline-block px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 text-[11px] font-semibold">
                    {hostedVms > 0 ? `${hostedVms} Mesin Virtual (VM) aktif` : "Penampung Mesin Virtual (VM)"}
                  </span>
                )}
                {isNetworkPortDevice && device.port_count != null && (
                  <span
                    className={cn(
                      "inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold tabular-nums",
                      usedPorts >= device.port_count
                        ? "bg-warning-bg text-warning"
                        : "bg-surface-subtle text-ink-700",
                    )}
                  >
                    {usedPorts}/{device.port_count} port
                  </span>
                )}
              </span>
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-ink-500">Pemantauan</dt>
            <dd className="m-0 mt-0.5 text-ink-900 font-medium break-words">
              <span className="block">{monitoringMethodLabel(device)}</span>
              {device.prometheus_job !== "none" &&
                device.prometheus_target &&
                device.prometheus_target !== "not-monitored" && (
                  <span className="block text-[11.5px] font-normal font-mono text-ink-500 break-all">
                    {device.prometheus_target}
                  </span>
                )}
            </dd>
          </div>

          <div className="min-w-0 col-span-full">
            <dt className="text-[11px] font-medium text-ink-500">Terhubung Ke</dt>
            <dd className="m-0 mt-0.5">
              {isStock ? (
                <span className="text-ink-500 text-[12px]">Belum dipasang (Stok)</span>
              ) : device.uplink_type === "isp" ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-[12px] font-semibold">
                  ISP (Internet Utama)
                  <span
                    title={device.uplink_media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                    className={cn(
                      "px-1 py-0.5 rounded text-[10px] font-bold",
                      device.uplink_media === "fiber"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-red-100 text-red-700",
                    )}
                  >
                    {device.uplink_media === "fiber" ? "Fiber" : "LAN"}
                  </span>
                </span>
              ) : uplinkDevice ? (
                <span className="inline-flex flex-wrap items-center gap-1.5 text-ink-900 font-medium">
                  <span>{uplinkDevice.name}</span>
                  <span className="text-[12px] font-normal text-ink-500">
                    {device.uplink_port_number ? `Port ${device.uplink_port_number}` : "Terhubung"}
                  </span>
                  <span
                    title={device.uplink_media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                    className={cn(
                      "px-1 py-0.5 rounded text-[10px] font-bold",
                      device.uplink_media === "fiber"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-red-100 text-red-700",
                    )}
                  >
                    {device.uplink_media === "fiber" ? "Fiber" : "LAN"}
                  </span>
                </span>
              ) : isUnplugged ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 text-[11.5px] font-semibold">
                  Tidak terhubung (Nganggur)
                </span>
              ) : (
                <span className="text-ink-500 text-[12px]">Belum dihubungkan</span>
              )}
            </dd>
          </div>
        </dl>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/70">
            {isStock ? (
              <Link
                href={`/peta?placeStock=${device.id}`}
                className={buttonClasses({ size: "sm" }, "no-underline flex-1")}
                title="Pilih lokasi di peta untuk memasang unit stok ini"
              >
                Pasang ke Peta
              </Link>
            ) : (
              <button
                type="button"
                className={buttonClasses({ size: "sm" }, "flex-1")}
                onClick={() => setReplacingDevice(device)}
                title="Ganti perangkat ini dengan unit stok atau perangkat baru"
              >
                Ganti
              </button>
            )}
            <button
              type="button"
              className={iconButtonClasses(
                formatRemainingMaintenance(device.maintenance_until)
                  ? "border border-blue-200 bg-blue-50 text-blue-700"
                  : "border border-line-strong bg-surface",
              )}
              aria-label={`Mode pemeliharaan ${device.name}`}
              onClick={() => setMaintenanceDevice(device)}
            >
              <Icon name="wrench" />
            </button>
            <button
              type="button"
              className={iconButtonClasses("border border-line-strong bg-surface")}
              aria-label={`Edit ${device.name}`}
              onClick={() => setEditing(device)}
            >
              <Icon name="edit" />
            </button>
            <button
              type="button"
              className={iconButtonClasses("border border-line-strong bg-surface")}
              aria-label={`Arsipkan ${device.name}`}
              onClick={() => void remove(device)}
            >
              <Icon name="archive" />
            </button>
          </div>
        )}
      </article>
    );
  }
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
