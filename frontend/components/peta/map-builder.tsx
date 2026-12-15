"use client";

import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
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
  type FloorMarker,
  type IntraFloorEdge,
  type SiteBackboneEdge,
} from "@/lib/location-map";
import type {Device, Location, MapElement, MapElementKind, MapLayout} from "@/lib/types";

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

/**
 * Studio Desain Peta layar penuh untuk Admin / pegawai kantor:
 * mendukung Zoom/Pan, magnet tepi antar-ruangan, sekat triplek & dinding permanen,
 * bayangan posisi perangkat, edit nama klik-ganda, template & salin lantai,
 * serta aksi renovasi otomatis Sekat (Bagi) dan Gabung (Bobol) ruangan.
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
  onCancel,
  onSwitchLocation,
  onCreateChildLocation,
  onRenameChildLocation,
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
  onCancel: () => void;
  onSwitchLocation: (locationId: number) => void;
  onCreateChildLocation: (name: string) => Promise<Location>;
  onRenameChildLocation: (locationId: number, name: string) => Promise<void>;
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
  const [showDeviceOverlay, setShowDeviceOverlay] = useState(!isSite);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({x: 0, y: 0});
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const [saving, setSaving] = useState(false);
  const [bindingNew, setBindingNew] = useState(false);
  const [error, setError] = useState("");
  const [newChildName, setNewChildName] = useState("");
  const [creatingChild, setCreatingChild] = useState(false);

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

  const designableLocations = useMemo(() => {
    return locations
      .filter((loc) => loc.kind === "site" || loc.kind === "floor")
      .map((loc) => {
        const parent = loc.parent_id != null ? locations.find((p) => p.id === loc.parent_id) : undefined;
        return {
          id: loc.id,
          label: loc.kind === "site" ? `Site: ${loc.name}` : parent ? `${parent.name} · ${loc.name}` : loc.name,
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
      if (!selectedId) return;
      const next = elements.map((el) => {
        if (el.id !== selectedId) return el;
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

      if (event.code === "Space" && !inInput) {
        event.preventDefault();
        setSpacePressed(true);
        return;
      }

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
        if (selectedElement.kind === "partition" || selectedElement.kind === "wall") {
          updateSelected({width: selectedElement.height, height: selectedElement.width});
        } else {
          const nextRot = ((selectedElement.rotation + 90) % 360) as 0 | 90 | 180 | 270;
          updateSelected({rotation: nextRot});
        }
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
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [selectedElement, undo, redo, deleteSelected, updateSelected, snapEnabled, gridSize]);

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
      x: spot.x,
      y: spot.y,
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
    const width = isSite ? 28 : 26;
    const height = isSite ? 32 : 28;
    const spot = pos
      ? {
          x: clamp(snapValue(pos.x - width / 2, gridSize, !snapEnabled), 0, 100 - width),
          y: clamp(snapValue(pos.y - height / 2, gridSize, !snapEnabled), 0, 100 - height),
        }
      : findFreeSpotOnCanvas(width, height, elements, snapEnabled ? gridSize : 1);
    const isServer = loc.name.toLocaleLowerCase("id").includes("server");
    const created: MapElement = {
      id: nextElementId(childKind),
      kind: childKind,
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

  function startMoveElement(event: React.PointerEvent<SVGGElement>, element: MapElement) {
    if (spacePressed || event.button !== 0) return;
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

      // Magnet tepi & tengah antar-elemen (kiri-kanan, kanan-kiri, atas-bawah, tengah)
      let guideX: number | null = null;
      let guideY: number | null = null;
      if (!moveEvent.altKey) {
        const tol = 1.1;
        const myRight = nextX + element.width;
        const myBottom = nextY + element.height;
        const myCenterX = nextX + element.width / 2;
        const myCenterY = nextY + element.height / 2;

        for (const other of others) {
          const otherRight = other.x + other.width;
          const otherBottom = other.y + other.height;
          const otherCenterX = other.x + other.width / 2;
          const otherCenterY = other.y + other.height / 2;

          if (Math.abs(nextX - other.x) < tol) {
            nextX = other.x;
            guideX = other.x;
          } else if (Math.abs(nextX - otherRight) < tol) {
            nextX = clamp(otherRight, 0, 100 - element.width);
            guideX = otherRight;
          } else if (Math.abs(myRight - other.x) < tol) {
            nextX = clamp(other.x - element.width, 0, 100 - element.width);
            guideX = other.x;
          } else if (Math.abs(myRight - otherRight) < tol) {
            nextX = clamp(otherRight - element.width, 0, 100 - element.width);
            guideX = otherRight;
          } else if (Math.abs(myCenterX - otherCenterX) < tol) {
            nextX = clamp(otherCenterX - element.width / 2, 0, 100 - element.width);
            guideX = otherCenterX;
          }

          if (Math.abs(nextY - other.y) < tol) {
            nextY = other.y;
            guideY = other.y;
          } else if (Math.abs(nextY - otherBottom) < tol) {
            nextY = clamp(otherBottom, 0, 100 - element.height);
            guideY = otherBottom;
          } else if (Math.abs(myBottom - other.y) < tol) {
            nextY = clamp(other.y - element.height, 0, 100 - element.height);
            guideY = other.y;
          } else if (Math.abs(myBottom - otherBottom) < tol) {
            nextY = clamp(otherBottom - element.height, 0, 100 - element.height);
            guideY = otherBottom;
          } else if (Math.abs(myCenterY - otherCenterY) < tol) {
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
    const minDim = minSizeForKind(orig.kind);
    let latest = baseSnapshot;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = ((moveEvent.clientX - startClientX) / rect.width) * 100;
      const dy = ((moveEvent.clientY - startClientY) / rect.height) * 100;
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

  function startInlineRename(element: MapElement) {
    setSelectedId(element.id);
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
              if (dirty && !window.confirm("Keluar dari Studio dan batalkan perubahan yang belum disimpan?")) {
                return;
              }
              onCancel();
            }}
            disabled={saving}
          >
            Batal
          </button>

          <div className="h-5 w-px bg-line max-[640px]:hidden" aria-hidden="true" />

          <select
            aria-label="Pindah lokasi desain peta"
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

          <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-700 bg-surface-subtle border border-line rounded-lg px-2.5 h-8 cursor-pointer">
            <input
              type="checkbox"
              className="accent-blue-700"
              checked={snapEnabled}
              onChange={(event) => setSnapEnabled(event.target.checked)}
            />
            <span>Magnet Rapi</span>
            <select
              aria-label="Presisi grid"
              value={gridSize}
              onChange={(event) => setGridSize(Number(event.target.value))}
              className="bg-transparent border-0 text-[11.5px] font-semibold text-navy-900 cursor-pointer"
            >
              <option value={1}>Halus</option>
              <option value={2}>Standar</option>
              <option value={4}>Lebar</option>
            </select>
          </label>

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
              title="Tampilkan bayangan posisi perangkat agar sekat tidak menabrak perangkat"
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
            <span className="max-[860px]:hidden">Template / Salin</span>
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

      {/* Workspace 3-Kolom */}
      <div className="flex-1 min-h-0 flex max-[1080px]:flex-col overflow-hidden">
        <StudioLeftPanel
          isSite={isSite}
          elements={elements}
          childLocations={childLocations}
          unplacedChildren={unplacedChildren}
          devices={devices}
          selectedId={selectedId}
          newChildName={newChildName}
          creatingChild={creatingChild}
          onNewChildNameChange={setNewChildName}
          onQuickCreateChild={(e) => void handleQuickCreateChild(e)}
          onAddPreset={(preset) => addPresetAt(preset)}
          onAddChildLocation={(loc) => addChildLocationElement(loc)}
          onSelectElement={(id) => setSelectedId(id)}
          onRenameChildLocation={onRenameChildLocation}
          onDeleteChildLocation={onDeleteChildLocation}
        />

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
          onClick={() => {
            setSelectedId(null);
            commitInlineRename();
          }}
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center center",
            }}
            className="w-full max-w-[1120px] transition-transform duration-75"
          >
            <div
              ref={stageRef}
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
                  selectedElementId={selectedId}
                  showGrid={snapEnabled}
                  gridSize={gridSize}
                  onElementPointerDown={startMoveElement}
                  onElementClick={(el) => setSelectedId(el.id)}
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
                    intraEdges.map((edge) => (
                      <line
                        key={edge.id}
                        x1={edge.x1}
                        y1={edge.y1}
                        x2={edge.x2}
                        y2={edge.y2}
                        stroke="#dc2626"
                        strokeWidth={0.45}
                        strokeDasharray={!edge.active ? "1.2 0.8" : undefined}
                      />
                    ))}
                  {isSite &&
                    siteBackboneEdges.map((edge) => {
                      const elA = elements.find(
                        (el) => el.kind === "building" && el.location_id === edge.buildingAId,
                      );
                      const elB = elements.find(
                        (el) => el.kind === "building" && el.location_id === edge.buildingBId,
                      );
                      if (!elA || !elB) return null;
                      return (
                        <line
                          key={edge.key}
                          x1={elA.x + elA.width / 2}
                          y1={elA.y + elA.height / 2}
                          x2={elB.x + elB.width / 2}
                          y2={elB.y + elB.height / 2}
                          stroke="#dc2626"
                          strokeWidth={0.55}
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

              {/* Kotak Seleksi + Resize Handles + Floating Toolbar */}
              {selectedElement && !inlineTarget && (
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

                  {/* Floating Quick Toolbar */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "pointer-events-auto absolute left-1/2 -translate-x-1/2 flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-surface border border-line-strong shadow-lg whitespace-nowrap z-[10]",
                      selectedElement.y < 12 ? "top-full mt-2" : "bottom-full mb-2",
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
                    {(selectedElement.kind === "partition" ||
                      selectedElement.kind === "wall" ||
                      selectedElement.kind === "door" ||
                      selectedElement.kind === "stairs" ||
                      selectedElement.kind === "gate") && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedElement.kind === "partition" || selectedElement.kind === "wall") {
                            updateSelected({
                              width: selectedElement.height,
                              height: selectedElement.width,
                            });
                          } else {
                            updateSelected({
                              rotation: ((selectedElement.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                            });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-ink-800 hover:bg-blue-50 bg-transparent border-0 cursor-pointer"
                        title="Putar / Ubah Arah (R)"
                      >
                        <Icon name="rotate" className="size-3.5" />
                        Putar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={duplicateSelected}
                      className="p-1 rounded-md text-ink-700 hover:bg-surface-subtle bg-transparent border-0 cursor-pointer"
                      title="Duplikasi"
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

              {/* Inline Rename Input (Klik Ganda) */}
              {inlineTarget && (
                <div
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
                      Kanvas {targetLocation.name} masih kosong
                    </strong>
                    <p className="m-0 text-[12.5px] text-ink-600 leading-relaxed">
                      Tambahkan {isSite ? "gedung" : "ruangan"} pertama dari panel kiri, atau mulai cepat menggunakan template siap pakai.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTemplateModalOpen(true)}
                        className={buttonClasses({variant: "primary", size: "sm"})}
                      >
                        <Icon name="template" className="size-3.5" />
                        Pilih Template / Salin Denah
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>

        <StudioRightPanel
          isSite={isSite}
          selectedElement={selectedElement}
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
          onBindNewLocation={() => void handleBindNewLocation()}
          onOpenSplit={() => setSplitModalOpen(true)}
          onOpenMerge={() => setMergeModalOpen(true)}
          onDuplicate={duplicateSelected}
          onDelete={deleteSelected}
        />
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
            setSelectedId(nextElements[0]?.id ?? null);
          }}
        />
      )}
    </div>
  );
}
