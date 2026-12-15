"use client";

import {FormEvent, useState} from "react";
import {Icon} from "@/components/icons";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  iconButtonClasses,
  inputClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import {cn} from "@/lib/cn";
import type {Device, Location, MapElement, MapElementKind, MapShapeVariant} from "@/lib/types";

export interface StudioPalettePreset {
  kind: MapElementKind;
  label: string;
  defaultLabel: string;
  width: number;
  height: number;
  category: string;
  group: "structure" | "facility";
}

export const FLOOR_STUDIO_PALETTE: StudioPalettePreset[] = [
  {kind: "partition", label: "Sekat Triplek", defaultLabel: "Sekat Triplek", width: 1, height: 26, category: "default", group: "structure"},
  {kind: "wall", label: "Dinding", defaultLabel: "Dinding", width: 1.5, height: 28, category: "default", group: "structure"},
  {kind: "door", label: "Pintu", defaultLabel: "Pintu", width: 6, height: 6, category: "default", group: "structure"},
  {kind: "corridor", label: "Koridor", defaultLabel: "Koridor", width: 44, height: 11, category: "default", group: "structure"},
  {kind: "stairs", label: "Tangga", defaultLabel: "Tangga", width: 11, height: 15, category: "default", group: "facility"},
  {kind: "toilet", label: "Toilet / WC", defaultLabel: "Toilet", width: 13, height: 15, category: "public", group: "facility"},
  {kind: "rack", label: "Rak Server", defaultLabel: "Rack 01", width: 8, height: 12, category: "server", group: "facility"},
  {kind: "label", label: "Catatan Teks", defaultLabel: "Catatan", width: 16, height: 7, category: "default", group: "facility"},
];

export const SITE_STUDIO_PALETTE: StudioPalettePreset[] = [
  {kind: "road", label: "Jalan", defaultLabel: "Jalan Kompleks", width: 56, height: 10, category: "default", group: "structure"},
  {kind: "parking", label: "Parkir", defaultLabel: "Area Parkir", width: 24, height: 20, category: "default", group: "structure"},
  {kind: "gate", label: "Gerbang", defaultLabel: "Gerbang", width: 10, height: 12, category: "default", group: "structure"},
  {kind: "green_zone", label: "Taman / Halaman", defaultLabel: "Area Terbuka", width: 24, height: 20, category: "default", group: "facility"},
  {kind: "label", label: "Catatan Teks", defaultLabel: "Keterangan", width: 18, height: 7, category: "default", group: "facility"},
];

const SHAPE_OPTIONS: Array<{value: MapShapeVariant; label: string; path: string}> = [
  {value: "rect", label: "Persegi", path: "M 4 4 H 28 V 24 H 4 Z"},
  {value: "l_top_left", label: "L-Kiri Atas", path: "M 4 4 H 28 V 14 H 16 V 24 H 4 Z"},
  {value: "l_top_right", label: "L-Kanan Atas", path: "M 4 4 H 28 V 24 H 16 V 14 H 4 Z"},
  {value: "l_bottom_left", label: "L-Kiri Bawah", path: "M 4 4 H 16 V 14 H 28 V 24 H 4 Z"},
  {value: "l_bottom_right", label: "L-Kanan Bawah", path: "M 16 4 H 28 V 24 H 4 V 14 H 16 Z"},
];

const CATEGORY_SWATCHES = [
  {value: "office", label: "Ruang Kerja", bg: "#ffffff", border: "#9fb0bd"},
  {value: "server", label: "Server / Teknis", bg: "#eef6fd", border: "#5b9bd5"},
  {value: "noc", label: "NOC / Lab", bg: "#edf8f2", border: "#59a882"},
  {value: "utility", label: "Gudang / Pantry", bg: "#fff9ec", border: "#d49b42"},
  {value: "public", label: "Area Umum", bg: "#f4f6f8", border: "#aebac4"},
];

function PresetMiniIcon({kind}: {kind: MapElementKind}) {
  return (
    <svg viewBox="0 0 36 24" className="w-8 h-5 shrink-0" aria-hidden="true">
      {kind === "partition" && (
        <>
          <rect x="4" y="9" width="28" height="6" rx="1.5" fill="#f3e5ce" stroke="#b8894a" strokeWidth="1.2" />
          <line x1="6" y1="12" x2="30" y2="12" stroke="#9a6b2f" strokeWidth="1.2" strokeDasharray="3 2" />
        </>
      )}
      {kind === "wall" && (
        <rect x="4" y="8" width="28" height="8" rx="1" fill="#334155" stroke="#1e293b" strokeWidth="1.2" />
      )}
      {kind === "door" && (
        <>
          <line x1="10" y1="20" x2="10" y2="5" stroke="#0b304f" strokeWidth="2" />
          <path d="M 10 5 A 15 15 0 0 1 25 20" fill="rgba(24,116,188,0.12)" stroke="#1874bc" strokeWidth="1.2" strokeDasharray="2.5 2" />
          <line x1="10" y1="20" x2="25" y2="20" stroke="#9fb0bd" strokeWidth="1.2" />
        </>
      )}
      {kind === "corridor" && (
        <rect x="3" y="6" width="30" height="12" rx="2" fill="#eef2f6" stroke="#cbd5de" strokeWidth="1.3" strokeDasharray="2 2" />
      )}
      {kind === "stairs" && (
        <>
          <rect x="7" y="3" width="22" height="18" rx="2" fill="#f1f4f7" stroke="#7e8f9b" strokeWidth="1.3" />
          <path d="M 10 8 H 26 M 10 12 H 26 M 10 16 H 26" stroke="#6d7b87" strokeWidth="1.3" />
        </>
      )}
      {kind === "toilet" && (
        <>
          <rect x="6" y="3" width="24" height="18" rx="2" fill="#eff3f6" stroke="#9aa8b4" strokeWidth="1.3" />
          <text x="18" y="15" textAnchor="middle" fill="#3b4a58" fontSize="9" fontWeight="800">WC</text>
        </>
      )}
      {kind === "rack" && (
        <>
          <rect x="10" y="2" width="16" height="20" rx="2" fill="#103656" />
          <path d="M 13 8 H 23 M 13 12 H 23 M 13 16 H 23" stroke="#649ac4" strokeWidth="1.4" />
        </>
      )}
      {kind === "road" && (
        <>
          <rect x="2" y="6" width="32" height="12" rx="2" fill="#dce2e8" stroke="#b5c0ca" strokeWidth="1.2" />
          <line x1="5" y1="12" x2="31" y2="12" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="4 3" />
        </>
      )}
      {kind === "parking" && (
        <>
          <rect x="5" y="3" width="26" height="18" rx="2" fill="#eef2f6" stroke="#9eb0be" strokeWidth="1.3" />
          <text x="18" y="16" textAnchor="middle" fill="#1261a0" fontSize="11" fontWeight="900">P</text>
        </>
      )}
      {kind === "gate" && (
        <>
          <rect x="6" y="4" width="24" height="16" rx="2" fill="#fff6e3" stroke="#c37816" strokeWidth="1.3" />
          <rect x="9" y="10" width="18" height="4" rx="1" fill="#c37816" />
        </>
      )}
      {kind === "green_zone" && (
        <rect x="4" y="4" width="28" height="16" rx="4" fill="#e9f5ec" stroke="#87c49a" strokeWidth="1.4" />
      )}
      {kind === "label" && (
        <>
          <rect x="4" y="5" width="28" height="14" rx="2" fill="#ffffff" stroke="#cbd5e1" strokeDasharray="3 2" strokeWidth="1.2" />
          <text x="18" y="15" textAnchor="middle" fill="#334155" fontSize="9" fontWeight="700">Aa</text>
        </>
      )}
    </svg>
  );
}

/**
 * Panel kiri Studio Desain Peta: tambah ruangan/gedung 1-klik, palet elemen visual,
 * dan tab Daftar Ruang/Gedung untuk kelola nama maupun hapus tanpa keluar studio.
 */
export function StudioLeftPanel({
  isSite,
  elements,
  childLocations,
  unplacedChildren,
  devices,
  selectedId,
  newChildName,
  creatingChild,
  onNewChildNameChange,
  onQuickCreateChild,
  onAddPreset,
  onAddChildLocation,
  onSelectElement,
  onRenameChildLocation,
  onDeleteChildLocation,
}: {
  isSite: boolean;
  elements: MapElement[];
  childLocations: Location[];
  unplacedChildren: Location[];
  devices: Device[];
  selectedId: string | null;
  newChildName: string;
  creatingChild: boolean;
  onNewChildNameChange: (value: string) => void;
  onQuickCreateChild: (event: FormEvent) => void;
  onAddPreset: (preset: StudioPalettePreset) => void;
  onAddChildLocation: (loc: Location) => void;
  onSelectElement: (elementId: string) => void;
  onRenameChildLocation: (locationId: number, name: string) => Promise<void>;
  onDeleteChildLocation: (location: Location) => Promise<void>;
}) {
  const [tab, setTab] = useState<"components" | "locations">("components");
  const [editingLocId, setEditingLocId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [locError, setLocError] = useState("");
  const [busyLocId, setBusyLocId] = useState<number | null>(null);

  const palette = isSite ? SITE_STUDIO_PALETTE : FLOOR_STUDIO_PALETTE;
  const childLabel = isSite ? "Gedung" : "Ruangan";

  const deviceCountByRoom = new Map<number, number>();
  for (const dev of devices) {
    if (dev.room_id != null) {
      deviceCountByRoom.set(dev.room_id, (deviceCountByRoom.get(dev.room_id) ?? 0) + 1);
    }
  }

  const elementByLocId = new Map<number, MapElement>();
  for (const el of elements) {
    if (el.location_id != null) elementByLocId.set(el.location_id, el);
  }

  async function saveLocRename(loc: Location) {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setLocError("");
    setBusyLocId(loc.id);
    try {
      await onRenameChildLocation(loc.id, trimmed);
      setEditingLocId(null);
    } catch (reason) {
      setLocError(reason instanceof Error ? reason.message : "Gagal mengubah nama");
    } finally {
      setBusyLocId(null);
    }
  }

  async function handleDeleteLoc(loc: Location) {
    if (!window.confirm(`Hapus ${childLabel.toLowerCase()} "${loc.name}"?`)) return;
    setLocError("");
    setBusyLocId(loc.id);
    try {
      await onDeleteChildLocation(loc);
    } catch (reason) {
      setLocError(reason instanceof Error ? reason.message : "Gagal menghapus lokasi");
    } finally {
      setBusyLocId(null);
    }
  }

  return (
    <aside className="w-[272px] max-[1080px]:w-full shrink-0 bg-surface border-r max-[1080px]:border-r-0 max-[1080px]:border-b border-line flex flex-col min-h-0 overflow-hidden">
      <div className="p-3 border-b border-line grid gap-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-[13.5px] font-semibold text-ink-900">Komponen Peta</h3>
          <span className="text-[11px] text-ink-500 tabular-nums">{childLocations.length} {childLabel.toLowerCase()}</span>
        </div>

        <div className={cn(segmentedTrackClasses, "w-full grid grid-cols-2")} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "components"}
            onClick={() => setTab("components")}
            className={segmentedItemClasses(tab === "components", "w-full")}
          >
            Komponen
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "locations"}
            onClick={() => setTab("locations")}
            className={segmentedItemClasses(tab === "locations", "w-full")}
          >
            Daftar {childLabel}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 grid gap-4 content-start">
        {tab === "components" ? (
          <>
            <form onSubmit={onQuickCreateChild} className="p-2.5 rounded-lg bg-blue-50/60 border border-blue-200/80 grid gap-2">
              <label htmlFor="quick-child-name" className="text-[12px] font-semibold text-navy-900">
                + Tambah {childLabel} Baru
              </label>
              <div className="flex gap-1.5">
                <input
                  id="quick-child-name"
                  className={cn(inputClasses, "h-8 bg-surface text-[12.5px] px-2.5")}
                  value={newChildName}
                  onChange={(e) => onNewChildNameChange(e.target.value)}
                  placeholder={isSite ? "Mis. Gedung B" : "Mis. Ruang Rapat"}
                />
                <button
                  type="submit"
                  className={buttonClasses({variant: "primary", size: "sm"}, "h-8 px-2.5 text-[12px] shrink-0")}
                  disabled={creatingChild || !newChildName.trim()}
                >
                  {creatingChild ? "…" : "Taruh"}
                </button>
              </div>
              <p className="m-0 text-[11px] text-ink-600 leading-snug">
                Otomatis terdaftar & diletakkan di area kosong kanvas.
              </p>
            </form>

            {unplacedChildren.length > 0 && (
              <div className="grid gap-1.5">
                <span className="text-[11.5px] font-semibold text-ink-700">
                  Belum ada di peta ({unplacedChildren.length})
                </span>
                <div className="grid gap-1">
                  {unplacedChildren.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/map-location-id", String(loc.id));
                      }}
                      onClick={() => onAddChildLocation(loc)}
                      className="w-full px-2.5 py-2 rounded-lg border border-blue-200 bg-surface hover:bg-blue-50 text-left text-[12px] font-semibold text-navy-900 cursor-pointer flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="truncate">+ {loc.name}</span>
                      <span className="text-[10.5px] font-medium text-blue-700 shrink-0">Taruh</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-2">
              <span className="text-[11.5px] font-semibold text-ink-700">
                {isSite ? "Elemen Kompleks" : "Sekat, Akses & Perlengkapan"}
              </span>
              <p className="m-0 text-[11px] text-ink-500">
                Klik atau seret ke kanvas untuk menambahkan.
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {palette.map((preset) => (
                  <button
                    key={`${preset.kind}-${preset.label}`}
                    type="button"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/map-preset", JSON.stringify(preset));
                    }}
                    onClick={() => onAddPreset(preset)}
                    className="p-2 rounded-lg border border-line bg-surface-subtle/60 hover:bg-blue-50/70 hover:border-blue-300 text-left cursor-grab active:cursor-grabbing transition-colors grid gap-1.5 justify-items-start"
                  >
                    <PresetMiniIcon kind={preset.kind} />
                    <span className="text-[11.5px] font-semibold text-ink-800 leading-tight">
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="grid gap-2">
            {locError && (
              <div className="p-2.5 rounded-md bg-danger-bg border border-[#efbdb8] text-[#852219] text-[11.5px] leading-snug">
                {locError}
              </div>
            )}
            {childLocations.length === 0 ? (
              <p className="m-0 text-[12px] text-ink-500">
                Belum ada {childLabel.toLowerCase()} terdaftar. Tambahkan lewat tab Komponen.
              </p>
            ) : (
              <div className="grid gap-1.5">
                {childLocations.map((loc) => {
                  const mappedEl = elementByLocId.get(loc.id);
                  const devCount = deviceCountByRoom.get(loc.id) ?? 0;
                  const isEditing = editingLocId === loc.id;
                  const isSelected = mappedEl != null && mappedEl.id === selectedId;

                  return (
                    <div
                      key={loc.id}
                      className={cn(
                        "p-2 rounded-lg border transition-colors",
                        isSelected
                          ? "bg-blue-50/70 border-blue-400"
                          : "bg-surface border-line hover:bg-surface-subtle/60",
                      )}
                    >
                      {isEditing ? (
                        <div className="grid gap-1.5">
                          <input
                            className={cn(inputClasses, "h-8 text-[12px] px-2")}
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveLocRename(loc);
                              } else if (e.key === "Escape") {
                                setEditingLocId(null);
                              }
                            }}
                            autoFocus
                          />
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              className={buttonClasses({size: "sm"}, "h-7 px-2 text-[11px]")}
                              onClick={() => setEditingLocId(null)}
                              disabled={busyLocId === loc.id}
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              className={buttonClasses({variant: "primary", size: "sm"}, "h-7 px-2 text-[11px]")}
                              onClick={() => void saveLocRename(loc)}
                              disabled={busyLocId === loc.id}
                            >
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (mappedEl) onSelectElement(mappedEl.id);
                              else onAddChildLocation(loc);
                            }}
                            className="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                          >
                            <strong className="block text-[12.5px] font-semibold text-ink-900 truncate">
                              {loc.name}
                            </strong>
                            <small className="block text-[11px] text-ink-500">
                              {mappedEl ? "Di peta" : "Belum ditaruh"}
                              {!isSite && devCount > 0 ? ` · ${devCount} perangkat` : ""}
                            </small>
                          </button>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              className={iconButtonClasses("size-7")}
                              title={`Ubah nama ${loc.name}`}
                              aria-label={`Ubah nama ${loc.name}`}
                              onClick={() => {
                                setLocError("");
                                setEditingLocId(loc.id);
                                setEditingName(loc.name);
                              }}
                            >
                              <Icon name="edit" className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              className={iconButtonClasses("size-7")}
                              title={`Hapus ${loc.name}`}
                              aria-label={`Hapus ${loc.name}`}
                              onClick={() => void handleDeleteLoc(loc)}
                              disabled={busyLocId === loc.id}
                            >
                              <Icon name="trash" className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

/**
 * Panel kanan Studio Desain Peta: pengaturan elemen terpilih secara visual
 * (renovasi sekat/gabung, bentuk L-shape, swatch warna, rotasi, serta ukuran opsional).
 */
export function StudioRightPanel({
  isSite,
  selectedElement,
  childLocations,
  boundLocationIds,
  canMerge,
  draftLabel,
  draftWidth,
  draftHeight,
  bindingNew,
  onLabelChange,
  onWidthChange,
  onHeightChange,
  onFlushDraft,
  onUpdateSelected,
  onBindNewLocation,
  onOpenSplit,
  onOpenMerge,
  onDuplicate,
  onDelete,
}: {
  isSite: boolean;
  selectedElement: MapElement | null;
  childLocations: Location[];
  boundLocationIds: Set<number>;
  canMerge: boolean;
  draftLabel: string;
  draftWidth: string;
  draftHeight: string;
  bindingNew: boolean;
  onLabelChange: (value: string) => void;
  onWidthChange: (value: string) => void;
  onHeightChange: (value: string) => void;
  onFlushDraft: () => void;
  onUpdateSelected: (patch: Partial<MapElement>) => void;
  onBindNewLocation: () => void;
  onOpenSplit: () => void;
  onOpenMerge: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [showPrecision, setShowPrecision] = useState(false);

  return (
    <aside className="w-[290px] max-[1080px]:w-full shrink-0 bg-surface border-l max-[1080px]:border-l-0 max-[1080px]:border-t border-line flex flex-col min-h-0 overflow-hidden">
      <div className="px-4 py-3 border-b border-line shrink-0">
        <h3 className="m-0 text-[13.5px] font-semibold text-ink-900">Pengaturan Elemen</h3>
      </div>

      <div className="flex-1 overflow-y-auto p-4 grid gap-4 content-start">
        {!selectedElement ? (
          <div className="grid gap-3 text-[12px] text-ink-600 leading-relaxed">
            <p className="m-0">
              Klik salah satu ruangan, sekat, atau elemen di kanvas untuk mengaturnya.
            </p>
            <div className="p-3 rounded-lg bg-surface-subtle/80 border border-line grid gap-1.5">
              <strong className="text-[12px] text-ink-900">Tips Cepat Pegawai</strong>
              <ul className="m-0 pl-4 grid gap-1 text-[11.5px] text-ink-600">
                <li><strong>Klik ganda</strong> ruangan untuk langsung ganti nama.</li>
                <li>Pilih ruangan lalu klik <strong>Sekat</strong> atau <strong>Gabung</strong> saat ada perubahan sekat triplek.</li>
                <li>Tahan <strong>Spasi + geser</strong> untuk menggeser kanvas saat zoom.</li>
              </ul>
            </div>
          </div>
        ) : (
          <>
            <div className={fieldClasses}>
              <label htmlFor="prop-label" className={fieldLabelClasses}>
                Nama / Label
              </label>
              <input
                id="prop-label"
                className={cn(inputClasses, "h-9 text-[13px]")}
                value={draftLabel}
                onChange={(e) => onLabelChange(e.target.value)}
                onBlur={onFlushDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onFlushDraft();
                  }
                }}
              />
            </div>

            {selectedElement.kind === "room" && (
              <div className="p-3 rounded-lg bg-blue-50/60 border border-blue-200/80 grid gap-2">
                <span className="text-[12px] font-semibold text-navy-900">
                  Renovasi Ruangan
                </span>
                {selectedElement.location_id != null ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={onOpenSplit}
                      className={buttonClasses({size: "sm"}, "h-8 px-2 text-[12px] bg-surface")}
                    >
                      <Icon name="split" className="size-3.5" />
                      Sekat
                    </button>
                    <button
                      type="button"
                      onClick={onOpenMerge}
                      disabled={!canMerge}
                      title={!canMerge ? "Butuh minimal 2 ruangan di peta" : "Gabung dengan ruangan lain"}
                      className={buttonClasses({size: "sm"}, "h-8 px-2 text-[12px] bg-surface")}
                    >
                      <Icon name="merge" className="size-3.5" />
                      Gabung
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={buttonClasses({variant: "primary", size: "sm"}, "h-8 text-[12px]")}
                    onClick={onBindNewLocation}
                    disabled={bindingNew}
                  >
                    {bindingNew ? "Mendaftarkan…" : "Jadikan Ruangan Resmi"}
                  </button>
                )}
              </div>
            )}

            {(selectedElement.kind === "room" || selectedElement.kind === "building") && (
              <>
                <div className={fieldClasses}>
                  <label htmlFor="prop-location" className={fieldLabelClasses}>
                    Terhubung ke Data {isSite ? "Gedung" : "Ruangan"}
                  </label>
                  <select
                    id="prop-location"
                    className={cn(inputClasses, "h-9 text-[12.5px]")}
                    value={selectedElement.location_id ?? ""}
                    onChange={(event) => {
                      const nextId = event.target.value ? Number(event.target.value) : null;
                      const match = childLocations.find((item) => item.id === nextId);
                      onUpdateSelected({
                        location_id: nextId,
                        label: match ? match.name : draftLabel,
                      });
                    }}
                  >
                    <option value="">Hanya gambar (belum terhubung)</option>
                    {childLocations.map((loc) => {
                      const usedElsewhere =
                        boundLocationIds.has(loc.id) && selectedElement.location_id !== loc.id;
                      return (
                        <option key={loc.id} value={loc.id} disabled={usedElsewhere}>
                          {loc.name}
                          {usedElsewhere ? " (sudah di peta)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="grid gap-1.5">
                  <span className={fieldLabelClasses}>Bentuk Ruangan</span>
                  <div className="grid grid-cols-5 gap-1.5">
                    {SHAPE_OPTIONS.map((opt) => {
                      const active = selectedElement.shape === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          title={opt.label}
                          aria-label={opt.label}
                          aria-pressed={active}
                          onClick={() => onUpdateSelected({shape: opt.value})}
                          className={cn(
                            "h-9 rounded-md border grid place-items-center cursor-pointer transition-colors",
                            active
                              ? "bg-blue-50 border-blue-600 text-blue-700"
                              : "bg-surface border-line-strong text-ink-600 hover:bg-surface-subtle",
                          )}
                        >
                          <svg viewBox="0 0 32 28" className="w-6 h-5" aria-hidden="true">
                            <path
                              d={opt.path}
                              fill={active ? "#dbeafe" : "#f1f5f9"}
                              stroke="currentColor"
                              strokeWidth="2"
                            />
                          </svg>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedElement.shape !== "rect" && (
                  <div className="p-2.5 rounded-lg bg-surface-subtle/80 border border-line grid gap-2">
                    <div className="grid gap-1">
                      <div className="flex justify-between text-[11px] text-ink-600">
                        <span>Lebar Lengan</span>
                        <span className="font-semibold tabular-nums">{Math.round(selectedElement.cut_x ?? 52)}%</span>
                      </div>
                      <input
                        type="range"
                        min={25}
                        max={75}
                        step={1}
                        value={selectedElement.cut_x ?? 52}
                        onChange={(e) => onUpdateSelected({cut_x: Number(e.target.value)})}
                        className="w-full accent-blue-700 cursor-pointer"
                      />
                    </div>
                    <div className="grid gap-1">
                      <div className="flex justify-between text-[11px] text-ink-600">
                        <span>Tinggi Lengan</span>
                        <span className="font-semibold tabular-nums">{Math.round(selectedElement.cut_y ?? 52)}%</span>
                      </div>
                      <input
                        type="range"
                        min={25}
                        max={75}
                        step={1}
                        value={selectedElement.cut_y ?? 52}
                        onChange={(e) => onUpdateSelected({cut_y: Number(e.target.value)})}
                        className="w-full accent-blue-700 cursor-pointer"
                      />
                    </div>
                  </div>
                )}

                <div className="grid gap-1.5">
                  <span className={fieldLabelClasses}>Warna Zona</span>
                  <div className="flex flex-wrap gap-1.5">
                    {CATEGORY_SWATCHES.map((swatch) => {
                      const active = selectedElement.category === swatch.value;
                      return (
                        <button
                          key={swatch.value}
                          type="button"
                          title={swatch.label}
                          aria-pressed={active}
                          onClick={() => onUpdateSelected({category: swatch.value})}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors",
                            active
                              ? "border-blue-600 bg-blue-50 text-navy-900"
                              : "border-line-strong bg-surface text-ink-700 hover:bg-surface-subtle",
                          )}
                        >
                          <span
                            className="size-3 rounded-xs border shrink-0"
                            style={{backgroundColor: swatch.bg, borderColor: swatch.border}}
                            aria-hidden="true"
                          />
                          {swatch.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {(selectedElement.kind === "partition" || selectedElement.kind === "wall") && (
              <div className="grid gap-2 p-3 rounded-lg bg-surface-subtle/80 border border-line">
                <span className="text-[12px] font-semibold text-ink-900">Pengaturan Sekat / Dinding</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"}, "h-8 text-[11.5px] bg-surface")}
                    onClick={() =>
                      onUpdateSelected({
                        width: selectedElement.height,
                        height: selectedElement.width,
                      })
                    }
                  >
                    <Icon name="rotate" className="size-3.5" />
                    Ubah Arah
                  </button>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"}, "h-8 text-[11.5px] bg-surface")}
                    onClick={() =>
                      onUpdateSelected({
                        kind: selectedElement.kind === "partition" ? "wall" : "partition",
                        label: selectedElement.kind === "partition" ? "Dinding" : "Sekat Triplek",
                      })
                    }
                  >
                    {selectedElement.kind === "partition" ? "Jadi Dinding" : "Jadi Triplek"}
                  </button>
                </div>
              </div>
            )}

            {(selectedElement.kind === "stairs" ||
              selectedElement.kind === "door" ||
              selectedElement.kind === "gate") && (
              <div className={fieldClasses}>
                <span className={fieldLabelClasses}>Arah / Rotasi ({selectedElement.rotation}°)</span>
                <button
                  type="button"
                  className={buttonClasses({size: "sm"})}
                  onClick={() =>
                    onUpdateSelected({
                      rotation: ((selectedElement.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                    })
                  }
                >
                  <Icon name="rotate" className="size-3.5" />
                  Putar 90°
                </button>
              </div>
            )}

            <div className="border-t border-line pt-2">
              <button
                type="button"
                onClick={() => setShowPrecision((v) => !v)}
                className="w-full flex items-center justify-between py-1 bg-transparent border-0 text-[12px] font-medium text-ink-600 hover:text-ink-900 cursor-pointer"
              >
                <span>Ukuran Presisi</span>
                <span>{showPrecision ? "−" : "+"}</span>
              </button>
              {showPrecision && (
                <div className="grid grid-cols-2 gap-2 pt-2">
                  <div className={fieldClasses}>
                    <label htmlFor="prop-w" className="text-[11px] font-semibold text-ink-600">
                      Lebar (%)
                    </label>
                    <input
                      id="prop-w"
                      type="number"
                      min={1}
                      max={100}
                      step={0.5}
                      className={cn(inputClasses, "h-8 text-[12px] px-2")}
                      value={draftWidth}
                      onChange={(e) => onWidthChange(e.target.value)}
                      onBlur={onFlushDraft}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onFlushDraft();
                        }
                      }}
                    />
                  </div>
                  <div className={fieldClasses}>
                    <label htmlFor="prop-h" className="text-[11px] font-semibold text-ink-600">
                      Tinggi (%)
                    </label>
                    <input
                      id="prop-h"
                      type="number"
                      min={1}
                      max={100}
                      step={0.5}
                      className={cn(inputClasses, "h-8 text-[12px] px-2")}
                      value={draftHeight}
                      onChange={(e) => onHeightChange(e.target.value)}
                      onBlur={onFlushDraft}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onFlushDraft();
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-line">
              <button
                type="button"
                className={buttonClasses({size: "sm"}, "text-[12px]")}
                onClick={onDuplicate}
              >
                <Icon name="copy" className="size-3.5" />
                Duplikasi
              </button>
              <button
                type="button"
                className={buttonClasses({variant: "danger", size: "sm"}, "text-[12px]")}
                onClick={onDelete}
              >
                <Icon name="trash" className="size-3.5" />
                Hapus
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
