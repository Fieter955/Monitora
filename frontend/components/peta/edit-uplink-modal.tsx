"use client";

import {FormEvent, useEffect, useMemo, useState} from "react";
import {formatUplinkCandidateOption, kindLabels} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {Device, DeviceKind, UplinkMedia, UplinkType} from "@/lib/types";

const SERVICE_KINDS = new Set<DeviceKind>(["linux_server", "windows_server", "website"]);

/**
 * Dialog untuk memindahkan hubungan kabel LAN perangkat di Peta
 * (mis. dari Switch A ke Switch B) beserta pemilihan port kosong yang dituju.
 */
export function EditUplinkModal({
  device,
  allDevices,
  onClose,
  onSaved,
}: {
  device: Device;
  allDevices: Device[];
  onClose: () => void;
  onSaved: (updated: Device) => Promise<void>;
}) {
  const [uplinkType, setUplinkType] = useState<UplinkType>(device.uplink_type || "device");
  const [uplinkMedia, setUplinkMedia] = useState<UplinkMedia>(device.uplink_media || "lan");
  const [uplinkDeviceId, setUplinkDeviceId] = useState<number | null>(
    device.uplink_device_id ?? null,
  );
  const [uplinkPortNumber, setUplinkPortNumber] = useState<number | null>(
    device.uplink_port_number ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const ispOwner = useMemo(
    () =>
      allDevices.find(
        (item) => item.uplink_type === "isp" && item.id !== device.id && !item.archived_at,
      ) ?? null,
    [allDevices, device.id],
  );

  const descendantDeviceIds = useMemo(() => {
    const blocked = new Set<number>([device.id]);
    let added = true;
    while (added) {
      added = false;
      for (const item of allDevices) {
        if (
          item.uplink_device_id != null &&
          blocked.has(item.uplink_device_id) &&
          !blocked.has(item.id)
        ) {
          blocked.add(item.id);
          added = true;
        }
      }
    }
    return blocked;
  }, [allDevices, device.id]);

  const occupiedPortsByDevice = useMemo(() => {
    const map = new Map<number, Map<number, Device>>();
    for (const item of allDevices) {
      if (item.id === device.id || item.archived_at) continue;
      if (item.uplink_type === "device" && item.uplink_device_id != null) {
        const inner = map.get(item.uplink_device_id) ?? new Map<number, Device>();
        if (item.uplink_port_number != null) {
          inner.set(item.uplink_port_number, item);
        }
        map.set(item.uplink_device_id, inner);
      }
    }
    return map;
  }, [allDevices, device.id]);

  const connectedCountByDevice = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of allDevices) {
      if (item.id === device.id || item.archived_at) continue;
      if (item.uplink_type === "device" && item.uplink_device_id != null) {
        map.set(item.uplink_device_id, (map.get(item.uplink_device_id) ?? 0) + 1);
      }
    }
    return map;
  }, [allDevices, device.id]);

  const eligibleTargets = useMemo(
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

  const selectedTarget =
    uplinkType === "device" && uplinkDeviceId != null
      ? eligibleTargets.find((item) => item.id === uplinkDeviceId)
      : undefined;
  const occupiedPorts = selectedTarget
    ? (occupiedPortsByDevice.get(selectedTarget.id) ?? new Map<number, Device>())
    : new Map<number, Device>();
  const targetSlotMap = useMemo(() => {
    const map = new Map<number, NonNullable<Device["port_occupancy"]>[number]>();
    for (const slot of selectedTarget?.port_occupancy ?? []) {
      map.set(slot.port_number, slot);
    }
    return map;
  }, [selectedTarget]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (uplinkType === "isp" && ispOwner) {
      setError(`Koneksi ISP sudah digunakan oleh ${ispOwner.name}.`);
      return;
    }
    if (uplinkType === "device") {
      if (!uplinkDeviceId) {
        setError("Pilih perangkat jaringan tujuan.");
        return;
      }
      if (selectedTarget?.port_count != null) {
        const used = connectedCountByDevice.get(selectedTarget.id) ?? 0;
        const ispSlots = (selectedTarget.port_occupancy ?? []).filter(
          (s) => s.state === "isp",
        ).length;
        const lockedPorts = used + ispSlots;
        if (lockedPorts >= selectedTarget.port_count) {
          setError(`Seluruh port pada ${selectedTarget.name} sudah penuh.`);
          return;
        }
        if (!uplinkPortNumber) {
          setError(`Pilih nomor port kosong pada ${selectedTarget.name}.`);
          return;
        }
        const selectedSlot = targetSlotMap.get(uplinkPortNumber);
        if (selectedSlot?.state === "isp") {
          setError(`Port ${uplinkPortNumber} pada ${selectedTarget.name} merupakan jalur WAN / ISP Utama.`);
          return;
        }
        const occupant = occupiedPorts.get(uplinkPortNumber);
        if (occupant) {
          setError(
            `Port ${uplinkPortNumber} pada ${selectedTarget.name} sudah digunakan oleh ${occupant.name}.`,
          );
          return;
        }
      }
    }

    setSaving(true);
    setError("");
    try {
      const updated = await api<Device>(`/devices/${device.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          uplink_type: uplinkType,
          uplink_media: uplinkMedia,
          uplink_device_id: uplinkType === "device" ? uplinkDeviceId : null,
          uplink_port_number: uplinkType === "device" ? uplinkPortNumber : null,
        }),
      });
      await onSaved(updated);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Gagal mengubah koneksi kabel LAN");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center p-4 bg-[rgba(5,22,35,0.48)] t-scrim-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-uplink-title"
    >
      <div className="w-full max-w-[480px] bg-white border border-line rounded-[10px] shadow-[0_24px_60px_rgba(7,29,45,0.28)] overflow-hidden t-modal-in">
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 id="edit-uplink-title" className="m-0 text-[17px] font-bold text-ink-900">
              Ubah koneksi kabel LAN
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] text-ink-600">
              Pindahkan colokan kabel <strong>{device.name}</strong> ke perangkat dan port baru. Perubahan otomatis memperbarui menu Perangkat.
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            onClick={onClose}
            disabled={saving}
            aria-label="Tutup"
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={device.kind !== "router" || Boolean(ispOwner)}
              onClick={() => {
                setUplinkType("isp");
                setUplinkDeviceId(null);
                setUplinkPortNumber(null);
              }}
              className={cn(
                "p-2.5 rounded-lg border text-left cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed",
                uplinkType === "isp"
                  ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                  : "bg-white border-line-strong hover:bg-surface-subtle",
              )}
            >
              <strong className="block text-[12.5px] font-bold text-ink-900">ISP Utama</strong>
              <small className="block text-[11px] text-ink-500 mt-0.5">
                {ispOwner ? `Dipakai ${ispOwner.name}` : "Koneksi internet langsung"}
              </small>
            </button>

            <button
              type="button"
              onClick={() => setUplinkType("device")}
              className={cn(
                "p-2.5 rounded-lg border text-left cursor-pointer",
                uplinkType === "device"
                  ? "bg-blue-50 border-blue-600 ring-1 ring-blue-600"
                  : "bg-white border-line-strong hover:bg-surface-subtle",
              )}
            >
              <strong className="block text-[12.5px] font-bold text-ink-900">
                Perangkat Jaringan
              </strong>
              <small className="block text-[11px] text-ink-500 mt-0.5">
                Switch / Router / Hub lain
              </small>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-line bg-surface-subtle">
            <span className="text-[12px] font-semibold text-ink-700">Media koneksi</span>
            <div className="inline-flex rounded-md border border-line bg-surface p-0.5 gap-0.5" role="group" aria-label="Pilih media koneksi">
              <button
                type="button"
                onClick={() => setUplinkMedia("lan")}
                className={cn(
                  "px-2.5 py-1 rounded text-[11.5px] font-bold cursor-pointer border-0 transition-colors",
                  uplinkMedia === "lan"
                    ? "bg-red-600 text-white"
                    : "bg-transparent text-ink-600 hover:bg-surface-subtle",
                )}
              >
                Kabel LAN
              </button>
              <button
                type="button"
                onClick={() => setUplinkMedia("fiber")}
                className={cn(
                  "px-2.5 py-1 rounded text-[11.5px] font-bold cursor-pointer border-0 transition-colors",
                  uplinkMedia === "fiber"
                    ? "bg-amber-500 text-white"
                    : "bg-transparent text-ink-600 hover:bg-surface-subtle",
                )}
              >
                Fiber Optik
              </button>
            </div>
          </div>

          {uplinkType === "device" && (
            <div className="grid gap-3">
              <div className={fieldClasses}>
                <label htmlFor="modal-uplink-device" className={fieldLabelClasses}>
                  Terhubung ke perangkat
                </label>
                <select
                  id="modal-uplink-device"
                  className={inputClasses}
                  required
                  value={uplinkDeviceId ?? ""}
                  onChange={(e) => {
                    setUplinkDeviceId(e.target.value ? Number(e.target.value) : null);
                    setUplinkPortNumber(null);
                  }}
                >
                  <option value="">Pilih perangkat tujuan…</option>
                  {eligibleTargets.map((candidate) => {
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
                        {formatUplinkCandidateOption(candidate, displayUsed, undefined, isFull)}
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedTarget && selectedTarget.port_count != null && (
                <div className={fieldClasses}>
                  <label htmlFor="modal-uplink-port" className={fieldLabelClasses}>
                    Pilih nomor port di {selectedTarget.name}
                  </label>
                  <select
                    id="modal-uplink-port"
                    className={inputClasses}
                    required
                    value={uplinkPortNumber ?? ""}
                    onChange={(e) =>
                      setUplinkPortNumber(e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">Pilih port kosong…</option>
                    {Array.from(
                      {length: Math.max(selectedTarget.port_count, selectedTarget.port_occupancy?.length ?? 0)},
                      (_, idx) => idx + 1,
                    ).map((portNum) => {
                      const occupant = occupiedPorts.get(portNum);
                      const slot = targetSlotMap.get(portNum);
                      const isIspPort = slot?.state === "isp";
                      const isSnmpActiveUnmapped = slot?.state === "snmp_active" && !occupant;
                      const snmpLabel =
                        slot && slot.if_name && slot.if_name !== `Port ${portNum}`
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
                              ? ` — Terpakai (${occupant.name})`
                              : isSnmpActiveUnmapped
                                ? " — Aktif di SNMP (belum ditautkan di peta)"
                                : " — Kosong"}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              className={buttonClasses()}
              onClick={onClose}
              disabled={saving}
            >
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={saving}
            >
              {saving ? "Menyimpan…" : "Simpan kabel LAN"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
