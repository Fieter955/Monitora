"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { InfoTip } from "@/components/info-tip";
import { DeviceImpactModal } from "@/components/perangkat/device-impact-modal";
import { SnmpMismatchModal, type SnmpMismatchDiff } from "@/components/perangkat/snmp-mismatch-modal";
import { EmptyState, StatusBadge } from "@/components/status";
import {
  DrawerScrim,
  Notice,
  buttonClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerFooterClasses,
  drawerFooterGroupClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  fieldClasses,
  fieldFullClasses,
  fieldHintClasses,
  fieldLabelClasses,
  formErrorClasses,
  formGridClasses,
  iconButtonClasses,
  inputClasses,
  textareaClasses,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  CredentialSecret,
  Device,
  DeviceInput,
  DeviceKind,
  DiscoveryResult,
  DownstreamPortAssignment,
  HypervisorHost,
  Location,
  NetworkPort,
  PortExpectation,
  UplinkType,
} from "@/lib/types";

export const kindLabels: Record<DeviceKind, string> = {
  hypervisor: "Server Fisik (Penampung Mesin Virtual / VM)",
  linux_server: "Mesin Virtual (VM) Linux",
  windows_server: "Mesin Virtual (VM) Windows",
  router: "Router / MikroTik",
  switch: "Switch",
  access_point: "Access Point",
  hub: "Hub",
  cctv: "CCTV",
  website: "Website",
  other: "Komputer / Client",
};

/** Memformat label perangkat induk dengan lokasi dan IP agar unit bernama sama mudah dibedakan. */
export function formatUplinkCandidateOption(
  candidate: Device,
  usedPorts?: number,
  locations?: Location[],
  isTrulyFull?: boolean,
): string {
  const room =
    candidate.room_id != null && locations
      ? locations.find((item) => item.id === candidate.room_id)
      : undefined;
  const locText = room ? locationPath(room, locations!) : candidate.location.trim();
  const details = [kindLabels[candidate.kind], locText, candidate.address.trim()].filter(Boolean);
  const base = `${candidate.name} (${details.join(" · ")})`;
  if (candidate.port_count == null || usedPorts == null) return base;
  const isFull = isTrulyFull ?? usedPorts >= candidate.port_count;
  return isFull
    ? `${base} — PENUH (${usedPorts}/${candidate.port_count} port)`
    : `${base} — ${usedPorts}/${candidate.port_count} port`;
}

const PHYSICAL_KIND_OPTIONS: DeviceKind[] = [
  "hypervisor",
  "router",
  "switch",
  "access_point",
  "hub",
  "cctv",
  "other",
];

const NETWORK_PORT_KINDS = new Set<DeviceKind>(["router", "switch", "access_point", "hub"]);
const SERVICE_KINDS = new Set<DeviceKind>(["linux_server", "windows_server", "website"]);

const wizardSteps = [
  { id: 1, label: "Identitas & Kabel", subtitle: "Identitas, lokasi, dan koneksi jaringan" },
  { id: 2, label: "Pemantauan", subtitle: "Pengaturan pemantauan yang mudah" },
  { id: 3, label: "Port", subtitle: "Konfirmasi fungsi port" },
] as const;

export interface DeviceWizardDrawerProps {
  device: Device | null;
  locations: Location[];
  allDevices?: Device[];
  defaultRoomId?: number | null;
  defaultCoords?: { x: number; y: number } | null;
  initialPlacementMode?: "map" | "stock";
  allowStockPick?: boolean;
  onClose: () => void;
  onSaved: (message: string, saved?: Device) => Promise<void>;
}

const wizardStackClasses = "grid gap-5";
const wizardSectionClasses = "grid gap-[14px] [&+&]:pt-5 [&+&]:border-t [&+&]:border-line";
const wizardSubsectionClasses =
  "grid gap-3 px-4 py-[14px] bg-[#f8fafc] border border-line rounded-[6px]";

function buildInitialForm(
  device: Device | null,
  defaultRoomId?: number | null,
  defaultCoords?: { x: number; y: number } | null,
  initialPlacementMode?: "map" | "stock",
): DeviceInput {
  if (device) {
    const placingStockToMap = device.room_id == null && initialPlacementMode === "map";
    return {
      name: device.name,
      kind: device.kind,
      model_name: device.model_name ?? "",
      address: device.address,
      location: device.location,
      prometheus_job: device.prometheus_job,
      prometheus_target: device.prometheus_target,
      notes: device.notes,
      is_active: placingStockToMap ? true : device.is_active,
      room_id: defaultRoomId !== undefined ? defaultRoomId : device.room_id,
      credential_profile_id: device.credential_profile_id,
      stream_url: device.stream_url,
      floorplan_x: defaultCoords ? defaultCoords.x : device.floorplan_x,
      floorplan_y: defaultCoords ? defaultCoords.y : device.floorplan_y,
      asset_tag: device.asset_tag,
      physical_group: device.physical_group,
      physical_position: device.physical_position,
      network_role: device.network_role,
      isp_name: device.isp_name,
      wan_if_name: device.wan_if_name,
      wan_if_index: device.wan_if_index,
      web_name: device.web_name ?? "",
      web_url: device.web_url ?? "",
      hypervisor_host: device.hypervisor_host ?? "",
      parent_device_id: device.parent_device_id ?? null,
      port_count: device.port_count ?? null,
      uplink_type: placingStockToMap ? (device.uplink_type || "device") : (device.uplink_type ?? ""),
      uplink_media: device.uplink_media ?? "lan",
      uplink_device_id: device.uplink_device_id ?? null,
      uplink_port_number: device.uplink_port_number ?? null,
    };
  }
  return {
    name: "",
    kind: "switch",
    model_name: "",
    address: "",
    location: "",
    prometheus_job: "icmp",
    prometheus_target: "",
    notes: "",
    is_active: true,
    room_id: defaultRoomId ?? null,
    credential_profile_id: null,
    stream_url: "",
    floorplan_x: defaultCoords?.x ?? null,
    floorplan_y: defaultCoords?.y ?? null,
    asset_tag: null,
    physical_group: "",
    physical_position: "",
    network_role: "distribution",
    isp_name: "",
    wan_if_name: "",
    wan_if_index: null,
    web_name: "",
    web_url: "",
    hypervisor_host: "",
    parent_device_id: null,
    port_count: 8,
    uplink_type: "device",
    uplink_media: "lan",
    uplink_device_id: null,
    uplink_port_number: null,
  };
}

function defaultJobForKind(kind: DeviceKind, platform?: HypervisorHost): string {
  if (kind === "hypervisor") {
    if (platform === "esxi") return "snmp";
    return "node";
  }
  if (kind === "linux_server") return "node";
  if (kind === "windows_server") return "windows";
  if (kind === "website") return "blackbox";
  if (kind === "hub") return "none";
  if (kind === "cctv") return "cctv";
  return "icmp";
}

function defaultRoleForKind(kind: DeviceKind, uplinkType: UplinkType): DeviceInput["network_role"] {
  if (uplinkType === "isp" || kind === "router") return "gateway";
  if (kind === "switch" || kind === "hub") return "distribution";
  if (kind === "access_point") return "access";
  return "endpoint";
}

/**
 * Drawer wizard untuk mendaftarkan atau mengubah perangkat fisik beserta koneksi kabel dan pemantauan.
 */
export function DeviceWizardDrawer({
  device,
  locations,
  allDevices = [],
  defaultRoomId,
  defaultCoords,
  initialPlacementMode,
  allowStockPick = false,
  onClose,
  onSaved,
}: DeviceWizardDrawerProps) {
  const stockCandidates = useMemo(
    () =>
      allDevices.filter(
        (d) => !d.archived_at && d.room_id == null && !SERVICE_KINDS.has(d.kind),
      ),
    [allDevices],
  );
  const initialStock =
    allowStockPick && !device && stockCandidates.length > 0 ? stockCandidates[0] : null;
  const [creationSource, setCreationSource] = useState<"stock" | "new">(
    initialStock ? "stock" : "new",
  );
  const [selectedStockId, setSelectedStockId] = useState<number | null>(
    initialStock ? initialStock.id : null,
  );
  const [form, setForm] = useState<DeviceInput>(() =>
    buildInitialForm(
      device ?? initialStock,
      defaultRoomId,
      defaultCoords,
      initialStock ? "map" : initialPlacementMode,
    ),
  );
  const [placementMode, setPlacementMode] = useState<"map" | "stock">(
    initialPlacementMode ?? (device ? (device.room_id != null ? "map" : "stock") : "map"),
  );
  const [canMonitor, setCanMonitor] = useState<boolean>(
    (device ?? initialStock) ? (device ?? initialStock)!.prometheus_job !== "none" : true,
  );
  const [credential, setCredential] = useState<CredentialSecret>({
    name: device ? `Akses ${device.name}` : "",
    kind: device?.kind === "cctv" ? "onvif_rtsp" : "snmp_v2c",
    community: "",
  });
  const [step, setStep] = useState(1);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState("");
  const [savedDevice, setSavedDevice] = useState<Device | null>(device);
  const showStockPicker = Boolean(allowStockPick && !device && !savedDevice);
  const selectedStockDevice = useMemo(
    () =>
      showStockPicker && creationSource === "stock" && selectedStockId != null
        ? (stockCandidates.find((d) => d.id === selectedStockId) ?? null)
        : null,
    [showStockPicker, creationSource, selectedStockId, stockCandidates],
  );

  function applyStockToForm(stock: Device) {
    const next = buildInitialForm(
      stock,
      form.room_id ?? defaultRoomId ?? null,
      form.floorplan_x != null && form.floorplan_y != null
        ? { x: form.floorplan_x, y: form.floorplan_y }
        : defaultCoords,
      "map",
    );
    setForm({
      ...next,
      uplink_type: form.uplink_type || next.uplink_type,
      uplink_media: form.uplink_media || next.uplink_media,
      uplink_device_id: form.uplink_device_id ?? next.uplink_device_id,
      uplink_port_number: form.uplink_port_number ?? next.uplink_port_number,
    });
    setPlacementMode("map");
    setCanMonitor(stock.prometheus_job !== "none");
  }

  function handleSelectStockId(nextId: number) {
    setSelectedStockId(nextId);
    const chosen = stockCandidates.find((d) => d.id === nextId);
    if (chosen) applyStockToForm(chosen);
  }

  function handleChangeCreationSource(next: "stock" | "new") {
    if (next === creationSource) return;
    setCreationSource(next);
    if (next === "stock") {
      const chosen =
        (selectedStockId != null
          ? stockCandidates.find((d) => d.id === selectedStockId)
          : undefined) ?? stockCandidates[0];
      if (chosen) {
        setSelectedStockId(chosen.id);
        applyStockToForm(chosen);
      }
      return;
    }
    const fresh = buildInitialForm(
      null,
      form.room_id ?? defaultRoomId ?? null,
      form.floorplan_x != null && form.floorplan_y != null
        ? { x: form.floorplan_x, y: form.floorplan_y }
        : defaultCoords,
    );
    setForm({
      ...fresh,
      uplink_type: form.uplink_type || fresh.uplink_type,
      uplink_media: form.uplink_media || fresh.uplink_media,
      uplink_device_id: form.uplink_device_id ?? fresh.uplink_device_id,
      uplink_port_number: form.uplink_port_number ?? fresh.uplink_port_number,
    });
    setPlacementMode("map");
    setCanMonitor(true);
  }
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [portModes, setPortModes] = useState<Record<number, PortExpectation>>({});
  const [impactModalMode, setImpactModalMode] = useState<"edit" | "stock" | null>(null);
  const [snmpMismatch, setSnmpMismatch] = useState<{
    stored: Device;
    discovery: DiscoveryResult;
    diff: SnmpMismatchDiff;
    isStock: boolean;
  } | null>(null);

  const downstreamChildren = useMemo(
    () =>
      device
        ? allDevices.filter((item) => !item.archived_at && item.uplink_device_id === device.id)
        : [],
    [allDevices, device],
  );

  const modelCatalog = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        kind: DeviceKind;
        name: string;
        model_name: string;
        port_count: number | null;
        total: number;
        stockCount: number;
        mapCount: number;
      }
    >();
    for (const item of allDevices) {
      if (item.archived_at || SERVICE_KINDS.has(item.kind)) continue;
      const name = item.name.trim();
      const model = (item.model_name ?? "").trim();
      if (!name && !model) continue;
      const key = `${item.kind}::${name.toLowerCase()}::${model.toLowerCase()}::${item.port_count ?? ""}`;
      const existing = map.get(key) ?? {
        key,
        kind: item.kind,
        name: name || model,
        model_name: model,
        port_count: item.port_count ?? null,
        total: 0,
        stockCount: 0,
        mapCount: 0,
      };
      existing.total += 1;
      if (item.room_id == null) existing.stockCount += 1;
      else existing.mapCount += 1;
      map.set(key, existing);
    }
    return Array.from(map.values()).sort(
      (a, b) => a.name.localeCompare(b.name) || a.model_name.localeCompare(b.model_name),
    );
  }, [allDevices]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!device || device.room_id == null || device.prometheus_job !== "snmp") return;
    let cancelled = false;
    api<DiscoveryResult>(`/devices/${device.id}/discovery`)
      .then((result) => {
        if (cancelled || result.ports.length === 0) return;
        setDiscovery((current) => current ?? result);
        setPortModes((current) =>
          Object.keys(current).length > 0
            ? current
            : Object.fromEntries(result.ports.map((port) => [port.id, port.expectation])),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [device]);

  const ispOwner = useMemo(
    () =>
      allDevices.find(
        (item) => item.uplink_type === "isp" && item.id !== device?.id && !item.archived_at,
      ) ?? null,
    [allDevices, device?.id],
  );

  // Kumpulkan seluruh ID perangkat keturunan agar tidak terjadi siklus uplink
  const descendantDeviceIds = useMemo(() => {
    const blocked = new Set<number>();
    if (!device) return blocked;
    blocked.add(device.id);
    let added = true;
    while (added) {
      added = false;
      for (const item of allDevices) {
        if (item.uplink_device_id != null && blocked.has(item.uplink_device_id) && !blocked.has(item.id)) {
          blocked.add(item.id);
          added = true;
        }
      }
    }
    return blocked;
  }, [allDevices, device]);

  const occupiedPortsByDevice = useMemo(() => {
    const map = new Map<number, Map<number, Device>>();
    for (const item of allDevices) {
      if (item.id === device?.id || item.archived_at) continue;
      if (item.uplink_type === "device" && item.uplink_device_id != null) {
        const inner = map.get(item.uplink_device_id) ?? new Map<number, Device>();
        if (item.uplink_port_number != null) {
          inner.set(item.uplink_port_number, item);
        }
        map.set(item.uplink_device_id, inner);
      }
    }
    return map;
  }, [allDevices, device?.id]);

  const connectedCountByDevice = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of allDevices) {
      if (item.id === device?.id || item.archived_at) continue;
      if (item.uplink_type === "device" && item.uplink_device_id != null) {
        map.set(item.uplink_device_id, (map.get(item.uplink_device_id) ?? 0) + 1);
      }
    }
    return map;
  }, [allDevices, device?.id]);

  const eligibleUplinkDevices = useMemo(
    () =>
      allDevices.filter(
        (item) =>
          !SERVICE_KINDS.has(item.kind) &&
          !item.archived_at &&
          item.room_id != null &&
          !descendantDeviceIds.has(item.id),
      ),
    [allDevices, descendantDeviceIds],
  );

  const uplinkModified =
    !device ||
    device.room_id == null ||
    form.uplink_type !== (device.uplink_type ?? "") ||
    (form.uplink_device_id ?? null) !== (device.uplink_device_id ?? null) ||
    (form.uplink_port_number ?? null) !== (device.uplink_port_number ?? null);

  const hasStaleUplinkTarget =
    form.uplink_type === "device" &&
    form.uplink_device_id != null &&
    !eligibleUplinkDevices.some((item) => item.id === form.uplink_device_id);

  function setField<K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function changeAddress(nextAddress: string) {
    setForm((current) => ({
      ...current,
      address: nextAddress,
      prometheus_target: syncTargetOnAddressChange(
        current.address,
        nextAddress,
        current.prometheus_target,
        current.kind,
        current.prometheus_job,
      ),
    }));
  }

  function changeKind(kind: DeviceKind) {
    const nextPlatform: HypervisorHost =
      kind === "hypervisor" ? (form.hypervisor_host || "proxmox") : "";
    const nextJob = defaultJobForKind(kind, nextPlatform);
    const nextCanMonitor = nextJob !== "none";
    setCanMonitor(nextCanMonitor);
    setForm((current) => {
      const currentTarget = current.prometheus_target.trim();
      const prevDefault = defaultMonitoringTarget(
        current.address,
        current.kind,
        current.prometheus_job,
      );
      const shouldSync =
        !currentTarget ||
        currentTarget === "not-monitored" ||
        currentTarget === current.address.trim() ||
        currentTarget === prevDefault;
      return {
        ...current,
        kind,
        hypervisor_host: nextPlatform,
        port_count: NETWORK_PORT_KINDS.has(kind) ? (current.port_count ?? 8) : null,
        network_role: defaultRoleForKind(kind, current.uplink_type),
        prometheus_job: nextJob,
        credential_profile_id: nextJob === "icmp" || nextJob === "none" ? null : current.credential_profile_id,
        prometheus_target:
          nextJob === "none"
            ? "not-monitored"
            : shouldSync
              ? defaultMonitoringTarget(current.address, kind, nextJob)
              : current.prometheus_target,
      };
    });
    setCredential((current) => ({
      ...current,
      kind: kind === "cctv" ? "onvif_rtsp" : "snmp_v2c",
    }));
  }

  function changeMonitoringToggle(enabled: boolean) {
    setCanMonitor(enabled);
    if (!enabled) {
      setForm((current) => ({
        ...current,
        prometheus_job: "none",
        prometheus_target: "not-monitored",
        credential_profile_id: null,
      }));
      setTestResult("");
      return;
    }
    const nextJob = defaultJobForKind(form.kind, form.hypervisor_host);
    const resolvedJob = nextJob === "none" ? "icmp" : nextJob;
    setForm((current) => ({
      ...current,
      prometheus_job: resolvedJob,
      prometheus_target: defaultMonitoringTarget(current.address, current.kind, resolvedJob),
    }));
  }

  function changeMonitoringJob(job: string) {
    setForm((current) => {
      const currentTarget = current.prometheus_target.trim();
      const prevDefault = defaultMonitoringTarget(
        current.address,
        current.kind,
        current.prometheus_job,
      );
      const shouldSync =
        !currentTarget ||
        currentTarget === "not-monitored" ||
        currentTarget === current.address.trim() ||
        currentTarget === prevDefault;
      return {
        ...current,
        prometheus_job: job,
        credential_profile_id: job === "icmp" || job === "none" ? null : current.credential_profile_id,
        prometheus_target: shouldSync
          ? defaultMonitoringTarget(current.address, current.kind, job)
          : current.prometheus_target,
      };
    });
  }

  function secret(): CredentialSecret | undefined {
    if (!canMonitor || form.prometheus_job === "none") return undefined;
    if (form.kind === "cctv") {
      return credential.username || credential.password
        ? { ...credential, name: credential.name || `Akses ${form.name}` }
        : undefined;
    }
    return undefined;
  }

  function validateStep1(): string | null {
    if (!form.name.trim()) {
      return "Nama unit perangkat wajib diisi.";
    }
    if (form.name.trim().length < 2) {
      return "Nama unit perangkat minimal 2 karakter.";
    }
    if (!form.kind) {
      return "Jenis perangkat wajib diisi.";
    }
    if (NETWORK_PORT_KINDS.has(form.kind) && (!form.port_count || form.port_count < 1)) {
      return "Jumlah port fisik wajib diisi minimal 1 untuk perangkat jaringan.";
    }
    if (placementMode === "stock") {
      return null;
    }
    if (!form.room_id) {
      return "Pilih ruangan lokasi perangkat di Peta, atau simpan sebagai Stok.";
    }
    if (form.uplink_type !== "isp" && form.uplink_type !== "device") {
      return "Pilih koneksi jaringan perangkat (ISP atau terhubung ke perangkat jaringan).";
    }
    if (form.uplink_type === "isp") {
      if (form.kind !== "router") {
        return "Hanya perangkat Router / MikroTik yang boleh terhubung langsung ke ISP.";
      }
      if (ispOwner) {
        return `Koneksi ISP sudah digunakan oleh ${ispOwner.name}.`;
      }
    }
    if (form.uplink_type === "device") {
      if (!form.uplink_device_id) {
        return "Pilih perangkat jaringan tempat kabel terhubung.";
      }
      if (uplinkModified && !eligibleUplinkDevices.some((item) => item.id === form.uplink_device_id)) {
        return "Perangkat jaringan tujuan tidak ditemukan atau masih berstatus stok.";
      }
      const target = allDevices.find((item) => item.id === form.uplink_device_id);
      if (target?.port_count != null && (uplinkModified || !hasStaleUplinkTarget)) {
        const used = connectedCountByDevice.get(target.id) ?? 0;
        const ispSlots = (target.port_occupancy ?? []).filter((s) => s.state === "isp").length;
        const lockedPorts = used + ispSlots;
        if (lockedPorts >= target.port_count) {
          return `Seluruh port pada ${target.name} sudah penuh (${target.port_count}/${target.port_count}).`;
        }
        if (!form.uplink_port_number) {
          return `Pilih nomor port kosong pada ${target.name}.`;
        }
        const selectedSlot = target.port_occupancy?.find(
          (s) => s.port_number === form.uplink_port_number,
        );
        if (selectedSlot?.state === "isp") {
          return `Port ${form.uplink_port_number} pada ${target.name} merupakan jalur WAN / ISP Utama.`;
        }
        const occupant = occupiedPortsByDevice.get(target.id)?.get(form.uplink_port_number);
        if (occupant) {
          return `Port ${form.uplink_port_number} pada ${target.name} sudah dipakai oleh ${occupant.name}.`;
        }
      }
    }
    return null;
  }

  function goToAccess() {
    const validationError = validateStep1();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError("");
    setStep(2);
  }

  function goToStep(targetStep: number) {
    if (targetStep === 1) {
      setError("");
      setStep(1);
      return;
    }
    if (targetStep === 2) {
      goToAccess();
      return;
    }
    if (targetStep === 3 && discovery) {
      setError("");
      setStep(3);
    }
  }

  async function testConnection() {
    if (!canMonitor || form.prometheus_job === "none") return;
    if (form.address.trim().length < 2) {
      setError("Isi alamat IP atau hostname terlebih dahulu untuk menguji koneksi.");
      return;
    }
    setError("");
    setTestResult("Menguji koneksi…");
    const resolvedTarget =
      form.prometheus_target.trim() ||
      defaultMonitoringTarget(form.address, form.kind, form.prometheus_job);
    try {
      const result = await api<{ message: string }>("/devices/test-connection", {
        method: "POST",
        body: JSON.stringify({
          address: form.address,
          kind: form.kind,
          prometheus_job: form.prometheus_job,
          prometheus_target: resolvedTarget,
          stream_url: form.stream_url,
          credential: secret(),
        }),
      });
      setTestResult(result.message);
    } catch (reason) {
      setTestResult("");
      setError(reason instanceof ApiError ? reason.message : "Koneksi tidak dapat diuji");
    }
  }

  async function executeSave(downstreamAssignments?: DownstreamPortAssignment[]) {
    setError("");
    setSaving(true);
    const resolvedJob = canMonitor ? form.prometheus_job : "none";
    const resolvedTarget = !canMonitor
      ? "not-monitored"
      : form.prometheus_target.trim() ||
      defaultMonitoringTarget(form.address, form.kind, resolvedJob);

    try {
      const isStock = placementMode === "stock";
      const selectedRoom = !isStock ? locations.find((item) => item.id === form.room_id) : undefined;
      const payload: DeviceInput = {
        ...form,
        model_name: (form.model_name ?? "").trim(),
        address: canMonitor ? form.address.trim() : form.address.trim() || "Tidak dimonitor",
        location: isStock ? "" : form.location.trim() || selectedRoom?.name || "",
        room_id: isStock ? null : form.room_id,
        floorplan_x: isStock ? null : form.floorplan_x,
        floorplan_y: isStock ? null : form.floorplan_y,
        prometheus_job: resolvedJob,
        prometheus_target: resolvedTarget,
        is_active: isStock ? false : true,
        credential_profile_id:
          resolvedJob === "icmp" || resolvedJob === "none" ? null : form.credential_profile_id,
        uplink_type: isStock ? "" : form.uplink_type,
        uplink_device_id: !isStock && form.uplink_type === "device" ? form.uplink_device_id : null,
        uplink_port_number:
          !isStock && form.uplink_type === "device" ? form.uplink_port_number : null,
        port_count: NETWORK_PORT_KINDS.has(form.kind) ? form.port_count : null,
        credential: secret(),
        ...(downstreamAssignments ? { downstream_assignments: downstreamAssignments } : {}),
      };
      const targetDevice = selectedStockDevice ?? device ?? savedDevice;
      const stored = targetDevice
        ? await api<Device>(`/devices/${targetDevice.id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await api<Device>("/devices", { method: "POST", body: JSON.stringify(payload) });
      setSavedDevice(stored);
      setImpactModalMode(null);

      if (isStock && (!canMonitor || resolvedJob !== "snmp")) {
        await onSaved(`${stored.name} disimpan ke daftar Stok (Tidak ada di peta).`, stored);
        return;
      }
      if (!canMonitor || resolvedJob === "none") {
        await onSaved(`${stored.name} tersimpan ke inventaris & peta.`, stored);
        return;
      }

      const result = await api<DiscoveryResult>(`/devices/${stored.id}/discover`, { method: "POST" });
      if (resolvedJob !== "snmp") {
        await onSaved(`${stored.name} tersimpan dan pemantauan telah diaktifkan.`, stored);
        return;
      }
      const detectedModel = (result.detected_model ?? "").trim();
      const userModel = (form.model_name ?? "").trim();
      const diff = detectSnmpMismatch(
        userModel,
        payload.port_count ?? null,
        form.kind,
        result,
      );
      if (!userModel && detectedModel) {
        const autoUpdated = await api<Device>(`/devices/${stored.id}`, {
          method: "PATCH",
          body: JSON.stringify({ model_name: detectedModel }),
        }).catch(() => stored);
        setSavedDevice(autoUpdated);
        setForm((prev) => ({ ...prev, model_name: detectedModel }));
        if (diff) {
          setSnmpMismatch({ stored: autoUpdated, discovery: result, diff, isStock });
          return;
        }
        await continueAfterDiscovery(autoUpdated, result, isStock);
        return;
      }
      if (diff) {
        setSnmpMismatch({ stored, discovery: result, diff, isStock });
        return;
      }
      await continueAfterDiscovery(stored, result, isStock);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Perangkat tidak dapat disimpan");
    } finally {
      setSaving(false);
    }
  }

  async function continueAfterDiscovery(stored: Device, result: DiscoveryResult, isStock: boolean) {
    if (isStock) {
      await onSaved(`${stored.name} disimpan ke daftar Stok (Tidak ada di peta).`, stored);
      return;
    }
    if (result.ports.length === 0) {
      await onSaved(`${stored.name} tersimpan dan pemantauan telah diaktifkan.`, stored);
      return;
    }
    setDiscovery(result);
    setPortModes(Object.fromEntries(result.ports.map((port) => [port.id, port.expectation])));
    setStep(3);
  }

  async function handleConfirmSnmpMismatch() {
    if (!snmpMismatch) return;
    const { stored, discovery: result, diff, isStock } = snmpMismatch;
    const patchPayload: Partial<DeviceInput> = {};
    if (diff.model) patchPayload.model_name = diff.model.snmpValue;
    if (diff.portCount) patchPayload.port_count = diff.portCount.snmpValue;
    const updated = await api<Device>(`/devices/${stored.id}`, {
      method: "PATCH",
      body: JSON.stringify(patchPayload),
    });
    setSavedDevice(updated);
    setForm((prev) => ({ ...prev, ...patchPayload }));
    setSnmpMismatch(null);
    await continueAfterDiscovery(updated, result, isStock);
  }

  async function saveAndDiscover() {
    const step1Error = validateStep1();
    if (step1Error) {
      setError(step1Error);
      setStep(1);
      return;
    }
    if (canMonitor && form.address.trim().length < 2) {
      setError("Alamat IP atau hostname wajib diisi karena perangkat ini dimonitoring.");
      return;
    }
    if (canMonitor && form.kind === "cctv" && !form.stream_url.trim()) {
      setError("URL stream RTSP wajib diisi untuk CCTV yang dimonitoring.");
      return;
    }

    if (device && downstreamChildren.length > 0) {
      if (placementMode === "stock" && device.room_id != null) {
        setImpactModalMode("stock");
        return;
      }
      const hasPortChange = form.port_count !== device.port_count;
      const hasNameChange = form.name.trim() !== device.name;
      if (hasPortChange || hasNameChange) {
        setImpactModalMode("edit");
        return;
      }
    }

    await executeSave();
  }

  async function finish() {
    if (!savedDevice) return;
    setSaving(true);
    setError("");
    try {
      if ((form.network_role === "gateway" || form.uplink_type === "isp") && form.prometheus_job === "snmp") {
        await api(`/devices/${savedDevice.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            isp_name: form.isp_name,
            wan_if_name: form.wan_if_name,
            wan_if_index: form.wan_if_index,
          }),
        });
      }
      if (discovery?.ports.length) {
        await api(`/devices/${savedDevice.id}/port-expectations`, {
          method: "PUT",
          body: JSON.stringify({
            ports: discovery.ports.map((port) => ({
              port_id: port.id,
              mode: portModes[port.id] ?? "spare",
              expected_device_id: null,
              label: port.alias || port.name,
            })),
          }),
        });
      }
      await onSaved(`${savedDevice.name} dan konfigurasi port tersimpan.`, savedDevice);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Aturan port tidak dapat disimpan");
    } finally {
      setSaving(false);
    }
  }

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (step === 1) {
      goToAccess();
      return;
    }
    if (step === 3) {
      void finish();
      return;
    }
    void saveAndDiscover();
  }

  const currentMeta = wizardSteps[step - 1];
  const headerSubtitle = device
    ? `${device.name}${device.address ? ` · ${device.address}` : ""}`
    : currentMeta.subtitle;

  return (
    <>
      <DrawerScrim label="Tutup formulir" onClick={onClose} />
      <section
        className={drawerClasses({ wide: true })}
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-form-title"
      >
        <header className={drawerHeaderClasses(true)}>
          <div>
            <h2 id="device-form-title" className={drawerTitleClasses(true)}>
              {device ? "Edit perangkat" : "Tambah perangkat"}
            </h2>
            <p className={drawerSubtitleClasses(true)}>{headerSubtitle}</p>
          </div>
          <button
            className={iconButtonClasses()}
            type="button"
            aria-label="Tutup"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <ol
          className="shrink-0 grid grid-cols-3 m-0 px-6 max-[620px]:px-4 list-none bg-[#fafbfc] border-b border-line"
          aria-label="Tahap konfigurasi"
        >
          {wizardSteps.map((item) => {
            const isCurrent = step === item.id;
            const isCompleted = step > item.id;
            const isDisabled = item.id === 3 && discovery === null;
            return (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  className={cn(
                    "w-full inline-flex items-center justify-center gap-2 max-[620px]:gap-[6px] py-[11px] px-2 max-[620px]:py-[10px] max-[620px]:px-1 bg-transparent border-0 border-b-2 -mb-px text-[13px] max-[620px]:text-[12px] font-[650] cursor-pointer hover:enabled:text-ink-900 disabled:opacity-55 disabled:cursor-not-allowed",
                    isCurrent
                      ? "text-blue-700 border-b-blue-700"
                      : isCompleted
                        ? "text-ink-900 border-b-transparent"
                        : "text-ink-500 border-b-transparent",
                  )}
                  aria-current={isCurrent ? "step" : undefined}
                  disabled={isDisabled}
                  title={isDisabled ? "Tersedia setelah discovery port SNMP selesai" : undefined}
                  onClick={() => goToStep(item.id)}
                >
                  <span
                    className={cn(
                      "size-5 shrink-0 grid place-items-center rounded-full text-[11px] font-extrabold",
                      isCurrent
                        ? "text-white bg-blue-700"
                        : isCompleted
                          ? "text-blue-700 bg-blue-100"
                          : "text-ink-600 bg-[#e9eef2]",
                    )}
                  >
                    {item.id}
                  </span>
                  <span>{item.label}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className={drawerBodyClasses(true)}>
          <form id="device-wizard-form" onSubmit={handleFormSubmit}>
            {error && (
              <div className={formErrorClasses} role="alert">
                {error}
              </div>
            )}
            {step === 1 && (
              <IdentityStep
                form={form}
                isCreate={!device && !selectedStockDevice}
                showStockPicker={showStockPicker}
                stockCandidates={stockCandidates}
                creationSource={creationSource}
                onChangeCreationSource={handleChangeCreationSource}
                selectedStockId={selectedStockId}
                onSelectStockId={handleSelectStockId}
                hidePlacementModeToggle={
                  (showStockPicker && creationSource === "stock") ||
                  (device?.room_id == null && initialPlacementMode === "map")
                }
                placementMode={placementMode}
                setPlacementMode={(nextMode) => {
                  setPlacementMode(nextMode);
                  if (nextMode === "stock" && form.prometheus_job !== "snmp") {
                    setCanMonitor(false);
                    setField("prometheus_job", "none");
                    setField("prometheus_target", "not-monitored");
                  }
                }}
                modelCatalog={modelCatalog}
                locations={locations}
                ispOwner={ispOwner}
                eligibleUplinkDevices={eligibleUplinkDevices}
                occupiedPortsByDevice={occupiedPortsByDevice}
                connectedCountByDevice={connectedCountByDevice}
                setField={setField}
                changeKind={changeKind}
              />
            )}
            {step === 2 && (
              <AccessStep
                form={form}
                canMonitor={canMonitor}
                credential={credential}
                setField={setField}
                setCanMonitor={changeMonitoringToggle}
                changeAddress={changeAddress}
                changeMonitoringJob={changeMonitoringJob}
                setCredential={setCredential}
                testResult={testResult}
              />
            )}
            {step === 3 && (
              <PortConfirmation
                discovery={discovery}
                portModes={portModes}
                setPortModes={setPortModes}
                gateway={form.network_role === "gateway" || form.uplink_type === "isp"}
                ispName={form.isp_name}
                wanIfIndex={form.wan_if_index}
                setIspName={(value) => setField("isp_name", value)}
                setWan={(port) => {
                  setField("wan_if_index", port.if_index);
                  setField("wan_if_name", port.name);
                }}
                clearWan={() => {
                  setField("wan_if_index", null);
                  setField("wan_if_name", "");
                }}
              />
            )}
          </form>
        </div>

        <footer className={drawerFooterClasses}>
          <button
            className={buttonClasses()}
            type="button"
            onClick={
              step === 1
                ? onClose
                : () => {
                  setError("");
                  setStep(step - 1);
                }
            }
          >
            {step === 1 ? "Batal" : "Kembali"}
          </button>

          <div className={drawerFooterGroupClasses}>
            {step === 1 && (
              <button
                className={buttonClasses({ variant: "primary" })}
                type="button"
                onClick={goToAccess}
              >
                Lanjut ke pemantauan
              </button>
            )}
            {step === 2 && (
              <>
                {canMonitor && (
                  <button
                    className={buttonClasses()}
                    type="button"
                    onClick={() => void testConnection()}
                  >
                    Uji koneksi
                  </button>
                )}
                <button
                  className={buttonClasses({ variant: "primary" })}
                  type="submit"
                  form="device-wizard-form"
                  disabled={saving}
                >
                  {saving
                    ? "Menyimpan…"
                    : !canMonitor
                      ? "Simpan tanpa pemantauan"
                      : form.prometheus_job === "snmp" && NETWORK_PORT_KINDS.has(form.kind)
                        ? "Simpan & temukan port"
                        : "Simpan perangkat"}
                </button>
              </>
            )}
            {step === 3 && (
              <button
                className={buttonClasses({ variant: "primary" })}
                type="button"
                onClick={() => void finish()}
                disabled={saving}
              >
                {saving ? "Menyimpan…" : "Simpan aturan port"}
              </button>
            )}
          </div>
        </footer>
      </section>

      {impactModalMode && device && (
        <DeviceImpactModal
          mode={impactModalMode}
          device={device}
          childrenDevices={downstreamChildren}
          nextName={form.name.trim()}
          nextPortCount={NETWORK_PORT_KINDS.has(form.kind) ? form.port_count : null}
          onCancel={() => setImpactModalMode(null)}
          onConfirm={(assignments) => executeSave(assignments)}
        />
      )}

      {snmpMismatch && (
        <SnmpMismatchModal
          deviceName={snmpMismatch.stored.name}
          diff={snmpMismatch.diff}
          onCancel={() => setSnmpMismatch(null)}
          onConfirmUseSnmp={handleConfirmSnmpMismatch}
        />
      )}
    </>
  );
}

function SectionHead({
  id,
  title,
  description,
}: {
  id: string;
  title: string;
  description: string;
}) {
  return (
    <div>
      <h3 id={id} className="m-0 text-ink-900 text-[14px] font-[750]">
        {title}
      </h3>
      <p className="mt-[2px] mb-0 text-ink-500 text-[12px]">{description}</p>
    </div>
  );
}

function IdentityStep({
  form,
  isCreate,
  showStockPicker,
  stockCandidates,
  creationSource,
  onChangeCreationSource,
  selectedStockId,
  onSelectStockId,
  hidePlacementModeToggle,
  placementMode,
  setPlacementMode,
  modelCatalog,
  locations,
  ispOwner,
  eligibleUplinkDevices,
  occupiedPortsByDevice,
  connectedCountByDevice,
  setField,
  changeKind,
}: {
  form: DeviceInput;
  isCreate: boolean;
  showStockPicker: boolean;
  stockCandidates: Device[];
  creationSource: "stock" | "new";
  onChangeCreationSource: (next: "stock" | "new") => void;
  selectedStockId: number | null;
  onSelectStockId: (id: number) => void;
  hidePlacementModeToggle: boolean;
  placementMode: "map" | "stock";
  setPlacementMode: (mode: "map" | "stock") => void;
  modelCatalog: Array<{
    key: string;
    kind: DeviceKind;
    name: string;
    model_name: string;
    port_count: number | null;
    total: number;
    stockCount: number;
    mapCount: number;
  }>;
  locations: Location[];
  ispOwner: Device | null;
  eligibleUplinkDevices: Device[];
  occupiedPortsByDevice: Map<number, Map<number, Device>>;
  connectedCountByDevice: Map<number, number>;
  setField: <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => void;
  changeKind: (kind: DeviceKind) => void;
}) {
  const [selectedCatalogKey, setSelectedCatalogKey] = useState("");
  const isNetworkPortDevice = NETWORK_PORT_KINDS.has(form.kind);
  const selectedTarget =
    form.uplink_type === "device" && form.uplink_device_id != null
      ? eligibleUplinkDevices.find((item) => item.id === form.uplink_device_id)
      : undefined;
  const targetOccupiedPorts = selectedTarget
    ? (occupiedPortsByDevice.get(selectedTarget.id) ?? new Map<number, Device>())
    : new Map<number, Device>();
  const hasStaleUplinkTarget =
    form.uplink_type === "device" &&
    form.uplink_device_id != null &&
    !eligibleUplinkDevices.some((item) => item.id === form.uplink_device_id);

  return (
    <div className={wizardStackClasses}>
      {showStockPicker && (
        <section className={wizardSectionClasses} aria-labelledby="stock-source-title">
          <SectionHead
            id="stock-source-title"
            title="Sumber Perangkat"
            description="Gunakan unit stok yang sudah tersedia sebelum membuat perangkat baru."
          />
          <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-2.5">
            <button
              type="button"
              disabled={stockCandidates.length === 0}
              onClick={() => onChangeCreationSource("stock")}
              className={cn(
                "p-3 rounded-lg border text-left transition-colors",
                stockCandidates.length === 0
                  ? "bg-surface-subtle border-line text-ink-400 cursor-not-allowed opacity-70"
                  : creationSource === "stock"
                    ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600 cursor-pointer"
                    : "bg-white border-line-strong hover:bg-surface-subtle cursor-pointer",
              )}
            >
              <strong className="block text-[13px] font-bold text-ink-900">
                Ambil dari Stok Tersedia ({stockCandidates.length})
              </strong>
              <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
                {stockCandidates.length > 0
                  ? "Pilih unit stok gudang untuk langsung dipasang di titik peta ini"
                  : "Tidak ada unit stok tersedia saat ini"}
              </small>
            </button>
            <button
              type="button"
              onClick={() => onChangeCreationSource("new")}
              className={cn(
                "p-3 rounded-lg border text-left transition-colors cursor-pointer",
                creationSource === "new"
                  ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                  : "bg-white border-line-strong hover:bg-surface-subtle",
              )}
            >
              <strong className="block text-[13px] font-bold text-ink-900">
                Tambah Perangkat Baru
              </strong>
              <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
                Daftarkan unit baru dan pilih jenis perangkat yang tersedia
              </small>
            </button>
          </div>
          {stockCandidates.length === 0 ? (
            <Notice
              compact
              tone="info"
              title="Stok perangkat kosong"
              description="Belum ada perangkat di stok yang tersedia. Silakan tambah perangkat baru dengan memilih jenis perangkat di bawah."
            />
          ) : (
            creationSource === "stock" && (
              <div className={wizardSubsectionClasses}>
                <label htmlFor="stock-device-select" className={fieldLabelClasses}>
                  Pilih unit dari stok
                  <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                </label>
                <select
                  id="stock-device-select"
                  className={inputClasses}
                  value={selectedStockId ?? ""}
                  onChange={(event) => onSelectStockId(Number(event.target.value))}
                >
                  {stockCandidates.map((item) => (
                    <option key={item.id} value={item.id}>
                      {[
                        item.name,
                        kindLabels[item.kind] ?? item.kind,
                        item.model_name?.trim() || "",
                        item.port_count != null ? `${item.port_count} port` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </option>
                  ))}
                </select>
                <small className={fieldHintClasses}>
                  Unit stok terpilih akan dipindahkan dari daftar Stok ke lokasi peta ini.
                </small>
              </div>
            )
          )}
        </section>
      )}

      {!hidePlacementModeToggle && (
      <section className={wizardSectionClasses} aria-labelledby="placement-mode-title">
        <SectionHead
          id="placement-mode-title"
          title="Status Penempatan"
          description="Pasang langsung ke Peta (wajib koneksi kabel & ruangan) atau simpan sebagai Stok cadangan."
        />
        <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={() => setPlacementMode("map")}
            className={cn(
              "p-3 rounded-lg border text-left transition-colors cursor-pointer",
              placementMode === "map"
                ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                : "bg-white border-line-strong hover:bg-surface-subtle",
            )}
          >
            <strong className="block text-[13px] font-bold text-ink-900">
              Pasang di Peta (Terpakai)
            </strong>
            <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
              Wajib pilih ruangan dan sumber koneksi kabel (atau ISP untuk Router)
            </small>
          </button>
          <button
            type="button"
            onClick={() => setPlacementMode("stock")}
            className={cn(
              "p-3 rounded-lg border text-left transition-colors cursor-pointer",
              placementMode === "stock"
                ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                : "bg-white border-line-strong hover:bg-surface-subtle",
            )}
          >
            <strong className="block text-[13px] font-bold text-ink-900">
              Simpan sebagai Stok (Belum ada di Peta)
            </strong>
            <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
              Tidak perlu kabel &amp; ruangan dulu; unit sejenis otomatis digabung di daftar Stok
            </small>
          </button>
        </div>
      </section>
      )}

      <section className={wizardSectionClasses} aria-labelledby="identity-section-title">
        <SectionHead
          id="identity-section-title"
          title="Identitas &amp; Model Perangkat"
          description="Pilih model yang sudah ada agar konsisten tanpa duplikasi, atau ketik model baru."
        />
        {isCreate && modelCatalog.length > 0 && (
          <div className={wizardSubsectionClasses}>
            <label htmlFor="model-catalog-select" className={fieldLabelClasses}>
              Pilih dari jenis / model yang sudah terdaftar (opsional)
            </label>
            <select
              id="model-catalog-select"
              className={inputClasses}
              value={selectedCatalogKey}
              onChange={(event) => {
                const chosen = modelCatalog.find((m) => m.key === event.target.value);
                if (!chosen) return;
                setSelectedCatalogKey(chosen.key);
                changeKind(chosen.kind);
                setField("name", chosen.name);
                setField("model_name", chosen.model_name);
                if (chosen.port_count != null) setField("port_count", chosen.port_count);
              }}
            >
              <option value="">-- Gunakan model baru atau pilih dari katalog ({modelCatalog.length}) --</option>
              {modelCatalog.map((m) => (
                <option key={m.key} value={m.key}>
                  {[
                    m.name,
                    m.model_name,
                    m.port_count != null ? `${m.port_count} port` : "",
                  ]
                    .filter(Boolean)
                    .join(" - ")}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className={formGridClasses}>
          <div className={fieldClasses}>
            <label htmlFor="name" className={fieldLabelClasses}>
              Nama unit perangkat
              <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
            </label>
            <input
              id="name"
              className={inputClasses}
              required
              minLength={2}
              value={form.name}
              onChange={(event) => setField("name", event.target.value)}
              placeholder="Contoh: MikroTik Utama"
            />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="model-name" className={fieldLabelClasses}>
              Model / Tipe perangkat{" "}
              <span className="text-ink-500 font-normal">(opsional)</span>
            </label>
            <input
              id="model-name"
              className={inputClasses}
              value={form.model_name ?? ""}
              onChange={(event) => setField("model_name", event.target.value)}
              placeholder="Contoh: TP-Link EAP225 (kosongkan bila belum tahu)"
            />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="kind" className={fieldLabelClasses}>
              Jenis perangkat
              <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
            </label>
            <select
              id="kind"
              className={inputClasses}
              required
              value={form.kind}
              onChange={(event) => changeKind(event.target.value as DeviceKind)}
            >
              {PHYSICAL_KIND_OPTIONS.map((value) => (
                <option value={value} key={value}>
                  {kindLabels[value]}
                </option>
              ))}
            </select>
          </div>

          {isNetworkPortDevice && (
            <div className={fieldClasses}>
              <label htmlFor="port-count" className={fieldLabelClasses}>
                Jumlah port fisik
                <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
              </label>
              <input
                id="port-count"
                type="number"
                min={1}
                max={512}
                required
                className={cn(inputClasses, "tabular-nums")}
                value={form.port_count ?? ""}
                onChange={(event) =>
                  setField("port_count", event.target.value ? Number(event.target.value) : null)
                }
                placeholder="8"
              />
              <small className={fieldHintClasses}>
                Wajib diisi. Jika semua port terpakai, perangkat lain tidak bisa dihubungkan lagi.
              </small>
            </div>
          )}

        </div>
      </section>

      {placementMode === "map" && (
        <section className={wizardSectionClasses} aria-labelledby="uplink-section-title">
          <SectionHead
            id="uplink-section-title"
            title="Terhubung ke mana? (Wajib)"
            description="Tentukan sumber kabel jaringan perangkat ini agar jalur LAN di Peta selalu akurat."
          />
          <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-2.5">
            <button
              type="button"
              disabled={form.kind !== "router" || Boolean(ispOwner)}
              onClick={() => {
                setField("uplink_type", "isp");
                setField("uplink_device_id", null);
                setField("uplink_port_number", null);
                setField("network_role", "gateway");
              }}
              className={cn(
                "p-3 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed",
                form.uplink_type === "isp"
                  ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                  : "bg-white border-line-strong hover:bg-surface-subtle",
              )}
            >
              <strong className="block text-[13px] font-bold text-ink-900">
                Langsung ke ISP (Internet)
              </strong>
              <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
                {form.kind !== "router"
                  ? "Khusus untuk Router / MikroTik penerima ISP"
                  : ispOwner
                    ? `Tidak tersedia — sudah dipakai oleh ${ispOwner.name}`
                    : "Hanya 1 Router/MikroTik utama yang terhubung langsung ke ISP"}
              </small>
            </button>

            <button
              type="button"
              onClick={() => {
                setField("uplink_type", "device");
                if (form.network_role === "gateway" && form.kind !== "router") {
                  setField("network_role", defaultRoleForKind(form.kind, "device"));
                }
              }}
              className={cn(
                "p-3 rounded-lg border text-left transition-colors cursor-pointer",
                form.uplink_type === "device"
                  ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                  : "bg-white border-line-strong hover:bg-surface-subtle",
              )}
            >
              <strong className="block text-[13px] font-bold text-ink-900">
                Colok ke Perangkat Jaringan
              </strong>
              <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
                Pilih router, switch, atau hub induk dan nomor port yang dipakai
              </small>
            </button>
          </div>

          {(form.uplink_type === "isp" || form.uplink_type === "device") && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-line bg-surface-subtle">
              <span className="text-[12px] font-semibold text-ink-700">Media koneksi</span>
              <div className="inline-flex rounded-md border border-line bg-surface p-0.5 gap-0.5" role="group" aria-label="Pilih media koneksi">
                <button
                  type="button"
                  onClick={() => setField("uplink_media", "lan")}
                  className={cn(
                    "px-2.5 py-1 rounded text-[11.5px] font-bold cursor-pointer border-0 transition-colors",
                    (form.uplink_media ?? "lan") === "lan"
                      ? "bg-red-600 text-white"
                      : "bg-transparent text-ink-600 hover:bg-surface-subtle",
                  )}
                >
                  Kabel LAN
                </button>
                <button
                  type="button"
                  onClick={() => setField("uplink_media", "fiber")}
                  className={cn(
                    "px-2.5 py-1 rounded text-[11.5px] font-bold cursor-pointer border-0 transition-colors",
                    form.uplink_media === "fiber"
                      ? "bg-amber-500 text-white"
                      : "bg-transparent text-ink-600 hover:bg-surface-subtle",
                  )}
                >
                  Fiber Optik
                </button>
              </div>
            </div>
          )}

          {form.uplink_type === "device" && (
            <div className={wizardSubsectionClasses}>
              <div className={formGridClasses}>
                <div className={cn(fieldClasses, fieldFullClasses)}>
                  <label htmlFor="uplink-device" className={fieldLabelClasses}>
                    Perangkat induk tujuan
                  </label>
                  <select
                    id="uplink-device"
                    className={inputClasses}
                    required
                    value={form.uplink_device_id ?? ""}
                    onChange={(event) => {
                      const nextId = event.target.value ? Number(event.target.value) : null;
                      setField("uplink_device_id", nextId);
                      setField("uplink_port_number", null);
                    }}
                  >
                    <option value="">Pilih perangkat tujuan…</option>
                    {hasStaleUplinkTarget && form.uplink_device_id != null && (
                      <option value={form.uplink_device_id}>
                        Perangkat induk sebelumnya (#{form.uplink_device_id} — stok/diarsipkan)
                      </option>
                    )}
                    {eligibleUplinkDevices.map((candidate) => {
                      const used = connectedCountByDevice.get(candidate.id) ?? 0;
                      const cap = candidate.port_count;
                      const ispSlots = (candidate.port_occupancy ?? []).filter(
                        (s) => s.state === "isp",
                      ).length;
                      const lockedPorts = used + ispSlots;
                      const displayUsed = Math.max(lockedPorts, candidate.active_port_count ?? 0);
                      const isFull = cap != null && lockedPorts >= cap;
                      return (
                        <option key={candidate.id} value={candidate.id} disabled={isFull}>
                          {formatUplinkCandidateOption(candidate, displayUsed, locations, isFull)}
                        </option>
                      );
                    })}
                  </select>
                  {hasStaleUplinkTarget && (
                    <small className="text-[12px] text-warning font-medium">
                      Perangkat induk sebelumnya tidak lagi aktif di peta (berstatus stok atau diarsipkan). Pilih perangkat induk baru jika ingin memperbarui koneksi kabel.
                    </small>
                  )}
                  {eligibleUplinkDevices.length === 0 && (
                    <small className="text-[12px] text-warning font-medium">
                      Belum ada perangkat jaringan induk. Daftarkan Router / MikroTik yang terhubung ke ISP terlebih dahulu.
                    </small>
                  )}
                </div>

                {selectedTarget && selectedTarget.port_count != null && (
                  <div className={cn(fieldClasses, fieldFullClasses)}>
                    <label htmlFor="uplink-port-number" className={fieldLabelClasses}>
                      Pilih Port di {selectedTarget.name}
                    </label>
                    <select
                      id="uplink-port-number"
                      className={inputClasses}
                      required
                      value={form.uplink_port_number ?? ""}
                      onChange={(event) =>
                        setField(
                          "uplink_port_number",
                          event.target.value ? Number(event.target.value) : null,
                        )
                      }
                    >
                      <option value="">Pilih nomor port kosong…</option>
                      {Array.from(
                        {
                          length: Math.max(
                            selectedTarget.port_count,
                            selectedTarget.port_occupancy?.length ?? 0,
                          ),
                        },
                        (_, idx) => idx + 1,
                      ).map((portNum) => {
                        const occupant = targetOccupiedPorts.get(portNum);
                        const slot = selectedTarget.port_occupancy?.find(
                          (s) => s.port_number === portNum,
                        );
                        const isIspPort = slot?.state === "isp";
                        const isSnmpActive = slot?.state === "snmp_active" && !occupant;
                        const snmpLabel =
                          slot?.if_name && slot.if_name !== `Port ${portNum}`
                            ? ` (${slot.if_name})`
                            : "";
                        return (
                          <option
                            key={portNum}
                            value={portNum}
                            disabled={Boolean(occupant) || isIspPort}
                          >
                            Port {portNum}
                            {snmpLabel}
                            {isIspPort
                              ? " — Jalur WAN / ISP Utama"
                              : occupant
                                ? ` — Terpakai oleh ${occupant.name}`
                                : isSnmpActive
                                  ? " — Aktif di SNMP (belum ditautkan di peta)"
                                  : " — Kosong"}
                          </option>
                        );
                      })}
                    </select>
                    <small className={fieldHintClasses}>
                      {(() => {
                        const used = connectedCountByDevice.get(selectedTarget.id) ?? 0;
                        const ispSlots = (selectedTarget.port_occupancy ?? []).filter(
                          (s) => s.state === "isp",
                        ).length;
                        const lockedPorts = used + ispSlots;
                        const displayUsed = Math.max(
                          lockedPorts,
                          selectedTarget.active_port_count ?? 0,
                        );
                        const isFull =
                          selectedTarget.port_count != null &&
                          lockedPorts >= selectedTarget.port_count;
                        return formatUplinkCandidateOption(
                          selectedTarget,
                          displayUsed,
                          locations,
                          isFull,
                        );
                      })()}
                    </small>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      <section className={wizardSectionClasses} aria-labelledby="physical-section-title">
        <SectionHead
          id="physical-section-title"
          title="Lokasi fisik &amp; catatan"
          description="Menentukan posisi perangkat pada denah gedung/ruangan."
        />
        <div className={formGridClasses}>
          {placementMode === "map" && (
            <div className={cn(fieldClasses, fieldFullClasses)}>
              <label htmlFor="room" className={fieldLabelClasses}>
                Ruang (Gedung · Lantai · Ruang)
              </label>
              <select
                id="room"
                className={inputClasses}
                required
                value={form.room_id ?? ""}
                onChange={(event) => {
                  const roomId = event.target.value ? Number(event.target.value) : null;
                  setField("room_id", roomId);
                  const room = locations.find((item) => item.id === roomId);
                  if (room) setField("location", room.name);
                }}
              >
                <option value="">Pilih ruangan di peta…</option>
                {locations
                  .filter((item) => item.kind === "room" || item.kind === "floor")
                  .map((item) => (
                    <option value={item.id} key={item.id}>
                      {locationPath(item, locations)}
                      {item.kind === "floor" ? " (Area Umum)" : ""}
                    </option>
                  ))}
              </select>
            </div>
          )}
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <label htmlFor="notes" className={fieldLabelClasses}>
              Catatan
            </label>
            <textarea
              id="notes"
              className={textareaClasses}
              value={form.notes}
              onChange={(event) => setField("notes", event.target.value)}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function AccessStep({
  form,
  canMonitor,
  credential,
  setField,
  setCanMonitor,
  changeAddress,
  changeMonitoringJob,
  setCredential,
  testResult,
}: {
  form: DeviceInput;
  canMonitor: boolean;
  credential: CredentialSecret;
  setField: <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => void;
  setCanMonitor: (enabled: boolean) => void;
  changeAddress: (value: string) => void;
  changeMonitoringJob: (job: string) => void;
  setCredential: React.Dispatch<React.SetStateAction<CredentialSecret>>;
  testResult: string;
}) {
  return (
    <div className={wizardStackClasses}>
      <section className={wizardSectionClasses} aria-labelledby="monitor-question-title">
        <SectionHead
          id="monitor-question-title"
          title="Apakah perangkat ini bisa dimonitoring?"
          description="Jika tidak memiliki IP atau bersifat pasif (seperti hub biasa), pilih Tidak agar tidak perlu mengisi detail jaringan."
        />
        <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={() => setCanMonitor(true)}
            className={cn(
              "p-3.5 rounded-lg border text-left transition-colors cursor-pointer",
              canMonitor
                ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                : "bg-white border-line-strong hover:bg-surface-subtle",
            )}
          >
            <strong className="block text-[13.5px] font-bold text-ink-900">
              Ya, perangkat bisa dimonitoring
            </strong>
            <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
              Memiliki alamat IP / dapat dicek status online &amp; kesehatannya secara berkala
            </small>
          </button>

          <button
            type="button"
            onClick={() => setCanMonitor(false)}
            className={cn(
              "p-3.5 rounded-lg border text-left transition-colors cursor-pointer",
              !canMonitor
                ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                : "bg-white border-line-strong hover:bg-surface-subtle",
            )}
          >
            <strong className="block text-[13.5px] font-bold text-ink-900">
              Tidak, tanpa pemantauan
            </strong>
            <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
              Perangkat pasif (unmanaged) — tetap tampil di inventaris &amp; garis kabel peta
            </small>
          </button>
        </div>
      </section>

      {!canMonitor ? (
        <Notice
          compact
          title="Mode tanpa pemantauan"
          description="Anda tidak perlu mengisi IP, SNMP, atau port exporter. Perangkat tetap tercatat di menu Perangkat dan dihubungkan di Peta."
        />
      ) : (
        <>
          <section className={wizardSectionClasses} aria-labelledby="monitoring-section-title">
            <SectionHead
              id="monitoring-section-title"
              title="Alamat &amp; cara pemantauan"
              description="Cukup masukkan alamat IP perangkat dan pilih tingkat pemantauan yang diinginkan."
            />
            <div className={formGridClasses}>
              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="address" className={fieldLabelClasses}>
                  Alamat IP atau hostname
                </label>
                <input
                  id="address"
                  className={inputClasses}
                  required
                  value={form.address}
                  onChange={(event) => changeAddress(event.target.value)}
                  placeholder="Contoh: 192.168.1.1"
                />
              </div>

              {form.kind === "hypervisor" && (
                <div className={cn(fieldClasses, fieldFullClasses)}>
                  <label htmlFor="job" className={fieldLabelClasses}>
                    Cara memantau kondisi server fisik keseluruhan
                  </label>
                  <select
                    id="job"
                    className={inputClasses}
                    value={form.prometheus_job}
                    onChange={(event) => changeMonitoringJob(event.target.value)}
                  >
                    <option value="node">
                      Sistem Linux / Proxmox — Pantau CPU, RAM &amp; Penyimpanan (Agen port 9100)
                    </option>
                    <option value="snmp">
                      VMware ESXi — Pantau CPU, RAM &amp; Penyimpanan (via SNMP)
                    </option>
                    <option value="windows">
                      Sistem Windows / Hyper-V — Pantau CPU, RAM &amp; Penyimpanan (Agen port 9182)
                    </option>
                    <option value="icmp">
                      Mudah — Cek Menyala / Mati saja (cukup alamat IP / Ping)
                    </option>
                  </select>
                </div>
              )}

              {NETWORK_PORT_KINDS.has(form.kind) && (
                <div className={cn(fieldClasses, fieldFullClasses)}>
                  <label htmlFor="job" className={fieldLabelClasses}>
                    Tingkat pemantauan
                  </label>
                  <select
                    id="job"
                    className={inputClasses}
                    value={form.prometheus_job}
                    onChange={(event) => changeMonitoringJob(event.target.value)}
                  >
                    <option value="icmp">
                      Mudah — Cek Online / Offline saja (cukup alamat IP, tanpa setting tambahan)
                    </option>
                    <option value="snmp">
                      Lengkap (SNMP) — Pantau kondisi tiap port, trafik kabel, CPU &amp; RAM
                    </option>
                  </select>
                  <small className={fieldHintClasses}>
                    Jika perangkat memiliki dan mengaktifkan fitur SNMP, pilih Lengkap (SNMP). Jika tidak, cukup pilih Mudah (Ping/ICMP).
                  </small>
                </div>
              )}

              {form.kind === "other" && (
                <Notice
                  compact
                  title="Pemantauan Ping (ICMP)"
                  description="Monitora otomatis memeriksa apakah komputer/client ini sedang menyala atau mati menggunakan alamat IP."
                />
              )}
            </div>
          </section>

          {form.kind === "cctv" && (
            <section className={wizardSectionClasses} aria-labelledby="cctv-section-title">
              <SectionHead
                id="cctv-section-title"
                title="Akses kamera CCTV"
                description="Digunakan untuk memantau apakah stream video kamera aktif."
              />
              <div className={wizardSubsectionClasses}>
                <div className={formGridClasses}>
                  <div className={cn(fieldClasses, fieldFullClasses)}>
                    <label htmlFor="stream" className={fieldLabelClasses}>
                      URL stream RTSP
                    </label>
                    <input
                      id="stream"
                      className={inputClasses}
                      required
                      value={form.stream_url}
                      onChange={(event) => setField("stream_url", event.target.value)}
                      placeholder="rtsp://192.168.1.50:554/stream1"
                    />
                  </div>
                  <SecretField
                    id="camera-user"
                    label="Username kamera (opsional)"
                    value={credential.username}
                    onChange={(value) => setCredential((current) => ({ ...current, username: value }))}
                  />
                  <SecretField
                    id="camera-password"
                    label="Password kamera (opsional)"
                    password
                    value={credential.password}
                    onChange={(value) => setCredential((current) => ({ ...current, password: value }))}
                  />
                </div>
              </div>
            </section>
          )}

          {testResult && <Notice compact title="Hasil pemeriksaan" description={testResult} />}
        </>
      )}
    </div>
  );
}

function SecretField({
  id,
  label,
  value,
  onChange,
  password = false,
}: {
  id: string;
  label: string;
  value?: string;
  onChange: (value: string) => void;
  password?: boolean;
}) {
  return (
    <div className={fieldClasses}>
      <label htmlFor={id} className={fieldLabelClasses}>
        {label}
      </label>
      <input
        id={id}
        className={inputClasses}
        type={password ? "password" : "text"}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function PortConfirmation({
  discovery,
  portModes,
  setPortModes,
  gateway,
  ispName,
  wanIfIndex,
  setIspName,
  setWan,
  clearWan,
}: {
  discovery: DiscoveryResult | null;
  portModes: Record<number, PortExpectation>;
  setPortModes: React.Dispatch<React.SetStateAction<Record<number, PortExpectation>>>;
  gateway: boolean;
  ispName: string;
  wanIfIndex: number | null;
  setIspName: (value: string) => void;
  setWan: (port: NetworkPort) => void;
  clearWan: () => void;
}) {
  if (!discovery) {
    return (
      <EmptyState
        title="Memeriksa daftar port…"
        description="Sistem sedang membaca informasi port dan kemampuan perangkat."
      />
    );
  }

  const activeCount = discovery.ports.filter((port) => port.oper_status === "up").length;
  const downCount = discovery.ports.length - activeCount;

  function markActiveAsRequired() {
    if (!discovery) return;
    setPortModes((current) => {
      const next = { ...current };
      for (const port of discovery.ports) {
        if (port.oper_status === "up") next[port.id] = "required";
      }
      return next;
    });
  }

  return (
    <div className={wizardStackClasses}>
      <Notice
        compact
        tone={discovery.state === "unavailable" ? "warning" : "info"}
        title={
          discovery.state === "ready"
            ? "Pemeriksaan port selesai"
            : "Pemeriksaan port sebagian"
        }
        description={discovery.message}
      />

      {gateway && (
        <section className={wizardSubsectionClasses} aria-labelledby="gateway-isp-title">
          <SectionHead
            id="gateway-isp-title"
            title="Koneksi ISP (Gateway)"
            description="Menandai interface WAN utama agar status konektivitas internet terbaca akurat."
          />
          <div className={formGridClasses}>
            <div className={fieldClasses}>
              <label htmlFor="isp-name" className={fieldLabelClasses}>
                Nama ISP
              </label>
              <input
                id="isp-name"
                className={inputClasses}
                value={ispName}
                onChange={(event) => setIspName(event.target.value)}
                placeholder="Contoh: Telkom"
              />
            </div>
            <div className={fieldClasses}>
              <label htmlFor="wan-interface" className={fieldLabelClasses}>
                Port penerima jalur internet (ISP)
              </label>
              <select
                id="wan-interface"
                className={inputClasses}
                value={wanIfIndex ?? ""}
                onChange={(event) => {
                  if (!event.target.value) {
                    clearWan();
                    return;
                  }
                  const port = discovery.ports.find(
                    (item) => item.if_index === Number(event.target.value),
                  );
                  if (port) setWan(port);
                }}
              >
                <option value="">Pilih port jalur internet (WAN)</option>
                {discovery.ports
                  .filter((port) => port.if_index != null)
                  .map((port) => {
                    const distinct = distinctPortDescription(port);
                    return (
                      <option value={port.if_index ?? ""} key={port.id}>
                        {port.name}
                        {distinct ? ` — ${distinct}` : ""}
                      </option>
                    );
                  })}
              </select>
              <small className={fieldHintClasses}>
                Pilih port MikroTik yang menerima koneksi ISP, misalnya ether1 atau pppoe-out1.
              </small>
            </div>
          </div>
        </section>
      )}

      {discovery.ports.length === 0 ? (
        <EmptyState
          title="Tidak ada port untuk dikonfirmasi"
          description="Simpan perangkat dan audit kembali setelah mesin monitoring tersedia."
        />
      ) : (
        <section className="grid gap-[10px]" aria-labelledby="port-list-heading">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <div className="flex items-baseline gap-2 flex-wrap">
              <h3 id="port-list-heading" className="m-0 inline-flex items-center gap-1.5 text-ink-900 text-[14px] font-[750]">
                <span>Daftar port</span>
                <InfoTip
                  label="fungsi port wajib dan cadangan"
                  align="left"
                  content="Port Wajib: peringatan berbunyi bila kabel terlepas. Port Cadangan: peringatan berbunyi bila tiba-tiba ada perangkat asing yang dicolok."
                />
              </h3>
              <span className="text-ink-500 text-[12px] tabular-nums">
                {discovery.ports.length} port · {activeCount} aktif · {downCount} kosong/down
              </span>
            </div>
            {activeCount > 0 && (
              <button
                type="button"
                className="py-[2px] px-0 text-blue-700 bg-transparent border-0 text-[12px] font-bold cursor-pointer hover:underline hover:underline-offset-[3px]"
                onClick={markActiveAsRequired}
              >
                Tandai aktif sebagai wajib
              </button>
            )}
          </div>

          <div className="border border-line rounded-[6px] bg-white overflow-hidden">
            <div
              className="grid grid-cols-[minmax(0,1fr)_124px_156px] max-[620px]:hidden gap-3 items-center px-[14px] py-[9px] text-ink-600 bg-[#f2f5f7] border-b border-line-strong text-[11px] font-[750] tracking-[0.04em] uppercase"
              aria-hidden="true"
            >
              <span>Nama Port</span>
              <span>Status Kabel</span>
              <span>Fungsi port</span>
            </div>
            <div className="grid">
              {discovery.ports.map((port) => (
                <PortConfigRow
                  key={port.id}
                  port={port}
                  isWan={gateway && port.if_index != null && wanIfIndex === port.if_index}
                  mode={portModes[port.id] ?? "spare"}
                  onChange={(mode) =>
                    setPortModes((current) => ({ ...current, [port.id]: mode }))
                  }
                />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function PortConfigRow({
  port,
  isWan,
  mode,
  onChange,
}: {
  port: NetworkPort;
  isWan: boolean;
  mode: PortExpectation;
  onChange: (mode: PortExpectation) => void;
}) {
  const description = distinctPortDescription(port);
  const speed = formatLinkSpeed(port.speed_bps);
  const meta = [description, speed].filter(Boolean).join(" · ");

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_124px_156px] max-[620px]:grid-cols-[minmax(0,1fr)_auto] gap-3 max-[620px]:gap-x-[10px] max-[620px]:gap-y-2 items-center px-[14px] py-[10px] max-[620px]:px-3 max-[620px]:py-[11px] border-b border-line last:border-b-0 transition-colors duration-120 hover:bg-[#f8fafb]">
      <div className="min-w-0 flex flex-col gap-[2px]">
        <div className="flex items-center gap-[6px] min-w-0">
          <strong
            className="text-ink-900 text-[13.5px] font-[650] leading-[1.3] overflow-hidden text-ellipsis whitespace-nowrap"
            title={port.name}
          >
            {port.name}
          </strong>
          {isWan && (
            <span className="shrink-0 px-[6px] py-[1px] text-blue-700 bg-blue-50 border border-[#bddaf0] rounded-[3px] text-[10px] font-extrabold tracking-[0.04em] leading-[1.4]">
              WAN
            </span>
          )}
        </div>
        {meta && (
          <span
            className="text-ink-500 text-[12px] leading-[1.3] overflow-hidden text-ellipsis whitespace-nowrap tabular-nums"
            title={meta}
          >
            {meta}
          </span>
        )}
      </div>
      <div className="flex items-center justify-start min-w-0">
        <StatusBadge
          status={port.oper_status === "up" ? "online" : "unknown"}
          label={port.oper_status === "up" ? "Sedang aktif" : "Kosong/down"}
        />
      </div>
      <select
        className="w-full max-[620px]:col-span-full h-[34px] px-[10px] text-ink-900 bg-white border border-line-strong rounded-[5px] text-[13px] font-medium cursor-pointer hover:border-[#7e8f9b] focus-visible:outline-none focus-visible:border-blue-700 focus-visible:shadow-[0_0_0_3px_rgba(18,97,160,0.14)]"
        aria-label={`Fungsi ${port.name}`}
        value={mode}
        onChange={(event) => onChange(event.target.value as PortExpectation)}
      >
        <option value="required">Wajib terisi</option>
        <option value="spare">Cadangan</option>
        <option value="ignored">Diabaikan</option>
      </select>
    </div>
  );
}

function distinctPortDescription(port: NetworkPort): string {
  const normalizedName = port.name.trim().toLowerCase();
  for (const candidate of [port.alias, port.description]) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed.toLowerCase() !== normalizedName) {
      return trimmed;
    }
  }
  return "";
}

function formatLinkSpeed(speedBps: number | null): string {
  if (!speedBps || speedBps <= 0) return "";
  if (speedBps >= 1_000_000_000) {
    return `${Number((speedBps / 1_000_000_000).toFixed(1))} Gbps`;
  }
  if (speedBps >= 1_000_000) {
    return `${Math.round(speedBps / 1_000_000)} Mbps`;
  }
  if (speedBps >= 1_000) {
    return `${Math.round(speedBps / 1_000)} Kbps`;
  }
  return "";
}

function defaultMonitoringTarget(address: string, kind: DeviceKind, job?: string): string {
  if (job === "none") return "not-monitored";
  const clean = address.trim();
  if (!clean) return "";
  const isLinuxExporter = kind === "linux_server" || job === "node";
  const isWindowsExporter = kind === "windows_server" || job === "windows";
  if (!isLinuxExporter && !isWindowsExporter) return clean;
  const hasPort = clean.startsWith("[") ? clean.includes("]:") : clean.includes(":");
  if (hasPort) return clean;
  return `${clean}:${isWindowsExporter ? 9182 : 9100}`;
}

function syncTargetOnAddressChange(
  prevAddress: string,
  nextAddress: string,
  currentTarget: string,
  kind: DeviceKind,
  job: string,
): string {
  if (job === "none") return "not-monitored";
  const prevClean = prevAddress.trim();
  const nextClean = nextAddress.trim();
  const targetClean = currentTarget.trim();
  const prevDefault = defaultMonitoringTarget(prevClean, kind, job);
  if (!targetClean || targetClean === "not-monitored" || targetClean === prevClean || targetClean === prevDefault) {
    return defaultMonitoringTarget(nextClean, kind, job);
  }
  if (prevClean && targetClean.startsWith(`${prevClean}:`)) {
    if (!nextClean) return "";
    const portSuffix = targetClean.slice(prevClean.length);
    return `${nextClean}${portSuffix}`;
  }
  return currentTarget;
}

function detectSnmpMismatch(
  formModel: string,
  formPortCount: number | null,
  kind: DeviceKind,
  result: DiscoveryResult,
): SnmpMismatchDiff | null {
  const diff: SnmpMismatchDiff = {};
  const detectedModel = (result.detected_model ?? "").trim();
  const userModel = formModel.trim();
  if (userModel && detectedModel && detectedModel.toLowerCase() !== userModel.toLowerCase()) {
    diff.model = { userValue: userModel, snmpValue: detectedModel };
  }
  if (
    NETWORK_PORT_KINDS.has(kind) &&
    result.detected_port_count != null &&
    result.detected_port_count !== formPortCount
  ) {
    diff.portCount = { userValue: formPortCount, snmpValue: result.detected_port_count };
  }
  return diff.model || diff.portCount ? diff : null;
}

function locationPath(location: Location, locations: Location[]): string {
  const names = [location.name];
  let parent = location.parent_id;
  while (parent) {
    const item = locations.find((entry) => entry.id === parent);
    if (!item) break;
    names.unshift(item.name);
    parent = item.parent_id;
  }
  return names.join(" / ");
}
