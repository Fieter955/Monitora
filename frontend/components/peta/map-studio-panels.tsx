"use client";

import {type ChangeEvent, FormEvent, useRef, useState} from "react";
import {Icon} from "@/components/icons";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {cn} from "@/lib/cn";
import type {Location, MapElement, MapElementKind, MapShapeVariant} from "@/lib/types";

export interface StudioPalettePreset {
  kind: MapElementKind;
  label: string;
  defaultLabel: string;
  width: number;
  height: number;
  category: string;
  group: "structure" | "facility" | "custom";
  presetId?: number;
  imageDataUrl?: string | null;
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

const CUSTOM_COLOR_OPTIONS = [
  {value: "blue", label: "Biru", bg: "#eff6ff", border: "#3b82f6"},
  {value: "emerald", label: "Hijau", bg: "#ecfdf5", border: "#10b981"},
  {value: "amber", label: "Kuning", bg: "#fffbeb", border: "#f59e0b"},
  {value: "rose", label: "Merah", bg: "#fff1f2", border: "#f43f5e"},
  {value: "violet", label: "Ungu", bg: "#f5f3ff", border: "#8b5cf6"},
  {value: "slate", label: "Abu-abu", bg: "#f1f5f9", border: "#64748b"},
] as const;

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

function PresetMiniIcon({
  kind,
  category,
  imageDataUrl,
}: {
  kind: MapElementKind;
  category?: string;
  imageDataUrl?: string | null;
}) {
  if (imageDataUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageDataUrl}
        alt=""
        className="w-8 h-5 object-contain shrink-0 rounded bg-white/80"
      />
    );
  }
  const customSwatch = CUSTOM_COLOR_OPTIONS.find((item) => item.value === category) ?? CUSTOM_COLOR_OPTIONS[0];
  return (
    <svg viewBox="0 0 36 24" className="w-8 h-5 shrink-0" aria-hidden="true">
      {kind === "building" && (
        <>
          <rect x="4" y="3" width="28" height="18" rx="2.5" fill="#e7eef5" stroke="#475f73" strokeWidth="1.5" />
          <line x1="4" y1="3" x2="11" y2="12" stroke="#9fb3c4" strokeWidth="1" />
          <line x1="32" y1="3" x2="25" y2="12" stroke="#9fb3c4" strokeWidth="1" />
          <line x1="4" y1="21" x2="11" y2="12" stroke="#9fb3c4" strokeWidth="1" />
          <line x1="32" y1="21" x2="25" y2="12" stroke="#9fb3c4" strokeWidth="1" />
          <line x1="11" y1="12" x2="25" y2="12" stroke="#647c90" strokeWidth="1.8" />
        </>
      )}
      {kind === "mess" && (
        <>
          <rect x="4" y="3" width="28" height="18" rx="2.5" fill="#f6e3d5" stroke="#a85634" strokeWidth="1.5" />
          <line x1="7" y1="12" x2="29" y2="12" stroke="#b5613e" strokeWidth="1.8" />
          <rect x="15" y="18" width="6" height="3" fill="#8f4324" />
        </>
      )}
      {kind === "guard_post" && (
        <>
          <rect x="6" y="3" width="24" height="18" rx="2" fill="#fef3c7" stroke="#b45309" strokeWidth="1.5" />
          <rect x="10" y="7" width="16" height="10" rx="1" fill="#fde68a" stroke="#d97706" strokeWidth="1.1" />
        </>
      )}
      {kind === "rooftop" && (
        <>
          <rect x="4" y="3" width="28" height="18" rx="2" fill="#d8dee4" stroke="#64748b" strokeWidth="1.5" />
          <rect x="7" y="6" width="22" height="12" rx="1" fill="none" stroke="#94a3b8" strokeWidth="1" strokeDasharray="3 2" />
        </>
      )}
      {kind === "room" && (
        <rect
          x="4"
          y="3"
          width="28"
          height="18"
          rx="2.5"
          fill="#ffffff"
          stroke="#5b9bd5"
          strokeWidth="1.6"
        />
      )}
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
      {kind === "custom" && (
        <rect
          x="4"
          y="4"
          width="28"
          height="16"
          rx="3"
          fill={customSwatch.bg}
          stroke={customSwatch.border}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

/**
 * Panel kiri Studio Peta: murni berisi komponen drag-and-drop
 * (Gedung / Ruangan, Elemen Kompleks / Sekat, dan pembuat Elemen Baru kustom).
 */
export function StudioLeftPanel({
  isSite,
  unplacedChildren,
  customPresets,
  creatingChild,
  creatingCustomPreset = false,
  customPresetError = "",
  onDropNewLocationComponent,
  onAddChildLocation,
  onAddPreset,
  onCreateCustomPreset,
  onDeleteCustomPreset,
  onCollapse,
}: {
  isSite: boolean;
  unplacedChildren: Location[];
  customPresets: StudioPalettePreset[];
  creatingChild: boolean;
  creatingCustomPreset?: boolean;
  customPresetError?: string;
  onDropNewLocationComponent: (subtype?: "" | "mess" | "guard_post" | "rooftop") => void;
  onAddChildLocation: (loc: Location) => void;
  onAddPreset: (preset: StudioPalettePreset) => void;
  onCreateCustomPreset: (payload: {
    name: string;
    color: string;
    imageDataUrl: string | null;
  }) => Promise<boolean> | boolean;
  onDeleteCustomPreset: (preset: StudioPalettePreset) => void;
  onCollapse: () => void;
}) {
  const [customName, setCustomName] = useState("");
  const [customColor, setCustomColor] = useState<string>("blue");
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageFileName, setImageFileName] = useState<string>("");
  const [localUploadError, setLocalUploadError] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const palette = isSite ? SITE_STUDIO_PALETTE : FLOOR_STUDIO_PALETTE;
  const primaryLabel = isSite ? "Gedung" : "Ruangan";

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setLocalUploadError("");
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 300 * 1024) {
      setLocalUploadError("Ukuran gambar maksimal 300 KB.");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setImageFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitCustomElement(event: FormEvent) {
    event.preventDefault();
    const trimmed = customName.trim();
    if (!trimmed) return;
    const ok = await onCreateCustomPreset({
      name: trimmed,
      color: customColor,
      imageDataUrl,
    });
    if (ok) {
      setCustomName("");
      setImageDataUrl(null);
      setImageFileName("");
      setLocalUploadError("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <aside className="w-[264px] max-[1080px]:w-full shrink-0 bg-surface border-r max-[1080px]:border-r-0 max-[1080px]:border-b border-line flex flex-col min-h-0 overflow-hidden">
      <div className="px-3 py-2.5 border-b border-line flex items-center justify-between gap-2 shrink-0">
        <h3 className="m-0 text-[13.5px] font-semibold text-ink-900">Komponen Peta</h3>
        <button
          type="button"
          onClick={onCollapse}
          className={iconButtonClasses("size-7")}
          title="Tutup panel komponen agar kanvas lebih lebar"
          aria-label="Tutup panel komponen"
        >
          <span className="text-[13px] font-bold leading-none">«</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 grid gap-4 content-start">
        <div className="grid gap-2">
          <span className="text-[11.5px] font-semibold text-ink-700">
            {isSite ? "Bangunan Utama" : "Ruangan"}
          </span>
          {isSite ? (
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  {subtype: "" as const, kind: "building" as const, label: "Gedung", hint: "Multi lantai"},
                  {subtype: "mess" as const, kind: "mess" as const, label: "Mess / Rumah", hint: "Hunian + WiFi"},
                  {subtype: "guard_post" as const, kind: "guard_post" as const, label: "Pos Satpam", hint: "CCTV & WiFi"},
                  {subtype: "rooftop" as const, kind: "rooftop" as const, label: "Dak Beton", hint: "Taruh di gedung"},
                ] as const
              ).map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  draggable={!creatingChild}
                  disabled={creatingChild}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/map-new-location", item.subtype || "building");
                  }}
                  onClick={() => onDropNewLocationComponent(item.subtype)}
                  className="p-2 rounded-lg border border-dashed border-blue-300 bg-blue-50/50 hover:bg-blue-100/70 text-left cursor-grab active:cursor-grabbing transition-colors grid gap-1 justify-items-start disabled:opacity-60"
                >
                  <PresetMiniIcon kind={item.kind} />
                  <strong className="block text-[11.5px] font-bold text-navy-900 leading-tight">
                    {creatingChild ? "Menambah…" : item.label}
                  </strong>
                  <small className="block text-[10px] text-ink-500 leading-tight">
                    {item.hint}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              draggable={!creatingChild}
              disabled={creatingChild}
              onDragStart={(event) => {
                event.dataTransfer.setData("text/map-new-location", "room");
              }}
              onClick={() => onDropNewLocationComponent("")}
              className="p-2.5 rounded-lg border-2 border-dashed border-blue-400 bg-blue-50/70 hover:bg-blue-100/70 text-left cursor-grab active:cursor-grabbing transition-colors flex items-center gap-2.5 disabled:opacity-60"
            >
              <PresetMiniIcon kind="room" />
              <div className="min-w-0">
                <strong className="block text-[12.5px] font-bold text-navy-900">
                  {creatingChild ? "Menambahkan…" : primaryLabel}
                </strong>
                <small className="block text-[10.5px] text-ink-600 leading-tight">
                  Klik atau seret ke peta untuk buat {primaryLabel.toLowerCase()} baru
                </small>
              </div>
            </button>
          )}

          {unplacedChildren.length > 0 && (
            <div className="grid gap-1 pt-1">
              <span className="text-[11px] font-medium text-ink-500">
                Belum ditaruh di peta ({unplacedChildren.length})
              </span>
              {unplacedChildren.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/map-location-id", String(loc.id));
                  }}
                  onClick={() => onAddChildLocation(loc)}
                  className="w-full px-2.5 py-1.5 rounded-md border border-blue-200 bg-surface hover:bg-blue-50 text-left text-[12px] font-semibold text-navy-900 cursor-grab flex items-center justify-between gap-2"
                >
                  <span className="truncate">+ {loc.name}</span>
                  <span className="text-[10.5px] font-medium text-blue-700 shrink-0">Taruh</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-2 pt-3 border-t border-line">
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
                <PresetMiniIcon kind={preset.kind} category={preset.category} />
                <span className="text-[11.5px] font-semibold text-ink-800 leading-tight">
                  {preset.label}
                </span>
              </button>
            ))}
            {customPresets.map((preset) => (
              <div key={`custom-${preset.presetId ?? preset.label}`} className="relative group">
                <button
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/map-preset", JSON.stringify(preset));
                  }}
                  onClick={() => onAddPreset(preset)}
                  className="w-full p-2 rounded-lg border border-line bg-surface hover:bg-blue-50/70 hover:border-blue-300 text-left cursor-grab active:cursor-grabbing transition-colors grid gap-1.5 justify-items-start"
                >
                  <PresetMiniIcon
                    kind="custom"
                    category={preset.category}
                    imageDataUrl={preset.imageDataUrl}
                  />
                  <span className="text-[11.5px] font-semibold text-ink-800 leading-tight truncate w-full">
                    {preset.label}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCustomPreset(preset)}
                  title={`Hapus elemen ${preset.label}`}
                  aria-label={`Hapus elemen ${preset.label}`}
                  className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 size-4 rounded bg-surface/95 border border-line text-[10px] text-ink-600 hover:text-danger grid place-items-center cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 pt-3 border-t border-line">
          <div>
            <span className="block text-[11.5px] font-semibold text-ink-700">
              Buat Elemen Baru
            </span>
            <p className="m-0 mt-0.5 text-[11px] text-ink-500">
              Simpan ke {isSite ? "Elemen Kompleks" : "palet komponen"} (bisa unggah PNG/SVG).
            </p>
          </div>

          <form onSubmit={submitCustomElement} className="p-2.5 rounded-lg bg-surface-subtle border border-line grid gap-2">
            <input
              type="text"
              className={cn(inputClasses, "h-8 bg-surface text-[12px] px-2.5")}
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={isSite ? "Mis. Tower / Genset" : "Mis. Meja Resepsionis"}
              aria-label="Nama elemen baru"
            />
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-line bg-surface hover:bg-surface-muted text-[11px] font-medium text-ink-700 cursor-pointer">
                  <span>{imageDataUrl ? "Ganti Gambar/SVG" : "Unggah Gambar/SVG"}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
                {imageDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageDataUrl(null);
                      setImageFileName("");
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="text-[10.5px] text-danger hover:underline cursor-pointer"
                  >
                    Hapus
                  </button>
                )}
              </div>
              {imageDataUrl && (
                <div className="flex items-center gap-2 px-2 py-1 rounded bg-surface border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageDataUrl} alt="Pratinjau" className="size-7 object-contain rounded" />
                  <span className="text-[10.5px] text-ink-600 truncate">{imageFileName || "Gambar siap"}</span>
                </div>
              )}
              {(localUploadError || customPresetError) && (
                <p className="m-0 text-[10.5px] text-danger">{localUploadError || customPresetError}</p>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="group" aria-label="Pilih warna elemen">
                {CUSTOM_COLOR_OPTIONS.map((swatch) => (
                  <button
                    key={swatch.value}
                    type="button"
                    title={swatch.label}
                    aria-label={`Warna ${swatch.label}`}
                    onClick={() => setCustomColor(swatch.value)}
                    className={cn(
                      "size-5 rounded-full border-2 cursor-pointer transition-transform",
                      customColor === swatch.value ? "scale-110 ring-2 ring-blue-600 ring-offset-1" : "opacity-80 hover:opacity-100",
                    )}
                    style={{backgroundColor: swatch.bg, borderColor: swatch.border}}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={!customName.trim() || creatingCustomPreset}
                className={buttonClasses({variant: "primary", size: "sm"}, "h-7 px-2.5 text-[11.5px] shrink-0")}
              >
                {creatingCustomPreset ? "Menyimpan…" : "+ Simpan"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </aside>
  );
}

/**
 * Panel kanan Studio Desain Peta: pengaturan 1 elemen atau blok multi-elemen terpilih,
 * rotasi untuk semua jenis komponen, dan pengelolaan lantai/lokasi langsung di dalam mode edit.
 */
export function StudioRightPanel({
  isSite,
  selectedElement,
  selectedElements,
  locations,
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
  onRotateSelected,
  onBindNewLocation,
  onCreateFloorForBuilding,
  onSwitchLocation,
  onDeleteBoundLocation,
  onOpenSplit,
  onOpenMerge,
  onCopySelected,
  onDuplicateSelected,
  onDeleteSelected,
  onCollapse,
  duplicating = false,
}: {
  isSite: boolean;
  selectedElement: MapElement | null;
  selectedElements: MapElement[];
  locations: Location[];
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
  onRotateSelected: () => void;
  onBindNewLocation: () => void;
  onCreateFloorForBuilding: (buildingId: number, floorName: string) => Promise<void>;
  onSwitchLocation: (locationId: number) => void;
  onDeleteBoundLocation: (location: Location) => Promise<void>;
  onOpenSplit: () => void;
  onOpenMerge: () => void;
  onCopySelected: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onCollapse: () => void;
  duplicating?: boolean;
}) {
  const [showPrecision, setShowPrecision] = useState(false);
  const [newFloorName, setNewFloorName] = useState("");
  const [addingFloor, setAddingFloor] = useState(false);
  const [floorError, setFloorError] = useState("");

  const isMulti = selectedElements.length > 1;
  const isBuildingLikeElement =
    selectedElement?.kind === "building" ||
    selectedElement?.kind === "mess" ||
    selectedElement?.kind === "guard_post";
  const boundBuilding =
    isBuildingLikeElement && selectedElement.location_id != null
      ? childLocations.find((loc) => loc.id === selectedElement.location_id)
      : undefined;
  const boundRoom =
    selectedElement?.kind === "room" && selectedElement.location_id != null
      ? childLocations.find((loc) => loc.id === selectedElement.location_id)
      : undefined;
  const buildingFloors = boundBuilding
    ? locations
        .filter((loc) => loc.kind === "floor" && loc.parent_id === boundBuilding.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "id"))
    : [];

  async function submitNewFloor(event: FormEvent) {
    event.preventDefault();
    if (!boundBuilding || !newFloorName.trim()) return;
    setFloorError("");
    setAddingFloor(true);
    try {
      await onCreateFloorForBuilding(boundBuilding.id, newFloorName.trim());
      setNewFloorName("");
    } catch (reason) {
      setFloorError(reason instanceof Error ? reason.message : "Gagal menambah lantai");
    } finally {
      setAddingFloor(false);
    }
  }

  return (
    <aside className="w-[288px] max-[1080px]:w-full shrink-0 bg-surface border-l max-[1080px]:border-l-0 max-[1080px]:border-t border-line flex flex-col min-h-0 overflow-hidden">
      <div className="px-3 py-2.5 border-b border-line flex items-center justify-between gap-2 shrink-0">
        <h3 className="m-0 text-[13.5px] font-semibold text-ink-900">
          {isMulti ? `${selectedElements.length} Elemen Dipilih` : "Pengaturan Elemen"}
        </h3>
        <button
          type="button"
          onClick={onCollapse}
          className={iconButtonClasses("size-7")}
          title="Tutup panel pengaturan agar kanvas lebih lebar"
          aria-label="Tutup panel pengaturan"
        >
          <span className="text-[13px] font-bold leading-none">»</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 grid gap-4 content-start">
        {isMulti ? (
          <div className="grid gap-3">
            <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 grid gap-1.5">
              <strong className="text-[13px] font-bold text-navy-900">
                Blok {selectedElements.length} komponen aktif
              </strong>
              <p className="m-0 text-[11.5px] text-ink-600 leading-snug">
                Seret salah satu komponen untuk memindahkan semuanya bersamaan, atau gunakan shortcut di bawah:
              </p>
            </div>

            <div className="grid gap-1 max-h-[160px] overflow-y-auto pr-1">
              {selectedElements.map((item) => (
                <div
                  key={item.id}
                  className="px-2.5 py-1.5 rounded-md bg-surface-subtle border border-line text-[12px] font-medium text-ink-800 truncate"
                >
                  {item.label || item.kind}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-line">
              <button
                type="button"
                className={buttonClasses({size: "sm"}, "text-[12px]")}
                onClick={onRotateSelected}
              >
                <Icon name="rotate" className="size-3.5" />
                Putar 90° (R)
              </button>
              <button
                type="button"
                className={buttonClasses({size: "sm"}, "text-[12px]")}
                onClick={onCopySelected}
              >
                <Icon name="copy" className="size-3.5" />
                Salin (Ctrl+C)
              </button>
              <button
                type="button"
                className={buttonClasses({size: "sm"}, "text-[12px]")}
                onClick={onDuplicateSelected}
                disabled={duplicating}
              >
                <Icon name="copy" className="size-3.5" />
                {duplicating ? "Menyalin…" : "Duplikasi"}
              </button>
              <button
                type="button"
                className={buttonClasses({variant: "danger", size: "sm"}, "text-[12px]")}
                onClick={onDeleteSelected}
              >
                <Icon name="trash" className="size-3.5" />
                Hapus Blok
              </button>
            </div>
          </div>
        ) : !selectedElement ? (
          <div className="grid gap-3 text-[12px] text-ink-600 leading-relaxed">
            <p className="m-0">
              Klik elemen untuk mengatur properti, atau seret kotak di area kosong kanvas untuk memblok lebih dari 1 elemen.
            </p>
            <div className="p-3 rounded-lg bg-surface-subtle/80 border border-line grid gap-1.5">
              <strong className="text-[12px] text-ink-900">Pintasan Keyboard</strong>
              <ul className="m-0 pl-4 grid gap-1 text-[11.5px] text-ink-600">
                <li><strong>Drag area kosong / Shift+Klik</strong>: Blok banyak elemen</li>
                <li><strong>Ctrl+C / Shift+C</strong> lalu <strong>Ctrl+V</strong>: Salin &amp; tempel</li>
                <li><strong>Ctrl+Z</strong> / <strong>Ctrl+Y</strong>: Undo &amp; Redo</li>
                <li><strong>R</strong>: Putar elemen 90°</li>
                <li><strong>Klik ganda</strong> elemen untuk langsung ganti nama</li>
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

            {/* Putar tersedia untuk SEMUA komponen */}
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface-subtle border border-line">
              <span className="text-[12px] font-semibold text-ink-800">
                Rotasi ({Math.round(selectedElement.rotation)}°)
              </span>
              <div className="flex items-center gap-1">
                {selectedElement.rotation !== 0 && (
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"}, "h-7 px-2 text-[11px] bg-surface")}
                    onClick={() => onUpdateSelected({rotation: 0})}
                    title="Reset sudut ke 0°"
                  >
                    0°
                  </button>
                )}
                <button
                  type="button"
                  className={buttonClasses({size: "sm"}, "h-7 px-2.5 text-[11.5px] bg-surface")}
                  onClick={onRotateSelected}
                >
                  <Icon name="rotate" className="size-3.5" />
                  +90° (R)
                </button>
              </div>
            </div>

            {isBuildingLikeElement && boundBuilding && (
              <div className="p-3 rounded-lg bg-blue-50/60 border border-blue-200/80 grid gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-navy-900">
                    Lantai di {boundBuilding.name}
                  </span>
                  <span className="text-[11px] text-ink-500 tabular-nums">
                    {buildingFloors.length} lantai
                  </span>
                </div>
                {floorError && (
                  <p className="m-0 text-[11px] text-danger font-medium">{floorError}</p>
                )}
                {buildingFloors.length > 0 && (
                  <div className="grid gap-1">
                    {buildingFloors.map((fl) => (
                      <button
                        key={fl.id}
                        type="button"
                        onClick={() => onSwitchLocation(fl.id)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md bg-surface hover:bg-blue-50 border border-line text-[12px] font-semibold text-ink-900 cursor-pointer text-left"
                      >
                        <span className="truncate">{fl.name}</span>
                        <span className="text-[11px] text-blue-700 shrink-0">Buka →</span>
                      </button>
                    ))}
                  </div>
                )}
                <form onSubmit={(e) => void submitNewFloor(e)} className="flex gap-1.5">
                  <input
                    className={cn(inputClasses, "h-8 bg-surface text-[12px] px-2")}
                    value={newFloorName}
                    onChange={(e) => setNewFloorName(e.target.value)}
                    placeholder={`Lantai ${buildingFloors.length + 1}`}
                  />
                  <button
                    type="submit"
                    disabled={addingFloor || !newFloorName.trim()}
                    className={buttonClasses({variant: "primary", size: "sm"}, "h-8 px-2.5 text-[11.5px] shrink-0")}
                  >
                    + Lantai
                  </button>
                </form>
              </div>
            )}

            {isBuildingLikeElement && selectedElement.location_id == null && (
              <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 grid gap-2">
                <span className="text-[12px] font-semibold text-amber-950">
                  Belum Terhubung ke Data Gedung
                </span>
                <p className="m-0 text-[11.5px] text-amber-900 leading-snug">
                  Daftarkan agar jumlah lantai dan perangkatnya tampil serta bisa diklik untuk masuk.
                </p>
                <button
                  type="button"
                  className={buttonClasses({variant: "primary", size: "sm"}, "h-8 text-[12px]")}
                  onClick={onBindNewLocation}
                  disabled={bindingNew}
                >
                  {bindingNew ? "Mendaftarkan…" : "Jadikan Gedung Resmi"}
                </button>
              </div>
            )}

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

            {(selectedElement.kind === "room" || isBuildingLikeElement) && (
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
                  <span className={fieldLabelClasses}>Bentuk</span>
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

            {selectedElement.kind === "custom" && (
              <div className="grid gap-1.5">
                <span className={fieldLabelClasses}>Warna Elemen</span>
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_COLOR_OPTIONS.map((swatch) => {
                    const active = selectedElement.category === swatch.value;
                    return (
                      <button
                        key={swatch.value}
                        type="button"
                        onClick={() => onUpdateSelected({category: swatch.value})}
                        className={cn(
                          "inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer",
                          active
                            ? "border-blue-600 bg-blue-50 text-navy-900"
                            : "border-line-strong bg-surface text-ink-700 hover:bg-surface-subtle",
                        )}
                      >
                        <span
                          className="size-3 rounded-xs border shrink-0"
                          style={{backgroundColor: swatch.bg, borderColor: swatch.border}}
                        />
                        {swatch.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {(selectedElement.kind === "partition" || selectedElement.kind === "wall") && (
              <div className="grid gap-2 p-3 rounded-lg bg-surface-subtle/80 border border-line">
                <span className="text-[12px] font-semibold text-ink-900">Jenis Sekat / Dinding</span>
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
                  {selectedElement.kind === "partition" ? "Ubah jadi Dinding" : "Ubah jadi Sekat Triplek"}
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
                onClick={onDuplicateSelected}
                disabled={duplicating}
              >
                <Icon name="copy" className="size-3.5" />
                {duplicating ? "Menyalin…" : "Duplikasi"}
              </button>
              <button
                type="button"
                className={buttonClasses({variant: "danger", size: "sm"}, "text-[12px]")}
                onClick={onDeleteSelected}
              >
                <Icon name="trash" className="size-3.5" />
                Hapus
              </button>
            </div>

            {(boundBuilding || boundRoom) && (
              <button
                type="button"
                className={buttonClasses(
                  {size: "sm"},
                  "w-full text-[11.5px] text-danger border-[#efbdb8] hover:bg-danger-bg",
                )}
                onClick={() => {
                  const target = boundBuilding ?? boundRoom;
                  if (target) void onDeleteBoundLocation(target);
                }}
              >
                Hapus Data {boundBuilding ? "Gedung" : "Ruangan"} Permanen
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
