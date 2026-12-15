"use client";

import Link from "next/link";
import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {DeviceHealthDrawer} from "@/components/device-health-drawer";
import {DeviceWizardDrawer} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {EditUplinkModal} from "@/components/peta/edit-uplink-modal";
import {DeviceGlyph, FloorplanCanvas} from "@/components/peta/floorplan-canvas";
import {LocationSwitcher} from "@/components/peta/location-switcher";
import {MapBuilder} from "@/components/peta/map-builder";
import {
  MoveDeviceRoomModal,
  type PendingRoomMove,
} from "@/components/peta/move-device-room-modal";
import {SitePlanView} from "@/components/peta/site-plan-view";
import {EmptyState, StatusBadge} from "@/components/status";
import {
  DrawerScrim,
  Notice,
  buttonClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  eyebrowClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
  mutedClasses,
  panelClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import {
  classifyFloorEdges,
  computeLocationHealth,
  computeSiteBackboneEdges,
  descendantsOf,
  findAncestorByKind,
  findMapFloorLocation,
  getDeviceNeighbors,
  locationDepth,
  locationLabels,
  locationPathForId,
  orderLocations,
  resolveFloorMarkers,
  synthesizeDefaultLayout,
  type CrossLocationLink,
  type DeviceNeighbor,
  type HealthStatus,
  type LocationHealthSummary,
} from "@/lib/location-map";
import type {
  Device,
  Location,
  LocationKind,
  MapElement,
  MapLayout,
  ProblemLocator,
  RoomMergeResult,
  RoomSplitResult,
  Topology,
  User,
} from "@/lib/types";

type InspectorTab = "detail" | "problems" | "locations";

const statusDotClasses: Record<HealthStatus, string> = {
  healthy: "bg-success",
  warning: "bg-[#c37816]",
  critical: "bg-danger",
  unknown: "bg-ink-500",
};

const neighborScopeLabels: Record<DeviceNeighbor["scope"], string> = {
  same_floor: "Lantai sama",
  other_floor: "Lintas lantai",
  other_building: "Lintas gedung",
  unassigned: "Lokasi belum lengkap",
};

export default function ProblemLocatorPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [layouts, setLayouts] = useState<MapLayout[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [problems, setProblems] = useState<ProblemLocator[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<number | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [drawerDevice, setDrawerDevice] = useState<Device | null>(null);
  const [selectedMarker, setSelectedMarker] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("detail");
  const [placingIds, setPlacingIds] = useState<number[]>([]);
  const [placementGroup, setPlacementGroup] = useState("");
  const [managing, setManaging] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [designMode, setDesignMode] = useState(false);
  const [designDirty, setDesignDirty] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const [addingDevice, setAddingDevice] = useState(false);
  const [wizardState, setWizardState] = useState<{
    device: Device | null;
    defaultRoomId?: number | null;
    defaultCoords?: {x: number; y: number} | null;
  } | null>(null);
  const [editingUplinkDevice, setEditingUplinkDevice] = useState<Device | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingMove, setPendingMove] = useState<PendingRoomMove | null>(null);
  const [movingRoom, setMovingRoom] = useState(false);
  const [moveError, setMoveError] = useState("");

  const initializedUrlRef = useRef(false);

  const load = useCallback(async () => {
    const [locationData, layoutData, deviceData, topologyData, problemData, me] =
      await Promise.all([
        api<Location[]>("/locations"),
        api<MapLayout[]>("/locations/layouts"),
        api<Device[]>("/devices"),
        api<Topology>("/topology"),
        api<ProblemLocator[]>("/operations/problems"),
        api<User>("/auth/me"),
      ]);
    setLocations(locationData);
    setLayouts(layoutData);
    setDevices(deviceData);
    setTopology(topologyData);
    setProblems(problemData);
    setUser(me);

    const requested = Number(new URLSearchParams(window.location.search).get("device"));
    const requestedDevice = deviceData.find((item) => item.id === requested);
    if (requestedDevice && !initializedUrlRef.current) {
      initializedUrlRef.current = true;
      setSelectedDevice(requestedDevice);
      setSelectedLocation(
        findMapFloorLocation(requestedDevice.room_id, locationData) ?? requestedDevice.room_id,
      );
      setInspectorTab("detail");
      setInspectorOpen(true);
    } else {
      initializedUrlRef.current = true;
      const preferredSite =
        locationData.find((item) => item.kind === "site") ??
        locationData.find((item) => item.kind === "floor") ??
        locationData[0];
      setSelectedLocation((current) => current ?? preferredSite?.id ?? null);
      if (requestedDevice) {
        setSelectedDevice(requestedDevice);
      }
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (!isFullscreen && !designMode) return;
    document.body.classList.add("overflow-hidden");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isFullscreen) setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("overflow-hidden");
    };
  }, [isFullscreen, designMode]);

  const orderedLocations = useMemo(() => orderLocations(locations), [locations]);
  const statusById = useMemo(
    () => new Map<number, HealthStatus>(topology?.nodes.map((node) => [node.id, node.status])),
    [topology],
  );

  const selectedLocationRecord = locations.find((item) => item.id === selectedLocation);

  // Jika pengguna memilih ruang di pencarian/tree, petakan ke lantai induknya agar denah tampil utuh
  const activeCanvasLocation = useMemo(() => {
    if (!selectedLocationRecord) return undefined;
    if (selectedLocationRecord.kind === "room") {
      return (
        findAncestorByKind(selectedLocationRecord.id, "floor", locations) ?? selectedLocationRecord
      );
    }
    return selectedLocationRecord;
  }, [selectedLocationRecord, locations]);

  const visibleIds = useMemo(
    () => descendantsOf(activeCanvasLocation?.id ?? selectedLocation, locations),
    [activeCanvasLocation, selectedLocation, locations],
  );

  const visibleDevices = useMemo(
    () => devices.filter((device) => device.room_id != null && visibleIds.has(device.room_id)),
    [devices, visibleIds],
  );

  const savedLayout = useMemo(
    () => layouts.find((item) => item.location_id === activeCanvasLocation?.id),
    [layouts, activeCanvasLocation],
  );

  const activeElements = useMemo(() => {
    if (savedLayout) return savedLayout.elements;
    return synthesizeDefaultLayout(activeCanvasLocation, locations);
  }, [savedLayout, activeCanvasLocation, locations]);

  const {markers, unmappedDevices} = useMemo(
    () => resolveFloorMarkers(visibleDevices, activeElements, statusById),
    [visibleDevices, activeElements, statusById],
  );

  const {intraEdges, crossLinksByMarker} = useMemo(() => {
    if (!activeCanvasLocation || !topology) {
      return {intraEdges: [], crossLinksByMarker: new Map<string, CrossLocationLink[]>()};
    }
    return classifyFloorEdges(
      activeCanvasLocation.id,
      locations,
      devices,
      markers,
      topology.edges,
      statusById,
    );
  }, [activeCanvasLocation, locations, devices, markers, topology, statusById]);

  const siteBackboneEdges = useMemo(() => {
    if (!activeCanvasLocation || activeCanvasLocation.kind !== "site" || !topology) return [];
    return computeSiteBackboneEdges(
      activeCanvasLocation.id,
      locations,
      devices,
      topology.edges,
      statusById,
    );
  }, [activeCanvasLocation, locations, devices, topology, statusById]);

  const locationHealthById = useMemo(() => {
    const map = new Map<number, LocationHealthSummary>();
    for (const loc of locations) {
      if (loc.kind === "room" || loc.kind === "building") {
        map.set(loc.id, computeLocationHealth(loc.id, locations, devices, statusById));
      }
    }
    return map;
  }, [locations, devices, statusById]);

  const crossCount = useMemo(() => {
    let total = 0;
    for (const list of crossLinksByMarker.values()) total += list.length;
    return total;
  }, [crossLinksByMarker]);

  const activeMarker = markers.find((marker) => marker.key === selectedMarker);
  const selectedProblem = selectedDevice
    ? problems.find((problem) => problem.device_id === selectedDevice.id)
    : undefined;

  const selectedDeviceNeighbors = useMemo(() => {
    if (!selectedDevice || !topology) return [];
    return getDeviceNeighbors(selectedDevice, locations, devices, topology.edges, statusById);
  }, [selectedDevice, topology, locations, devices, statusById]);

  function selectLocation(locationId: number) {
    if (locationId === selectedLocation) return;
    const target = locations.find((item) => item.id === locationId);
    const targetKind =
      target?.kind === "room"
        ? (findAncestorByKind(target.id, "floor", locations)?.kind ?? target.kind)
        : target?.kind;
    if (designMode) {
      if (
        designDirty &&
        !window.confirm("Ada perubahan desain peta yang belum disimpan. Pindah lokasi dan buang perubahan?")
      ) {
        return;
      }
      setDesignDirty(false);
      setDesignMode(editMode && targetKind === "site");
    } else if (editMode && targetKind === "site") {
      setDesignMode(true);
    }
    setAddingDevice(false);
    setSelectedLocation(locationId);
    setSelectedDevice(null);
    setSelectedMarker(null);
    setZoom(1);
  }

  async function archiveDeviceFromMap(target: Device) {
    if (
      !window.confirm(
        `Arsipkan ${target.name}? Perangkat akan dihapus dari Peta dan menu Perangkat.`,
      )
    ) {
      return;
    }
    await api(`/devices/${target.id}`, {method: "DELETE"});
    setSelectedDevice(null);
    setInspectorOpen(false);
    setMessage(`${target.name} telah diarsipkan dari Peta & daftar Perangkat.`);
    await load();
  }

  function focusDevice(device: Device) {
    setSelectedDevice(device);
    setSelectedMarker(null);
    setInspectorTab("detail");
    setInspectorOpen(true);
    const locationId = findMapFloorLocation(device.room_id, locations) ?? device.room_id;
    if (locationId && locationId !== selectedLocation) {
      setSelectedLocation(locationId);
      setZoom(1);
    }
    const url = new URL(window.location.href);
    url.searchParams.set("device", String(device.id));
    window.history.replaceState({}, "", url);
  }

  function jumpToCrossLink(link: CrossLocationLink) {
    focusDevice(link.remoteDevice);
  }

  function togglePlacement(device: Device) {
    setPlacingIds((current) => {
      if (current.includes(device.id)) return current.filter((id) => id !== device.id);
      const first = devices.find((item) => item.id === current[0]);
      if (first && first.room_id !== device.room_id) {
        setMessage("Pilih perangkat dari ruang yang sama untuk penempatan massal.");
        return current;
      }
      return [...current, device.id];
    });
  }

  async function place(x: number, y: number) {
    if (user?.role !== "admin" || placingIds.length === 0) return;
    const selected = devices.filter((device) => placingIds.includes(device.id));
    if (selected.length === 1) {
      await api<Device>(`/devices/${selected[0].id}`, {
        method: "PATCH",
        body: JSON.stringify({floorplan_x: x, floorplan_y: y, physical_group: placementGroup}),
      });
    } else {
      await api<Device[]>("/devices/bulk-placement", {
        method: "PATCH",
        body: JSON.stringify({
          device_ids: placingIds,
          room_id: selected[0].room_id,
          floorplan_x: x,
          floorplan_y: y,
          physical_group: placementGroup,
        }),
      });
    }
    setMessage(`${selected.length} perangkat ditempatkan pada denah.`);
    setPlacingIds([]);
    setPlacementGroup("");
    await load();
  }

  async function moveDevice(
    deviceId: number,
    x: number,
    y: number,
    targetRackLabel?: string,
  ) {
    const payload: Record<string, unknown> = {
      floorplan_x: Number(x.toFixed(2)),
      floorplan_y: Number(y.toFixed(2)),
    };
    if (targetRackLabel) {
      payload.physical_group = targetRackLabel;
    }
    await api<Device>(`/devices/${deviceId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    setMessage(
      targetRackLabel
        ? `Perangkat dipindahkan ke ${targetRackLabel}.`
        : "Posisi perangkat diperbarui.",
    );
    await load();
  }

  async function resetDeviceAutoAnchor(device: Device) {
    await api<Device>(`/devices/${device.id}`, {
      method: "PATCH",
      body: JSON.stringify({floorplan_x: null, floorplan_y: null}),
    });
    setMessage(`${device.name} dikembalikan ke posisi otomatis ruangannya.`);
    await load();
  }

  async function confirmRoomMove({
    physicalGroup,
    physicalPosition,
  }: {
    physicalGroup: string;
    physicalPosition: string;
  }) {
    if (!pendingMove) return;
    setMovingRoom(true);
    setMoveError("");
    try {
      const updated = await api<Device>(`/devices/${pendingMove.device.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          room_id: pendingMove.targetRoom.id,
          location: pendingMove.targetRoom.name,
          physical_group: physicalGroup,
          physical_position: physicalPosition,
          floorplan_x: Number(pendingMove.x.toFixed(2)),
          floorplan_y: Number(pendingMove.y.toFixed(2)),
        }),
      });
      setSelectedDevice(updated);
      setMessage(
        `${pendingMove.device.name} dipindahkan ke ${pendingMove.targetRoom.name}.`,
      );
      setPendingMove(null);
      await load();
    } catch (reason) {
      setMoveError(
        reason instanceof ApiError ? reason.message : "Gagal memindahkan lokasi perangkat",
      );
    } finally {
      setMovingRoom(false);
    }
  }

  async function saveMapDesign(
    elements: MapElement[],
    gridSize: number,
    renamedLocations: Array<{id: number; name: string}>,
  ) {
    if (!activeCanvasLocation) return;
    for (const item of renamedLocations) {
      await api<Location>(`/locations/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({name: item.name}),
      });
    }
    await api<MapLayout>(`/locations/${activeCanvasLocation.id}/layout`, {
      method: "PUT",
      body: JSON.stringify({
        canvas_width: 1600,
        canvas_height: 1000,
        grid_size: gridSize,
        elements,
      }),
    });
    setDesignMode(false);
    setDesignDirty(false);
    setMessage(`Desain peta ${activeCanvasLocation.name} berhasil disimpan.`);
    await load();
  }

  async function createChildLocationFromBuilder(name: string): Promise<Location> {
    if (!activeCanvasLocation) throw new Error("Lokasi peta belum dipilih");
    const kind: LocationKind =
      activeCanvasLocation.kind === "site" ? "building" : "room";
    const created = await api<Location>("/locations", {
      method: "POST",
      body: JSON.stringify({
        name,
        kind,
        parent_id: activeCanvasLocation.id,
      }),
    });
    await load();
    return created;
  }

  async function renameChildLocationFromBuilder(locationId: number, name: string) {
    await api<Location>(`/locations/${locationId}`, {
      method: "PATCH",
      body: JSON.stringify({name}),
    });
    await load();
  }

  async function deleteChildLocationFromBuilder(location: Location) {
    await api(`/locations/${location.id}`, {method: "DELETE"});
    await load();
  }

  async function splitRoomFromBuilder(params: {
    roomId: number;
    originalName: string;
    newRoomName: string;
    moveDeviceIds: number[];
    buildNextElements: (newRoomId: number) => MapElement[];
    gridSize: number;
  }) {
    if (!activeCanvasLocation) return;
    const splitRes = await api<RoomSplitResult>(`/locations/${params.roomId}/split`, {
      method: "POST",
      body: JSON.stringify({
        new_room_name: params.newRoomName,
        rename_original: params.originalName,
        move_device_ids: params.moveDeviceIds,
      }),
    });
    const nextElements = params.buildNextElements(splitRes.new_room.id);
    await api<MapLayout>(`/locations/${activeCanvasLocation.id}/layout`, {
      method: "PUT",
      body: JSON.stringify({
        canvas_width: 1600,
        canvas_height: 1000,
        grid_size: params.gridSize,
        elements: nextElements,
      }),
    });
    setDesignDirty(false);
    setMessage(
      `Ruangan disekat menjadi ${splitRes.original_room.name} & ${splitRes.new_room.name} (${splitRes.moved_device_count} perangkat dipindah).`,
    );
    await load();
  }

  async function mergeRoomsFromBuilder(params: {
    targetRoomId: number;
    sourceRoomId: number;
    mergedName: string;
    nextElements: MapElement[];
    gridSize: number;
  }) {
    if (!activeCanvasLocation) return;
    const mergeRes = await api<RoomMergeResult>(`/locations/${params.targetRoomId}/merge`, {
      method: "POST",
      body: JSON.stringify({
        source_room_id: params.sourceRoomId,
        merged_name: params.mergedName,
      }),
    });
    await api<MapLayout>(`/locations/${activeCanvasLocation.id}/layout`, {
      method: "PUT",
      body: JSON.stringify({
        canvas_width: 1600,
        canvas_height: 1000,
        grid_size: params.gridSize,
        elements: params.nextElements,
      }),
    });
    setDesignDirty(false);
    setMessage(
      `Ruangan digabung menjadi ${mergeRes.merged_room.name} (${mergeRes.moved_device_count} perangkat dipindahkan).`,
    );
    await load();
  }

  const canDesignCurrentLocation =
    user?.role === "admin" &&
    activeCanvasLocation != null &&
    (activeCanvasLocation.kind === "floor" || activeCanvasLocation.kind === "site");

  const hasFloorMap =
    activeCanvasLocation != null &&
    activeCanvasLocation.kind !== "site" &&
    activeCanvasLocation.kind !== "building";

  if (user && user.role !== "admin") {
    return (
      <div className="grid gap-4 max-w-[640px]">
        <header>
          <p className={eyebrowClasses}>Operasional lapangan</p>
          <h1 className="m-0 text-ink-900 font-semibold text-[clamp(24px,2.4vw,30px)] leading-[1.2] tracking-[-0.02em]">
            Pencari Gangguan
          </h1>
        </header>
        <Notice
          tone="warning"
          mark="!"
          title="Denah fisik hanya tersedia untuk Administrator"
          description="Informasi letak ruang dan infrastruktur jaringan dibatasi untuk tim administrator. Gunakan menu Website untuk memantau status layanan"
        />
        <div>
          <Link className={buttonClasses({variant: "primary"})} href="/website">
            <Icon name="globe" />
            Buka Layanan Website
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Operasional lapangan"
        title="Pencari Gangguan"
        description="Lacak perangkat bermasalah pada peta ruangan dan gedung. Klik perangkat untuk melihat detail dan tindakan"
        actions={
          user?.role === "admin" ? (
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={segmentedTrackClasses}
                role="group"
                aria-label="Mode peta"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (
                      designMode &&
                      designDirty &&
                      !window.confirm("Batalkan perubahan tata letak peta yang belum disimpan?")
                    ) {
                      return;
                    }
                    setEditMode(false);
                    setDesignMode(false);
                    setDesignDirty(false);
                    setAddingDevice(false);
                  }}
                  className={segmentedItemClasses(!editMode)}
                >
                  Mode Lihat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditMode(true);
                    if (activeCanvasLocation?.kind === "site") {
                      setDesignMode(true);
                    }
                  }}
                  className={segmentedItemClasses(editMode)}
                >
                  <Icon name="edit" />
                  Mode Edit
                </button>
              </div>
              <button
                type="button"
                className={buttonClasses()}
                onClick={() => setManaging(true)}
              >
                Kelola lokasi
              </button>
            </div>
          ) : undefined
        }
      />

      {message && <Notice role="status" title="Peta diperbarui" description={message} />}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <LocationSwitcher
          locations={locations}
          devices={devices}
          statusById={statusById}
          selectedLocation={selectedLocation}
          className="min-w-0"
          onSelectLocation={(id) => selectLocation(id)}
        />

        <div className="flex flex-wrap items-center gap-2 shrink-0 max-[900px]:w-full max-[900px]:justify-between">
          <button
            type="button"
            onClick={() => {
              setInspectorTab("locations");
              setInspectorOpen(true);
            }}
            className={buttonClasses(undefined, "px-3 text-[13px] shrink-0")}
          >
            Jelajah lokasi
            {unmappedDevices.length > 0 && (
              <span className="px-1.5 rounded-full bg-blue-700 text-white text-[11px] font-medium tabular-nums leading-4">
                {unmappedDevices.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setInspectorTab("problems");
              setInspectorOpen(true);
            }}
            className={cn(
              "inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-[13px] font-medium cursor-pointer shrink-0 transition-colors duration-150",
              problems.length > 0
                ? "bg-danger-bg text-danger border-[#efbdb8] hover:bg-[#fde2df]"
                : "bg-surface text-ink-700 border-line-strong hover:bg-surface-subtle",
            )}
          >
            <span
              className={cn(
                "size-2 rounded-full shrink-0",
                problems.length > 0 ? "bg-danger" : "bg-success",
              )}
              aria-hidden="true"
            />
            {problems.length > 0 ? `${problems.length} gangguan aktif` : "Semua normal"}
          </button>
        </div>
      </div>

      {designMode && canDesignCurrentLocation && activeCanvasLocation ? (
        <MapBuilder
          key={`${activeCanvasLocation.id}-${savedLayout?.updated_at ?? "draft"}`}
          targetLocation={activeCanvasLocation}
          locations={locations}
          layouts={layouts}
          devices={visibleDevices}
          markers={markers}
          intraEdges={intraEdges}
          siteBackboneEdges={siteBackboneEdges}
          initialElements={activeElements}
          initialGridSize={savedLayout?.grid_size ?? 2}
          showLanConnections={showConnections}
          onToggleLanConnections={() => setShowConnections((value) => !value)}
          onDirtyChange={setDesignDirty}
          onCancel={() => {
            setDesignDirty(false);
            setDesignMode(false);
            if (activeCanvasLocation.kind === "site") {
              setEditMode(false);
            }
          }}
          onSwitchLocation={(id) => selectLocation(id)}
          onCreateChildLocation={createChildLocationFromBuilder}
          onRenameChildLocation={renameChildLocationFromBuilder}
          onDeleteChildLocation={deleteChildLocationFromBuilder}
          onSplitRoom={splitRoomFromBuilder}
          onMergeRooms={mergeRoomsFromBuilder}
          onSave={saveMapDesign}
        />
      ) : (
        <section
          className={cn(
            isFullscreen
              ? "fixed inset-3 z-[100] h-[calc(100dvh-24px)] flex flex-col bg-surface border border-line rounded-[10px] shadow-[0_24px_80px_rgba(3,19,31,0.34)] overflow-hidden max-[620px]:inset-0 max-[620px]:h-dvh max-[620px]:rounded-none"
              : cn(panelClasses, "w-full min-w-0"),
          )}
          aria-labelledby="floorplan-title"
        >
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-surface shrink-0">
            <div className="min-w-0 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h2 id="floorplan-title" className="m-0 text-[15px] font-semibold truncate">
                {activeCanvasLocation?.name ?? "Peta lokasi"}
              </h2>
              <span className="text-[12px] text-ink-500 tabular-nums">
                {hasFloorMap
                  ? `${markers.length} titik · ${visibleDevices.length} perangkat · ${intraEdges.length} jalur${crossCount > 0 ? ` · ${crossCount} lintas lantai` : ""}`
                  : `${visibleDevices.length} perangkat`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(activeCanvasLocation?.kind === "site" || hasFloorMap) && (
                <div
                  className={segmentedTrackClasses}
                  role="group"
                  aria-label="Lapisan tampilan peta"
                >
                  <button
                    type="button"
                    onClick={() => setShowConnections(false)}
                    className={segmentedItemClasses(!showConnections, "h-7 text-[12px]")}
                  >
                    Lihat Peta
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowConnections(true)}
                    className={segmentedItemClasses(
                      showConnections,
                      cn("h-7 text-[12px]", showConnections && "text-red-700"),
                    )}
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full shrink-0",
                        showConnections ? "bg-red-600" : "bg-ink-500/40",
                      )}
                      aria-hidden="true"
                    />
                    Jaringan LAN
                  </button>
                </div>
              )}

              {editMode && user?.role === "admin" && hasFloorMap && (
                <>
                  <button
                    type="button"
                    onClick={() => setAddingDevice((current) => !current)}
                    className={buttonClasses(
                      {variant: addingDevice ? "primary" : "default", size: "sm"},
                      "h-8 px-2.5 text-[12px]",
                    )}
                  >
                    <Icon name="plus" />
                    {addingDevice ? "Klik ruangan pada peta…" : "Tambah perangkat"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingDevice(false);
                      setDesignMode(true);
                    }}
                    className={buttonClasses({size: "sm"}, "h-8 px-2.5 text-[12px]")}
                  >
                    <Icon name="edit" />
                    Geser / Desain Ruangan
                  </button>
                </>
              )}

              {editMode && user?.role === "admin" && activeCanvasLocation?.kind === "site" && (
                <button
                  type="button"
                  onClick={() => setDesignMode(true)}
                  className={buttonClasses({variant: "primary", size: "sm"}, "h-8 px-2.5 text-[12px]")}
                >
                  <Icon name="edit" />
                  Geser / Desain Gedung
                </button>
              )}

              {hasFloorMap && (
                <>
                  <div
                    className="flex items-center border border-line-strong rounded-lg overflow-hidden bg-surface"
                    aria-label="Kontrol zoom denah"
                  >
                    <button
                      type="button"
                      className="w-7 h-8 border-0 bg-surface cursor-pointer text-[16px] hover:bg-blue-50"
                      onClick={() =>
                        setZoom((value) => Math.max(0.8, Number((value - 0.2).toFixed(2))))
                      }
                      aria-label="Perkecil denah"
                      title="Perkecil denah"
                    >
                      −
                    </button>
                    <span
                      className="min-w-12 text-center text-[12px] font-mono font-medium tabular-nums"
                      aria-live="polite"
                    >
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      className="w-7 h-8 border-0 bg-surface cursor-pointer text-[16px] hover:bg-blue-50"
                      onClick={() =>
                        setZoom((value) => Math.min(2.2, Number((value + 0.2).toFixed(2))))
                      }
                      aria-label="Perbesar denah"
                      title="Perbesar denah"
                    >
                      +
                    </button>
                  </div>

                  {zoom !== 1 && (
                    <button
                      type="button"
                      className={buttonClasses(
                        {size: "sm"},
                        "h-8 px-2 text-[12px]",
                      )}
                      onClick={() => setZoom(1)}
                    >
                      Reset
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setIsFullscreen((current) => !current)}
                className={buttonClasses(
                  {size: "sm"},
                  "h-8 px-3 text-[12px]",
                )}
                aria-label={isFullscreen ? "Keluar layar penuh" : "Layar penuh"}
                title={isFullscreen ? "Keluar layar penuh (Esc)" : "Perluas denah"}
              >
                <Icon name={isFullscreen ? "minimize" : "maximize"} />
                <span className="max-[620px]:hidden">
                  {isFullscreen ? "Keluar" : "Layar penuh"}
                </span>
              </button>
            </div>
          </div>

          {addingDevice && hasFloorMap && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-blue-50 border-b border-[#c6e0ef] text-blue-700 text-[12px] font-bold shrink-0">
              <span>
                Klik ruangan pada peta untuk menambahkan perangkat baru langsung di titik tersebut.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAddingDevice(false);
                    const firstRoom = locations.find(
                      (loc) => loc.kind === "room" && visibleIds.has(loc.id),
                    );
                    setWizardState({device: null, defaultRoomId: firstRoom?.id ?? null});
                  }}
                  className="px-2 py-0.5 rounded bg-blue-700 border border-blue-700 text-white text-[11px] font-bold cursor-pointer hover:bg-blue-800"
                >
                  Buka form langsung
                </button>
                <button
                  type="button"
                  onClick={() => setAddingDevice(false)}
                  className="px-2 py-0.5 rounded bg-white border border-[#9dc7e3] text-navy-900 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {placingIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-blue-50 border-b border-[#c6e0ef] text-blue-700 text-[12px] font-bold shrink-0">
              <span>
                Klik posisi pada denah untuk menempatkan {placingIds.length} perangkat.
              </span>
              <button
                type="button"
                onClick={() => setPlacingIds([])}
                className="px-2 py-0.5 rounded bg-white border border-[#9dc7e3] text-navy-900 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
              >
                Batal
              </button>
            </div>
          )}

          <div className={isFullscreen ? "flex-1 min-h-0 overflow-y-auto" : undefined}>
            {activeCanvasLocation?.kind === "site" ? (
              <SitePlanView
                site={activeCanvasLocation}
                elements={activeElements}
                buildings={orderedLocations.filter(
                  (item) =>
                    item.kind === "building" && item.parent_id === activeCanvasLocation.id,
                )}
                locations={locations}
                devices={devices}
                edges={topology?.edges ?? []}
                statusById={statusById}
                isAdmin={user?.role === "admin"}
                showConnections={showConnections}
                onSelectLocation={(id) => selectLocation(id)}
              />
            ) : activeCanvasLocation?.kind === "building" ? (
              <BuildingFloorIndex
                building={activeCanvasLocation}
                floors={orderedLocations.filter(
                  (item) =>
                    item.kind === "floor" && item.parent_id === activeCanvasLocation.id,
                )}
                layouts={layouts}
                locations={locations}
                devices={devices}
                statusById={statusById}
                isAdmin={user?.role === "admin"}
                onSelectFloor={(id) => selectLocation(id)}
                onManageLocations={() => setManaging(true)}
              />
            ) : activeCanvasLocation ? (
              activeElements.length > 0 ? (
                <FloorplanCanvas
                  elements={activeElements}
                  locations={locations}
                  devices={devices}
                  markers={markers}
                  intraEdges={intraEdges}
                  crossLinksByMarker={crossLinksByMarker}
                  locationHealthById={locationHealthById}
                  selectedDeviceId={selectedDevice?.id ?? null}
                  placingCount={placingIds.length}
                  addingDevice={addingDevice}
                  isAdmin={user?.role === "admin" && editMode}
                  showConnections={showConnections}
                  zoom={zoom}
                  hideToolbar
                  fullscreen={isFullscreen}
                  onZoomChange={setZoom}
                  onToggleConnections={() => setShowConnections((value) => !value)}
                  onPlace={(x, y) => void place(x, y)}
                  onAddDeviceAt={(x, y, roomLocationId) => {
                    setAddingDevice(false);
                    setWizardState({
                      device: null,
                      defaultRoomId: roomLocationId,
                      defaultCoords: {
                        x: Number(x.toFixed(2)),
                        y: Number(y.toFixed(2)),
                      },
                    });
                  }}
                  onMoveDevice={(id, x, y, rackLabel) => void moveDevice(id, x, y, rackLabel)}
                  onRequestMoveDeviceRoom={(device, targetRoom, x, y, suggestedRackLabel) => {
                    setMoveError("");
                    setPendingMove({device, targetRoom, x, y, suggestedRackLabel});
                  }}
                  onSelectDevice={(device) => focusDevice(device)}
                  onSelectMarker={(key) => {
                    setSelectedDevice(null);
                    setSelectedMarker(key);
                    setInspectorTab("detail");
                    setInspectorOpen(true);
                  }}
                  onJumpToCrossLink={jumpToCrossLink}
                />
              ) : (
                <div className="p-6">
                  <EmptyState
                    title={`Belum ada ruangan pada ${activeCanvasLocation.name}`}
                    description={
                      user?.role === "admin"
                        ? "Klik Desain Peta untuk menambahkan ruangan, tangga, koridor, dan rak secara visual."
                        : "Admin belum menyusun peta ruangan untuk lantai ini."
                    }
                  />
                </div>
              )
            ) : (
              <div className="p-6">
                <EmptyState
                  title="Belum ada lokasi terdaftar"
                  description="Admin dapat menambahkan Site, Gedung, dan Lantai lewat tombol Kelola lokasi."
                />
              </div>
            )}
          </div>

          {hasFloorMap && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-ink-500 bg-[#fafbfc] border-t border-line text-[11px] shrink-0 [&>span]:flex [&>span]:items-center [&>span]:gap-[5px]">
              <span>
                <i className="size-2 rounded-full bg-success" />
                Sehat
              </span>
              <span>
                <i className="size-2 rounded-full bg-[#c37816]" />
                Perlu perhatian
              </span>
              <span>
                <i className="size-2 rounded-full bg-danger" />
                Bermasalah
              </span>
              <span>
                <i className="w-4 h-[2.5px] bg-red-600" />
                Kabel LAN (Mode Jaringan LAN)
              </span>
              <span>Klik perangkat untuk detail &amp; tindakan</span>
              {user?.role === "admin" && editMode && (
                <span>Mode Edit aktif: seret perangkat ke ruangan lain atau ubah kabel LAN</span>
              )}
            </div>
          )}
        </section>
      )}

      {inspectorOpen && (
        <>
          <DrawerScrim label="Tutup Lokasi & tindakan" onClick={() => setInspectorOpen(false)} />
          <aside
            className={drawerClasses()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="inspector-drawer-title"
          >
            <header className={drawerHeaderClasses()}>
              <div>
                <h2 id="inspector-drawer-title" className={drawerTitleClasses()}>
                  Lokasi &amp; tindakan
                </h2>
                <p className={drawerSubtitleClasses()}>
                  {selectedDevice
                    ? `Detail ${selectedDevice.name}`
                    : activeMarker
                      ? "Daftar perangkat pada rak"
                      : inspectorTab === "problems"
                        ? `${problems.length} gangguan terdeteksi`
                        : "Hierarki lokasi & penempatan"}
                </p>
              </div>
              <button
                type="button"
                className={iconButtonClasses()}
                onClick={() => setInspectorOpen(false)}
                aria-label="Tutup panel"
              >
                <Icon name="close" />
              </button>
            </header>

            <div
              className={cn(segmentedTrackClasses, "grid grid-cols-3 p-1 mx-6 mt-4 shrink-0")}
              role="tablist"
              aria-label="Tampilan panel inspektor"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "detail"}
                onClick={() => setInspectorTab("detail")}
                className={segmentedItemClasses(inspectorTab === "detail", "justify-center")}
              >
                Detail
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "problems"}
                onClick={() => setInspectorTab("problems")}
                className={segmentedItemClasses(
                  inspectorTab === "problems",
                  "inline-flex items-center justify-center gap-1.5",
                )}
              >
                <span>Gangguan</span>
                {problems.length > 0 && (
                  <span className="px-[5px] rounded-full bg-danger text-white text-[10px] font-semibold tabular-nums leading-[1.35]">
                    {problems.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "locations"}
                onClick={() => setInspectorTab("locations")}
                className={segmentedItemClasses(
                  inspectorTab === "locations",
                  "inline-flex items-center justify-center gap-1.5",
                )}
              >
                <span>Lokasi</span>
                {unmappedDevices.length > 0 && (
                  <span
                    className="px-[5px] rounded-full bg-blue-700 text-white text-[10px] font-semibold tabular-nums leading-[1.35]"
                    title={`${unmappedDevices.length} perangkat belum dipetakan`}
                  >
                    {unmappedDevices.length}
                  </span>
                )}
              </button>
            </div>

            <div className={drawerBodyClasses()}>
              {inspectorTab === "detail" ? (
                selectedDevice ? (
                  <div className="grid gap-3.5">
                    <div className="grid gap-1.5">
                      <StatusBadge
                        status={
                          selectedProblem?.status ?? statusById.get(selectedDevice.id) ?? "unknown"
                        }
                      />
                      <h3 className="m-0 mt-1 text-[16px] font-bold text-ink-900 break-words">
                        {selectedDevice.name}
                      </h3>
                      <p className="m-0 text-blue-700 text-[12px] font-semibold leading-snug break-words">
                        {locationPathForId(selectedDevice.room_id, locations).join(" → ") ||
                          "Lokasi belum dicatat"}
                      </p>
                    </div>

                    <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-2.5 p-3 bg-surface-subtle/60 border border-line rounded-lg">
                      <div className="min-w-0">
                        <dt className="text-[11px] font-medium text-ink-500">
                          Label aset
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium text-ink-900 break-words">
                          {selectedDevice.asset_tag || "Belum ada"}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[11px] font-medium text-ink-500">
                          Alamat IP
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium font-mono tabular-nums text-ink-900 break-all">
                          {selectedDevice.prometheus_job === "none"
                            ? "Tidak dimonitor"
                            : selectedDevice.address || "—"}
                        </dd>
                      </div>
                      <div className="min-w-0 col-span-2">
                        <dt className="text-[11px] font-medium text-ink-500">
                          Terhubung ke (Kabel LAN)
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium text-ink-900 break-words">
                          {selectedDevice.uplink_type === "isp"
                            ? "ISP (Internet Utama)"
                            : selectedDevice.uplink_type === "device" && selectedDevice.uplink_device_id
                              ? `${devices.find((d) => d.id === selectedDevice.uplink_device_id)?.name ?? "Perangkat"}${selectedDevice.uplink_port_number ? ` · Port ${selectedDevice.uplink_port_number}` : ""}`
                              : "Belum dihubungkan"}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[11px] font-medium text-ink-500">
                          Rak / patokan
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium text-ink-900 break-words">
                          {selectedDevice.physical_group || "Belum ada"}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[11px] font-medium text-ink-500">
                          Posisi fisik
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium text-ink-900 break-words">
                          {selectedDevice.physical_position || "Belum ada"}
                        </dd>
                      </div>
                    </dl>

                    {selectedProblem?.issues.length ? (
                      <div className="grid gap-2">
                        <h3 className="m-0 font-bold text-[12.5px] text-ink-900">
                          Yang perlu diperiksa
                        </h3>
                        {selectedProblem.issues.map((issue, index) => (
                          <article
                            className={cn(
                              "grid grid-cols-[22px_minmax(0,1fr)] gap-2.5 p-2.5 border border-l-[3px] rounded-[5px]",
                              issue.severity === "critical"
                                ? "text-[#762018] bg-danger-bg border-[#efbdb8] border-l-danger"
                                : "border-[#ead09a] border-l-warning bg-warning-bg",
                            )}
                            key={`${issue.code}-${index}`}
                          >
                            <span className="size-5 grid place-items-center border border-current rounded-full text-[11px] font-black">
                              !
                            </span>
                            <div className="min-w-0">
                              <strong className="block text-[12.5px] font-bold break-words">
                                {issue.title}
                              </strong>
                              <p className="mt-[2px] mb-0 text-[11.5px] leading-snug break-words">
                                {issue.detail}
                              </p>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className={cn(mutedClasses, "m-0 text-[12px]")}>
                        Tidak ada masalah aktif pada pemeriksaan terbaru.
                      </p>
                    )}

                    {selectedDeviceNeighbors.length > 0 && (
                      <div className="grid gap-2">
                        <h3 className="m-0 font-bold text-[12.5px] text-ink-900">
                          Koneksi terhubung
                        </h3>
                        <div className="grid gap-1.5">
                          {selectedDeviceNeighbors.map((neighbor) =>
                            neighbor.remoteDevice ? (
                              <button
                                key={neighbor.edgeId}
                                type="button"
                                onClick={() => focusDevice(neighbor.remoteDevice!)}
                                className="w-full flex items-center justify-between gap-2 p-2 text-left bg-[#f8fafb] hover:bg-blue-50 border border-line rounded-[6px] cursor-pointer"
                              >
                                <span className="min-w-0">
                                  <strong className="block text-[12px] font-bold text-ink-900 truncate">
                                    {neighbor.remoteName}
                                  </strong>
                                  <small className="block text-[10.5px] text-ink-500 truncate">
                                    {neighbor.localPort || "port"} → {neighbor.remotePort || "port"}{" "}
                                    · {neighborScopeLabels[neighbor.scope]}
                                  </small>
                                </span>
                                <StatusBadge
                                  status={
                                    neighbor.status === "healthy" ? "online" : neighbor.status
                                  }
                                  label=""
                                />
                              </button>
                            ) : (
                              <div
                                key={neighbor.edgeId}
                                className="flex items-center justify-between gap-2 p-2 bg-[#f8fafb] border border-line rounded-[6px]"
                              >
                                <span className="min-w-0">
                                  <strong className="block text-[12px] font-bold text-ink-900 truncate">
                                    {neighbor.remoteName}
                                  </strong>
                                  <small className="block text-[10.5px] text-ink-500 truncate">
                                    {neighbor.localPort || "port"} → {neighbor.remotePort || "luar"}
                                  </small>
                                </span>
                                <StatusBadge status={neighbor.status} label="" />
                              </div>
                            ),
                          )}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2 pt-1">
                      <button
                        type="button"
                        className={buttonClasses(
                          {variant: "primary", size: "sm"},
                          "w-full text-[12px]",
                        )}
                        onClick={() => setDrawerDevice(selectedDevice)}
                      >
                        Buka detail kondisi
                      </button>
                      {user?.role === "admin" && (
                        <>
                          <button
                            type="button"
                            className={buttonClasses({size: "sm"}, "w-full text-[12px]")}
                            onClick={() => setEditingUplinkDevice(selectedDevice)}
                          >
                            Ubah Kabel LAN &amp; Port
                          </button>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              className={buttonClasses({size: "sm"}, "w-full text-[12px]")}
                              onClick={() => setWizardState({device: selectedDevice})}
                            >
                              <Icon name="edit" />
                              Edit perangkat
                            </button>
                            <button
                              type="button"
                              className={buttonClasses(
                                {size: "sm"},
                                "w-full text-[12px] text-danger border-[#efbdb8] hover:bg-danger-bg",
                              )}
                              onClick={() => void archiveDeviceFromMap(selectedDevice)}
                            >
                              <Icon name="trash" />
                              Hapus perangkat
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {user?.role === "admin" &&
                      (selectedDevice.floorplan_x != null ||
                        selectedDevice.floorplan_y != null) && (
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"}, "w-full text-[12px]")}
                          onClick={() => void resetDeviceAutoAnchor(selectedDevice)}
                        >
                          Kembalikan ke posisi otomatis ruangan
                        </button>
                      )}
                  </div>
                ) : activeMarker ? (
                  <div className="grid gap-2">
                    <div>
                      <h3 className="m-0 text-[14px] font-bold">
                        {activeMarker.devices[0].physical_group || "Perangkat berdekatan"}
                      </h3>
                      <p className="mt-1 mb-0 text-ink-500 text-[11.5px]">
                        Pilih perangkat untuk melihat label dan tindakan.
                      </p>
                    </div>
                    <div className="grid gap-1.5">
                      {activeMarker.devices.map((device) => (
                        <button
                          key={device.id}
                          type="button"
                          className="w-full grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 p-2 text-inherit bg-[#f8fafb] hover:bg-blue-50 border border-line rounded-[6px] text-left cursor-pointer"
                          onClick={() => focusDevice(device)}
                        >
                          <DeviceGlyph kind={device.kind} />
                          <span className="min-w-0">
                            <strong className="block font-bold text-[12.5px] truncate">
                              {device.name}
                            </strong>
                            <small className="block text-ink-500 text-[11px] truncate">
                              {device.asset_tag || device.address}
                            </small>
                          </span>
                          <StatusBadge status={statusById.get(device.id) ?? "unknown"} label="" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3 py-4 text-center">
                    <p className="m-0 text-[13px] font-semibold text-ink-700">
                      Belum ada perangkat dipilih
                    </p>
                    <p className="m-0 text-[12px] text-ink-500">
                      Klik salah satu perangkat pada denah untuk melihat lokasi fisik, koneksi, dan tindakannya.
                    </p>
                  </div>
                )
              ) : inspectorTab === "problems" ? (
                <div className="grid gap-2.5">
                  <p className="m-0 text-[11.5px] text-ink-500">
                    Kritis ditampilkan lebih dahulu. Klik item untuk fokus di peta.
                  </p>
                  {problems.length === 0 ? (
                    <EmptyState
                      title="Tidak ada gangguan aktif"
                      description="Seluruh pemeriksaan yang tersedia dalam kondisi normal."
                    />
                  ) : (
                    <div className="grid gap-2">
                      {problems.map((problem) => {
                        const isActive = selectedDevice?.id === problem.device_id;
                        return (
                          <button
                            key={problem.device_id}
                            type="button"
                            className={cn(
                              "w-full grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2.5 p-2.5 rounded-[6px] border text-left cursor-pointer transition-colors",
                              isActive
                                ? "bg-blue-50 border-blue-600"
                                : "bg-white border-line hover:bg-blue-50/70",
                            )}
                            onClick={() => {
                              const device = devices.find((item) => item.id === problem.device_id);
                              if (device) focusDevice(device);
                            }}
                          >
                            <div className="min-w-0 grid gap-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <StatusBadge status={problem.status} />
                                <strong className="font-bold text-[12.5px] text-ink-900 truncate">
                                  {problem.name}
                                </strong>
                              </div>
                              <small className="block text-ink-500 text-[11px] leading-snug break-words">
                                {problem.location_path.join(" / ") || "Lokasi belum dicatat"}
                              </small>
                              <small className="block text-ink-500 text-[10.5px] truncate">
                                {problem.asset_tag || problem.physical_group || problem.address}
                              </small>
                            </div>
                            <span className="grid place-items-center min-w-5 h-5 px-1 text-white bg-danger rounded-full text-[10px] font-black shrink-0">
                              {problem.issues.length || 1}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-4">
                  {unmappedDevices.length > 0 && (
                    <div className="pb-3 border-b border-line">
                      <PlacementPanel
                        devices={unmappedDevices}
                        selectedIds={placingIds}
                        group={placementGroup}
                        isAdmin={user?.role === "admin"}
                        onGroup={setPlacementGroup}
                        onToggle={(device) => {
                          togglePlacement(device);
                          setInspectorOpen(false);
                        }}
                      />
                    </div>
                  )}

                  <div>
                    <h3 className="m-0 mb-2 font-bold text-[12.5px] text-ink-900">
                      Jelajah lokasi
                    </h3>
                    <div className="grid gap-0.5">
                      {orderedLocations.map((location) => {
                        const health = computeLocationHealth(
                          location.id,
                          locations,
                          devices,
                          statusById,
                        );
                        const indentPx = Math.min(locationDepth(location, locations), 3) * 12 + 8;
                        return (
                          <button
                            key={location.id}
                            type="button"
                            className={cn(
                              "w-full flex items-center justify-between gap-2 pr-2 py-2 text-ink-700 border-0 rounded-[5px] text-left cursor-pointer hover:bg-blue-50",
                              selectedLocation === location.id
                                ? "text-navy-900 bg-blue-100"
                                : "bg-transparent",
                            )}
                            style={{paddingLeft: `${indentPx}px`}}
                            onClick={() => {
                              selectLocation(location.id);
                              setInspectorOpen(false);
                            }}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  "shrink-0 border-2",
                                  location.kind === "site"
                                    ? "size-2.5 rounded-full border-blue-700 bg-blue-700"
                                    : location.kind === "room"
                                      ? "size-2 rounded-[2px] border-ink-500"
                                      : "size-2.5 rounded-[2px] border-blue-700",
                                )}
                              />
                              <span className="min-w-0">
                                <strong className="block font-bold text-[12.5px] truncate">
                                  {location.name}
                                </strong>
                                <small className="block text-ink-500 text-[9.5px] uppercase tracking-[0.05em]">
                                  {locationLabels[location.kind]}
                                </small>
                              </span>
                            </span>
                            {health.total > 0 && (
                              <span className="flex items-center gap-1 shrink-0">
                                <span
                                  className={cn(
                                    "size-2 rounded-full",
                                    statusDotClasses[health.status],
                                  )}
                                  title={`${health.total} perangkat`}
                                />
                                {health.problemCount > 0 && (
                                  <span
                                    className={cn(
                                      "px-[5px] rounded-full text-[10px] font-extrabold text-white",
                                      health.critical > 0 ? "bg-danger" : "bg-[#c37816]",
                                    )}
                                  >
                                    {health.problemCount}
                                  </span>
                                )}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </>
      )}

      <DeviceHealthDrawer
        device={drawerDevice}
        allDevices={devices}
        onSelectDevice={(next) => setDrawerDevice(next)}
        onClose={() => setDrawerDevice(null)}
      />

      {wizardState && (
        <DeviceWizardDrawer
          device={wizardState.device}
          locations={locations}
          allDevices={devices}
          defaultRoomId={wizardState.defaultRoomId}
          defaultCoords={wizardState.defaultCoords}
          onClose={() => setWizardState(null)}
          onSaved={async (text, saved) => {
            setWizardState(null);
            setMessage(text);
            if (saved) setSelectedDevice(saved);
            await load();
          }}
        />
      )}

      {editingUplinkDevice && (
        <EditUplinkModal
          device={editingUplinkDevice}
          allDevices={devices}
          onClose={() => setEditingUplinkDevice(null)}
          onSaved={async (updated) => {
            setEditingUplinkDevice(null);
            setSelectedDevice(updated);
            setMessage(`Kabel LAN ${updated.name} diperbarui.`);
            await load();
          }}
        />
      )}

      {pendingMove && (
        <MoveDeviceRoomModal
          pending={pendingMove}
          locations={locations}
          saving={movingRoom}
          error={moveError}
          onCancel={() => {
            setPendingMove(null);
            setMoveError("");
          }}
          onConfirm={(opts) => void confirmRoomMove(opts)}
        />
      )}

      {managing && (
        <LocationManager
          locations={locations}
          devices={devices}
          activeCanvasLocation={activeCanvasLocation}
          onClose={() => setManaging(false)}
          onSaved={async (text) => {
            setMessage(text);
            await load();
          }}
        />
      )}
    </>
  );
}

function BuildingFloorIndex({
  building,
  floors,
  layouts,
  locations,
  devices,
  statusById,
  isAdmin,
  onSelectFloor,
  onManageLocations,
}: {
  building: Location;
  floors: Location[];
  layouts: MapLayout[];
  locations: Location[];
  devices: Device[];
  statusById: Map<number, HealthStatus>;
  isAdmin: boolean;
  onSelectFloor: (id: number) => void;
  onManageLocations: () => void;
}) {
  const layoutIds = new Set(layouts.map((item) => item.location_id));
  if (floors.length === 0) {
    return (
      <div className="p-6 grid justify-items-center gap-3">
        <EmptyState
          title={`Belum ada lantai di ${building.name}`}
          description="Tambahkan lantai dan ruang melalui menu Kelola lokasi."
        />
        {isAdmin && (
          <button
            type="button"
            className={buttonClasses({variant: "primary", size: "sm"})}
            onClick={onManageLocations}
          >
            <Icon name="plus" />
            Tambah lantai &amp; ruangan
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="p-4 grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-[13px] text-ink-600">
          Pilih lantai di <strong>{building.name}</strong> untuk melihat peta ruangan dan perangkat:
        </p>
        {isAdmin && (
          <button
            type="button"
            className={buttonClasses({size: "sm"})}
            onClick={onManageLocations}
          >
            Kelola lantai &amp; ruangan
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 max-[760px]:grid-cols-1 gap-3">
        {floors.map((floor) => {
          const health = computeLocationHealth(floor.id, locations, devices, statusById);
          const hasCustom = layoutIds.has(floor.id);
          return (
            <button
              key={floor.id}
              type="button"
              onClick={() => onSelectFloor(floor.id)}
              className="p-4 bg-[#fafbfc] hover:bg-blue-50 border border-line-strong rounded-[8px] text-left cursor-pointer grid gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[15px] font-semibold">{floor.name}</strong>
                <StatusBadge status={health.status === "healthy" ? "online" : health.status} />
              </div>
              <span className="text-[12px] text-ink-500">
                {health.total} perangkat · {health.problemCount} gangguan ·{" "}
                {hasCustom ? "Desain kustom tersimpan" : "Tata letak otomatis"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PlacementPanel({
  devices,
  selectedIds,
  group,
  isAdmin,
  onGroup,
  onToggle,
}: {
  devices: Device[];
  selectedIds: number[];
  group: string;
  isAdmin: boolean;
  onGroup: (value: string) => void;
  onToggle: (device: Device) => void;
}) {
  return (
    <div className="grid gap-2">
      <div>
        <h3 className="m-0 font-bold text-[12.5px] text-ink-900">Ruangan belum terpetakan</h3>
        <p className="mt-1 mb-0 text-ink-500 text-[11px]">
          {isAdmin
            ? "Tambahkan bentuk ruangan via Desain Peta agar otomatis menempel, atau klik peta secara manual."
            : "Perangkat akan otomatis tampil setelah ruangan digambar pada peta."}
        </p>
      </div>
      {isAdmin && devices.length > 0 && (
        <div className={fieldClasses}>
          <label htmlFor="placement-group" className={fieldLabelClasses}>
            Rak atau patokan bersama
          </label>
          <input
            id="placement-group"
            className={inputClasses}
            value={group}
            onChange={(event) => onGroup(event.target.value)}
            placeholder="Contoh: Rack 01"
          />
        </div>
      )}
      <div className="grid gap-1">
        {devices.map((device) => (
          <button
            key={device.id}
            type="button"
            className={cn(
              "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-[9px] items-center p-2 text-inherit border rounded-[5px] text-left cursor-pointer hover:bg-blue-50 hover:border-[#c5deec]",
              selectedIds.includes(device.id)
                ? "bg-blue-50 border-[#c5deec]"
                : "bg-transparent border-transparent",
            )}
            onClick={() => onToggle(device)}
            disabled={!isAdmin}
          >
            <DeviceGlyph kind={device.kind} />
            <span className="min-w-0">
              <strong className="block font-bold text-[12px] truncate">{device.name}</strong>
              <small className="block text-ink-500 text-[10px] truncate">
                {device.asset_tag || device.address}
              </small>
            </span>
            <span>{selectedIds.includes(device.id) ? "✓" : "+"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function LocationManager({
  locations,
  devices,
  activeCanvasLocation,
  onClose,
  onSaved,
}: {
  locations: Location[];
  devices: Device[];
  activeCanvasLocation: Location | undefined;
  onClose: () => void;
  onSaved: (text: string) => Promise<void>;
}) {
  const activeBuilding = useMemo(
    () =>
      activeCanvasLocation
        ? activeCanvasLocation.kind === "building"
          ? activeCanvasLocation
          : findAncestorByKind(activeCanvasLocation.id, "building", locations)
        : undefined,
    [activeCanvasLocation, locations],
  );

  const initialKind: LocationKind =
    activeCanvasLocation?.kind === "floor"
      ? "room"
      : activeCanvasLocation?.kind === "building"
        ? "floor"
        : locations.length
          ? "building"
          : "site";

  const expected: Partial<Record<LocationKind, LocationKind>> = {
    building: "site",
    floor: "building",
    room: "floor",
  };

  function defaultParentForKind(targetKind: LocationKind): number | null {
    const parentKind = expected[targetKind];
    if (!parentKind) return null;
    if (activeCanvasLocation?.kind === parentKind) return activeCanvasLocation.id;
    if (targetKind === "floor" && activeBuilding) return activeBuilding.id;
    if (targetKind === "building") {
      return (
        findAncestorByKind(activeCanvasLocation?.id ?? null, "site", locations)?.id ??
        locations.find((item) => item.kind === "site")?.id ??
        null
      );
    }
    return locations.find((item) => item.kind === parentKind)?.id ?? null;
  }

  const [name, setName] = useState("");
  const [kind, setKind] = useState<LocationKind>(initialKind);
  const [parentId, setParentId] = useState<number | null>(() => defaultParentForKind(initialKind));
  const [scope, setScope] = useState<"building" | "all">(activeBuilding ? "building" : "all");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editParentId, setEditParentId] = useState<number | null>(null);
  const [editSortOrder, setEditSortOrder] = useState<string>("0");
  const [savingEdit, setSavingEdit] = useState(false);
  const [error, setError] = useState("");

  const parents = locations.filter((item) => item.kind === expected[kind]);

  const deviceCountByRoom = useMemo(() => {
    const counts = new Map<number, number>();
    for (const dev of devices) {
      if (dev.room_id != null) {
        counts.set(dev.room_id, (counts.get(dev.room_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [devices]);

  const visibleLocations = useMemo(() => {
    const ordered = orderLocations(locations);
    if (scope === "all" || !activeBuilding) return ordered;
    const buildingScopeIds = descendantsOf(activeBuilding.id, locations);
    return ordered.filter((loc) => buildingScopeIds.has(loc.id));
  }, [activeBuilding, locations, scope]);

  async function add(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setError("");
    try {
      await api<Location>("/locations", {
        method: "POST",
        body: JSON.stringify({
          name: trimmed,
          kind,
          parent_id: kind === "site" ? null : parentId,
        }),
      });
      setName("");
      await onSaved(`${trimmed} berhasil ditambahkan.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Lokasi tidak dapat disimpan");
    }
  }

  function startEdit(location: Location) {
    setError("");
    setEditingId(location.id);
    setEditName(location.name);
    setEditParentId(location.parent_id);
    setEditSortOrder(String(location.sort_order));
  }

  async function saveEdit(event: FormEvent, location: Location) {
    event.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) {
      setError("Nama lokasi tidak boleh kosong");
      return;
    }
    const parsedOrder = Number.parseInt(editSortOrder, 10);
    const nextOrder = Number.isFinite(parsedOrder) ? parsedOrder : location.sort_order;
    setError("");
    setSavingEdit(true);
    try {
      const payload: Record<string, unknown> = {
        name: trimmed,
        sort_order: nextOrder,
      };
      if (location.kind !== "site") {
        payload.parent_id = editParentId;
      }
      await api<Location>(`/locations/${location.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setEditingId(null);
      await onSaved(`${trimmed} berhasil diperbarui.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Lokasi tidak dapat diubah");
    } finally {
      setSavingEdit(false);
    }
  }

  async function remove(location: Location) {
    if (!window.confirm(`Hapus ${location.name}?`)) return;
    setError("");
    try {
      await api(`/locations/${location.id}`, {method: "DELETE"});
      if (editingId === location.id) setEditingId(null);
      await onSaved(`${location.name} berhasil dihapus.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Lokasi tidak dapat dihapus");
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup pengaturan lokasi" onClick={onClose} />
      <section
        className={drawerClasses()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manager-title"
      >
        <header className={drawerHeaderClasses()}>
          <div>
            <h2 id="manager-title" className={drawerTitleClasses()}>
              Kelola hierarki lokasi
            </h2>
            <p className={drawerSubtitleClasses()}>
              Tambah, ubah nama, pindah lantai induk, atau hapus ruangan dan lantai.
            </p>
          </div>
          <button className={iconButtonClasses()} onClick={onClose} aria-label="Tutup">
            <Icon name="close" />
          </button>
        </header>
        <div className={drawerBodyClasses()}>
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}
          <form onSubmit={add} className="grid gap-3.5 pb-6">
            <h3 className="m-0 text-[15px] font-semibold text-ink-900">Tambah lokasi baru</h3>
            <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-3">
              <div className={fieldClasses}>
                <label htmlFor="location-kind" className={fieldLabelClasses}>
                  Jenis
                </label>
                <select
                  id="location-kind"
                  className={inputClasses}
                  value={kind}
                  onChange={(event) => {
                    const nextKind = event.target.value as LocationKind;
                    setKind(nextKind);
                    setParentId(defaultParentForKind(nextKind));
                  }}
                >
                  <option value="site">Site</option>
                  <option value="building">Gedung</option>
                  <option value="floor">Lantai</option>
                  <option value="room">Ruang</option>
                </select>
              </div>
              {kind !== "site" && (
                <div className={fieldClasses}>
                  <label htmlFor="location-parent" className={fieldLabelClasses}>
                    Induk
                  </label>
                  <select
                    id="location-parent"
                    className={inputClasses}
                    required
                    value={parentId ?? ""}
                    onChange={(event) => setParentId(Number(event.target.value))}
                  >
                    <option value="">Pilih induk</option>
                    {parents.map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.kind === "site"
                          ? item.name
                          : locationPathForId(item.id, locations).join(" → ")}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="flex items-end gap-2">
              <div className={cn(fieldClasses, "flex-1")}>
                <label htmlFor="location-name" className={fieldLabelClasses}>
                  Nama {locationLabels[kind].toLowerCase()}
                </label>
                <input
                  id="location-name"
                  className={inputClasses}
                  required
                  value={name}
                  placeholder={kind === "room" ? "Mis. Ruang NOC" : undefined}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <button className={buttonClasses({variant: "primary"})}>Tambah</button>
            </div>
          </form>

          <section className="pt-5 border-t border-line">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="m-0 text-[15px] font-semibold text-ink-900">Lokasi terdaftar</h3>
              {activeBuilding && (
                <div className={segmentedTrackClasses} role="group" aria-label="Cakupan daftar lokasi">
                  <button
                    type="button"
                    onClick={() => setScope("building")}
                    className={segmentedItemClasses(scope === "building")}
                  >
                    {activeBuilding.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope("all")}
                    className={segmentedItemClasses(scope === "all")}
                  >
                    Semua
                  </button>
                </div>
              )}
            </div>

            <div className="grid">
              {visibleLocations.map((location) => {
                const depth =
                  scope === "building" && activeBuilding
                    ? Math.max(0, locationDepth(location, locations) - locationDepth(activeBuilding, locations))
                    : locationDepth(location, locations);
                const isEditing = editingId === location.id;
                const roomDevices = location.kind === "room" ? (deviceCountByRoom.get(location.id) ?? 0) : 0;
                const editParentKind = expected[location.kind as LocationKind];
                const editParents = editParentKind
                  ? locations.filter((item) => item.kind === editParentKind)
                  : [];

                return (
                  <div key={location.id} className="border-b border-line last:border-b-0">
                    <div
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2"
                      style={{paddingLeft: `${depth * 14}px`}}
                    >
                      <div className="min-w-0">
                        <strong className="block font-medium text-[13px] text-ink-900 truncate">
                          {location.name}
                        </strong>
                        <small className="block text-ink-500 text-[11px] leading-4">
                          {locationLabels[location.kind]}
                          {roomDevices > 0 ? ` · ${roomDevices} perangkat` : ""}
                        </small>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          className={iconButtonClasses("size-8")}
                          aria-label={`Ubah ${location.name}`}
                          onClick={() => (isEditing ? setEditingId(null) : startEdit(location))}
                        >
                          <Icon name={isEditing ? "close" : "edit"} />
                        </button>
                        <button
                          type="button"
                          className={iconButtonClasses("size-8")}
                          aria-label={`Hapus ${location.name}`}
                          onClick={() => void remove(location)}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <form
                        onSubmit={(e) => void saveEdit(e, location)}
                        className="mb-2.5 p-3 bg-surface-subtle border border-line rounded-lg grid gap-2.5"
                        style={{marginLeft: `${depth * 14}px`}}
                      >
                        <div className={fieldClasses}>
                          <label htmlFor={`edit-name-${location.id}`} className={fieldLabelClasses}>
                            Nama
                          </label>
                          <input
                            id={`edit-name-${location.id}`}
                            className={cn(inputClasses, "h-8 bg-surface text-[13px]")}
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                          />
                        </div>
                        <div className="grid grid-cols-[1fr_84px] gap-2">
                          {location.kind !== "site" ? (
                            <div className={fieldClasses}>
                              <label htmlFor={`edit-parent-${location.id}`} className={fieldLabelClasses}>
                                Induk
                              </label>
                              <select
                                id={`edit-parent-${location.id}`}
                                className={cn(inputClasses, "h-8 bg-surface text-[13px]")}
                                required
                                value={editParentId ?? ""}
                                onChange={(e) => setEditParentId(Number(e.target.value))}
                              >
                                {editParents.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.kind === "site"
                                      ? item.name
                                      : locationPathForId(item.id, locations).join(" → ")}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <div />
                          )}
                          <div className={fieldClasses}>
                            <label htmlFor={`edit-order-${location.id}`} className={fieldLabelClasses}>
                              Urutan
                            </label>
                            <input
                              id={`edit-order-${location.id}`}
                              type="number"
                              className={cn(inputClasses, "h-8 bg-surface text-[13px] tabular-nums")}
                              value={editSortOrder}
                              onChange={(e) => setEditSortOrder(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            className={buttonClasses({size: "sm"})}
                            onClick={() => setEditingId(null)}
                            disabled={savingEdit}
                          >
                            Batal
                          </button>
                          <button
                            type="submit"
                            className={buttonClasses({variant: "primary", size: "sm"})}
                            disabled={savingEdit}
                          >
                            {savingEdit ? "Menyimpan…" : "Simpan"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </section>
    </>
  );
}
