"use client";

import {FormEvent, useEffect, useMemo, useState} from "react";
import {formatUplinkCandidateOption, kindLabels} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {
  Notice,
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  formGridClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import {tactileSound} from "@/lib/tactile-audio";
import type {
  Device,
  DeviceKind,
  DeviceReplaceRequest,
  DeviceReplaceResponse,
  DownstreamPortAssignment,
  UplinkMedia,
  UplinkType,
} from "@/lib/types";

const SERVICE_KINDS = new Set<DeviceKind>(["linux_server", "windows_server", "website"]);
const NETWORK_PORT_KINDS = new Set<DeviceKind>(["router", "switch", "access_point", "hub"]);

export interface ReplaceDeviceModalProps {
  device: Device;
  allDevices: Device[];
  onClose: () => void;
  onReplaced: (result: DeviceReplaceResponse, message: string) => Promise<void>;
}

/**
 * Modal wizard Ganti Perangkat: memilih pengganti dari Stok atau input baru,
 * menentukan nasib perangkat lama (Stok vs Arsip), serta memetakan ulang port hilir.
 */
export function ReplaceDeviceModal({
  device,
  allDevices,
  onClose,
  onReplaced,
}: ReplaceDeviceModalProps) {
  const childrenDevices = useMemo(
    () =>
      allDevices.filter(
        (d) => !d.archived_at && d.uplink_device_id === device.id,
      ),
    [allDevices, device.id],
  );
  const activeVmCount = useMemo(
    () =>
      allDevices.filter(
        (d) => !d.archived_at && d.parent_device_id === device.id,
      ).length,
    [allDevices, device.id],
  );

  const stockCandidates = useMemo(
    () =>
      allDevices.filter(
        (d) =>
          !d.archived_at &&
          d.room_id == null &&
          !SERVICE_KINDS.has(d.kind) &&
          d.id !== device.id &&
          (activeVmCount === 0 || d.kind === "hypervisor"),
      ),
    [activeVmCount, allDevices, device.id],
  );

  const [source, setSource] = useState<"stock" | "new">(
    stockCandidates.length > 0 ? "stock" : "new",
  );
  const [stockId, setStockId] = useState<number | null>(stockCandidates[0]?.id ?? null);

  // Fields untuk perangkat baru
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<DeviceKind>(device.kind);
  const [newModel, setNewModel] = useState(device.model_name ?? "");
  const [newPortCount, setNewPortCount] = useState<number | null>(device.port_count ?? 8);
  const [newAddress, setNewAddress] = useState(device.address === "Tidak dimonitor" ? "" : device.address);
  const [newJob, setNewJob] = useState<string>(device.prometheus_job || "icmp");

  // Nasib perangkat lama
  const [oldDisposition, setOldDisposition] = useState<"stock" | "archive">("stock");

  // Uplink untuk perangkat pengganti
  const [uplinkType, setUplinkType] = useState<UplinkType>(device.uplink_type || "device");
  const [uplinkMedia, setUplinkMedia] = useState<UplinkMedia>(device.uplink_media || "lan");
  const [uplinkDeviceId, setUplinkDeviceId] = useState<number | null>(device.uplink_device_id);
  const [uplinkPortNumber, setUplinkPortNumber] = useState<number | null>(device.uplink_port_number);

  const selectedStock = stockCandidates.find((s) => s.id === stockId) ?? null;
  const effectiveKind: DeviceKind = source === "stock" ? (selectedStock?.kind ?? device.kind) : newKind;
  const effectivePortCount: number | null =
    source === "stock"
      ? (selectedStock?.port_count ?? null)
      : NETWORK_PORT_KINDS.has(newKind)
        ? newPortCount
        : null;

  const hasPortShortage = useMemo(() => {
    if (childrenDevices.length === 0 || effectivePortCount == null) return false;
    if (childrenDevices.length > effectivePortCount) return true;
    return childrenDevices.some(
      (c) => c.uplink_port_number != null && c.uplink_port_number > effectivePortCount,
    );
  }, [childrenDevices, effectivePortCount]);

  const [assignments, setAssignments] = useState<
    Record<number, {action: "connect" | "unplug"; port: number | null}>
  >(() => {
    const init: Record<number, {action: "connect" | "unplug"; port: number | null}> = {};
    for (const child of childrenDevices) {
      init[child.id] = {action: "connect", port: child.uplink_port_number ?? null};
    }
    return init;
  });

  const [confirmText, setConfirmText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const ispOwner = useMemo(
    () =>
      allDevices.find(
        (item) => item.uplink_type === "isp" && item.id !== device.id && !item.archived_at,
      ) ?? null,
    [allDevices, device.id],
  );

  const eligibleUplinkTargets = useMemo(() => {
    const blocked = new Set<number>([device.id]);
    if (stockId != null) blocked.add(stockId);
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
    return allDevices.filter(
      (item) =>
        !SERVICE_KINDS.has(item.kind) &&
        !item.archived_at &&
        item.room_id != null &&
        !blocked.has(item.id),
    );
  }, [allDevices, device.id, stockId]);

  const selectedUplinkTarget =
    uplinkType === "device" && uplinkDeviceId != null
      ? eligibleUplinkTargets.find((t) => t.id === uplinkDeviceId)
      : undefined;

  const occupiedPortsOnTarget = useMemo(() => {
    const map = new Map<number, Device>();
    if (!selectedUplinkTarget) return map;
    for (const item of allDevices) {
      if (item.id === device.id || item.archived_at) continue;
      if (item.uplink_device_id === selectedUplinkTarget.id && item.uplink_port_number != null) {
        map.set(item.uplink_port_number, item);
      }
    }
    return map;
  }, [allDevices, device.id, selectedUplinkTarget]);

  const requiresPhrase = childrenDevices.length > 0;
  const expectedPhrase = hasPortShortage ? "ya lanjutkan" : "ya ganti perangkat ini";
  const phraseMatches = !requiresPhrase || confirmText.trim().toLowerCase() === expectedPhrase;

  const connectedCount = Object.values(assignments).filter((a) => a.action === "connect").length;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (source === "stock" && !stockId) {
      setError("Pilih perangkat pengganti dari daftar stok.");
      return;
    }
    if (source === "new" && newName.trim().length < 2) {
      setError("Nama perangkat pengganti baru minimal 2 karakter.");
      return;
    }
    if (source === "new" && !newModel.trim()) {
      setError("Model / Tipe perangkat baru wajib diisi.");
      return;
    }
    if (source === "new" && !newKind) {
      setError("Jenis perangkat baru wajib diisi.");
      return;
    }
    if (source === "new" && NETWORK_PORT_KINDS.has(newKind) && (!newPortCount || newPortCount < 1)) {
      setError("Jumlah port fisik wajib diisi minimal 1 untuk perangkat jaringan.");
      return;
    }
    if (source === "new" && newJob !== "none" && newAddress.trim().length < 2) {
      setError("Alamat IP perangkat baru wajib diisi jika dimonitoring.");
      return;
    }
    if (uplinkType === "isp" && effectiveKind !== "router") {
      setError("Hanya Router / MikroTik yang boleh terhubung langsung ke ISP.");
      return;
    }
    if (uplinkType === "device" && !uplinkDeviceId) {
      setError("Pilih perangkat jaringan induk untuk koneksi pengganti.");
      return;
    }
    if (requiresPhrase && !phraseMatches) {
      setError(`Ketik "${expectedPhrase}" untuk melanjutkan.`);
      return;
    }

    const downstreamList: DownstreamPortAssignment[] = [];
    if (childrenDevices.length > 0) {
      if (effectivePortCount != null && connectedCount > effectivePortCount) {
        setError(
          `Jumlah perangkat yang tetap dicolok (${connectedCount}) melebihi kapasitas port pengganti (${effectivePortCount}).`,
        );
        return;
      }
      const usedPorts = new Set<number>();
      for (const child of childrenDevices) {
        const st = assignments[child.id] ?? {action: "connect", port: child.uplink_port_number};
        if (st.action === "unplug") {
          downstreamList.push({child_device_id: child.id, action: "unplug"});
          continue;
        }
        if (effectivePortCount != null) {
          if (!st.port || st.port < 1 || st.port > effectivePortCount) {
            setError(`Pilih port 1–${effectivePortCount} untuk ${child.name}.`);
            return;
          }
          if (usedPorts.has(st.port)) {
            setError(`Port ${st.port} dipilih oleh lebih dari satu perangkat.`);
            return;
          }
          usedPorts.add(st.port);
        }
        downstreamList.push({
          child_device_id: child.id,
          action: "connect",
          port_number: st.port,
        });
      }
    }

    const payload: DeviceReplaceRequest = {
      replacement_source: source,
      stock_device_id: source === "stock" ? stockId : null,
      new_device:
        source === "new"
          ? {
              name: newName.trim(),
              kind: newKind,
              model_name: newModel.trim(),
              address: newJob === "none" ? "Tidak dimonitor" : newAddress.trim(),
              location: device.location,
              prometheus_job: newJob,
              prometheus_target:
                newJob === "none"
                  ? "not-monitored"
                  : newJob === "node"
                    ? `${newAddress.trim()}:9100`
                    : newAddress.trim(),
              notes: "",
              is_active: true,
              room_id: device.room_id,
              credential_profile_id: null,
              stream_url: "",
              floorplan_x: device.floorplan_x,
              floorplan_y: device.floorplan_y,
              asset_tag: null,
              physical_group: device.physical_group,
              physical_position: device.physical_position,
              network_role: device.network_role,
              isp_name: "",
              wan_if_name: "",
              wan_if_index: null,
              web_name: "",
              web_url: "",
              hypervisor_host: newKind === "hypervisor" ? (device.hypervisor_host || "proxmox") : "",
              parent_device_id: null,
              port_count: effectivePortCount,
              uplink_type: uplinkType,
              uplink_media: uplinkMedia,
              uplink_device_id: uplinkType === "device" ? uplinkDeviceId : null,
              uplink_port_number: uplinkType === "device" ? uplinkPortNumber : null,
            }
          : null,
      old_device_disposition: oldDisposition,
      uplink_type: uplinkType,
      uplink_media: uplinkMedia,
      uplink_device_id: uplinkType === "device" ? uplinkDeviceId : null,
      uplink_port_number: uplinkType === "device" ? uplinkPortNumber : null,
      downstream_assignments: downstreamList,
    };

    setSubmitting(true);
    setError("");
    try {
      const res = await api<DeviceReplaceResponse>(`/devices/${device.id}/replace`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      tactileSound.success();
      await onReplaced(
        res,
        `${device.name} digantikan oleh ${res.replacement.name}.${
          res.unplugged_children.length > 0
            ? ` ${res.unplugged_children.length} perangkat menjadi nganggur & memicu alert.`
            : ""
        }`,
      );
    } catch (reason) {
      tactileSound.error();
      setError(reason instanceof ApiError ? reason.message : "Gagal mengganti perangkat.");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[130] grid place-items-center p-4 bg-[rgba(5,22,35,0.52)] t-scrim-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-modal-title"
    >
      <div className="w-full max-w-[660px] max-h-[92vh] flex flex-col bg-white border border-line rounded-[10px] shadow-[0_24px_60px_rgba(7,29,45,0.28)] overflow-hidden t-modal-in">
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line shrink-0">
          <div>
            <h2 id="replace-modal-title" className="m-0 text-[17px] font-bold text-ink-900">
              Ganti Perangkat: {device.name}
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] text-ink-600">
              Posisi ruangan &amp; peta akan diteruskan ke perangkat pengganti.
              {activeVmCount > 0 && ` (${activeVmCount} VM aktif ikut dipindahkan)`}
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            onClick={onClose}
            disabled={submitting}
            aria-label="Tutup"
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-5 overflow-y-auto">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          {/* 1. Pilih Pengganti */}
          <section className="grid gap-3">
            <h3 className="m-0 text-[13.5px] font-bold text-ink-900">1. Perangkat Pengganti</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={stockCandidates.length === 0}
                onClick={() => setSource("stock")}
                className={cn(
                  "p-3 rounded-lg border text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
                  source === "stock"
                    ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                    : "bg-white border-line-strong",
                )}
              >
                <strong className="block text-[13px] text-ink-900">
                  Ambil dari Stok ({stockCandidates.length})
                </strong>
                <small className="block text-[11.5px] text-ink-500 mt-0.5">
                  Gunakan unit yang sudah tersedia di daftar Stok
                </small>
              </button>
              <button
                type="button"
                onClick={() => setSource("new")}
                className={cn(
                  "p-3 rounded-lg border text-left cursor-pointer",
                  source === "new"
                    ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                    : "bg-white border-line-strong",
                )}
              >
                <strong className="block text-[13px] text-ink-900">Input Perangkat Baru</strong>
                <small className="block text-[11.5px] text-ink-500 mt-0.5">
                  Daftarkan perangkat baru sekaligus menggantikan yang lama
                </small>
              </button>
            </div>

            {source === "stock" ? (
              <div className={fieldClasses}>
                <label htmlFor="replace-stock-select" className={fieldLabelClasses}>
                  Pilih unit dari Stok
                </label>
                <select
                  id="replace-stock-select"
                  className={inputClasses}
                  value={stockId ?? ""}
                  onChange={(e) => setStockId(e.target.value ? Number(e.target.value) : null)}
                >
                  {stockCandidates.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} — {item.model_name || kindLabels[item.kind]}
                      {item.port_count != null ? ` (${item.port_count} port)` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className={formGridClasses}>
                <div className={fieldClasses}>
                  <label htmlFor="replace-new-name" className={fieldLabelClasses}>
                    Nama Perangkat Baru
                    <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="replace-new-name"
                    className={inputClasses}
                    required
                    minLength={2}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={`${device.name} Baru`}
                  />
                </div>
                <div className={fieldClasses}>
                  <label htmlFor="replace-new-model" className={fieldLabelClasses}>
                    Model / Tipe
                    <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                  </label>
                  <input
                    id="replace-new-model"
                    className={inputClasses}
                    required
                    value={newModel}
                    onChange={(e) => setNewModel(e.target.value)}
                    placeholder="Contoh: TP-Link SG108"
                  />
                </div>
                <div className={fieldClasses}>
                  <label htmlFor="replace-new-kind" className={fieldLabelClasses}>
                    Jenis Perangkat
                    <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="replace-new-kind"
                    className={inputClasses}
                    required
                    value={newKind}
                    disabled={activeVmCount > 0}
                    onChange={(e) => setNewKind(e.target.value as DeviceKind)}
                  >
                    {(["router", "switch", "access_point", "hub", "hypervisor", "cctv", "other"] as DeviceKind[]).map(
                      (k) => (
                        <option key={k} value={k}>
                          {kindLabels[k]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                {NETWORK_PORT_KINDS.has(newKind) && (
                  <div className={fieldClasses}>
                    <label htmlFor="replace-new-ports" className={fieldLabelClasses}>
                      Jumlah Port Fisik
                      <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="replace-new-ports"
                      type="number"
                      min={1}
                      max={512}
                      required
                      className={inputClasses}
                      value={newPortCount ?? ""}
                      onChange={(e) => setNewPortCount(e.target.value ? Number(e.target.value) : null)}
                    />
                  </div>
                )}
                <div className={fieldClasses}>
                  <label htmlFor="replace-new-job" className={fieldLabelClasses}>
                    Pemantauan
                  </label>
                  <select
                    id="replace-new-job"
                    className={inputClasses}
                    value={newJob}
                    onChange={(e) => setNewJob(e.target.value)}
                  >
                    <option value="icmp">Ping (ICMP)</option>
                    <option value="node">Agent Linux / Proxmox</option>
                    <option value="none">Tanpa Pemantauan</option>
                  </select>
                </div>
                {newJob !== "none" && (
                  <div className={fieldClasses}>
                    <label htmlFor="replace-new-ip" className={fieldLabelClasses}>
                      Alamat IP
                    </label>
                    <input
                      id="replace-new-ip"
                      className={inputClasses}
                      required
                      value={newAddress}
                      onChange={(e) => setNewAddress(e.target.value)}
                      placeholder="192.168.1.10"
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. Nasib Perangkat Lama */}
          <section className="grid gap-2 pt-3 border-t border-line">
            <h3 className="m-0 text-[13.5px] font-bold text-ink-900">
              2. Status Perangkat Lama ({device.name})
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-line cursor-pointer">
                <input
                  type="radio"
                  name="old-disposition"
                  checked={oldDisposition === "stock"}
                  onChange={() => setOldDisposition("stock")}
                />
                <span className="text-[12.5px]">
                  <strong className="block text-ink-900">Kembalikan ke Stok</strong>
                  <span className="text-ink-500">Masuk ke daftar Tidak Ada di Peta</span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-line cursor-pointer">
                <input
                  type="radio"
                  name="old-disposition"
                  checked={oldDisposition === "archive"}
                  onChange={() => setOldDisposition("archive")}
                />
                <span className="text-[12.5px]">
                  <strong className="block text-ink-900">Arsipkan / Rusak</strong>
                  <span className="text-ink-500">Hapus dari inventaris aktif</span>
                </span>
              </label>
            </div>
          </section>

          {/* 3. Koneksi Hulu Pengganti */}
          <section className="grid gap-2.5 pt-3 border-t border-line">
            <h3 className="m-0 text-[13.5px] font-bold text-ink-900">
              3. Koneksi Kabel Hulu Pengganti
            </h3>
            <div className={formGridClasses}>
              <div className={fieldClasses}>
                <label htmlFor="replace-uplink-type" className={fieldLabelClasses}>
                  Sumber Koneksi
                </label>
                <select
                  id="replace-uplink-type"
                  className={inputClasses}
                  value={uplinkType}
                  onChange={(e) => {
                    const next = e.target.value as UplinkType;
                    setUplinkType(next);
                    if (next === "isp") {
                      setUplinkDeviceId(null);
                      setUplinkPortNumber(null);
                    }
                  }}
                >
                  <option value="device">Colok ke Perangkat Jaringan</option>
                  <option value="isp" disabled={effectiveKind !== "router" || Boolean(ispOwner)}>
                    Langsung ke ISP (Khusus Router)
                  </option>
                </select>
              </div>
              <div className={fieldClasses}>
                <label htmlFor="replace-uplink-media" className={fieldLabelClasses}>
                  Media Kabel
                </label>
                <select
                  id="replace-uplink-media"
                  className={inputClasses}
                  value={uplinkMedia}
                  onChange={(e) => setUplinkMedia(e.target.value as UplinkMedia)}
                >
                  <option value="lan">Kabel LAN</option>
                  <option value="fiber">Fiber Optik</option>
                </select>
              </div>
              {uplinkType === "device" && (
                <>
                  <div className={fieldClasses}>
                    <label htmlFor="replace-uplink-dev" className={fieldLabelClasses}>
                      Perangkat Induk
                    </label>
                    <select
                      id="replace-uplink-dev"
                      className={inputClasses}
                      value={uplinkDeviceId ?? ""}
                      onChange={(e) => {
                        setUplinkDeviceId(e.target.value ? Number(e.target.value) : null);
                        setUplinkPortNumber(null);
                      }}
                    >
                      <option value="">Pilih perangkat induk…</option>
                      {eligibleUplinkTargets.map((t) => (
                        <option key={t.id} value={t.id}>
                          {formatUplinkCandidateOption(t)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedUplinkTarget?.port_count != null && (
                    <div className={fieldClasses}>
                      <label htmlFor="replace-uplink-port" className={fieldLabelClasses}>
                        Nomor Port
                      </label>
                      <select
                        id="replace-uplink-port"
                        className={inputClasses}
                        value={uplinkPortNumber ?? ""}
                        onChange={(e) =>
                          setUplinkPortNumber(e.target.value ? Number(e.target.value) : null)
                        }
                      >
                        <option value="">Pilih port…</option>
                        {Array.from(
                          {length: selectedUplinkTarget.port_count},
                          (_, i) => i + 1,
                        ).map((p) => {
                          const occ = occupiedPortsOnTarget.get(p);
                          return (
                            <option key={p} value={p} disabled={Boolean(occ)}>
                              Port {p}
                              {occ ? ` — ${occ.name}` : " — Kosong"}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* 4. Dampak Perangkat Hilir */}
          {childrenDevices.length > 0 && (
            <section className="grid gap-3 pt-3 border-t border-line">
              <h3 className="m-0 text-[13.5px] font-bold text-ink-900">
                4. Pemetaan Kabel Perangkat Terhubung ({childrenDevices.length})
              </h3>
              {hasPortShortage ? (
                <Notice
                  tone="danger"
                  mark="!"
                  title={`Port pengganti (${effectivePortCount}) tidak cukup untuk ${childrenDevices.length} perangkat`}
                  description="Ketik 'ya lanjutkan' dan pilih perangkat mana yang tetap dicolok serta perangkat mana yang tidak usah dicolok (akan memicu alert nganggur)."
                />
              ) : (
                <Notice
                  tone="warning"
                  mark="!"
                  title="Perangkat terhubung akan otomatis berpindah ke perangkat pengganti"
                  description="Nama perangkat induk pada seluruh perangkat di bawah ini otomatis berubah. Anda dapat mempertahankan atau memindahkan nomor port masing-masing."
                />
              )}

              <div className="border border-line rounded-lg divide-y divide-line max-h-[210px] overflow-y-auto">
                {childrenDevices.map((child) => {
                  const st = assignments[child.id] ?? {
                    action: "connect",
                    port: child.uplink_port_number,
                  };
                  return (
                    <div
                      key={child.id}
                      className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                    >
                      <div>
                        <div className="font-semibold text-ink-900">{child.name}</div>
                        <div className="text-[11.5px] text-ink-500">
                          Port lama: {child.uplink_port_number ?? "-"}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          className={cn(inputClasses, "w-auto py-1 px-2 text-[12px]")}
                          value={st.action}
                          onChange={(e) => {
                            const nextAct = e.target.value as "connect" | "unplug";
                            setAssignments((prev) => ({
                              ...prev,
                              [child.id]: {
                                action: nextAct,
                                port: nextAct === "connect" ? st.port : null,
                              },
                            }));
                          }}
                        >
                          <option value="connect">Colok ke Pengganti</option>
                          <option value="unplug">Jangan Dicolok (Nganggur)</option>
                        </select>
                        {st.action === "connect" && effectivePortCount != null && (
                          <select
                            className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] tabular-nums")}
                            value={st.port ?? ""}
                            onChange={(e) => {
                              const p = e.target.value ? Number(e.target.value) : null;
                              setAssignments((prev) => ({
                                ...prev,
                                [child.id]: {action: "connect", port: p},
                              }));
                            }}
                          >
                            <option value="">Pilih Port…</option>
                            {Array.from({length: effectivePortCount}, (_, i) => i + 1).map((p) => (
                              <option key={p} value={p}>
                                Port {p}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className={fieldClasses}>
                <label htmlFor="replace-confirm-phrase" className={fieldLabelClasses}>
                  Ketik{" "}
                  <code className="px-1.5 py-0.5 rounded bg-surface-subtle font-mono">
                    {expectedPhrase}
                  </code>{" "}
                  untuk konfirmasi
                </label>
                <input
                  id="replace-confirm-phrase"
                  className={inputClasses}
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={expectedPhrase}
                />
              </div>
            </section>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              className={buttonClasses()}
              onClick={onClose}
              disabled={submitting}
            >
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={submitting || !phraseMatches}
            >
              {submitting ? "Memproses…" : "Proses Ganti Perangkat"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
