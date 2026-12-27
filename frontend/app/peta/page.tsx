"use client";

import Link from "next/link";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {DeviceHealthDrawer} from "@/components/device-health-drawer";
import {DeviceWizardDrawer, kindLabels} from "@/components/device-wizard-drawer";
import {Icon} from "@/components/icons";
import {InfoTip} from "@/components/info-tip";
import {DeviceImpactModal} from "@/components/perangkat/device-impact-modal";
import {ReplaceDeviceModal} from "@/components/perangkat/replace-device-modal";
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
  iconButtonClasses,
  mutedClasses,
  panelClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant, useMonitoraDataRefresh} from "@/lib/events";
import {
  classifyFloorEdges,
  computeLocationHealth,
  descendantsOf,
  findAncestorByKind,
  findMapFloorLocation,
  getDeviceNeighbors,
  groupCrossLocationLinks,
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
  LocationSubtype,
  MapElement,
  MapElementPreset,
  MapLayout,
  ProblemLocator,
  RoomMergeResult,
  RoomSplitResult,
  Topology,
  User,
} from "@/lib/types";

type InspectorTab = "detail" | "problems";

const neighborScopeLabels: Record<DeviceNeighbor["scope"], string> = {
  same_floor: "Lantai sama",
  other_floor: "Lintas lantai",
  other_building: "Lintas gedung",
  unassigned: "Lokasi belum lengkap",
};

export default function ProblemLocatorPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [layouts, setLayouts] = useState<MapLayout[]>([]);
  const [presets, setPresets] = useState<MapElementPreset[]>([]);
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
  const [editMode, setEditMode] = useState(false);
  const [designMode, setDesignMode] = useState(false);
  const [designDirty, setDesignDirty] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const [addingDevice, setAddingDevice] = useState(false);
  const [placingStockDevice, setPlacingStockDevice] = useState<Device | null>(null);
  const [wizardState, setWizardState] = useState<{
    device: Device | null;
    defaultRoomId?: number | null;
    defaultCoords?: {x: number; y: number} | null;
    initialPlacementMode?: "map" | "stock";
    allowStockPick?: boolean;
  } | null>(null);
  const [editingUplinkDevice, setEditingUplinkDevice] = useState<Device | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingMove, setPendingMove] = useState<PendingRoomMove | null>(null);
  const [replacingDevice, setReplacingDevice] = useState<Device | null>(null);
  const [deletingImpactDevice, setDeletingImpactDevice] = useState<Device | null>(null);
  const [movingRoom, setMovingRoom] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [jumpHistory, setJumpHistory] = useState<
    Array<{locationId: number; locationName: string; deviceId: number | null}>
  >([]);
  const [pulsingDeviceId, setPulsingDeviceId] = useState<number | null>(null);
  const [outgoingOpen, setOutgoingOpen] = useState(false);

  const initializedUrlRef = useRef(false);

  const load = useCallback(async () => {
    const [locationData, layoutData, presetData, deviceData, topologyData, problemData, me] =
      await Promise.all([
        api<Location[]>("/locations"),
        api<MapLayout[]>("/locations/layouts"),
        api<MapElementPreset[]>("/locations/map-presets"),
        api<Device[]>("/devices"),
        api<Topology>("/topology"),
        api<ProblemLocator[]>("/operations/problems"),
        api<User>("/auth/me"),
      ]);
    setLocations(locationData);
    setLayouts(layoutData);
    setPresets(presetData);
    setDevices(deviceData);
    setTopology(topologyData);
    setProblems(problemData);
    setUser(me);

    const params = new URLSearchParams(window.location.search);
    const requested = Number(params.get("device"));
    const requestedLocationId = Number(params.get("lokasi"));
    const requestedPlaceStockId = Number(params.get("placeStock"));
    const requestedDevice = deviceData.find((item) => item.id === requested);
    const requestedLocation = locationData.find((item) => item.id === requestedLocationId);
    const requestedStockDevice = deviceData.find(
      (item) => item.id === requestedPlaceStockId && item.room_id == null && !item.archived_at,
    );
    if (requestedStockDevice && me.role === "admin" && !initializedUrlRef.current) {
      initializedUrlRef.current = true;
      const preferredSite =
        locationData.find((item) => item.kind === "site") ??
        locationData.find((item) => item.kind === "floor") ??
        locationData[0];
      setSelectedLocation((current) => current ?? preferredSite?.id ?? null);
      setPlacingStockDevice(requestedStockDevice);
      setEditMode(true);
    } else if (requestedDevice && !initializedUrlRef.current) {
      initializedUrlRef.current = true;
      setSelectedDevice(requestedDevice);
      setSelectedLocation(
        findMapFloorLocation(requestedDevice.room_id, locationData) ?? requestedDevice.room_id,
      );
      setInspectorTab("detail");
      setInspectorOpen(true);
    } else if (requestedLocation && !initializedUrlRef.current) {
      initializedUrlRef.current = true;
      setSelectedLocation(requestedLocation.id);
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

  useMonitoraDataRefresh(() => {
    void load();
  });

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

  useEffect(() => {
    if (pulsingDeviceId == null) return;
    const timer = window.setTimeout(() => setPulsingDeviceId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [pulsingDeviceId]);

  const presetsById = useMemo(
    () => new Map<number, MapElementPreset>(presets.map((p) => [p.id, p])),
    [presets],
  );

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

  const groupedCrossLinks = useMemo(
    () => groupCrossLocationLinks(crossLinksByMarker),
    [crossLinksByMarker],
  );

  const highlightedDeviceIds = useMemo(
    () => (pulsingDeviceId != null ? new Set([pulsingDeviceId]) : undefined),
    [pulsingDeviceId],
  );

  const activeMarker = markers.find((marker) => marker.key === selectedMarker);
  const selectedProblem = selectedDevice
    ? problems.find((problem) => problem.device_id === selectedDevice.id)
    : undefined;

  const selectedDeviceNeighbors = useMemo(() => {
    if (!selectedDevice || !topology) return [];
    return getDeviceNeighbors(selectedDevice, locations, devices, topology.edges, statusById);
  }, [selectedDevice, topology, locations, devices, statusById]);

  function selectLocation(locationId: number, options?: {skipHistory?: boolean}) {
    if (locationId === selectedLocation) return;
    const currentLayer = activeCanvasLocation?.kind === "site" ? 1 : 2;
    const target = locations.find((item) => item.id === locationId);
    const targetKind =
      target?.kind === "room"
        ? (findAncestorByKind(target.id, "floor", locations)?.kind ?? target.kind)
        : target?.kind;
    const targetLayer = targetKind === "site" ? 1 : 2;
    const layerChanged = currentLayer !== targetLayer;

    if (designMode) {
      if (
        designDirty &&
        !window.confirm("Ada perubahan desain peta yang belum disimpan. Pindah lokasi dan buang perubahan?")
      ) {
        return;
      }
      setDesignDirty(false);
      setDesignMode(false);
    }
    if (layerChanged && !placingStockDevice) {
      setEditMode(false);
      setDesignMode(false);
      setDesignDirty(false);
      setAddingDevice(false);
      setPlacingIds([]);
    }
    setAddingDevice(false);
    setSelectedLocation(locationId);
    setSelectedDevice(null);
    setSelectedMarker(null);
    setZoom(1);

    if (!options?.skipHistory) {
      const url = new URL(window.location.href);
      url.searchParams.delete("device");
      url.searchParams.set("lokasi", String(locationId));
      window.history.pushState({locationId}, "", url);
    }
  }

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const locParam = Number(params.get("lokasi"));
      const preferredSite =
        locations.find((item) => item.kind === "site") ??
        locations.find((item) => item.kind === "floor") ??
        locations[0];
      const nextId =
        locations.find((item) => item.id === locParam)?.id ?? preferredSite?.id ?? null;
      if (nextId != null && nextId !== selectedLocation) {
        const currentLayer = activeCanvasLocation?.kind === "site" ? 1 : 2;
        const target = locations.find((item) => item.id === nextId);
        const targetLayer = target?.kind === "site" ? 1 : 2;
        if (currentLayer !== targetLayer) {
          setEditMode(false);
          setDesignMode(false);
          setDesignDirty(false);
          setAddingDevice(false);
          setPlacingIds([]);
        }
        setSelectedLocation(nextId);
        setSelectedDevice(null);
        setSelectedMarker(null);
        setZoom(1);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [activeCanvasLocation?.kind, locations, selectedLocation]);

  async function removeDeviceFromMap(target: Device) {
    if (target.kind === "hypervisor") {
      const activeVms = devices.filter(
        (d) => !d.archived_at && d.parent_device_id === target.id,
      );
      if (activeVms.length > 0) {
        setMessage(
          `Server fisik ${target.name} masih memiliki ${activeVms.length} Mesin Virtual (VM) aktif. Hapus seluruh Mesin Virtual (VM) di menu Website terlebih dahulu.`,
        );
        return;
      }
    }
    const children = devices.filter(
      (d) => !d.archived_at && d.uplink_device_id === target.id,
    );
    if (children.length > 0) {
      setDeletingImpactDevice(target);
      return;
    }
    if (
      !window.confirm(
        `Hapus ${target.name} dari peta? Perangkat akan dikembalikan ke daftar Stok di menu Perangkat.`,
      )
    ) {
      return;
    }
    await api(`/devices/${target.id}`, {
      method: "PATCH",
      body: JSON.stringify({room_id: null}),
    });
    setSelectedDevice(null);
    setInspectorOpen(false);
    setMessage(`${target.name} telah dihapus dari peta dan dikembalikan ke Stok.`);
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
    if (activeCanvasLocation) {
      const targetLocId = findMapFloorLocation(link.remoteDevice.room_id, locations) ?? link.remoteDevice.room_id;
      if (targetLocId !== activeCanvasLocation.id) {
        setJumpHistory((prev) => [
          ...prev.slice(-7),
          {
            locationId: activeCanvasLocation.id,
            locationName: activeCanvasLocation.name,
            deviceId: link.localDevice.id,
          },
        ]);
      }
    }
    setShowConnections(true);
    setPulsingDeviceId(link.remoteDevice.id);
    focusDevice(link.remoteDevice);
  }

  function jumpBack() {
    const last = jumpHistory[jumpHistory.length - 1];
    if (!last) return;
    setJumpHistory((prev) => prev.slice(0, -1));
    setSelectedLocation(last.locationId);
    setZoom(1);
    const prevDevice = last.deviceId != null ? devices.find((d) => d.id === last.deviceId) : undefined;
    if (prevDevice) {
      setSelectedDevice(prevDevice);
      setSelectedMarker(null);
      setPulsingDeviceId(prevDevice.id);
    }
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
    if (activeCanvasLocation.kind === "site") {
      setEditMode(false);
    }
    setMessage(`Desain peta ${activeCanvasLocation.name} berhasil disimpan.`);
    await load();
  }

  async function createPresetFromBuilder(payload: {
    scope: "site" | "floor";
    label: string;
    color: string;
    width: number;
    height: number;
    image_data_url: string | null;
  }): Promise<MapElementPreset> {
    const created = await api<MapElementPreset>("/locations/map-presets", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setPresets((prev) => [...prev.filter((item) => item.id !== created.id), created]);
    return created;
  }

  async function deletePresetFromBuilder(presetId: number): Promise<void> {
    await api(`/locations/map-presets/${presetId}`, {method: "DELETE"});
    setPresets((prev) => prev.filter((item) => item.id !== presetId));
  }

  async function createChildLocationFromBuilder(
    name: string,
    subtype: LocationSubtype = "",
    parentBuildingId?: number,
    options?: {copyFloorsFrom?: number},
  ): Promise<Location> {
    if (subtype === "rooftop" && parentBuildingId) {
      const existingCount = locations.filter(
        (item) => item.kind === "floor" && item.parent_id === parentBuildingId,
      ).length;
      const created = await api<Location>("/locations", {
        method: "POST",
        body: JSON.stringify({
          name,
          kind: "floor",
          subtype: "rooftop",
          parent_id: parentBuildingId,
          sort_order: existingCount + 1,
        }),
      });
      await load();
      return created;
    }

    let parentId = activeCanvasLocation?.id ?? null;
    let kind: LocationKind = "room";
    if (!activeCanvasLocation || activeCanvasLocation.kind === "site") {
      kind = "building";
      if (!parentId) {
        const rootSite = await api<Location>("/locations", {
          method: "POST",
          body: JSON.stringify({name: "Kompleks Utama", kind: "site", parent_id: null}),
        });
        parentId = rootSite.id;
      }
    }
    const created = await api<Location>("/locations", {
      method: "POST",
      body: JSON.stringify({
        name,
        kind,
        subtype: kind === "building" ? subtype : "",
        parent_id: parentId,
      }),
    });
    if (kind === "building") {
      const sourceFloors = options?.copyFloorsFrom
        ? locations
            .filter((item) => item.kind === "floor" && item.parent_id === options.copyFloorsFrom)
            .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "id"))
        : [];
      if (sourceFloors.length > 0) {
        for (const floor of sourceFloors) {
          await api<Location>("/locations", {
            method: "POST",
            body: JSON.stringify({
              name: floor.name,
              kind: "floor",
              subtype: floor.subtype ?? "",
              parent_id: created.id,
              sort_order: floor.sort_order,
            }),
          });
        }
      } else {
        await api<Location>("/locations", {
          method: "POST",
          body: JSON.stringify({
            name: "Lantai 1",
            kind: "floor",
            parent_id: created.id,
            sort_order: 1,
          }),
        });
      }
    }
    await load();
    return created;
  }

  async function createFloorForBuilding(buildingId: number, floorName: string) {
    const existingCount = locations.filter(
      (item) => item.kind === "floor" && item.parent_id === buildingId,
    ).length;
    const created = await api<Location>("/locations", {
      method: "POST",
      body: JSON.stringify({
        name: floorName,
        kind: "floor",
        parent_id: buildingId,
        sort_order: existingCount + 1,
      }),
    });
    await load();
    setMessage(`Lantai "${created.name}" ditambahkan.`);
  }

  async function deleteFloorForBuilding(floor: Location) {
    await api(`/locations/${floor.id}?cascade=true`, {method: "DELETE"});
    await load();
    setMessage(`Lantai "${floor.name}" dihapus.`);
  }

  async function handleToggleEditFromPencil() {
    if (editMode) {
      setEditMode(false);
      setDesignMode(false);
      setDesignDirty(false);
      setAddingDevice(false);
      setPlacingIds([]);
      return;
    }
    setEditMode(true);
    if (!activeCanvasLocation) {
      try {
        const existingSite = locations.find((loc) => loc.kind === "site");
        if (existingSite) {
          setSelectedLocation(existingSite.id);
          setDesignMode(true);
        } else {
          const createdSite = await api<Location>("/locations", {
            method: "POST",
            body: JSON.stringify({name: "Kompleks Utama", kind: "site", parent_id: null}),
          });
          await load();
          setSelectedLocation(createdSite.id);
          setDesignMode(true);
        }
      } catch (err) {
        setMessage(err instanceof ApiError ? err.message : "Gagal menyiapkan peta kompleks.");
      }
      return;
    }
    if (activeCanvasLocation.kind === "site") {
      setDesignMode(true);
    }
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
            Denah Interaktif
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
        title="Denah Interaktif"
        description="Lihat posisi perangkat di setiap gedung dan ruangan serta lacak lokasi gangguan secara visual. Klik gedung untuk masuk ke denah di dalamnya"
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
          initialElements={activeElements}
          initialGridSize={savedLayout?.grid_size ?? 2}
          onDirtyChange={setDesignDirty}
          presets={presets}
          onCreatePreset={createPresetFromBuilder}
          onDeletePreset={deletePresetFromBuilder}
          onCancel={() => {
            setDesignDirty(false);
            setDesignMode(false);
            if (activeCanvasLocation.kind === "site") {
              setEditMode(false);
            }
          }}
          onSwitchLocation={(id) => selectLocation(id)}
          onCreateChildLocation={createChildLocationFromBuilder}
          onCreateFloorForBuilding={createFloorForBuilding}
          onDeleteFloorForBuilding={deleteFloorForBuilding}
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
            editMode && hasFloorMap && "ring-2 ring-amber-400 border-amber-300",
          )}
          aria-labelledby="floorplan-title"
        >
          <div
            className={cn(
              "px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 transition-colors",
              editMode && hasFloorMap ? "bg-amber-50/70 border-amber-200" : "bg-surface border-line",
            )}
          >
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
              {hasFloorMap && crossCount > 0 && (
                <button
                  type="button"
                  aria-expanded={outgoingOpen}
                  onClick={() => setOutgoingOpen((value) => !value)}
                  className={buttonClasses(
                    {size: "sm", variant: outgoingOpen ? "primary" : "default"},
                    "h-7 px-2.5 text-[12px]",
                  )}
                >
                  Koneksi keluar ({crossCount})
                </button>
              )}
              {(activeCanvasLocation?.kind === "site" || hasFloorMap) && (
                <div className="inline-flex items-center gap-1.5">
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
                        cn("h-7 text-[12px]", showConnections && "text-emerald-700"),
                      )}
                    >
                      <span
                        className={cn(
                          "size-2 rounded-full shrink-0",
                          showConnections ? "bg-emerald-600" : "bg-ink-500/40",
                        )}
                        aria-hidden="true"
                      />
                      Jaringan LAN
                    </button>
                  </div>
                  <InfoTip
                    label="mode tampilan peta"
                    align="right"
                    content="Lihat Peta: tampilan denah ruangan & perangkat. Jaringan LAN: meredupkan denah untuk menyorot arah garis kabel LAN (Hijau) dan Fiber Optik (Biru Terang); garis merah putus-putus menandakan jalur terputus."
                  />
                </div>
              )}

          {hasFloorMap && (
                <>
                  <div
                    className="flex items-center border border-line-strong rounded-lg overflow-hidden bg-surface"
                    aria-label="Kontrol zoom denah"
                  >
                    <button
                      type="button"
                      className="w-7 h-8 max-[640px]:w-10 max-[640px]:h-10 border-0 bg-surface cursor-pointer text-[16px] hover:bg-blue-50"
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
                      className="w-7 h-8 max-[640px]:w-10 max-[640px]:h-10 border-0 bg-surface cursor-pointer text-[16px] hover:bg-blue-50"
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

              {user?.role === "admin" && (activeCanvasLocation?.kind === "site" || hasFloorMap) && (
                <button
                  type="button"
                  onClick={() => void handleToggleEditFromPencil()}
                  aria-pressed={editMode}
                  aria-label={
                    activeCanvasLocation?.kind === "site"
                      ? "Edit peta kompleks"
                      : editMode
                        ? "Selesai edit denah lantai"
                        : "Edit denah lantai"
                  }
                  title={
                    activeCanvasLocation?.kind === "site"
                      ? "Edit peta kompleks"
                      : editMode
                        ? "Selesai mengedit denah lantai"
                        : "Edit denah & perangkat di lantai ini"
                  }
                  className={buttonClasses(
                    {size: "sm"},
                    cn(
                      "h-8 max-[640px]:h-10 max-[640px]:min-w-10 px-2.5 gap-1.5 text-[12px]",
                      editMode &&
                        "bg-amber-100 border-amber-400 text-amber-950 hover:bg-amber-200",
                    ),
                  )}
                >
                  <Icon name="edit" />
                  <span className="max-[620px]:hidden">
                    {editMode ? "Selesai Edit" : "Edit Denah"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsFullscreen((current) => !current)}
                className={buttonClasses(
                  {size: "sm"},
                  "h-8 max-[640px]:h-10 max-[640px]:min-w-10 px-3 text-[12px]",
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

          {editMode && user?.role === "admin" && hasFloorMap && activeCanvasLocation && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-950 text-[12px] shrink-0"
              role="region"
              aria-label="Kontrol mode edit denah"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Icon name="edit" className="size-3.5 text-amber-700 shrink-0" />
                  <span>
                    Mode edit —{" "}
                    {findAncestorByKind(activeCanvasLocation.id, "building", locations)?.name
                      ? `${findAncestorByKind(activeCanvasLocation.id, "building", locations)?.name} · `
                      : ""}
                    {activeCanvasLocation.name}
                  </span>
                </span>
                <span className="text-amber-800/90 font-normal">
                  Geser ikon perangkat untuk memindahkan posisi, atau gunakan tombol di kanan.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAddingDevice((current) => !current)}
                  className={buttonClasses(
                    {variant: addingDevice ? "primary" : "default", size: "sm"},
                    "h-7 px-2.5 text-[11.5px] bg-surface",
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
                  className={buttonClasses({size: "sm"}, "h-7 px-2.5 text-[11.5px] bg-surface")}
                >
                  <Icon name="edit" />
                  Ubah Bentuk Ruangan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditMode(false);
                    setAddingDevice(false);
                    setPlacingIds([]);
                  }}
                  className={buttonClasses({variant: "primary", size: "sm"}, "h-7 px-3 text-[11.5px]")}
                >
                  Selesai
                </button>
              </div>
            </div>
          )}

          {placingStockDevice && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-blue-50 border-b border-[#c6e0ef] text-blue-800 text-[12px] font-semibold shrink-0">
              <span>
                Pasang stok: <strong>{placingStockDevice.name}</strong> (
                {kindLabels[placingStockDevice.kind] ?? placingStockDevice.kind}) —{" "}
                {activeCanvasLocation?.kind === "site"
                  ? "Pilih gedung di peta untuk membuka denah lantai, atau buka form langsung."
                  : "Klik ruangan pada denah untuk menentukan titik penempatan."}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = placingStockDevice;
                    setPlacingStockDevice(null);
                    const url = new URL(window.location.href);
                    url.searchParams.delete("placeStock");
                    window.history.replaceState({}, "", url);
                    const firstRoom = locations.find(
                      (loc) => loc.kind === "room" && visibleIds.has(loc.id),
                    );
                    setWizardState({
                      device: target,
                      initialPlacementMode: "map",
                      defaultRoomId: firstRoom?.id ?? null,
                    });
                  }}
                  className="px-2 py-0.5 rounded bg-blue-700 border border-blue-700 text-white text-[11px] font-bold cursor-pointer hover:bg-blue-800"
                >
                  Buka form langsung
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlacingStockDevice(null);
                    const url = new URL(window.location.href);
                    url.searchParams.delete("placeStock");
                    window.history.replaceState({}, "", url);
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-[#9dc7e3] text-navy-900 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {addingDevice && hasFloorMap && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-blue-50 border-b border-[#c6e0ef] text-blue-700 text-[12px] font-bold shrink-0">
              <span>
                Klik ruangan pada peta untuk memasang stok atau menambahkan perangkat di titik tersebut.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAddingDevice(false);
                    const firstRoom = locations.find(
                      (loc) => loc.kind === "room" && visibleIds.has(loc.id),
                    );
                    setWizardState({
                      device: null,
                      defaultRoomId: firstRoom?.id ?? null,
                      allowStockPick: true,
                    });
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

          {editMode && hasFloorMap && unmappedDevices.length > 0 && placingIds.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-900 text-[12px] shrink-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <strong className="font-semibold">
                  {unmappedDevices.length} perangkat belum dipetakan:
                </strong>
                {unmappedDevices.slice(0, 6).map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => togglePlacement(dev)}
                    className="px-2 py-0.5 rounded bg-white border border-amber-300 text-amber-950 text-[11px] font-medium cursor-pointer hover:bg-amber-100"
                  >
                    + {dev.name}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingDevice(false);
                  setDesignMode(true);
                }}
                className="px-2 py-0.5 rounded bg-amber-900 text-white text-[11px] font-semibold border-0 cursor-pointer hover:bg-amber-950"
              >
                Gambar Ruangan
              </button>
            </div>
          )}

          {jumpHistory.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-blue-50/90 border-b border-blue-200 text-blue-900 text-[12px] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold truncate">
                  Melompat dari {jumpHistory[jumpHistory.length - 1].locationName}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={jumpBack}
                  className="px-2.5 py-0.5 rounded bg-white border border-blue-300 text-blue-900 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
                >
                  ← Kembali ke {jumpHistory[jumpHistory.length - 1].locationName}
                </button>
                <button
                  type="button"
                  onClick={() => setJumpHistory([])}
                  aria-label="Tutup banner kembali"
                  className="px-1.5 py-0.5 rounded bg-transparent border-0 text-blue-700 text-[13px] font-bold cursor-pointer hover:bg-blue-100"
                >
                  ×
                </button>
              </div>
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
                presetsById={presetsById}
                onSelectLocation={(id) => selectLocation(id)}
                onSelectDevice={(device) => focusDevice(device)}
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
                onCreateFirstFloor={async () => {
                  await createFloorForBuilding(activeCanvasLocation.id, "Lantai 1");
                }}
                onOpenSiteEditor={() => {
                  const site = locations.find((item) => item.kind === "site");
                  if (site) {
                    setSelectedLocation(site.id);
                    setEditMode(true);
                    setDesignMode(true);
                  }
                }}
              />
            ) : activeCanvasLocation ? (
              <FloorplanCanvas
                elements={activeElements}
                locations={locations}
                floorLocation={activeCanvasLocation}
                presetsById={presetsById}
                devices={devices}
                  markers={markers}
                  intraEdges={intraEdges}
                  crossLinksByMarker={crossLinksByMarker}
                  locationHealthById={locationHealthById}
                  selectedDeviceId={selectedDevice?.id ?? null}
                  highlightedDeviceIds={highlightedDeviceIds}
                  placingCount={placingIds.length}
                  addingDevice={addingDevice || Boolean(placingStockDevice)}
                  isAdmin={user?.role === "admin" && editMode}
                  showConnections={showConnections}
                  zoom={zoom}
                  hideToolbar
                  fullscreen={isFullscreen}
                  onZoomChange={setZoom}
                  onToggleConnections={() => setShowConnections((value) => !value)}
                  onPlace={(x, y) => void place(x, y)}
                  onAddDeviceAt={(x, y, roomLocationId) => {
                    if (placingStockDevice) {
                      const target = placingStockDevice;
                      setPlacingStockDevice(null);
                      const url = new URL(window.location.href);
                      url.searchParams.delete("placeStock");
                      window.history.replaceState({}, "", url);
                      setWizardState({
                        device: target,
                        initialPlacementMode: "map",
                        defaultRoomId: roomLocationId,
                        defaultCoords: {
                          x: Number(x.toFixed(2)),
                          y: Number(y.toFixed(2)),
                        },
                      });
                      return;
                    }
                    setAddingDevice(false);
                    setWizardState({
                      device: null,
                      allowStockPick: true,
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
              <div className="p-6 grid justify-items-center gap-3">
                <EmptyState
                  title="Belum ada peta kompleks"
                  description="Klik tombol pensil lalu seret komponen Gedung dari panel kiri untuk mulai membangun peta."
                />
                {user?.role === "admin" && (
                  <button
                    type="button"
                    className={buttonClasses({variant: "primary"})}
                    onClick={() => void handleToggleEditFromPencil()}
                  >
                    <Icon name="edit" />
                    Mulai Buat Peta
                  </button>
                )}
              </div>
            )}
          </div>

          {hasFloorMap && outgoingOpen && groupedCrossLinks.length > 0 && (
            <div className="px-4 py-3 bg-[#f8fafc] border-t border-line grid gap-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[12px] font-bold text-ink-900">
                  Koneksi keluar denah ({crossCount} kabel lintas lantai/gedung)
                </strong>
                <button
                  type="button"
                  onClick={() => setOutgoingOpen(false)}
                  className="px-2 py-0.5 rounded bg-white border border-line text-ink-600 text-[11px] font-semibold cursor-pointer hover:bg-surface-subtle"
                >
                  Tutup
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {groupedCrossLinks.map((group) => (
                  <div
                    key={group.key}
                    className="p-2.5 rounded-lg bg-white border border-line grid gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-ink-900 truncate">
                        {group.direction === "up"
                          ? "↑ "
                          : group.direction === "down"
                            ? "↓ "
                            : "→ "}
                        {group.targetGroupLabel}
                      </span>
                      <span className="text-[11px] font-semibold text-ink-500 shrink-0">
                        {group.links.length} kabel
                      </span>
                    </div>
                    <div className="grid gap-1">
                      {group.links.map((link) => {
                        const dotColor =
                          !link.active || link.status === "critical"
                            ? "bg-danger"
                            : link.status === "warning"
                              ? "bg-[#c37816]"
                              : link.status === "healthy"
                                ? "bg-success"
                                : "bg-ink-500";
                        return (
                          <div
                            key={link.edgeId}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-surface-subtle/70 border border-line/70 text-[11px]"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={cn("size-2 rounded-full shrink-0", dotColor)} />
                              <span
                                title={link.media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                                className={cn(
                                  "px-1 py-[0.5px] rounded text-[9px] font-extrabold shrink-0",
                                  link.media === "fiber"
                                    ? "bg-sky-100 text-sky-800"
                                    : "bg-emerald-100 text-emerald-800",
                                )}
                              >
                                {link.media === "fiber" ? "Fiber" : "LAN"}
                              </span>
                              <span className="truncate font-medium text-ink-800">
                                {link.localDevice.name} ({link.sourcePort || "—"}) ↔{" "}
                                {link.remoteDevice.name} ({link.targetPort || "—"})
                              </span>
                              {link.utilizationPercent != null && (
                                <span className="text-ink-500 font-mono text-[10px] shrink-0">
                                  {link.utilizationPercent}%
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => jumpToCrossLink(link)}
                              className="px-2 py-0.5 rounded bg-white border border-line text-blue-700 text-[11px] font-bold cursor-pointer hover:bg-blue-50 shrink-0"
                            >
                              Buka →
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasFloorMap && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-ink-500 bg-[#fafbfc] border-t border-line text-[11px] shrink-0 [&>span]:flex [&>span]:items-center [&>span]:gap-[5px]">
              <span>
                <i className="size-2 rounded-full bg-success" />
                Normal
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
                <i className="w-4 h-[2.5px] rounded-full bg-[#16a34a]" />
                Kabel LAN
              </span>
              <span>
                <i className="w-4 h-[3px] rounded-full bg-[#0ea5e9]" />
                Kabel Fiber Optik
              </span>
              <span>
                <i className="w-4 h-0 border-t-[2.5px] border-dashed border-[#dc2626]" />
                Jalur Terputus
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
                      : `${problems.length} gangguan terdeteksi`}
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
              className={cn(segmentedTrackClasses, "grid grid-cols-2 p-1 mx-6 max-[620px]:mx-4 mt-4 shrink-0")}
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
                      <div className="min-w-0 col-span-2">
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
                          Terhubung ke ({selectedDevice.uplink_media === "fiber" ? "Fiber Optik" : "Kabel LAN"})
                        </dt>
                        <dd className="m-0 mt-0.5 text-[13px] font-medium text-ink-900 break-words flex items-center gap-1.5 flex-wrap">
                          {selectedDevice.uplink_type === "isp"
                            ? "ISP (Internet Utama)"
                            : selectedDevice.uplink_type === "device" && selectedDevice.uplink_device_id
                              ? `${devices.find((d) => d.id === selectedDevice.uplink_device_id)?.name ?? "Perangkat"}${selectedDevice.uplink_port_number ? ` · Port ${selectedDevice.uplink_port_number}` : ""}`
                              : "Belum dihubungkan"}
                          {(selectedDevice.uplink_type === "isp" ||
                            (selectedDevice.uplink_type === "device" && selectedDevice.uplink_device_id)) && (
                            <span
                              title={selectedDevice.uplink_media === "fiber" ? "Kabel Fiber Optik" : "Kabel LAN (Tembaga)"}
                              className={cn(
                                "px-1.5 py-0.5 rounded text-[10px] font-bold",
                                selectedDevice.uplink_media === "fiber"
                                  ? "bg-sky-100 text-sky-800"
                                  : "bg-emerald-100 text-emerald-800",
                              )}
                            >
                              {selectedDevice.uplink_media === "fiber" ? "Fiber" : "LAN"}
                            </span>
                          )}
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

                    {selectedDevice.port_occupancy && selectedDevice.port_occupancy.length > 0 && (
                      <div className="grid gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="m-0 font-bold text-[12.5px] text-ink-900">
                            Status Port Fisik (Sinkron SNMP &amp; Peta)
                          </h3>
                          <span className="text-[11px] font-mono text-ink-600">
                            {selectedDevice.active_port_count ?? 0}/
                            {selectedDevice.port_occupancy.length} aktif
                          </span>
                        </div>
                        <div className="grid gap-1 max-h-52 overflow-y-auto pr-0.5">
                          {selectedDevice.port_occupancy.map((slot) => {
                            const badgeCls =
                              slot.state === "isp"
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : slot.state === "mapped"
                                  ? "bg-success-bg text-success border-success/25"
                                  : slot.state === "snmp_active"
                                    ? "bg-warning-bg text-warning border-warning/30"
                                    : "bg-surface-subtle text-ink-500 border-line";
                            const badgeText =
                              slot.state === "isp"
                                ? "WAN / ISP"
                                : slot.state === "mapped"
                                  ? slot.occupant_device_name || "Terpakai"
                                  : slot.state === "snmp_active"
                                    ? "Aktif (SNMP)"
                                    : "Kosong";
                            return (
                              <div
                                key={slot.port_number}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-line bg-surface text-[11.5px]"
                              >
                                <span className="min-w-0 truncate font-medium text-ink-800">
                                  P{slot.port_number}
                                  {slot.if_name && slot.if_name !== `Port ${slot.port_number}`
                                    ? ` · ${slot.if_name}`
                                    : ""}
                                </span>
                                <span
                                  className={cn(
                                    "shrink-0 max-w-[140px] truncate px-1.5 py-0.5 rounded border text-[10px] font-semibold",
                                    badgeCls,
                                  )}
                                >
                                  {badgeText}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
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
                            className={buttonClasses(
                              {size: "sm"},
                              "w-full text-[12px] border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                            )}
                            onClick={() => {
                              const locPath = locationPathForId(
                                selectedDevice.room_id,
                                locations,
                              ).join(" / ");
                              setInspectorOpen(false);
                              openMonitoraAssistant({
                                newSession: true,
                                context: {
                                  page: "/peta",
                                  device_id: selectedDevice.id,
                                  device_name: selectedDevice.name,
                                  location_name: locPath || undefined,
                                },
                                prompt: `Diagnosa kondisi perangkat "${selectedDevice.name}"${locPath ? ` di ${locPath}` : ""}. Jalankan uji koneksi live (live probe) dan cek jalur topologi hulu-hilirnya.`,
                              });
                            }}
                          >
                            <Icon name="sparkles" className="w-3.5 h-3.5" />
                            Diagnosa AI
                          </button>
                          <details className="rounded-lg border border-line bg-surface-subtle/40 overflow-hidden">
                            <summary className="px-3 py-2 text-[12px] font-semibold text-ink-800 cursor-pointer select-none hover:bg-surface-subtle">
                              Kelola &amp; Ubah Perangkat
                            </summary>
                            <div className="p-2.5 pt-2 border-t border-line grid gap-2 bg-surface">
                              <div className="grid grid-cols-2 max-[360px]:grid-cols-1 gap-2">
                                <button
                                  type="button"
                                  className={buttonClasses({size: "sm"}, "w-full text-[12px]")}
                                  onClick={() => setEditingUplinkDevice(selectedDevice)}
                                >
                                  Ubah Kabel LAN &amp; Port
                                </button>
                                <button
                                  type="button"
                                  className={buttonClasses({size: "sm"}, "w-full text-[12px]")}
                                  onClick={() => setReplacingDevice(selectedDevice)}
                                >
                                  Ganti perangkat
                                </button>
                              </div>
                              <div className="grid grid-cols-2 max-[360px]:grid-cols-1 gap-2">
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
                                  onClick={() => void removeDeviceFromMap(selectedDevice)}
                                >
                                  <Icon name="trash" />
                                  Hapus dari peta
                                </button>
                              </div>
                              {(selectedDevice.floorplan_x != null ||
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
                          </details>
                        </>
                      )}
                    </div>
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
                              {device.address}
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
              ) : (
                <div className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="m-0 text-[11.5px] text-ink-500">
                      Kritis ditampilkan lebih dahulu. Klik item untuk fokus di peta.
                    </p>
                    {user?.role === "admin" && problems.length > 0 && (
                      <button
                        type="button"
                        className={buttonClasses(
                          {size: "sm"},
                          "text-[11.5px] border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                        )}
                        onClick={() => {
                          setInspectorOpen(false);
                          openMonitoraAssistant({
                            newSession: true,
                            context: {page: "/peta"},
                            prompt:
                              "Analisis akar masalah (RCA) dari seluruh gangguan yang sedang tampil di Denah Interaktif (/peta). Urutkan titik lokasi fisik dan nomor port yang harus dicek lebih dahulu.",
                          });
                        }}
                      >
                        <Icon name="sparkles" className="w-3.5 h-3.5" />
                        Analisis Semua (AI)
                      </button>
                    )}
                  </div>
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
                                {problem.physical_group || problem.address}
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
              )}
            </div>
          </aside>
        </>
      )}

      <DeviceHealthDrawer
        device={drawerDevice}
        allDevices={devices}
        isAdmin={user?.role === "admin"}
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
          initialPlacementMode={wizardState.initialPlacementMode}
          allowStockPick={wizardState.allowStockPick}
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

      {replacingDevice && (
        <ReplaceDeviceModal
          device={replacingDevice}
          allDevices={devices}
          onClose={() => setReplacingDevice(null)}
          onReplaced={async (res, text) => {
            setReplacingDevice(null);
            setSelectedDevice(res.replacement);
            setMessage(text);
            await load();
          }}
        />
      )}

      {deletingImpactDevice && (
        <DeviceImpactModal
          mode="delete"
          device={deletingImpactDevice}
          childrenDevices={devices.filter(
            (d) => !d.archived_at && d.uplink_device_id === deletingImpactDevice.id,
          )}
          onCancel={() => setDeletingImpactDevice(null)}
          onConfirm={async () => {
            await api(`/devices/${deletingImpactDevice.id}`, {
              method: "PATCH",
              body: JSON.stringify({room_id: null}),
            });
            setMessage(
              `${deletingImpactDevice.name} telah dihapus dari peta dan dikembalikan ke Stok.`,
            );
            setDeletingImpactDevice(null);
            setSelectedDevice(null);
            setInspectorOpen(false);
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
  onCreateFirstFloor,
  onOpenSiteEditor,
}: {
  building: Location;
  floors: Location[];
  layouts: MapLayout[];
  locations: Location[];
  devices: Device[];
  statusById: Map<number, HealthStatus>;
  isAdmin: boolean;
  onSelectFloor: (id: number) => void;
  onCreateFirstFloor: () => Promise<void>;
  onOpenSiteEditor: () => void;
}) {
  const layoutIds = new Set(layouts.map((item) => item.location_id));
  if (floors.length === 0) {
    return (
      <div className="p-6 grid justify-items-center gap-3">
        <EmptyState
          title={`Belum ada lantai di ${building.name}`}
          description="Tambahkan Lantai 1 agar Anda dapat langsung menggambar denah ruangan dan perangkat."
        />
        {isAdmin && (
          <button
            type="button"
            className={buttonClasses({variant: "primary", size: "sm"})}
            onClick={() => void onCreateFirstFloor()}
          >
            <Icon name="plus" />
            Buat Lantai 1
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
            onClick={onOpenSiteEditor}
          >
            Edit gedung di Studio Peta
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
