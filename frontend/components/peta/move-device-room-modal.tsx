"use client";

import {FormEvent, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {locationPathForId} from "@/lib/location-map";
import type {Device, Location} from "@/lib/types";

export interface PendingRoomMove {
  device: Device;
  targetRoom: Location;
  suggestedRackLabel: string;
  x: number;
  y: number;
}

/**
 * Dialog konfirmasi saat perangkat digeser ke ruangan berbeda pada peta,
 * agar detail lokasi fisik dan rak perangkat otomatis ikut diperbarui.
 */
export function MoveDeviceRoomModal({
  pending,
  locations,
  saving,
  error,
  onCancel,
  onConfirm,
}: {
  pending: PendingRoomMove;
  locations: Location[];
  saving: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (options: {physicalGroup: string; physicalPosition: string}) => void;
}) {
  const [physicalGroup, setPhysicalGroup] = useState(
    pending.suggestedRackLabel || pending.device.physical_group,
  );
  const [physicalPosition, setPhysicalPosition] = useState(pending.device.physical_position);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, saving]);

  const originPath =
    pending.device.room_id != null
      ? locationPathForId(pending.device.room_id, locations).join(" → ")
      : "Belum dipetakan";
  const targetPath = `${locationPathForId(pending.targetRoom.id, locations).join(" → ")}${pending.targetRoom.kind === "floor" ? " (Area Umum)" : ""}`;

  function submit(event: FormEvent) {
    event.preventDefault();
    onConfirm({
      physicalGroup: physicalGroup.trim(),
      physicalPosition: physicalPosition.trim(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center p-4 bg-[rgba(5,22,35,0.48)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-room-title"
    >
      <div className="w-full max-w-[460px] bg-white border border-line rounded-[10px] shadow-[0_24px_60px_rgba(7,29,45,0.28)] overflow-hidden">
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 id="move-room-title" className="m-0 text-[17px] font-bold text-ink-900">
              Konfirmasi pindah lokasi perangkat
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] text-ink-600">
              Perangkat digeser ke ruangan berbeda. Perbarui detail lokasi pada inventaris?
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            onClick={onCancel}
            disabled={saving}
            aria-label="Tutup konfirmasi"
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={submit} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          <div className="p-3 bg-[#f8fafc] border border-line rounded-[6px] grid gap-2 text-[12.5px]">
            <div>
              <span className="text-[10.5px] font-bold uppercase tracking-[0.04em] text-ink-500 block">
                Perangkat
              </span>
              <strong className="text-ink-900">{pending.device.name}</strong>{" "}
              <span className="text-ink-500">({pending.device.asset_tag || pending.device.address})</span>
            </div>
            <div className="grid gap-1 pt-1 border-t border-line">
              <div className="text-ink-600">
                <span className="font-semibold text-ink-500">Asal:</span> {originPath}
              </div>
              <div className="text-blue-700 font-semibold">
                <span className="text-ink-500">Tujuan:</span> {targetPath}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 max-[520px]:grid-cols-1 gap-3">
            <div className={fieldClasses}>
              <label htmlFor="move-physical-group" className={fieldLabelClasses}>
                Rak / patokan baru
              </label>
              <input
                id="move-physical-group"
                className={inputClasses}
                value={physicalGroup}
                onChange={(event) => setPhysicalGroup(event.target.value)}
                placeholder="Contoh: Rack 01"
              />
            </div>
            <div className={fieldClasses}>
              <label htmlFor="move-physical-position" className={fieldLabelClasses}>
                Posisi fisik
              </label>
              <input
                id="move-physical-position"
                className={inputClasses}
                value={physicalPosition}
                onChange={(event) => setPhysicalPosition(event.target.value)}
                placeholder="Contoh: U10 / meja timur"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              className={buttonClasses()}
              onClick={onCancel}
              disabled={saving}
            >
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={saving}
            >
              {saving ? "Memindahkan…" : "Konfirmasi pindah lokasi"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
