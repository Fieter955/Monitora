"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Icon} from "@/components/icons";
import {
  DEVICE_KIND_SHORT_TITLE,
  DeviceGlyph,
} from "@/components/peta/floorplan-canvas";
import {MapElementsSvg} from "@/components/peta/map-elements-svg";
import {
  MergeRoomModal,
  SplitRoomModal,
  TemplateCopyModal,
} from "@/components/peta/map-studio-modals";
import {
  StudioLeftPanel,
  StudioRightPanel,
  type StudioPalettePreset,
} from "@/components/peta/map-studio-panels";
import {buttonClasses, formErrorClasses, inputClasses} from "@/components/ui";
import {cn} from "@/lib/cn";
import {
  computeMergedRoomElement,
  computeSplitRoomElements,
  findFreeSpotOnCanvas,
  markerLabel,
  pointInMapElement,
  type FloorMarker,
  type IntraFloorEdge,
  type SiteBackboneEdge,
} from "@/lib/location-map";
import type {
  Device,
  Location,
  LocationSubtype,
  MapElement,
  MapElementKind,
  MapElementPreset,
  MapLayout,
  MapShapeVariant,
} from "@/lib/types";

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

function minSizeForKind(kind: MapElementKind): {w: number; h: number} {
  if (kind === "partition" || kind === "wall") return {w: 0.8, h: 0.8};
  return {w: 2.5, h: 2.5};
}

function rotateElement90(el: MapElement): MapElement {
  const nextRot = ((Math.round(el.rotation) + 90) % 360 + 360) % 360;
  return {...el, rotation: nextRot};
}

function boxesIntersect(
  a: {x: number; y: number; width: number; height: number},
  b: {x: number; y: number; width: number; height: number},
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function nextAutoChildName(prefix: string, existingNames: string[]): string {
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  let idx = 1;
  while (used.has(`${prefix} ${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${prefix} ${idx}`;
}

function loadCustomPresets(storageKey: string): StudioPalettePreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Studio Desain Peta:
 * mendukung multi-select (block elemen drag / Shift+Klik / Ctrl+A),
 * geser & salin bersamaan (Ctrl+C / Shift+C / Ctrl+V / Ctrl+Z / Ctrl+Y),
 * rotasi untuk semua komponen, elemen kustom baru, serta sidebar kiri/kanan lipat.
 */
export function MapBuilder({
  targetLocation,
  locations,
  layouts,
  devices,
  markers,
  intraEdges = [],
  siteBackboneEdges = [],
  initialElements,
  initialGridSize = 2,
  showLanConnections = false,
  onToggleLanConnections,
  onDirtyChange,
  presets = [],
  onCreatePreset,
  onDeletePreset,
  onCancel,
  onSwitchLocation,
  onCreateChildLocation,
  onCreateFloorForBuilding,
  onDeleteChildLocation,
  onSplitRoom,
  onMergeRooms,
  onSave,
}: {
  targetLocation: Location;
  locations: Location[];
  layouts: MapLayout[];
  devices: Device[];
  markers: FloorMarker[];
  intraEdges?: IntraFloorEdge[];
  siteBackboneEdges?: SiteBackboneEdge[];
  initialElements: MapElement[];
  initialGridSize?: number;
  showLanConnections?: boolean;
  onToggleLanConnections?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  presets?: MapElementPreset[];
  onCreatePreset?: (payload: {
    scope: "site" | "floor";
    label: string;
    color: string;
    width: number;
    height: number;
    image_data_url: string | null;
  }) => Promise<MapElementPreset>;
  onDeletePreset?: (presetId: number) => Promise<void>;
  onCancel: () => void;
  onSwitchLocation: (locationId: number) => void;
  onCreateChildLocation: (
    name: string,
    subtype?: LocationSubtype,
    parentBuildingId?: number,
  ) => Promise<Location>;
  onCreateFloorForBuilding: (buildingId: number, floorName: string) => Promise<void>;
  onDeleteChildLocation: (location: Location) => Promise<void>;
  onSplitRoom: (params: {
    roomId: number;
    originalName: string;
    newRoomName: string;
    moveDeviceIds: number[];
    buildNextElements: (newRoomId: number) => MapElement[];
    gridSize: number;
  }) => Promise<void>;
  onMergeRooms: (params: {
    targetRoomId: number;
    sourceRoomId: number;
    mergedName: string;
    nextElements: MapElement[];
    gridSize: number;
  }) => Promise<void>;
  onSave: (
    elements: MapElement[],
    gridSize: number,
    renamedLocations: Array<{id: number; name: string}>,
  ) => Promise<void>;
}) {
  const isSite = targetLocation.kind === "site";
  const childKind = isSite ? "building" : "room";
  const customStorageKey = `monitora:map-custom-presets:${isSite ? "site" : "floor"}`;

  const [history, setHistory] = useState<MapElement[][]>([initialElements]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const first =
      initialElements.find((el) => el.kind === "room" || el.kind === "building")?.id ??
      initialElements[0]?.id;
    return first ? [first] : [];
  });
  const [clipboard, setClipboard] = useState<MapElement[]>([]);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  const scopeKey = isSite ? "site" : "floor";
  const presetsById = useMemo(() => new Map(presets.map((p) => [p.id, p])), [presets]);
  const customPresets = useMemo<StudioPalettePreset[]>(
    () =>
      presets
        .filter((p) => p.scope === scopeKey)
        .map((p) => ({
          kind: "custom",
          label: p.label,
          defaultLabel: p.label,
          width: p.width,
          height: p.height,
          category: p.color,
          group: "custom",
          presetId: p.id,
          imageDataUrl:
            p.image_mime && p.image_data
              ? `data:${p.image_mime};base64,${p.image_data}`
              : null,
        })),
    [presets, scopeKey],
  );
  const [creatingCustomPreset, setCreatingCustomPreset] = useState(false);
  const [customPresetError, setCustomPresetError] = useState("");
  const migratedStorageRef = useRef(false);

  useEffect(() => {
    if (migratedStorageRef.current || !onCreatePreset) return;
    migratedStorageRef.current = true;
    const legacy = loadCustomPresets(customStorageKey);
    if (legacy.length === 0) return;
    void (async () => {
      for (const item of legacy) {
        try {
          await onCreatePreset({
            scope: scopeKey,
            label: item.label,
            color: item.category || "blue",
            width: item.width || (isSite ? 18 : 16),
            height: item.height || (isSite ? 14 : 12),
            image_data_url: null,
          });
        } catch {
          // abaikan jika sudah ada di server
        }
      }
      try {
        window.localStorage.removeItem(customStorageKey);
      } catch {
        // abaikan
      }
    })();
  }, [customStorageKey, isSite, onCreatePreset, scopeKey]);
  const [gridSize, setGridSize] = useState<number>(initialGridSize);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showDeviceOverlay, setShowDeviceOverlay] = useState(!isSite);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({x: 0, y: 0});
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [bindingNew, setBindingNew] = useState(false);
  const [error, setError] = useState("");
  const [creatingChild, setCreatingChild] = useState(false);
  const [copyToast, setCopyToast] = useState("");

  const [alignGuides, setAlignGuides] = useState<{x: number | null; y: number | null}>({
    x: null,
    y: null,
  });
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineEditText, setInlineEditText] = useState("");

  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);

  const [draft, setDraft] = useState<{
    elementId: string;
    revision: number;
    label?: string;
    width?: string;
    height?: string;
  } | null>(null);

  const [liveElements, setLiveElements] = useState<MapElement[] | null>(null);
  const [rotatingAngle, setRotatingAngle] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const elements = liveElements ?? history[historyIndex];
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedElements = useMemo(
    () => elements.filter((el) => selectedIdSet.has(el.id)),
    [elements, selectedIdSet],
  );
  const selectedElement = selectedElements.length === 1 ? selectedElements[0] : null;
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

  useEffect(() => {
    if (!copyToast) return;
    const t = window.setTimeout(() => setCopyToast(""), 1800);
    return () => window.clearTimeout(t);
  }, [copyToast]);

  const designableLocations = useMemo(() => {
    return locations
      .filter((loc) => loc.kind === "site" || loc.kind === "floor")
      .map((loc) => {
        const parent =
          loc.parent_id != null ? locations.find((p) => p.id === loc.parent_id) : undefined;
        return {
          id: loc.id,
          label:
            loc.kind === "site"
              ? "Peta Kompleks (Gedung)"
              : parent
                ? `${parent.name} · ${loc.name}`
                : loc.name,
        };
      });
  }, [locations]);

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

  const otherBoundRooms = useMemo(
    () =>
      elements.filter(
        (el) =>
          el.kind === "room" &&
          el.location_id != null &&
          selectedElement != null &&
          el.id !== selectedElement.id,
      ),
    [elements, selectedElement],
  );

  // Hitung bounding box grup saat >= 1 elemen terpilih
  const selectionBounds = useMemo(() => {
    if (selectedElements.length === 0) return null;
    let minX = 100;
    let minY = 100;
    let maxX = 0;
    let maxY = 0;
    for (const el of selectedElements) {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + el.width);
      maxY = Math.max(maxY, el.y + el.height);
    }
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [selectedElements]);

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
    const minDim = minSizeForKind(selectedElement.kind);
    const nextWidth = clamp(
      Number.isFinite(parsedW) && parsedW >= minDim.w ? parsedW : selectedElement.width,
      minDim.w,
      100,
    );
    const nextHeight = clamp(
      Number.isFinite(parsedH) && parsedH >= minDim.h ? parsedH : selectedElement.height,
      minDim.h,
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
      if (!selectedElement) return;
      const next = elements.map((el) => {
        if (el.id !== selectedElement.id) return el;
        const merged = {...el, ...patch};
        const minDim = minSizeForKind(merged.kind);
        merged.width = clamp(merged.width, minDim.w, 100);
        merged.height = clamp(merged.height, minDim.h, 100);
        merged.x = clamp(merged.x, 0, 100 - merged.width);
        merged.y = clamp(merged.y, 0, 100 - merged.height);
        return merged;
      });
      commitElements(next);
    },
    [selectedElement, elements, commitElements],
  );

  const rotateSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const next = elements.map((el) => (selectedIdSet.has(el.id) ? rotateElement90(el) : el));
    commitElements(next);
  }, [selectedIds.length, elements, selectedIdSet, commitElements]);

  const deleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const remaining = elements.filter((el) => !selectedIdSet.has(el.id));
    commitElements(remaining);
    setSelectedIds(remaining[0] ? [remaining[0].id] : []);
  }, [selectedIds.length, elements, selectedIdSet, commitElements]);

  const copySelected = useCallback(() => {
    if (selectedElements.length === 0) return;
    setClipboard(selectedElements.map((el) => ({...el})));
    setCopyToast(`${selectedElements.length} elemen disalin`);
  }, [selectedElements]);

  const pasteClipboard = useCallback(() => {
    if (clipboard.length === 0) return;
    const maxOffsetX = Math.min(4, ...clipboard.map((el) => 100 - (el.x + el.width)));
    const maxOffsetY = Math.min(4, ...clipboard.map((el) => 100 - (el.y + el.height)));
    const dx = maxOffsetX >= 1 ? maxOffsetX : -Math.min(4, ...clipboard.map((el) => el.x));
    const dy = maxOffsetY >= 1 ? maxOffsetY : -Math.min(4, ...clipboard.map((el) => el.y));
    const clones = clipboard.map((el) => ({
      ...el,
      id: nextElementId(el.kind),
      location_id: null,
      label: el.location_id ? `${el.label} (salinan)` : el.label,
      x: Number(clamp(el.x + dx, 0, 100 - el.width).toFixed(1)),
      y: Number(clamp(el.y + dy, 0, 100 - el.height).toFixed(1)),
    }));
    commitElements([...elements, ...clones]);
    setClipboard(clones);
    setSelectedIds(clones.map((item) => item.id));
  }, [clipboard, elements, commitElements]);

  const duplicateSelected = useCallback(() => {
    if (selectedElements.length === 0) return;
    const clones = selectedElements.map((el) => ({
      ...el,
      id: nextElementId(el.kind),
      location_id: null,
      label: el.location_id ? `${el.label} (salinan)` : el.label,
      x: Number(clamp(el.x + 4, 0, 100 - el.width).toFixed(1)),
      y: Number(clamp(el.y + 4, 0, 100 - el.height).toFixed(1)),
    }));
    commitElements([...elements, ...clones]);
    setSelectedIds(clones.map((item) => item.id));
  }, [selectedElements, elements, commitElements]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT";

      if (event.code === "Space" && !inInput) {
        event.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (inInput) return;

      const mod = event.ctrlKey || event.metaKey;
      const lowerKey = event.key.toLowerCase();

      if (mod && lowerKey === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && lowerKey === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (mod && lowerKey === "a") {
        event.preventDefault();
        setSelectedIds(elements.map((el) => el.id));
        return;
      }
      if ((mod && lowerKey === "c") || (event.shiftKey && !mod && lowerKey === "c")) {
        if (selectedElements.length > 0) {
          event.preventDefault();
          copySelected();
        }
        return;
      }
      if (mod && lowerKey === "v") {
        if (clipboard.length > 0) {
          event.preventDefault();
          pasteClipboard();
        }
        return;
      }

      if (selectedIds.length === 0) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
      } else if (lowerKey === "r") {
        event.preventDefault();
        rotateSelected();
      } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        const step = event.altKey ? 0.5 : snapEnabled ? gridSize : 1;
        const reqDx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const reqDy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;

        const minDx = Math.max(...selectedElements.map((el) => -el.x));
        const maxDx = Math.min(...selectedElements.map((el) => 100 - el.width - el.x));
        const minDy = Math.max(...selectedElements.map((el) => -el.y));
        const maxDy = Math.min(...selectedElements.map((el) => 100 - el.height - el.y));
        const dx = clamp(reqDx, minDx, maxDx);
        const dy = clamp(reqDy, minDy, maxDy);

        const next = elements.map((el) =>
          selectedIdSet.has(el.id)
            ? {
                ...el,
                x: Number((el.x + dx).toFixed(1)),
                y: Number((el.y + dy).toFixed(1)),
              }
            : el,
        );
        commitElements(next);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    elements,
    selectedIds.length,
    selectedElements,
    selectedIdSet,
    clipboard.length,
    undo,
    redo,
    copySelected,
    pasteClipboard,
    deleteSelected,
    rotateSelected,
    commitElements,
    snapEnabled,
    gridSize,
  ]);

  function addPresetAt(preset: StudioPalettePreset, pos?: {x: number; y: number}) {
    const spot = pos
      ? {
          x: clamp(snapValue(pos.x - preset.width / 2, gridSize, !snapEnabled), 0, 100 - preset.width),
          y: clamp(snapValue(pos.y - preset.height / 2, gridSize, !snapEnabled), 0, 100 - preset.height),
        }
      : findFreeSpotOnCanvas(preset.width, preset.height, elements, snapEnabled ? gridSize : 1);

    const created: MapElement = {
      id: nextElementId(preset.kind),
      kind: preset.kind,
      label: preset.defaultLabel,
      category: preset.category,
      shape: "rect",
      location_id: null,
      preset_id: preset.presetId ?? null,
      x: spot.x,
      y: spot.y,
      width: preset.width,
      height: preset.height,
      rotation: 0,
    };
    commitElements([...elements, created]);
    setSelectedIds([created.id]);
  }

  function addChildLocationElement(
    loc: Location,
    pos?: {x: number; y: number},
    overrideKind?: MapElementKind,
  ) {
    if (boundLocationIds.has(loc.id)) {
      const existing = elements.find((el) => el.location_id === loc.id);
      if (existing) setSelectedIds([existing.id]);
      return;
    }
    const kind: MapElementKind =
      overrideKind ??
      (loc.subtype === "mess"
        ? "mess"
        : loc.subtype === "guard_post"
          ? "guard_post"
          : loc.subtype === "rooftop"
            ? "rooftop"
            : childKind);
    const width =
      kind === "guard_post"
        ? 12
        : kind === "mess"
          ? 18
          : kind === "rooftop"
            ? 20
            : isSite
              ? 28
              : 26;
    const height =
      kind === "guard_post"
        ? 10
        : kind === "mess"
          ? 14
          : kind === "rooftop"
            ? 16
            : isSite
              ? 32
              : 28;
    const spot = pos
      ? {
          x: clamp(snapValue(pos.x - width / 2, gridSize, !snapEnabled), 0, 100 - width),
          y: clamp(snapValue(pos.y - height / 2, gridSize, !snapEnabled), 0, 100 - height),
        }
      : findFreeSpotOnCanvas(width, height, elements, snapEnabled ? gridSize : 1);
    const isServer = loc.name.toLocaleLowerCase("id").includes("server");
    const created: MapElement = {
      id: nextElementId(kind),
      kind,
      label: loc.name,
      category: isServer ? "server" : "office",
      shape: "rect",
      location_id: loc.id,
      x: spot.x,
      y: spot.y,
      width,
      height,
      rotation: 0,
    };
    commitElements([...elements, created]);
    setSelectedIds([created.id]);
  }

  async function createAndPlaceLocation(
    pos?: {x: number; y: number},
    subtype: LocationSubtype = "",
  ) {
    setError("");
    if (subtype === "rooftop") {
      const buildingEls = elements.filter(
        (el) => el.kind === "building" && el.location_id != null,
      );
      const targetBuildingEl = pos
        ? buildingEls.find((el) => pointInMapElement(pos.x, pos.y, el))
        : buildingEls[0];
      if (!targetBuildingEl || targetBuildingEl.location_id == null) {
        setError("Letakkan Dak Beton di atas gedung.");
        return;
      }
      setCreatingChild(true);
      try {
        const existingRooftops = locations.filter(
          (l) => l.parent_id === targetBuildingEl.location_id && l.subtype === "rooftop",
        );
        const nextName =
          existingRooftops.length === 0
            ? "Dak Atap"
            : nextAutoChildName("Dak Atap", existingRooftops.map((l) => l.name));
        const createdLoc = await onCreateChildLocation(
          nextName,
          "rooftop",
          targetBuildingEl.location_id,
        );
        const dropPos = pos ?? {
          x: targetBuildingEl.x + targetBuildingEl.width / 2,
          y: targetBuildingEl.y + targetBuildingEl.height / 2,
        };
        addChildLocationElement(createdLoc, dropPos, "rooftop");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Gagal membuat dak beton");
      } finally {
        setCreatingChild(false);
      }
      return;
    }

    setCreatingChild(true);
    try {
      const prefix =
        subtype === "mess"
          ? "Mess"
          : subtype === "guard_post"
            ? "Pos Satpam"
            : isSite
              ? "Gedung"
              : "Ruangan";
      const existingNames = [
        ...childLocations.map((l) => l.name),
        ...elements.filter((el) => el.kind === childKind).map((el) => el.label),
      ];
      const nextName = nextAutoChildName(prefix, existingNames);
      const createdLoc = await onCreateChildLocation(nextName, subtype);
      addChildLocationElement(createdLoc, pos);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gagal membuat lokasi baru");
    } finally {
      setCreatingChild(false);
    }
  }

  async function handleCreateCustomPreset({
    name,
    color,
    imageDataUrl,
  }: {
    name: string;
    color: string;
    imageDataUrl: string | null;
  }): Promise<boolean> {
    if (!onCreatePreset) return false;
    setCustomPresetError("");
    setCreatingCustomPreset(true);
    try {
      await onCreatePreset({
        scope: scopeKey,
        label: name,
        color,
        width: isSite ? 18 : 16,
        height: isSite ? 14 : 12,
        image_data_url: imageDataUrl,
      });
      return true;
    } catch (reason) {
      setCustomPresetError(
        reason instanceof Error ? reason.message : "Gagal menyimpan elemen kustom",
      );
      return false;
    } finally {
      setCreatingCustomPreset(false);
    }
  }

  function handleDeleteCustomPreset(preset: StudioPalettePreset) {
    if (!onDeletePreset || preset.presetId == null) return;
    if (!window.confirm(`Hapus elemen "${preset.label}" dari palet?`)) return;
    void onDeletePreset(preset.presetId);
  }

  function startPanCanvas(event: React.PointerEvent<HTMLDivElement>) {
    if (!(spacePressed || event.button === 1)) return;
    event.preventDefault();
    setIsPanning(true);
    const startX = event.clientX;
    const startY = event.clientY;
    const origPan = {...pan};

    const onMove = (moveEvent: PointerEvent) => {
      setPan({
        x: origPan.x + (moveEvent.clientX - startX),
        y: origPan.y + (moveEvent.clientY - startY),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setIsPanning(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startMarqueeSelection(event: React.PointerEvent<HTMLDivElement>) {
    if (spacePressed || event.button !== 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    commitInlineRename();

    const rect = stage.getBoundingClientRect();
    const startX = clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100);
    const startY = clamp(((event.clientY - rect.top) / rect.height) * 100, 0, 100);
    const additive = event.shiftKey;
    const baseSelection = additive ? selectedIds : [];
    let moved = false;

    setMarquee({startX, startY, curX: startX, curY: startY});

    const onPointerMove = (moveEvent: PointerEvent) => {
      const curX = clamp(((moveEvent.clientX - rect.left) / rect.width) * 100, 0, 100);
      const curY = clamp(((moveEvent.clientY - rect.top) / rect.height) * 100, 0, 100);
      if (Math.hypot(curX - startX, curY - startY) > 0.8) {
        moved = true;
      }
      setMarquee({startX, startY, curX, curY});
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      const endX = clamp(((upEvent.clientX - rect.left) / rect.width) * 100, 0, 100);
      const endY = clamp(((upEvent.clientY - rect.top) / rect.height) * 100, 0, 100);
      setMarquee(null);

      if (!moved) {
        if (!additive) setSelectedIds([]);
        return;
      }

      const box = {
        x: Math.min(startX, endX),
        y: Math.min(startY, endY),
        width: Math.abs(endX - startX),
        height: Math.abs(endY - startY),
      };
      const hitIds = elements
        .filter((el) => boxesIntersect(el, box))
        .map((el) => el.id);
      if (additive) {
        setSelectedIds(Array.from(new Set([...baseSelection, ...hitIds])));
      } else {
        setSelectedIds(hitIds);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function startRotateElement(event: React.PointerEvent<HTMLButtonElement>) {
    if (!selectedElement || event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const orig = {...selectedElement};
    const cx = rect.left + ((orig.x + orig.width / 2) / 100) * rect.width;
    const cy = rect.top + ((orig.y + orig.height / 2) / 100) * rect.height;
    const baseSnapshot = elements;
    let latest = baseSnapshot;
    let currentAngle = orig.rotation;
    setRotatingAngle(Math.round(orig.rotation));

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rawDeg =
        (Math.atan2(moveEvent.clientY - cy, moveEvent.clientX - cx) * 180) / Math.PI + 90;
      const normalized = ((rawDeg % 360) + 360) % 360;
      const snapped = (Math.round(normalized / 15) * 15) % 360;
      currentAngle = snapped;
      setRotatingAngle(snapped);

      latest = baseSnapshot.map((item) =>
        item.id === orig.id ? {...item, rotation: snapped} : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setRotatingAngle(null);
      if (currentAngle !== orig.rotation) {
        commitElements(latest);
      } else {
        setLiveElements(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function startMoveElement(event: React.PointerEvent<SVGGElement>, element: MapElement) {
    if (spacePressed || event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    let activeIds: string[];
    if (event.shiftKey) {
      activeIds = selectedIdSet.has(element.id)
        ? selectedIds.filter((id) => id !== element.id)
        : [...selectedIds, element.id];
      setSelectedIds(activeIds);
      if (!selectedIdSet.has(element.id)) return;
    } else if (selectedIdSet.has(element.id)) {
      activeIds = selectedIds;
    } else {
      activeIds = [element.id];
      setSelectedIds(activeIds);
    }

    const movingSet = new Set(activeIds);
    const movingItems = elements.filter((el) => movingSet.has(el.id));
    if (movingItems.length === 0) return;

    const rect = stage.getBoundingClientRect();
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const anchorStartX = element.x;
    const anchorStartY = element.y;
    const baseSnapshot = elements;
    let latest = baseSnapshot;
    const others = baseSnapshot.filter((item) => !movingSet.has(item.id));

    const minDx = Math.max(...movingItems.map((el) => -el.x));
    const maxDx = Math.min(...movingItems.map((el) => 100 - el.width - el.x));
    const minDy = Math.max(...movingItems.map((el) => -el.y));
    const maxDy = Math.min(...movingItems.map((el) => 100 - el.height - el.y));

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dxPct = ((moveEvent.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((moveEvent.clientY - startClientY) / rect.height) * 100;
      const free = moveEvent.altKey || !snapEnabled;

      let targetAnchorX = snapValue(anchorStartX + dxPct, gridSize, free);
      let targetAnchorY = snapValue(anchorStartY + dyPct, gridSize, free);

      // Magnet tepi & tengah terhadap elemen di luar blok
      let guideX: number | null = null;
      let guideY: number | null = null;
      if (!moveEvent.altKey && snapEnabled) {
        const tol = 1.1;
        const myRight = targetAnchorX + element.width;
        const myBottom = targetAnchorY + element.height;
        const myCenterX = targetAnchorX + element.width / 2;
        const myCenterY = targetAnchorY + element.height / 2;

        for (const other of others) {
          const otherRight = other.x + other.width;
          const otherBottom = other.y + other.height;
          const otherCenterX = other.x + other.width / 2;
          const otherCenterY = other.y + other.height / 2;

          if (Math.abs(targetAnchorX - other.x) < tol) {
            targetAnchorX = other.x;
            guideX = other.x;
          } else if (Math.abs(targetAnchorX - otherRight) < tol) {
            targetAnchorX = otherRight;
            guideX = otherRight;
          } else if (Math.abs(myRight - other.x) < tol) {
            targetAnchorX = other.x - element.width;
            guideX = other.x;
          } else if (Math.abs(myRight - otherRight) < tol) {
            targetAnchorX = otherRight - element.width;
            guideX = otherRight;
          } else if (Math.abs(myCenterX - otherCenterX) < tol) {
            targetAnchorX = otherCenterX - element.width / 2;
            guideX = otherCenterX;
          }

          if (Math.abs(targetAnchorY - other.y) < tol) {
            targetAnchorY = other.y;
            guideY = other.y;
          } else if (Math.abs(targetAnchorY - otherBottom) < tol) {
            targetAnchorY = otherBottom;
            guideY = otherBottom;
          } else if (Math.abs(myBottom - other.y) < tol) {
            targetAnchorY = other.y - element.height;
            guideY = other.y;
          } else if (Math.abs(myBottom - otherBottom) < tol) {
            targetAnchorY = otherBottom - element.height;
            guideY = otherBottom;
          } else if (Math.abs(myCenterY - otherCenterY) < tol) {
            targetAnchorY = otherCenterY - element.height / 2;
            guideY = otherCenterY;
          }
        }
      }
      setAlignGuides({x: guideX, y: guideY});

      const appliedDx = clamp(targetAnchorX - anchorStartX, minDx, maxDx);
      const appliedDy = clamp(targetAnchorY - anchorStartY, minDy, maxDy);

      latest = baseSnapshot.map((item) =>
        movingSet.has(item.id)
          ? {
              ...item,
              x: Number((item.x + appliedDx).toFixed(1)),
              y: Number((item.y + appliedDy).toFixed(1)),
            }
          : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setAlignGuides({x: null, y: null});
      const moved = latest.find((item) => item.id === element.id);
      if (moved && (moved.x !== anchorStartX || moved.y !== anchorStartY)) {
        commitElements(latest);
      } else {
        setLiveElements(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function startRotateElement(event: React.PointerEvent<HTMLButtonElement>) {
    if (!selectedElement || event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const orig = {...selectedElement};
    const cx = rect.left + ((orig.x + orig.width / 2) / 100) * rect.width;
    const cy = rect.top + ((orig.y + orig.height / 2) / 100) * rect.height;
    const baseSnapshot = elements;
    let latest = baseSnapshot;
    let currentAngle = orig.rotation;
    setRotatingAngle(Math.round(orig.rotation));

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rawDeg =
        (Math.atan2(moveEvent.clientY - cy, moveEvent.clientX - cx) * 180) / Math.PI + 90;
      const normalized = ((rawDeg % 360) + 360) % 360;
      const snapped = (Math.round(normalized / 15) * 15) % 360;
      currentAngle = snapped;
      setRotatingAngle(snapped);

      latest = baseSnapshot.map((item) =>
        item.id === orig.id ? {...item, rotation: snapped} : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setRotatingAngle(null);
      if (currentAngle !== orig.rotation) {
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
    const minDim = minSizeForKind(orig.kind);
    let latest = baseSnapshot;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rad = (-orig.rotation * Math.PI) / 180;
      const rawPxX = moveEvent.clientX - startClientX;
      const rawPxY = moveEvent.clientY - startClientY;
      const localPxX = rawPxX * Math.cos(rad) - rawPxY * Math.sin(rad);
      const localPxY = rawPxX * Math.sin(rad) + rawPxY * Math.cos(rad);
      const dx = (localPxX / rect.width) * 100;
      const dy = (localPxY / rect.height) * 100;
      const free = moveEvent.altKey || !snapEnabled;

      let nextX = orig.x;
      let nextY = orig.y;
      let nextW = orig.width;
      let nextH = orig.height;

      if (handle.includes("e")) {
        nextW = clamp(snapValue(orig.width + dx, gridSize, free), minDim.w, 100 - orig.x);
      }
      if (handle.includes("s")) {
        nextH = clamp(snapValue(orig.height + dy, gridSize, free), minDim.h, 100 - orig.y);
      }
      if (handle.includes("w")) {
        const right = orig.x + orig.width;
        const proposedX = clamp(snapValue(orig.x + dx, gridSize, free), 0, right - minDim.w);
        nextX = proposedX;
        nextW = Number((right - proposedX).toFixed(1));
      }
      if (handle.includes("n")) {
        const bottom = orig.y + orig.height;
        const proposedY = clamp(snapValue(orig.y + dy, gridSize, free), 0, bottom - minDim.h);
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

  function startRotateElement(event: React.PointerEvent<HTMLButtonElement>) {
    if (!selectedElement || event.button !== 0) return;
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const orig = {...selectedElement};
    const cx = rect.left + ((orig.x + orig.width / 2) / 100) * rect.width;
    const cy = rect.top + ((orig.y + orig.height / 2) / 100) * rect.height;
    const baseSnapshot = elements;
    let latest = baseSnapshot;
    let currentAngle = orig.rotation;
    setRotatingAngle(Math.round(orig.rotation));

    const onPointerMove = (moveEvent: PointerEvent) => {
      const rawDeg =
        (Math.atan2(moveEvent.clientY - cy, moveEvent.clientX - cx) * 180) / Math.PI + 90;
      const normalized = ((rawDeg % 360) + 360) % 360;
      const snapped = (Math.round(normalized / 15) * 15) % 360;
      currentAngle = snapped;
      setRotatingAngle(snapped);

      latest = baseSnapshot.map((item) =>
        item.id === orig.id ? {...item, rotation: snapped} : item,
      );
      setLiveElements(latest);
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setRotatingAngle(null);
      if (currentAngle !== orig.rotation) {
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

  async function handleDeleteBoundLocation(loc: Location) {
    if (
      !window.confirm(
        `Hapus data "${loc.name}" dari sistem? Pastikan tidak ada perangkat atau lantai di dalamnya.`,
      )
    ) {
      return;
    }
    setError("");
    try {
      await onDeleteChildLocation(loc);
      const next = elements.filter((el) => el.location_id !== loc.id);
      commitElements(next);
      setSelectedIds(next[0] ? [next[0].id] : []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Lokasi tidak dapat dihapus");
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

  function startInlineRename(element: MapElement) {
    setSelectedIds([element.id]);
    setInlineEditId(element.id);
    setInlineEditText(element.label);
  }

  function commitInlineRename() {
    if (!inlineEditId) return;
    const trimmed = inlineEditText.trim();
    const target = elements.find((el) => el.id === inlineEditId);
    setInlineEditId(null);
    if (target && trimmed && trimmed !== target.label) {
      commitElements(
        elements.map((el) => (el.id === target.id ? {...el, label: trimmed} : el)),
      );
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

  const inlineTarget = inlineEditId ? elements.find((el) => el.id === inlineEditId) : null;

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-canvas overflow-hidden">
      {/* Top Studio Bar */}
      <header className="shrink-0 bg-surface border-b border-line px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            className={buttonClasses({size: "sm"}, "h-8 px-2.5 text-[12px]")}
            onClick={() => {
              if (dirty && !window.confirm("Keluar dari Mode Edit dan batalkan perubahan yang belum disimpan?")) {
                return;
              }
              onCancel();
            }}
            disabled={saving}
          >
            Selesai / Mode Lihat
          </button>

          <div className="h-5 w-px bg-line max-[640px]:hidden" aria-hidden="true" />

          <select
            aria-label="Pindah lokasi peta"
            value={targetLocation.id}
            onChange={(e) => onSwitchLocation(Number(e.target.value))}
            className={cn(inputClasses, "h-8 w-auto max-w-[260px] text-[12.5px] font-semibold px-2.5")}
          >
            {designableLocations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label}
              </option>
            ))}
          </select>

          <span className="text-[11.5px] text-ink-500 whitespace-nowrap">
            {elements.length} elemen{dirty ? " · belum disimpan" : ""}
            {copyToast ? ` · ${copyToast}` : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center border border-line-strong rounded-lg bg-surface overflow-hidden">
            <button
              type="button"
              onClick={undo}
              disabled={historyIndex === 0}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="h-8 px-2.5 bg-transparent border-0 text-ink-700 hover:bg-surface-subtle disabled:opacity-40 cursor-pointer"
            >
              <Icon name="undo" className="size-4" />
            </button>
            <div className="w-px h-4 bg-line" aria-hidden="true" />
            <button
              type="button"
              onClick={redo}
              disabled={historyIndex >= history.length - 1}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="h-8 px-2.5 bg-transparent border-0 text-ink-700 hover:bg-surface-subtle disabled:opacity-40 cursor-pointer"
            >
              <Icon name="redo" className="size-4" />
            </button>
          </div>

          <button
            type="button"
            aria-pressed={snapEnabled}
            onClick={() => setSnapEnabled((v) => !v)}
            title="Ratakan komponen ke garis grid & tepi komponen lain (tahan Alt untuk geser bebas)"
            className={buttonClasses(
              {size: "sm"},
              cn(
                "h-8 px-2.5 text-[12px]",
                snapEnabled && "bg-blue-50 border-blue-300 text-navy-900",
              ),
            )}
          >
            Ratakan Grid
          </button>

          {snapEnabled && (
            <select
              aria-label="Ukuran kotak grid"
              value={gridSize}
              onChange={(event) => setGridSize(Number(event.target.value))}
              title="Jarak lompatan garis grid"
              className={cn(inputClasses, "h-8 w-auto text-[11.5px] font-medium px-2")}
            >
              <option value={1}>Grid 1%</option>
              <option value={2}>Grid 2%</option>
              <option value={4}>Grid 4%</option>
            </select>
          )}

          {onToggleLanConnections && (
            <button
              type="button"
              aria-pressed={showLanConnections}
              onClick={onToggleLanConnections}
              className={buttonClasses(
                {size: "sm"},
                cn(
                  "h-8 px-2.5 text-[12px]",
                  showLanConnections && "bg-red-50 border-red-400 text-red-700",
                ),
              )}
              title="Redupkan peta untuk fokus pada jalur kabel LAN merah"
            >
              <span
                className={cn(
                  "size-2 rounded-full",
                  showLanConnections ? "bg-red-600" : "bg-ink-500/50",
                )}
                aria-hidden="true"
              />
              <span>{showLanConnections ? "Jaringan LAN" : "Lihat Peta"}</span>
            </button>
          )}

          {!isSite && (
            <button
              type="button"
              aria-pressed={showDeviceOverlay}
              onClick={() => setShowDeviceOverlay((v) => !v)}
              className={buttonClasses(
                {size: "sm"},
                cn(
                  "h-8 px-2.5 text-[12px]",
                  showDeviceOverlay && "bg-blue-50 border-blue-300 text-navy-900",
                ),
              )}
              title="Tampilkan posisi perangkat agar sekat tidak menabrak perangkat"
            >
              <Icon name={showDeviceOverlay ? "eye" : "eye-off"} className="size-3.5" />
              <span className="max-[860px]:hidden">Perangkat</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setTemplateModalOpen(true)}
            className={buttonClasses({size: "sm"}, "h-8 px-2.5 text-[12px]")}
          >
            <Icon name="template" className="size-3.5" />
            <span className="max-[860px]:hidden">Template</span>
          </button>

          <div className="inline-flex items-center border border-line-strong rounded-lg bg-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
              className="w-7 h-8 bg-transparent border-0 text-[15px] cursor-pointer hover:bg-surface-subtle"
              aria-label="Perkecil kanvas"
            >
              −
            </button>
            <span className="min-w-11 text-center text-[11.5px] font-mono tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
              className="w-7 h-8 bg-transparent border-0 text-[15px] cursor-pointer hover:bg-surface-subtle"
              aria-label="Perbesar kanvas"
            >
              +
            </button>
            {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({x: 0, y: 0});
                }}
                className="h-8 px-2 border-l border-line bg-surface-subtle text-[11px] font-medium cursor-pointer hover:bg-blue-50"
                title="Pas ke layar"
              >
                <Icon name="fit" className="size-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            className={buttonClasses({variant: "primary", size: "sm"}, "h-8 px-3.5 text-[12.5px]")}
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving ? "Menyimpan…" : "Simpan Peta"}
          </button>
        </div>
      </header>

      {error && (
        <div className={cn(formErrorClasses, "m-3 mb-0")} role="alert">
          {error}
        </div>
      )}

      {/* Workspace dengan Sidebar Kiri & Kanan yang Dapat Ditutup */}
      <div className="flex-1 min-h-0 flex max-[1080px]:flex-col overflow-hidden relative">
        {leftOpen && (
          <StudioLeftPanel
            isSite={isSite}
            unplacedChildren={unplacedChildren}
            customPresets={customPresets}
            creatingChild={creatingChild}
            creatingCustomPreset={creatingCustomPreset}
            customPresetError={customPresetError}
            onDropNewLocationComponent={(subtype) => void createAndPlaceLocation(undefined, subtype)}
            onAddChildLocation={(loc) => addChildLocationElement(loc)}
            onAddPreset={(preset) => addPresetAt(preset)}
            onCreateCustomPreset={handleCreateCustomPreset}
            onDeleteCustomPreset={handleDeleteCustomPreset}
            onCollapse={() => setLeftOpen(false)}
          />
        )}

        {/* Kanvas Tengah */}
        <main
          className={cn(
            "flex-1 min-w-0 min-h-0 overflow-auto bg-[#e8edf2] p-5 max-[720px]:p-2.5 flex items-center justify-center relative",
            spacePressed && "cursor-grab",
            isPanning && "cursor-grabbing",
          )}
          onPointerDown={startPanCanvas}
          onWheel={(event) => {
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault();
              const delta = event.deltaY < 0 ? 0.1 : -0.1;
              setZoom((z) => clamp(Number((z + delta).toFixed(2)), 0.6, 2.2));
            }
          }}
        >
          {/* Tombol buka kembali Sidebar Kiri/Kanan ketika tertutup */}
          {!leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              className="absolute left-3 top-3 z-[30] inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-surface/95 border border-line-strong shadow-md text-[12px] font-semibold text-ink-800 hover:bg-blue-50 cursor-pointer"
              title="Buka panel Komponen Peta"
            >
              <span>» Komponen</span>
            </button>
          )}
          {!rightOpen && (
            <button
              type="button"
              onClick={() => setRightOpen(true)}
              className="absolute right-3 top-3 z-[30] inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-surface/95 border border-line-strong shadow-md text-[12px] font-semibold text-ink-800 hover:bg-blue-50 cursor-pointer"
              title="Buka panel Pengaturan Elemen"
            >
              <span>Pengaturan «</span>
            </button>
          )}

          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center center",
            }}
            className={cn(
              "w-full transition-transform duration-75",
              leftOpen && rightOpen ? "max-w-[1160px]" : "max-w-[1440px]",
            )}
          >
            <div
              ref={stageRef}
              onPointerDown={startMarqueeSelection}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                const pos = {
                  x: ((event.clientX - rect.left) / rect.width) * 100,
                  y: ((event.clientY - rect.top) / rect.height) * 100,
                };
                const newLocKind = event.dataTransfer.getData("text/map-new-location");
                if (newLocKind) {
                  const subtype: LocationSubtype =
                    newLocKind === "mess" || newLocKind === "guard_post" || newLocKind === "rooftop"
                      ? newLocKind
                      : "";
                  void createAndPlaceLocation(pos, subtype);
                  return;
                }
                const presetRaw = event.dataTransfer.getData("text/map-preset");
                if (presetRaw) {
                  try {
                    addPresetAt(JSON.parse(presetRaw) as StudioPalettePreset, pos);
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
              className="relative w-full aspect-[16/10] border border-line-strong rounded-lg overflow-hidden bg-[#f4f7f9] shadow-[0_12px_36px_rgba(15,23,42,0.12)] select-none"
            >
              <div
                className={cn(
                  "absolute inset-0 transition-opacity duration-200",
                  showLanConnections && "opacity-35 grayscale-[45%]",
                )}
              >
                <MapElementsSvg
                  elements={elements}
                  interactive
                  selectedElementIds={selectedIds}
                  presetsById={presetsById}
                  showGrid={snapEnabled}
                  gridSize={gridSize}
                  onElementPointerDown={startMoveElement}
                  onElementDoubleClick={startInlineRename}
                />
              </div>

              {/* Garis kabel LAN merah titik-ke-titik saat mode Jaringan LAN aktif */}
              {showLanConnections && (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full pointer-events-none z-[2]"
                >
                  {!isSite &&
                    intraEdges.map((edge) => {
                      const isFiber = edge.media === "fiber";
                      return (
                        <line
                          key={edge.id}
                          x1={edge.x1}
                          y1={edge.y1}
                          x2={edge.x2}
                          y2={edge.y2}
                          stroke={isFiber ? "#f59e0b" : "#dc2626"}
                          strokeWidth={isFiber ? 0.75 : 0.45}
                          strokeDasharray={!edge.active ? "1.2 0.8" : undefined}
                        />
                      );
                    })}
                  {isSite &&
                    siteBackboneEdges.map((edge) => {
                      const elA = elements.find(
                        (el) =>
                          (el.kind === "building" ||
                            el.kind === "mess" ||
                            el.kind === "guard_post") &&
                          el.location_id === edge.buildingAId,
                      );
                      const elB = elements.find(
                        (el) =>
                          (el.kind === "building" ||
                            el.kind === "mess" ||
                            el.kind === "guard_post") &&
                          el.location_id === edge.buildingBId,
                      );
                      if (!elA || !elB) return null;
                      return (
                        <line
                          key={edge.key}
                          x1={elA.x + elA.width / 2}
                          y1={elA.y + elA.height / 2}
                          x2={elB.x + elB.width / 2}
                          y2={elB.y + elB.height / 2}
                          stroke={edge.hasFiber ? "#f59e0b" : "#dc2626"}
                          strokeWidth={edge.hasFiber ? 0.85 : 0.55}
                          strokeDasharray={edge.activeCount === 0 ? "1.2 0.8" : undefined}
                        />
                      );
                    })}
                </svg>
              )}

              {/* Overlay Bayangan Perangkat */}
              {!isSite && (showDeviceOverlay || showLanConnections) && markers.length > 0 && (
                <div className="absolute inset-0 pointer-events-none z-[3]">
                  {markers.map((marker) => (
                    <div
                      key={marker.key}
                      style={{left: `${marker.x}%`, top: `${marker.y}%`}}
                      className="absolute -translate-x-1/2 -translate-y-1/2 opacity-80 grid justify-items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-white/95 border border-line-strong shadow-xs"
                    >
                      <span className="text-[8px] font-bold uppercase text-ink-500 leading-none">
                        {DEVICE_KIND_SHORT_TITLE[marker.devices[0].kind] ?? marker.devices[0].kind}
                      </span>
                      <DeviceGlyph kind={marker.devices[0].kind} />
                      <span className="text-[9.5px] font-semibold text-ink-800 max-w-[82px] truncate">
                        {markerLabel(marker)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Kotak Marquee Block Selection */}
              {marquee && (
                <div
                  className="absolute border-2 border-blue-600 bg-blue-500/15 pointer-events-none z-[15]"
                  style={{
                    left: `${Math.min(marquee.startX, marquee.curX)}%`,
                    top: `${Math.min(marquee.startY, marquee.curY)}%`,
                    width: `${Math.abs(marquee.curX - marquee.startX)}%`,
                    height: `${Math.abs(marquee.curY - marquee.startY)}%`,
                  }}
                />
              )}

              {/* Garis Panduan Magnet */}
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

              {/* Kotak Seleksi Tunggal + Handle Rotasi Mouse + Resize Handles + Floating Toolbar */}
              {selectedElement && !inlineTarget && (
                <div
                  className="absolute border-2 border-blue-700 pointer-events-none z-[5]"
                  style={{
                    left: `${selectedElement.x}%`,
                    top: `${selectedElement.y}%`,
                    width: `${selectedElement.width}%`,
                    height: `${selectedElement.height}%`,
                    transform: selectedElement.rotation
                      ? `rotate(${selectedElement.rotation}deg)`
                      : undefined,
                    transformOrigin: "center center",
                  }}
                >
                  {/* Handle Rotasi Mouse (kelipatan 15°) */}
                  <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-7 flex flex-col items-center">
                    <button
                      type="button"
                      aria-label="Putar elemen dengan mouse (kelipatan 15°)"
                      title="Seret untuk memutar (kelipatan 15°)"
                      onPointerDown={startRotateElement}
                      className={cn(
                        "pointer-events-auto size-4 rounded-full bg-white border-2 border-blue-700 shadow-sm grid place-items-center p-0 cursor-grab active:cursor-grabbing hover:bg-blue-50",
                        rotatingAngle != null && "bg-blue-600 border-blue-800 scale-110",
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-blue-700" />
                    </button>
                    <div className="w-0.5 h-3 bg-blue-700" />
                    {rotatingAngle != null && (
                      <span className="pointer-events-none absolute -top-6 px-1.5 py-0.5 rounded bg-navy-900 text-white text-[10px] font-bold tabular-nums shadow">
                        {rotatingAngle}°
                      </span>
                    )}
                  </div>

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

                  {/* Floating Quick Toolbar */}
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "pointer-events-auto absolute left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-surface border border-line-strong shadow-lg whitespace-nowrap z-[10]",
                      selectedElement.y < 15 ? "top-full mt-2" : "bottom-full mb-9",
                    )}
                  >
                    {selectedElement.kind === "room" && selectedElement.location_id != null && (
                      <>
                        <button
                          type="button"
                          onClick={() => setSplitModalOpen(true)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 hover:text-blue-800 bg-transparent border-0 cursor-pointer"
                          title="Sekat / Bagi Ruangan"
                        >
                          <Icon name="split" className="size-3.5" />
                          Sekat
                        </button>
                        <button
                          type="button"
                          onClick={() => setMergeModalOpen(true)}
                          disabled={otherBoundRooms.length === 0}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-40 bg-transparent border-0 cursor-pointer"
                          title="Gabung dengan ruangan lain"
                        >
                          <Icon name="merge" className="size-3.5" />
                          Gabung
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={rotateSelected}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 bg-transparent border-0 cursor-pointer"
                      title="Putar 90° (R)"
                    >
                      <Icon name="rotate" className="size-3.5" />
                      Putar
                    </button>
                    <button
                      type="button"
                      onClick={duplicateSelected}
                      className="p-1 rounded-md text-ink-700 hover:bg-surface-subtle bg-transparent border-0 cursor-pointer"
                      title="Duplikasi (atau Ctrl+C lalu Ctrl+V)"
                      aria-label="Duplikasi elemen"
                    >
                      <Icon name="copy" className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelected}
                      className="p-1 rounded-md text-danger hover:bg-danger-bg bg-transparent border-0 cursor-pointer"
                      title="Hapus (Delete)"
                      aria-label="Hapus elemen"
                    >
                      <Icon name="trash" className="size-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Kotak Seleksi Blok (> 1 elemen) + Floating Toolbar Grup */}
              {selectedElements.length > 1 && selectionBounds && (
                <div
                  className="absolute border-2 border-dashed border-blue-700 bg-blue-500/5 pointer-events-none z-[5]"
                  style={{
                    left: `${selectionBounds.x}%`,
                    top: `${selectionBounds.y}%`,
                    width: `${selectionBounds.width}%`,
                    height: `${selectionBounds.height}%`,
                  }}
                >
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "pointer-events-auto absolute left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-0.5 rounded-lg bg-surface border border-line-strong shadow-lg whitespace-nowrap z-[10]",
                      selectionBounds.y < 12 ? "top-full mt-2" : "bottom-full mb-2",
                    )}
                  >
                    <span className="text-[11px] font-bold text-blue-700 px-1">
                      {selectedElements.length} blok
                    </span>
                    <button
                      type="button"
                      onClick={rotateSelected}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 bg-transparent border-0 cursor-pointer"
                      title="Putar blok 90° (R)"
                    >
                      <Icon name="rotate" className="size-3.5" />
                      Putar
                    </button>
                    <button
                      type="button"
                      onClick={copySelected}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 bg-transparent border-0 cursor-pointer"
                      title="Salin blok (Ctrl+C / Shift+C)"
                    >
                      <Icon name="copy" className="size-3.5" />
                      Salin
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelected}
                      className="p-1 rounded-md text-danger hover:bg-danger-bg bg-transparent border-0 cursor-pointer"
                      title="Hapus blok (Delete)"
                      aria-label="Hapus blok elemen"
                    >
                      <Icon name="trash" className="size-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Rename Input (Klik Ganda) */}
              {inlineTarget && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    left: `${inlineTarget.x + 1}%`,
                    top: `${inlineTarget.y + 1}%`,
                    width: `${Math.max(18, Math.min(40, inlineTarget.width - 2))}%`,
                  }}
                  className="absolute z-[20]"
                >
                  <input
                    className={cn(inputClasses, "h-8 text-[12.5px] font-semibold shadow-lg bg-surface")}
                    value={inlineEditText}
                    onChange={(e) => setInlineEditText(e.target.value)}
                    onBlur={commitInlineRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitInlineRename();
                      } else if (e.key === "Escape") {
                        setInlineEditId(null);
                      }
                    }}
                    autoFocus
                  />
                </div>
              )}

              {/* Empty State Panduan Awal */}
              {elements.length === 0 && (
                <div className="absolute inset-0 grid place-items-center p-6 pointer-events-none">
                  <div className="pointer-events-auto max-w-[420px] p-5 rounded-xl bg-surface/95 border border-line-strong shadow-lg text-center grid gap-3">
                    <strong className="text-[15px] font-semibold text-ink-900">
                      Kanvas {isSite ? "Peta Kompleks" : targetLocation.name} masih kosong
                    </strong>
                    <p className="m-0 text-[12.5px] text-ink-600 leading-relaxed">
                      Seret komponen <strong>{isSite ? "Gedung" : "Ruangan"}</strong> dari panel kiri ke kanvas, atau mulai cepat menggunakan template.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void createAndPlaceLocation()}
                        className={buttonClasses({variant: "primary", size: "sm"})}
                      >
                        <Icon name="plus" className="size-3.5" />
                        Tambah {isSite ? "Gedung" : "Ruangan"} Pertama
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateModalOpen(true)}
                        className={buttonClasses({size: "sm"})}
                      >
                        <Icon name="template" className="size-3.5" />
                        Pilih Template
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>

        {rightOpen && (
          <StudioRightPanel
            isSite={isSite}
            selectedElement={selectedElement}
            selectedElements={selectedElements}
            locations={locations}
            childLocations={childLocations}
            boundLocationIds={boundLocationIds}
            canMerge={otherBoundRooms.length > 0}
            draftLabel={selectedElement ? (activeDraft?.label ?? selectedElement.label) : ""}
            draftWidth={
              selectedElement ? (activeDraft?.width ?? String(Math.round(selectedElement.width))) : ""
            }
            draftHeight={
              selectedElement ? (activeDraft?.height ?? String(Math.round(selectedElement.height))) : ""
            }
            bindingNew={bindingNew}
            onLabelChange={(value) => {
              if (!selectedElement) return;
              setDraft({
                elementId: selectedElement.id,
                revision: historyIndex,
                ...activeDraft,
                label: value,
              });
            }}
            onWidthChange={(value) => {
              if (!selectedElement) return;
              setDraft({
                elementId: selectedElement.id,
                revision: historyIndex,
                ...activeDraft,
                width: value,
              });
            }}
            onHeightChange={(value) => {
              if (!selectedElement) return;
              setDraft({
                elementId: selectedElement.id,
                revision: historyIndex,
                ...activeDraft,
                height: value,
              });
            }}
            onFlushDraft={flushDraft}
            onUpdateSelected={updateSelected}
            onRotateSelected={rotateSelected}
            onBindNewLocation={() => void handleBindNewLocation()}
            onCreateFloorForBuilding={onCreateFloorForBuilding}
            onSwitchLocation={onSwitchLocation}
            onDeleteBoundLocation={handleDeleteBoundLocation}
            onOpenSplit={() => setSplitModalOpen(true)}
            onOpenMerge={() => setMergeModalOpen(true)}
            onCopySelected={copySelected}
            onDuplicateSelected={duplicateSelected}
            onDeleteSelected={deleteSelected}
            onCollapse={() => setRightOpen(false)}
          />
        )}
      </div>

      {/* Modals */}
      {splitModalOpen && selectedElement?.kind === "room" && selectedElement.location_id != null && (
        <SplitRoomModal
          roomElement={selectedElement}
          roomDevices={devices.filter((d) => d.room_id === selectedElement.location_id)}
          markers={markers}
          onClose={() => setSplitModalOpen(false)}
          onConfirm={async ({
            axis,
            ratio,
            originalName,
            newRoomName,
            moveDeviceIds,
            addPartition,
          }) => {
            const roomId = selectedElement.location_id!;
            const baseElements = elements;
            await onSplitRoom({
              roomId,
              originalName,
              newRoomName,
              moveDeviceIds,
              gridSize,
              buildNextElements: (newRoomId) => {
                const {firstRoom, secondRoom, partitionElement} = computeSplitRoomElements({
                  room: selectedElement,
                  axis,
                  ratio,
                  originalLabel: originalName,
                  newRoomId,
                  newRoomLabel: newRoomName,
                  addPartition,
                });
                const updated = baseElements.map((el) =>
                  el.id === selectedElement.id ? firstRoom : el,
                );
                updated.push(secondRoom);
                if (partitionElement) updated.push(partitionElement);
                return updated;
              },
            });
            setSplitModalOpen(false);
          }}
        />
      )}

      {mergeModalOpen && selectedElement?.kind === "room" && selectedElement.location_id != null && (
        <MergeRoomModal
          roomElement={selectedElement}
          otherRoomElements={otherBoundRooms}
          devices={devices}
          onClose={() => setMergeModalOpen(false)}
          onConfirm={async ({partnerElement, mergedName, removeBorderPartitions}) => {
            const {mergedRoom, borderPartitionIds} = computeMergedRoomElement(
              selectedElement,
              partnerElement,
              mergedName,
              elements,
            );
            const dropIds = new Set<string>([
              partnerElement.id,
              ...(removeBorderPartitions ? borderPartitionIds : []),
            ]);
            const nextElements = elements
              .filter((el) => !dropIds.has(el.id))
              .map((el) => (el.id === selectedElement.id ? mergedRoom : el));

            await onMergeRooms({
              targetRoomId: selectedElement.location_id!,
              sourceRoomId: partnerElement.location_id!,
              mergedName,
              nextElements,
              gridSize,
            });
            setMergeModalOpen(false);
          }}
        />
      )}

      {templateModalOpen && (
        <TemplateCopyModal
          targetLocation={targetLocation}
          locations={locations}
          layouts={layouts}
          childLocations={childLocations}
          hasExistingElements={elements.length > 0}
          onClose={() => setTemplateModalOpen(false)}
          onApplyElements={(nextElements) => {
            commitElements(nextElements);
            setSelectedIds(nextElements[0] ? [nextElements[0].id] : []);
          }}
        />
      )}
    </div>
  );
}
