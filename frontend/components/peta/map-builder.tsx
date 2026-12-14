"use client";

import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Icon} from "@/components/icons";
import {MapElementsSvg} from "@/components/peta/map-elements-svg";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  inputClasses,
} from "@/components/ui";
import {cn} from "@/lib/cn";
import type {Location, MapElement, MapElementKind, MapShapeVariant} from "@/lib/types";

interface PalettePreset {
  kind: MapElementKind;
  label: string;
  defaultLabel: string;
  width: number;
  height: number;
  category: string;
  description: string;
}

const FLOOR_PALETTE: PalettePreset[] = [
  {
    kind: "room",
    label: "Ruangan / Zona",
    defaultLabel: "Ruangan Baru",
    width: 28,
    height: 32,
    category: "office",
    description: "Area ruang atau zona kerja",
  },
  {
    kind: "rack",
    label: "Rak Server / Panel",
    defaultLabel: "Rack 01",
    width: 8,
    height: 12,
    category: "server",
    description: "Titik menempel perangkat rak",
  },
  {
    kind: "corridor",
    label: "Koridor / Lorong",
    defaultLabel: "Koridor",
    width: 48,
    height: 12,
    category: "default",
    description: "Jalur akses antar-ruangan",
  },
  {
    kind: "stairs",
    label: "Tangga",
    defaultLabel: "Tangga",
    width: 12,
    height: 16,
    category: "default",
    description: "Akses naik/turun lantai",
  },
  {
    kind: "door",
    label: "Pintu",
    defaultLabel: "Pintu",
    width: 6,
    height: 6,
    category: "default",
    description: "Pintu masuk (tekan R putar)",
  },
  {
    kind: "toilet",
    label: "Toilet / Area Umum",
    defaultLabel: "Toilet",
    width: 14,
    height: 16,
    category: "public",
    description: "Fasilitas umum",
  },
  {
    kind: "label",
    label: "Label Teks",
    defaultLabel: "Catatan Area",
    width: 16,
    height: 7,
    category: "default",
    description: "Penanda teks bebas",
  },
];

const SITE_PALETTE: PalettePreset[] = [
  {
    kind: "building",
    label: "Gedung",
    defaultLabel: "Gedung Baru",
    width: 30,
    height: 36,
    category: "office",
    description: "Bangunan dalam kompleks",
  },
  {
    kind: "road",
    label: "Jalan",
    defaultLabel: "Jalan Kompleks",
    width: 60,
    height: 10,
    category: "default",
    description: "Jalur jalan antar-gedung",
  },
  {
    kind: "parking",
    label: "Area Parkir",
    defaultLabel: "Parkir",
    width: 24,
    height: 22,
    category: "default",
    description: "Zona parkir kendaraan",
  },
  {
    kind: "gate",
    label: "Gerbang",
    defaultLabel: "Gerbang",
    width: 10,
    height: 12,
    category: "default",
    description: "Pintu gerbang masuk site",
  },
  {
    kind: "green_zone",
    label: "Area Terbuka",
    defaultLabel: "Taman",
    width: 24,
    height: 20,
    category: "default",
    description: "Halaman / zona hijau",
  },
  {
    kind: "label",
    label: "Label Teks",
    defaultLabel: "Keterangan",
    width: 18,
    height: 7,
    category: "default",
    description: "Penanda teks bebas",
  },
];

const SHAPE_OPTIONS: Array<{value: MapShapeVariant; label: string}> = [
  {value: "rect", label: "Persegi panjang"},
  {value: "l_top_left", label: "L-Shape (kosong kanan bawah)"},
  {value: "l_top_right", label: "L-Shape (kosong kiri bawah)"},
  {value: "l_bottom_left", label: "L-Shape (kosong kanan atas)"},
  {value: "l_bottom_right", label: "L-Shape (kosong kiri atas)"},
];

const CATEGORY_OPTIONS = [
  {value: "office", label: "Ruang kerja / umum (putih-abu)"},
  {value: "server", label: "Ruang server / teknis (biru)"},
  {value: "noc", label: "NOC / Lab (hijau)"},
  {value: "utility", label: "Utilitas / Gudang (kuning)"},
  {value: "public", label: "Area publik (netral)"},
];

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function snapValue(value: number, step: number, disableSnap: boolean) {
  if (disableSnap || step <= 0) return Number(value.toFixed(1));
  return Number((Math.round(value / step) * step).toFixed(1));
}

function nextElementId(kind: MapElementKind) {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Mode khusus Admin untuk merancang tata letak Site Plan dan Denah Lantai
 * dengan dukungan drag-and-drop, resize, rotasi, grid snapping, dan Undo/Redo.
 */
export function MapBuilder({
  targetLocation,
  locations,
  initialElements,
  initialGridSize = 2,
  onDirtyChange,
  onCancel,
  onCreateChildLocation,
  onSave,
}: {
  targetLocation: Location;
  locations: Location[];
  initialElements: MapElement[];
  initialGridSize?: number;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel: () => void;
  onCreateChildLocation: (name: string) => Promise<Location>;
  onSave: (
    elements: MapElement[],
    gridSize: number,
    renamedLocations: Array<{id: number; name: string}>,
  ) => Promise<void>;
}) {
  const isSite = targetLocation.kind === "site";
  const childKind = isSite ? "building" : "room";
  const palette = isSite ? SITE_PALETTE : FLOOR_PALETTE;

  const [history, setHistory] = useState<MapElement[][]>([initialElements]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    () =>
      initialElements.find((el) => el.kind === "room" || el.kind === "building")?.id ??
      initialElements[0]?.id ??
      null,
  );
  const [gridSize, setGridSize] = useState<number>(initialGridSize);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bindingNew, setBindingNew] = useState(false);
  const [error, setError] = useState("");
  const [newChildName, setNewChildName] = useState("");
  const [creatingChild, setCreatingChild] = useState(false);
  const [alignGuides, setAlignGuides] = useState<{x: number | null; y: number | null}>({
    x: null,
    y: null,
  });
  const [draft, setDraft] = useState<{
    elementId: string;
    revision: number;
    label?: string;
    width?: string;
    height?: string;
  } | null>(null);

  // Draft sementara saat drag/resize agar riwayat undo hanya tercatat saat selesai melepas pointer
  const [liveElements, setLiveElements] = useState<MapElement[] | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const elements = liveElements ?? history[historyIndex];
  const selectedElement = elements.find((el) => el.id === selectedId) ?? null;
  const activeDraft =
    selectedElement &&
    draft &&
    draft.elementId === selectedElement.id &&
    draft.revision === historyIndex
      ? draft
      : null;
  const dirty = historyIndex > 0 || activeDraft != null;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const childLocations = useMemo(
    () =>
      locations
        .filter((item) => item.kind === childKind && item.parent_id === targetLocation.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "id")),
    [locations, childKind, targetLocation.id],
  );

  const boundLocationIds = useMemo(
    () => new Set(elements.map((el) => el.location_id).filter((id): id is number => id != null)),
    [elements],
  );

  const unplacedChildren = useMemo(
    () => childLocations.filter((loc) => !boundLocationIds.has(loc.id)),
    [childLocations, boundLocationIds],
  );

  const commitElements = useCallback(
    (next: MapElement[]) => {
      setLiveElements(null);
      setDraft(null);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        return [...sliced, next];
      });
      setHistoryIndex((idx) => idx + 1);
    },
    [historyIndex],
  );

  const buildElementsWithDraft = useCallback((): {
    nextElements: MapElement[];
    changed: boolean;
  } => {
    if (!selectedElement || !activeDraft) {
      return {nextElements: elements, changed: false};
    }
    const nextLabel = activeDraft.label !== undefined ? activeDraft.label : selectedElement.label;
    const parsedW =
      activeDraft.width !== undefined ? Number(activeDraft.width) : selectedElement.width;
    const parsedH =
      activeDraft.height !== undefined ? Number(activeDraft.height) : selectedElement.height;
    const nextWidth = clamp(
      Number.isFinite(parsedW) && parsedW >= 2 ? parsedW : selectedElement.width,
      2,
      100,
    );
    const nextHeight = clamp(
      Number.isFinite(parsedH) && parsedH >= 2 ? parsedH : selectedElement.height,
      2,
      100,
    );
    const nextX = clamp(selectedElement.x, 0, 100 - nextWidth);
    const nextY = clamp(selectedElement.y, 0, 100 - nextHeight);
    const changed =
      nextLabel !== selectedElement.label ||
      nextWidth !== selectedElement.width ||
      nextHeight !== selectedElement.height ||
      nextX !== selectedElement.x ||
      nextY !== selectedElement.y;
    if (!changed) return {nextElements: elements, changed: false};
    return {
      changed: true,
      nextElements: elements.map((el) =>
        el.id === selectedElement.id
          ? {...el, label: nextLabel, width: nextWidth, height: nextHeight, x: nextX, y: nextY}
          : el,
      ),
    };
  }, [activeDraft, elements, selectedElement]);

  const flushDraft = useCallback(() => {
    const {nextElements, changed} = buildElementsWithDraft();
    setDraft(null);
    if (changed) commitElements(nextElements);
  }, [buildElementsWithDraft, commitElements]);

  const undo = useCallback(() => {
    setLiveElements(null);
    setHistoryIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const redo = useCallback(() => {
    setLiveElements(null);
    setHistoryIndex((idx) => Math.min(history.length - 1, idx + 1));
  }, [history.length]);

  const updateSelected = useCallback(
    (patch: Partial<MapElement>) => {
      if (!selectedId) return;
      const next = elements.map((el) => {
        if (el.id !== selectedId) return el;
        const merged = {...el, ...patch};
        merged.width = clamp(merged.width, 2, 100);
        merged.height = clamp(merged.height, 2, 100);
        merged.x = clamp(merged.x, 0, 100 - merged.width);
        merged.y = clamp(merged.y, 0, 100 - merged.height);
        return merged;
      });
      commitElements(next);
    },
    [selectedId, elements, commitElements],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    const remaining = elements.filter((el) => el.id !== selectedId);
    commitElements(remaining);
    setSelectedId(remaining[0]?.id ?? null);
  }, [selectedId, elements, commitElements]);

  const duplicateSelected = useCallback(() => {
    if (!selectedElement) return;
    const copy: MapElement = {
      ...selectedElement,
      id: nextElementId(selectedElement.kind),
      // Satu lokasi DB tidak boleh terikat dua kali pada satu peta
      location_id: null,
      label: selectedElement.location_id
        ? `${selectedElement.label} (salinan)`
        : selectedElement.label,
      x: clamp(selectedElement.x + 4, 0, 100 - selectedElement.width),
      y: clamp(selectedElement.y + 4, 0, 100 - selectedElement.height),
    };
    commitElements([...elements, copy]);
    setSelectedId(copy.id);
  }, [selectedElement, elements, commitElements]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (inInput || !selectedElement) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        const nextRot = ((selectedElement.rotation + 90) % 360) as 0 | 90 | 180 | 270;
        updateSelected({rotation: nextRot});
      } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        const step = event.altKey ? 0.5 : snapEnabled ? gridSize : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        updateSelected({
          x: selectedElement.x + dx,
          y: selectedElement.y + dy,
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedElement, undo, redo, deleteSelected, updateSelected, snapEnabled, gridSize]);

  function addPresetAt(preset: PalettePreset, pos?: {x: number; y: number}) {
    const x = clamp(
      snapValue(pos ? pos.x - preset.width / 2 : 12, gridSize, !snapEnabled),
      0,
      100 - preset.width,
    );
    const y = clamp(
      snapValue(pos ? pos.y - preset.height / 2 : 14, gridSize, !snapEnabled),
      0,
      100 - preset.height,
    );
    const created: MapElement = {
      id: nextElementId(preset.kind),
      kind: preset.kind,
      label: preset.defaultLabel,
      category: preset.category,
      shape: "rect",
      location_id: null,
      x,
      y,
      width: preset.width,
      height: preset.height,
      rotation: 0,
    };
    commitElements([...elements, created]);
    setSelectedId(created.id);
  }

  function addChildLocationElement(loc: Location, pos?: {x: number; y: number}) {
    if (boundLocationIds.has(loc.id)) {
      const existing = elements.find((el) => el.location_id === loc.id);
      if (existing) setSelectedId(existing.id);
      return;
    }
    const width = isSite ? 30 : 28;
    const height = isSite ? 34 : 30;
    const isServer = loc.name.toLocaleLowerCase("id").includes("server");
    const created: MapElement = {
      id: nextElementId(childKind),
      kind: childKind,
      label: loc.name,
      category: isServer ? "server" : "office",
      shape: "rect",
      location_id: loc.id,
      x: clamp(snapValue(pos ? pos.x - width / 2 : 10, gridSize, !snapEnabled), 0, 100 - width),
      y: clamp(snapValue(pos ? pos.y - height / 2 : 12, gridSize, !snapEnabled), 0, 100 - height),
      width,
      height,
      rotation: 0,
    };
    commitElements([...elements, created]);
    setSelectedId(created.id);
  }

  async function handleQuickCreateChild(event: FormEvent) {
    event.preventDefault();
    const trimmed = newChildName.trim();
    if (!trimmed) return;
    setError("");
    setCreatingChild(true);
    try {
      const createdLoc = await onCreateChildLocation(trimmed);
      setNewChildName("");
      addChildLocationElement(createdLoc);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gagal membuat lokasi baru");
    } finally {
      setCreatingChild(false);
    }
  }

  function startMoveElement(event: React.PointerEvent<SVGGElement>, element: MapElement) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;
    setSelectedId(element.id);

    const rect = stage.getBoundingClientRect();
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = element.x;
    const startY = element.y;
    const baseSnapshot = elements;
    let latest = baseSnapshot;

    const others = baseSnapshot.filter((item) => item.id !== element.id);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dxPct = ((moveEvent.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((moveEvent.clientY - startClientY) / rect.height) * 100;
      const free = moveEvent.altKey || !snapEnabled;
      let nextX = clamp(snapValue(startX + dxPct, gridSize, free), 0, 100 - element.width);
      let nextY = clamp(snapValue(startY + dyPct, gridSize, free), 0, 100 - element.height);

      // Smart edge & center alignment guides
      let guideX: number | null = null;
      let guideY: number | null = null;
      if (!moveEvent.altKey) {
        const myCenterX = nextX + element.width / 2;
        const myCenterY = nextY + element.height / 2;
        for (const other of others) {
          const otherCenterX = other.x + other.width / 2;
          const otherCenterY = other.y + other.height / 2;
          if (Math.abs(nextX - other.x) < 0.9) {
            nextX = other.x;
            guideX = other.x;
          } else if (Math.abs(myCenterX - otherCenterX) < 0.9) {
            nextX = clamp(otherCenterX - element.width / 2, 0, 100 - element.width);
            guideX = otherCenterX;
          }
          if (Math.abs(nextY - other.y) < 0.9) {
            nextY = other.y;
            guideY = other.y;
          } else if (Math.abs(myCenterY - otherCenterY) < 0.9) {
            nextY = clamp(otherCenterY - element.height / 2, 0, 100 - element.height);
            guideY = otherCenterY;
          }
        }
      }
      setAlignGuides({x: guideX, y: guideY});

      latest = baseSnapshot.map((item) =>
        item.id === element.id ? {...item, x: nextX, y: nextY} : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setAlignGuides({x: null, y: null});
      const moved = latest.find((item) => item.id === element.id);
      if (moved && (moved.x !== startX || moved.y !== startY)) {
        commitElements(latest);
      } else {
        setLiveElements(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function startResizeElement(event: React.PointerEvent<HTMLButtonElement>, handle: ResizeHandle) {
    if (!selectedElement || event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const orig = {...selectedElement};
    const baseSnapshot = elements;
    let latest = baseSnapshot;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startClientX) / rect.width) * 100;
      const dy = ((moveEvent.clientY - startClientY) / rect.height) * 100;
      const free = moveEvent.altKey || !snapEnabled;
      const minSize = 3;

      let nextX = orig.x;
      let nextY = orig.y;
      let nextW = orig.width;
      let nextH = orig.height;

      if (handle.includes("e")) {
        nextW = clamp(snapValue(orig.width + dx, gridSize, free), minSize, 100 - orig.x);
      }
      if (handle.includes("s")) {
        nextH = clamp(snapValue(orig.height + dy, gridSize, free), minSize, 100 - orig.y);
      }
      if (handle.includes("w")) {
        const right = orig.x + orig.width;
        const proposedX = clamp(snapValue(orig.x + dx, gridSize, free), 0, right - minSize);
        nextX = proposedX;
        nextW = Number((right - proposedX).toFixed(1));
      }
      if (handle.includes("n")) {
        const bottom = orig.y + orig.height;
        const proposedY = clamp(snapValue(orig.y + dy, gridSize, free), 0, bottom - minSize);
        nextY = proposedY;
        nextH = Number((bottom - proposedY).toFixed(1));
      }

      latest = baseSnapshot.map((item) =>
        item.id === orig.id
          ? {...item, x: nextX, y: nextY, width: nextW, height: nextH}
          : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      const changed = latest.find((item) => item.id === orig.id);
      if (
        changed &&
        (changed.x !== orig.x ||
          changed.y !== orig.y ||
          changed.width !== orig.width ||
          changed.height !== orig.height)
      ) {
        commitElements(latest);
      } else {
        setLiveElements(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  async function handleBindNewLocation() {
    if (!selectedElement) return;
    const rawName = (activeDraft?.label ?? selectedElement.label).trim();
    if (!rawName) {
      setError(`Isi nama ${isSite ? "gedung" : "ruangan"} terlebih dahulu sebelum mendaftarkan.`);
      return;
    }
    setError("");
    setBindingNew(true);
    try {
      const createdLoc = await onCreateChildLocation(rawName);
      const {nextElements} = buildElementsWithDraft();
      const updated = nextElements.map((el) =>
        el.id === selectedElement.id
          ? {...el, location_id: createdLoc.id, label: createdLoc.name}
          : el,
      );
      commitElements(updated);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gagal mendaftarkan lokasi baru");
    } finally {
      setBindingNew(false);
    }
  }

  async function handleSave() {
    setError("");
    setSaving(true);
    try {
      const {nextElements, changed} = buildElementsWithDraft();
      const finalElements = changed ? nextElements : elements;
      if (changed) commitElements(finalElements);
      const renamedLocations: Array<{id: number; name: string}> = [];
      for (const el of finalElements) {
        if (el.location_id != null && el.label.trim()) {
          const original = childLocations.find((loc) => loc.id === el.location_id);
          if (original && original.name !== el.label.trim()) {
            renamedLocations.push({id: original.id, name: el.label.trim()});
          }
        }
      }
      await onSave(finalElements, gridSize, renamedLocations);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Desain peta gagal disimpan");
    } finally {
      setSaving(false);
    }
  }

  const handlePositions: Array<{handle: ResizeHandle; className: string}> = [
    {handle: "nw", className: "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize"},
    {handle: "n", className: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize"},
    {handle: "ne", className: "left-full top-0 -translate-x-1/2 -translate-y-1/2 cursor-nesw-resize"},
    {handle: "e", className: "left-full top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize"},
    {handle: "se", className: "left-full top-full -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize"},
    {handle: "s", className: "left-1/2 top-full -translate-x-1/2 -translate-y-1/2 cursor-ns-resize"},
    {handle: "sw", className: "left-0 top-full -translate-x-1/2 -translate-y-1/2 cursor-nesw-resize"},
    {handle: "w", className: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize"},
  ];

  return (
    <div className="grid gap-3">
      <div className="bg-white border border-line rounded-[8px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11.5px] font-bold">
            Mode Desain Peta
          </span>
          <strong className="text-[14px] text-ink-900">{targetLocation.name}</strong>
          <span className="text-[11.5px] text-ink-500">
            ({elements.length} elemen{dirty ? " · belum disimpan" : ""})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-700 bg-[#f4f7fa] border border-line rounded-[5px] px-2 h-8">
            <input
              type="checkbox"
              className="accent-blue-700"
              checked={snapEnabled}
              onChange={(event) => setSnapEnabled(event.target.checked)}
            />
            Snap grid
            <select
              aria-label="Ukuran grid snap"
              value={gridSize}
              onChange={(event) => setGridSize(Number(event.target.value))}
              className="bg-transparent border-0 text-[12px] font-bold text-navy-900 cursor-pointer"
            >
              <option value={1}>1%</option>
              <option value={2}>2%</option>
              <option value={4}>4%</option>
            </select>
          </label>

          <button
            type="button"
            className={buttonClasses({size: "sm"}, "h-8 min-h-8 text-[12px]")}
            onClick={undo}
            disabled={historyIndex === 0}
            title="Undo (Ctrl+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            className={buttonClasses({size: "sm"}, "h-8 min-h-8 text-[12px]")}
            onClick={redo}
            disabled={historyIndex >= history.length - 1}
            title="Redo (Ctrl+Y)"
          >
            Redo
          </button>
          <button
            type="button"
            className={buttonClasses({size: "sm"}, "h-8 min-h-8 text-[12px]")}
            onClick={() => {
              if (dirty && !window.confirm("Batalkan perubahan desain peta yang belum disimpan?")) {
                return;
              }
              onCancel();
            }}
            disabled={saving}
          >
            Batal
          </button>
          <button
            type="button"
            className={buttonClasses({variant: "primary", size: "sm"}, "h-8 min-h-8 text-[12px]")}
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving ? "Menyimpan…" : "Simpan Peta"}
          </button>
        </div>
      </div>

      {error && (
        <div className={formErrorClasses} role="alert">
          {error}
        </div>
      )}

      <div className="grid grid-cols-[240px_minmax(0,1fr)_270px] max-[1180px]:grid-cols-1 gap-3 items-start">
        <aside className="bg-white border border-line rounded-[8px] p-3 grid gap-3 shadow-card">
          <div>
            <h3 className="m-0 text-[13px] font-bold text-ink-900">Komponen Peta</h3>
            <p className="mt-0.5 mb-0 text-[11px] text-ink-500">
              Seret ke kanvas atau klik untuk menambahkan bentuk.
            </p>
          </div>

          <div className="grid gap-1.5">
            {palette.map((preset) => (
              <button
                key={preset.kind}
                type="button"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/map-preset", JSON.stringify(preset));
                }}
                onClick={() => addPresetAt(preset)}
                className="w-full p-2 rounded-[6px] border border-line bg-[#f9fbfc] hover:bg-blue-50 hover:border-blue-300 text-left cursor-grab active:cursor-grabbing transition-colors"
              >
                <strong className="block text-[12px] font-bold text-ink-900">
                  + {preset.label}
                </strong>
                <small className="block text-[10.5px] text-ink-500">{preset.description}</small>
              </button>
            ))}
          </div>

          <div className="pt-2.5 border-t border-line grid gap-2">
            <h4 className="m-0 text-[12px] font-bold text-ink-900">
              {isSite ? "Gedung terdaftar" : "Ruangan di lantai ini"}
            </h4>
            {unplacedChildren.length > 0 ? (
              <div className="grid gap-1">
                {unplacedChildren.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/map-location-id", String(loc.id));
                    }}
                    onClick={() => addChildLocationElement(loc)}
                    className="w-full px-2.5 py-1.5 rounded-[5px] border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-left text-[11.5px] font-bold text-navy-900 cursor-pointer"
                  >
                    + Taruh {loc.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="m-0 text-[11px] text-ink-500">
                Semua {isSite ? "gedung" : "ruangan"} sudah ditempatkan di peta.
              </p>
            )}

            <form onSubmit={(e) => void handleQuickCreateChild(e)} className="grid gap-1.5 pt-1">
              <label htmlFor="quick-child-name" className="text-[11px] font-semibold text-ink-600">
                Buat {isSite ? "gedung" : "ruangan"} baru langsung:
              </label>
              <div className="flex gap-1.5">
                <input
                  id="quick-child-name"
                  className={cn(inputClasses, "h-8 text-[12px] px-2")}
                  value={newChildName}
                  onChange={(event) => setNewChildName(event.target.value)}
                  placeholder={isSite ? "Mis. Gedung B" : "Mis. Ruang NOC"}
                />
                <button
                  type="submit"
                  className={buttonClasses({size: "sm"}, "h-8 min-h-8 px-2.5 text-[11.5px] shrink-0")}
                  disabled={creatingChild || !newChildName.trim()}
                >
                  {creatingChild ? "…" : "Buat"}
                </button>
              </div>
            </form>
          </div>
        </aside>

        <section className="bg-white border border-line rounded-[8px] p-2.5 shadow-card min-w-0">
          <div
            ref={stageRef}
            onClick={() => setSelectedId(null)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              const pos = {
                x: ((event.clientX - rect.left) / rect.width) * 100,
                y: ((event.clientY - rect.top) / rect.height) * 100,
              };
              const presetRaw = event.dataTransfer.getData("text/map-preset");
              if (presetRaw) {
                try {
                  addPresetAt(JSON.parse(presetRaw) as PalettePreset, pos);
                } catch {
                  // abaikan payload tidak valid
                }
                return;
              }
              const locIdRaw = event.dataTransfer.getData("text/map-location-id");
              if (locIdRaw) {
                const loc = childLocations.find((item) => item.id === Number(locIdRaw));
                if (loc) addChildLocationElement(loc, pos);
              }
            }}
            className="relative w-full aspect-[16/10] border border-line-strong rounded-[6px] overflow-hidden bg-[#f4f7f9] select-none"
          >
            <MapElementsSvg
              elements={elements}
              interactive
              selectedElementId={selectedId}
              showGrid
              gridSize={gridSize}
              onElementPointerDown={startMoveElement}
              onElementClick={(el) => setSelectedId(el.id)}
            />

            {alignGuides.x != null && (
              <div
                className="absolute inset-y-0 w-px border-l border-dashed border-blue-600 pointer-events-none z-[4]"
                style={{left: `${alignGuides.x}%`}}
              />
            )}
            {alignGuides.y != null && (
              <div
                className="absolute inset-x-0 h-px border-t border-dashed border-blue-600 pointer-events-none z-[4]"
                style={{top: `${alignGuides.y}%`}}
              />
            )}

            {selectedElement && (
              <div
                className="absolute border-2 border-blue-700 pointer-events-none z-[5]"
                style={{
                  left: `${selectedElement.x}%`,
                  top: `${selectedElement.y}%`,
                  width: `${selectedElement.width}%`,
                  height: `${selectedElement.height}%`,
                }}
              >
                {handlePositions.map(({handle, className}) => (
                  <button
                    key={handle}
                    type="button"
                    aria-label={`Ubah ukuran ${handle}`}
                    onPointerDown={(event) => startResizeElement(event, handle)}
                    className={cn(
                      "pointer-events-auto absolute size-3 bg-white border-2 border-blue-700 rounded-[2px] shadow-xs p-0",
                      className,
                    )}
                  />
                ))}
              </div>
            )}
          </div>
          <p className="mt-2 mb-0 text-[11px] text-ink-500">
            Tip: Seret titik biru di sudut bentuk untuk ubah ukuran · Tahan <strong>Alt</strong> untuk geser bebas tanpa grid · Tekan <strong>R</strong> untuk putar · <strong>Delete</strong> untuk hapus.
          </p>
        </section>

        <aside className="bg-white border border-line rounded-[8px] p-3 grid gap-3 shadow-card">
          <h3 className="m-0 text-[13px] font-bold text-ink-900">Properti Elemen</h3>
          {!selectedElement ? (
            <p className="m-0 text-[12px] text-ink-500 leading-relaxed">
              Klik salah satu elemen di kanvas untuk mengubah nama, bentuk (persegi / L-shape), warna zona, rotasi, atau mengikatnya ke ruangan/gedung.
            </p>
          ) : (
            <div className="grid gap-3">
              <div className={fieldClasses}>
                <label htmlFor="prop-label" className={fieldLabelClasses}>
                  Nama / Label
                </label>
                <input
                  id="prop-label"
                  className={cn(inputClasses, "h-9 text-[13px]")}
                  value={activeDraft?.label ?? selectedElement.label}
                  onChange={(event) =>
                    setDraft({
                      elementId: selectedElement.id,
                      revision: historyIndex,
                      ...activeDraft,
                      label: event.target.value,
                    })
                  }
                  onBlur={flushDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      flushDraft();
                    }
                  }}
                />
              </div>

              {(selectedElement.kind === "room" || selectedElement.kind === "building") && (
                <>
                  <div className={fieldClasses}>
                    <label htmlFor="prop-location" className={fieldLabelClasses}>
                      Terikat ke {isSite ? "Gedung" : "Ruangan"}
                    </label>
                    <select
                      id="prop-location"
                      className={cn(inputClasses, "h-9 text-[13px]")}
                      value={selectedElement.location_id ?? ""}
                      onChange={(event) => {
                        const nextId = event.target.value ? Number(event.target.value) : null;
                        const match = childLocations.find((item) => item.id === nextId);
                        updateSelected({
                          location_id: nextId,
                          label: match ? match.name : (activeDraft?.label ?? selectedElement.label),
                        });
                      }}
                    >
                      <option value="">Hanya visual (tidak terikat)</option>
                      {childLocations.map((loc) => {
                        const usedElsewhere =
                          boundLocationIds.has(loc.id) && selectedElement.location_id !== loc.id;
                        return (
                          <option key={loc.id} value={loc.id} disabled={usedElsewhere}>
                            {loc.name}
                            {usedElsewhere ? " (sudah dipakai)" : ""}
                          </option>
                        );
                      })}
                    </select>
                    {selectedElement.location_id == null && (
                      <button
                        type="button"
                        className={buttonClasses({size: "sm"}, "mt-1 justify-center text-[12px]")}
                        onClick={() => void handleBindNewLocation()}
                        disabled={bindingNew}
                      >
                        {bindingNew
                          ? "Mendaftarkan…"
                          : `Daftarkan sebagai ${isSite ? "gedung" : "ruangan"} baru`}
                      </button>
                    )}
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="prop-shape" className={fieldLabelClasses}>
                      Bentuk
                    </label>
                    <select
                      id="prop-shape"
                      className={cn(inputClasses, "h-9 text-[13px]")}
                      value={selectedElement.shape}
                      onChange={(event) =>
                        updateSelected({shape: event.target.value as MapShapeVariant})
                      }
                    >
                      {SHAPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="prop-category" className={fieldLabelClasses}>
                      Kategori warna
                    </label>
                    <select
                      id="prop-category"
                      className={cn(inputClasses, "h-9 text-[13px]")}
                      value={selectedElement.category}
                      onChange={(event) => updateSelected({category: event.target.value})}
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {(selectedElement.kind === "stairs" ||
                selectedElement.kind === "door" ||
                selectedElement.kind === "gate") && (
                <div className={fieldClasses}>
                  <span className={fieldLabelClasses}>Rotasi ({selectedElement.rotation}°)</span>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={() =>
                      updateSelected({
                        rotation: ((selectedElement.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                      })
                    }
                  >
                    Putar 90°
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div className={fieldClasses}>
                  <label htmlFor="prop-w" className="text-[11px] font-bold text-ink-600">
                    Lebar (%)
                  </label>
                  <input
                    id="prop-w"
                    type="number"
                    min={2}
                    max={100}
                    step={1}
                    className={cn(inputClasses, "h-8 text-[12px] px-2")}
                    value={activeDraft?.width ?? String(Math.round(selectedElement.width))}
                    onChange={(event) =>
                      setDraft({
                        elementId: selectedElement.id,
                        revision: historyIndex,
                        ...activeDraft,
                        width: event.target.value,
                      })
                    }
                    onBlur={flushDraft}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        flushDraft();
                      }
                    }}
                  />
                </div>
                <div className={fieldClasses}>
                  <label htmlFor="prop-h" className="text-[11px] font-bold text-ink-600">
                    Tinggi (%)
                  </label>
                  <input
                    id="prop-h"
                    type="number"
                    min={2}
                    max={100}
                    step={1}
                    className={cn(inputClasses, "h-8 text-[12px] px-2")}
                    value={activeDraft?.height ?? String(Math.round(selectedElement.height))}
                    onChange={(event) =>
                      setDraft({
                        elementId: selectedElement.id,
                        revision: historyIndex,
                        ...activeDraft,
                        height: event.target.value,
                      })
                    }
                    onBlur={flushDraft}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        flushDraft();
                      }
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  className={buttonClasses({size: "sm"}, "text-[12px]")}
                  onClick={duplicateSelected}
                >
                  Duplikasi
                </button>
                <button
                  type="button"
                  className={buttonClasses({variant: "danger", size: "sm"}, "text-[12px]")}
                  onClick={deleteSelected}
                >
                  <Icon name="trash" className="size-3.5" />
                  Hapus
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
