"use client";

import {FormEvent, useMemo, useState} from "react";
import {Icon} from "@/components/icons";
import {MapElementsSvg} from "@/components/peta/map-elements-svg";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import {cn} from "@/lib/cn";
import {areRoomsAdjacent, type FloorMarker} from "@/lib/location-map";
import {
  MAP_TEMPLATES,
  cloneLayoutFromSource,
  instantiateTemplate,
} from "@/lib/map-templates";
import type {Device, Location, MapElement, MapLayout} from "@/lib/types";

/**
 * Modal untuk menyekat / membagi satu ruangan menjadi dua bagian (mis. pemasangan sekat triplek)
 * sekaligus memindahkan perangkat yang berada di area baru secara otomatis.
 */
export function SplitRoomModal({
  roomElement,
  roomDevices,
  markers,
  onClose,
  onConfirm,
}: {
  roomElement: MapElement;
  roomDevices: Device[];
  markers: FloorMarker[];
  onClose: () => void;
  onConfirm: (params: {
    axis: "vertical" | "horizontal";
    ratio: number;
    originalName: string;
    newRoomName: string;
    moveDeviceIds: number[];
    addPartition: boolean;
  }) => Promise<void>;
}) {
  const [axis, setAxis] = useState<"vertical" | "horizontal">(
    roomElement.width >= roomElement.height ? "vertical" : "horizontal",
  );
  const [ratio, setRatio] = useState(0.5);
  const [originalName, setOriginalName] = useState(roomElement.label);
  const [newRoomName, setNewRoomName] = useState(`${roomElement.label} B`);
  const [addPartition, setAddPartition] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Hitung koordinat relatif perangkat di dalam ruangan untuk menentukan sisi asal vs baru
  const devicePositions = useMemo(() => {
    const markerPosByDevice = new Map<number, {x: number; y: number}>();
    for (const marker of markers) {
      for (const dev of marker.devices) {
        markerPosByDevice.set(dev.id, {x: marker.x, y: marker.y});
      }
    }
    return roomDevices.map((dev) => {
      const pos =
        dev.floorplan_x != null && dev.floorplan_y != null
          ? {x: dev.floorplan_x, y: dev.floorplan_y}
          : markerPosByDevice.get(dev.id);
      const relX = pos
        ? Math.max(0.08, Math.min(0.92, (pos.x - roomElement.x) / Math.max(1, roomElement.width)))
        : 0.25;
      const relY = pos
        ? Math.max(0.08, Math.min(0.92, (pos.y - roomElement.y) / Math.max(1, roomElement.height)))
        : 0.5;
      return {device: dev, relX, relY};
    });
  }, [roomDevices, markers, roomElement]);

  const autoMoveIds = useMemo(() => {
    return new Set(
      devicePositions
        .filter(({relX, relY}) => (axis === "vertical" ? relX >= ratio : relY >= ratio))
        .map(({device}) => device.id),
    );
  }, [devicePositions, axis, ratio]);

  const [manualOverride, setManualOverride] = useState<Map<number, boolean>>(new Map());

  function isMoving(deviceId: number): boolean {
    if (manualOverride.has(deviceId)) return manualOverride.get(deviceId)!;
    return autoMoveIds.has(deviceId);
  }

  function toggleDeviceMove(deviceId: number) {
    setManualOverride((prev) => {
      const next = new Map(prev);
      next.set(deviceId, !isMoving(deviceId));
      return next;
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmedNew = newRoomName.trim();
    const trimmedOrig = originalName.trim();
    if (!trimmedOrig || !trimmedNew) {
      setError("Nama kedua bagian ruangan wajib diisi.");
      return;
    }
    if (trimmedOrig.toLocaleLowerCase("id") === trimmedNew.toLocaleLowerCase("id")) {
      setError("Nama ruangan baru harus berbeda dari nama ruangan pertama.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const moveDeviceIds = roomDevices
        .filter((dev) => isMoving(dev.id))
        .map((dev) => dev.id);
      await onConfirm({
        axis,
        ratio,
        originalName: trimmedOrig,
        newRoomName: trimmedNew,
        moveDeviceIds,
        addPartition,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gagal menyekat ruangan");
    } finally {
      setSubmitting(false);
    }
  }

  const pctA = Math.round(ratio * 100);
  const pctB = 100 - pctA;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-[rgba(8,36,61,0.45)] p-4 t-scrim-in">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-room-title"
        className="w-full max-w-[540px] max-h-[90dvh] flex flex-col bg-surface border border-line rounded-xl shadow-2xl overflow-hidden t-modal-in"
      >
        <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3">
          <div>
            <h2 id="split-room-title" className="m-0 text-[17px] font-semibold text-ink-900">
              Sekat / Bagi Ruangan
            </h2>
            <p className="mt-0.5 mb-0 text-[12.5px] text-ink-500">
              Bagi <strong>{roomElement.label}</strong> menjadi dua ruangan dan pindahkan perangkatnya secara otomatis.
            </p>
          </div>
          <button type="button" className={iconButtonClasses("size-8")} onClick={onClose} aria-label="Tutup">
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 overflow-y-auto grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          <div className="grid gap-2">
            <span className={fieldLabelClasses}>Arah sekat</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAxis("vertical")}
                className={cn(
                  "px-3 py-2.5 rounded-lg border text-left cursor-pointer transition-colors",
                  axis === "vertical"
                    ? "bg-blue-50 border-blue-600 text-navy-900"
                    : "bg-surface border-line-strong text-ink-700 hover:bg-surface-subtle",
                )}
              >
                <strong className="block text-[13px] font-semibold">Kiri & Kanan</strong>
                <small className="block text-[11px] text-ink-500">Sekat berdiri vertikal</small>
              </button>
              <button
                type="button"
                onClick={() => setAxis("horizontal")}
                className={cn(
                  "px-3 py-2.5 rounded-lg border text-left cursor-pointer transition-colors",
                  axis === "horizontal"
                    ? "bg-blue-50 border-blue-600 text-navy-900"
                    : "bg-surface border-line-strong text-ink-700 hover:bg-surface-subtle",
                )}
              >
                <strong className="block text-[13px] font-semibold">Atas & Bawah</strong>
                <small className="block text-[11px] text-ink-500">Sekat melintang horizontal</small>
              </button>
            </div>
          </div>

          <div className="grid gap-2">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="font-medium text-ink-700">Posisi sekat</span>
              <span className="font-semibold text-blue-700 tabular-nums">
                {pctA}% / {pctB}%
              </span>
            </div>
            <input
              type="range"
              min={25}
              max={75}
              step={5}
              value={pctA}
              onChange={(e) => setRatio(Number(e.target.value) / 100)}
              className="w-full accent-blue-700 cursor-pointer"
              aria-label="Proporsi pembagian ruangan"
            />
            <div className="relative h-24 rounded-lg border border-line-strong bg-[#f4f7f9] overflow-hidden flex">
              {axis === "vertical" ? (
                <>
                  <div
                    style={{width: `${pctA}%`}}
                    className="h-full bg-white border-r-2 border-dashed border-[#b8894a] flex items-center justify-center p-2 text-center"
                  >
                    <span className="text-[11.5px] font-semibold text-ink-800 truncate">
                      {originalName || "Bagian 1"}
                    </span>
                  </div>
                  <div
                    style={{width: `${pctB}%`}}
                    className="h-full bg-blue-50/70 flex items-center justify-center p-2 text-center"
                  >
                    <span className="text-[11.5px] font-semibold text-blue-800 truncate">
                      {newRoomName || "Bagian 2"}
                    </span>
                  </div>
                </>
              ) : (
                <div className="w-full h-full flex flex-col">
                  <div
                    style={{height: `${pctA}%`}}
                    className="w-full bg-white border-b-2 border-dashed border-[#b8894a] flex items-center justify-center px-2"
                  >
                    <span className="text-[11.5px] font-semibold text-ink-800 truncate">
                      {originalName || "Bagian 1"}
                    </span>
                  </div>
                  <div
                    style={{height: `${pctB}%`}}
                    className="w-full bg-blue-50/70 flex items-center justify-center px-2"
                  >
                    <span className="text-[11.5px] font-semibold text-blue-800 truncate">
                      {newRoomName || "Bagian 2"}
                    </span>
                  </div>
                </div>
              )}

              {devicePositions.map(({device, relX, relY}) => {
                const moving = isMoving(device.id);
                return (
                  <span
                    key={device.id}
                    title={`${device.name} (${moving ? "ke bagian baru" : "tetap"})`}
                    style={{left: `${relX * 100}%`, top: `${relY * 100}%`}}
                    className={cn(
                      "absolute -translate-x-1/2 -translate-y-1/2 size-3 rounded-full border-2 border-white shadow-xs",
                      moving ? "bg-blue-700" : "bg-ink-700",
                    )}
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 max-[520px]:grid-cols-1 gap-3">
            <div className={fieldClasses}>
              <label htmlFor="split-orig-name" className={fieldLabelClasses}>
                {axis === "vertical" ? "Nama ruangan kiri" : "Nama ruangan atas"}
              </label>
              <input
                id="split-orig-name"
                className={inputClasses}
                required
                value={originalName}
                onChange={(e) => setOriginalName(e.target.value)}
              />
            </div>
            <div className={fieldClasses}>
              <label htmlFor="split-new-name" className={fieldLabelClasses}>
                {axis === "vertical" ? "Nama ruangan kanan (baru)" : "Nama ruangan bawah (baru)"}
              </label>
              <input
                id="split-new-name"
                className={inputClasses}
                required
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-[12.5px] text-ink-700 cursor-pointer">
            <input
              type="checkbox"
              className="accent-blue-700"
              checked={addPartition}
              onChange={(e) => setAddPartition(e.target.checked)}
            />
            Tambahkan garis sekat triplek otomatis di garis pemisah
          </label>

          {roomDevices.length > 0 && (
            <div className="grid gap-1.5 pt-2 border-t border-line">
              <span className={fieldLabelClasses}>
                Perangkat yang dipindah ke ruangan baru ({roomDevices.filter((d) => isMoving(d.id)).length} dari {roomDevices.length})
              </span>
              <div className="max-h-36 overflow-y-auto grid gap-1 pr-1">
                {roomDevices.map((dev) => {
                  const checked = isMoving(dev.id);
                  return (
                    <label
                      key={dev.id}
                      className={cn(
                        "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-[12px] cursor-pointer",
                        checked
                          ? "bg-blue-50/70 border-blue-200 text-navy-900"
                          : "bg-surface border-line text-ink-700",
                      )}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          className="accent-blue-700"
                          checked={checked}
                          onChange={() => toggleDeviceMove(dev.id)}
                        />
                        <span className="truncate font-medium">{dev.name}</span>
                      </span>
                      <span className="text-[11px] text-ink-500 shrink-0">
                        {checked ? `→ ${newRoomName || "Baru"}` : `Tetap di ${originalName || "Asal"}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button type="button" className={buttonClasses()} onClick={onClose} disabled={submitting}>
              Batal
            </button>
            <button type="submit" className={buttonClasses({variant: "primary"})} disabled={submitting}>
              {submitting ? "Memproses…" : "Sekat & Simpan"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

/**
 * Modal untuk menggabungkan dua ruangan (mis. sekat dibobol) menjadi satu ruangan utuh.
 */
export function MergeRoomModal({
  roomElement,
  otherRoomElements,
  devices,
  onClose,
  onConfirm,
}: {
  roomElement: MapElement;
  otherRoomElements: MapElement[];
  devices: Device[];
  onClose: () => void;
  onConfirm: (params: {
    partnerElement: MapElement;
    mergedName: string;
    removeBorderPartitions: boolean;
  }) => Promise<void>;
}) {
  const sortedPartners = useMemo(() => {
    return [...otherRoomElements].sort((a, b) => {
      const adjA = areRoomsAdjacent(roomElement, a) ? 0 : 1;
      const adjB = areRoomsAdjacent(roomElement, b) ? 0 : 1;
      if (adjA !== adjB) return adjA - adjB;
      return a.label.localeCompare(b.label, "id");
    });
  }, [otherRoomElements, roomElement]);

  const [partnerId, setPartnerId] = useState<string>(sortedPartners[0]?.id ?? "");
  const [mergedName, setMergedName] = useState(roomElement.label);
  const [removeBorderPartitions, setRemoveBorderPartitions] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const partner = sortedPartners.find((item) => item.id === partnerId);
  const partnerDeviceCount = useMemo(() => {
    if (!partner?.location_id) return 0;
    return devices.filter((d) => d.room_id === partner.location_id).length;
  }, [devices, partner]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!partner) {
      setError("Pilih ruangan yang akan digabungkan.");
      return;
    }
    const trimmed = mergedName.trim();
    if (!trimmed) {
      setError("Nama ruangan hasil gabungan wajib diisi.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      await onConfirm({
        partnerElement: partner,
        mergedName: trimmed,
        removeBorderPartitions,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gagal menggabungkan ruangan");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-[rgba(8,36,61,0.45)] p-4 t-scrim-in">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-room-title"
        className="w-full max-w-[480px] flex flex-col bg-surface border border-line rounded-xl shadow-2xl overflow-hidden t-modal-in"
      >
        <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3">
          <div>
            <h2 id="merge-room-title" className="m-0 text-[17px] font-semibold text-ink-900">
              Gabung / Bobol Ruangan
            </h2>
            <p className="mt-0.5 mb-0 text-[12.5px] text-ink-500">
              Gabungkan <strong>{roomElement.label}</strong> dengan ruangan lain menjadi satu ruangan.
            </p>
          </div>
          <button type="button" className={iconButtonClasses("size-8")} onClick={onClose} aria-label="Tutup">
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          {sortedPartners.length === 0 ? (
            <p className="m-0 text-[13px] text-ink-600">
              Belum ada ruangan terdaftar lain di lantai ini untuk digabungkan.
            </p>
          ) : (
            <>
              <div className={fieldClasses}>
                <label htmlFor="merge-partner" className={fieldLabelClasses}>
                  Gabungkan dengan ruangan
                </label>
                <select
                  id="merge-partner"
                  className={inputClasses}
                  value={partnerId}
                  onChange={(e) => setPartnerId(e.target.value)}
                >
                  {sortedPartners.map((item) => {
                    const adj = areRoomsAdjacent(roomElement, item);
                    return (
                      <option key={item.id} value={item.id}>
                        {item.label}
                        {adj ? " (Bersebelahan)" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className={fieldClasses}>
                <label htmlFor="merge-name" className={fieldLabelClasses}>
                  Nama ruangan gabungan
                </label>
                <input
                  id="merge-name"
                  className={inputClasses}
                  required
                  value={mergedName}
                  onChange={(e) => setMergedName(e.target.value)}
                />
              </div>

              <label className="inline-flex items-center gap-2 text-[12.5px] text-ink-700 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-blue-700"
                  checked={removeBorderPartitions}
                  onChange={(e) => setRemoveBorderPartitions(e.target.checked)}
                />
                Hapus garis sekat/dinding yang berada di antara kedua ruangan
              </label>

              <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-[12px] text-navy-900">
                {partnerDeviceCount > 0
                  ? `${partnerDeviceCount} perangkat di ${partner?.label} akan otomatis dipindahkan ke ${mergedName || roomElement.label}.`
                  : `Ruangan ${partner?.label} akan dilebur ke ${mergedName || roomElement.label} tanpa kehilangan data.`}
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <button type="button" className={buttonClasses()} onClick={onClose} disabled={submitting}>
              Batal
            </button>
            {sortedPartners.length > 0 && (
              <button type="submit" className={buttonClasses({variant: "primary"})} disabled={submitting}>
                {submitting ? "Menggabungkan…" : "Gabung & Simpan"}
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

/**
 * Modal pemilihan template denah siap pakai atau salin tata letak dari lantai/site lain.
 */
export function TemplateCopyModal({
  targetLocation,
  locations,
  layouts,
  childLocations,
  hasExistingElements,
  onClose,
  onApplyElements,
}: {
  targetLocation: Location;
  locations: Location[];
  layouts: MapLayout[];
  childLocations: Location[];
  hasExistingElements: boolean;
  onClose: () => void;
  onApplyElements: (elements: MapElement[]) => void;
}) {
  const isSite = targetLocation.kind === "site";
  const targetKind: "floor" | "site" = isSite ? "site" : "floor";
  const [tab, setTab] = useState<"template" | "copy">("template");

  const templates = useMemo(
    () => MAP_TEMPLATES.filter((t) => t.targetKind === targetKind),
    [targetKind],
  );

  const copySources = useMemo(() => {
    const locById = new Map(locations.map((l) => [l.id, l]));
    return layouts
      .filter((layout) => {
        if (layout.location_id === targetLocation.id || layout.elements.length === 0) return false;
        const loc = locById.get(layout.location_id);
        return loc != null && loc.kind === targetLocation.kind;
      })
      .map((layout) => {
        const loc = locById.get(layout.location_id)!;
        const parent = loc.parent_id != null ? locById.get(loc.parent_id) : undefined;
        return {
          layout,
          location: loc,
          title: parent ? `${parent.name} — ${loc.name}` : loc.name,
        };
      });
  }, [layouts, locations, targetLocation]);

  function confirmAndApply(nextElements: MapElement[]) {
    if (
      hasExistingElements &&
      !window.confirm(
        "Elemen yang ada di kanvas saat ini akan diganti dengan susunan baru (Anda tetap bisa Undo). Lanjutkan?",
      )
    ) {
      return;
    }
    onApplyElements(nextElements);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-[rgba(8,36,61,0.45)] p-4 t-scrim-in">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-modal-title"
        className="w-full max-w-[740px] max-h-[88dvh] flex flex-col bg-surface border border-line rounded-xl shadow-2xl overflow-hidden t-modal-in"
      >
        <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3">
          <div>
            <h2 id="template-modal-title" className="m-0 text-[17px] font-semibold text-ink-900">
              Template & Salin Denah
            </h2>
            <p className="mt-0.5 mb-0 text-[12.5px] text-ink-500">
              Mulai cepat dari pola denah siap pakai atau salin tata letak dari {isSite ? "site" : "lantai"} lain.
            </p>
          </div>
          <button type="button" className={iconButtonClasses("size-8")} onClick={onClose} aria-label="Tutup">
            <Icon name="close" />
          </button>
        </header>

        <div className="px-5 pt-3 border-b border-line flex items-center justify-between gap-3 bg-surface-subtle/50 pb-3">
          <div className={segmentedTrackClasses} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "template"}
              onClick={() => setTab("template")}
              className={segmentedItemClasses(tab === "template")}
            >
              Template Siap Pakai ({templates.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "copy"}
              onClick={() => setTab("copy")}
              className={segmentedItemClasses(tab === "copy")}
            >
              Salin dari {isSite ? "Site" : "Lantai"} Lain ({copySources.length})
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-2 max-[620px]:grid-cols-1 gap-4">
          {tab === "template" ? (
            templates.map((tpl) => {
              const previewElements = tpl.elements.map((el, i) => ({...el, id: `prev-${tpl.id}-${i}`}));
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => confirmAndApply(instantiateTemplate(tpl, childLocations))}
                  className="group p-3 rounded-xl border border-line-strong bg-surface hover:bg-blue-50/40 hover:border-blue-600 text-left cursor-pointer transition-colors grid gap-2.5"
                >
                  <div className="w-full aspect-[16/10] rounded-lg border border-line overflow-hidden bg-[#f4f7f9] pointer-events-none">
                    <MapElementsSvg elements={previewElements} />
                  </div>
                  <div>
                    <strong className="block text-[13.5px] font-semibold text-ink-900 group-hover:text-blue-800">
                      {tpl.name}
                    </strong>
                    <small className="block text-[11.5px] text-ink-500 mt-0.5 leading-snug">
                      {tpl.description}
                    </small>
                  </div>
                </button>
              );
            })
          ) : copySources.length === 0 ? (
            <div className="col-span-full py-10 text-center text-[13px] text-ink-500">
              Belum ada {isSite ? "site" : "lantai"} lain yang memiliki desain peta tersimpan.
            </div>
          ) : (
            copySources.map(({layout, title}) => (
              <button
                key={layout.id}
                type="button"
                onClick={() =>
                  confirmAndApply(cloneLayoutFromSource(layout.elements, childLocations, targetKind))
                }
                className="group p-3 rounded-xl border border-line-strong bg-surface hover:bg-blue-50/40 hover:border-blue-600 text-left cursor-pointer transition-colors grid gap-2.5"
              >
                <div className="w-full aspect-[16/10] rounded-lg border border-line overflow-hidden bg-[#f4f7f9] pointer-events-none">
                  <MapElementsSvg elements={layout.elements} />
                </div>
                <div>
                  <strong className="block text-[13.5px] font-semibold text-ink-900 group-hover:text-blue-800">
                    {title}
                  </strong>
                  <small className="block text-[11.5px] text-ink-500 mt-0.5">
                    {layout.elements.length} elemen · Nama ruangan yang sama otomatis terhubung
                  </small>
                </div>
              </button>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
