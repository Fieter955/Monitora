import type {
  Device,
  Location,
  LocationKind,
  MapElement,
  NetworkRole,
  TopologyEdge,
  TopologyNode,
} from "@/lib/types";

export type HealthStatus = "healthy" | "warning" | "critical" | "unknown";

export const locationLabels: Record<LocationKind, string> = {
  site: "Site",
  building: "Gedung",
  floor: "Lantai",
  room: "Ruang",
};

export const severityWeight: Record<HealthStatus, number> = {
  critical: 2,
  warning: 1,
  healthy: 0,
  unknown: -1,
};

const roleWeight: Record<NetworkRole, number> = {
  gateway: 0,
  distribution: 1,
  access: 2,
  endpoint: 3,
};

export interface LocationHealthSummary {
  total: number;
  healthy: number;
  warning: number;
  critical: number;
  unknown: number;
  problemCount: number;
  status: HealthStatus;
}

export interface FloorMarker {
  key: string;
  x: number;
  y: number;
  devices: Device[];
  status: HealthStatus;
}

export interface IntraFloorEdge {
  id: string;
  sourceMarkerKey: string;
  targetMarkerKey: string;
  sourceDeviceId: number;
  targetDeviceId: number;
  sourceDeviceName: string;
  targetDeviceName: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  sourcePort: string;
  targetPort: string;
  origin: string;
  media: "lan" | "fiber";
  active: boolean;
  utilizationPercent: number | null;
  status: HealthStatus;
}

export interface CrossLocationLink {
  edgeId: string;
  localMarkerKey: string;
  markerX: number;
  markerY: number;
  localDevice: Device;
  remoteDevice: Device;
  direction: "up" | "down" | "building" | "other";
  edgeSide: "top" | "bottom" | "left" | "right";
  targetGroupLabel: string;
  targetLabel: string;
  targetLocationId: number | null;
  sourcePort: string;
  targetPort: string;
  media: "lan" | "fiber";
  active: boolean;
  utilizationPercent: number | null;
  status: HealthStatus;
}

export interface CrossLocationGroup {
  key: string;
  targetLocationId: number | null;
  targetGroupLabel: string;
  direction: CrossLocationLink["direction"];
  worstStatus: HealthStatus;
  links: CrossLocationLink[];
}

export interface SiteBackboneLinkItem {
  edgeId: string;
  sourceDevice: Device;
  targetDevice: Device;
  sourcePort: string;
  targetPort: string;
  media: "lan" | "fiber";
  active: boolean;
  utilizationPercent: number | null;
  status: HealthStatus;
}

export interface SiteBackboneEdge {
  key: string;
  buildingAId: number;
  buildingBId: number;
  links: SiteBackboneLinkItem[];
  status: HealthStatus;
  maxUtilization: number | null;
  activeCount: number;
  hasFiber: boolean;
}

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DeviceNeighbor {
  edgeId: string;
  localPort: string;
  remotePort: string;
  remoteDevice: Device | null;
  remoteName: string;
  remoteLocationPath: string[];
  scope: "same_floor" | "other_floor" | "other_building" | "unassigned";
  active: boolean;
  utilizationPercent: number | null;
  status: HealthStatus;
}

export interface FloorGroupBox {
  id: string;
  locationId: number | null;
  name: string;
  buildingId: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  status: HealthStatus;
  deviceCount: number;
}

export interface BuildingGroupBox {
  id: string;
  locationId: number | null;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  status: HealthStatus;
  floors: FloorGroupBox[];
}

export interface GroupedTopologyLayout {
  positions: Record<number, {x: number; y: number}>;
  buildings: BuildingGroupBox[];
  width: number;
  height: number;
}

/** Mengembalikan status terburuk dari daftar status kesehatan. */
export function worstHealth(statuses: HealthStatus[]): HealthStatus {
  if (statuses.length === 0) return "unknown";
  let best = statuses[0];
  for (const current of statuses) {
    if ((severityWeight[current] ?? -1) > (severityWeight[best] ?? -1)) {
      best = current;
    }
  }
  return best;
}

/** Label bahasa Indonesia untuk status kesehatan perangkat atau lokasi. */
export function healthLabel(status: string): string {
  if (status === "healthy") return "sehat";
  if (status === "critical") return "bermasalah";
  if (status === "warning") return "perlu perhatian";
  return "belum diketahui";
}

/** Mengurutkan daftar lokasi secara hierarkis berdasarkan sort_order dan nama. */
export function orderLocations(locations: Location[]): Location[] {
  const result: Location[] = [];
  const visit = (parent: number | null) =>
    locations
      .filter((item) => item.parent_id === parent)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "id"))
      .forEach((item) => {
        result.push(item);
        visit(item.id);
      });
  visit(null);
  return result;
}

/** Mengumpulkan seluruh ID lokasi turunan dari lokasi terpilih (termasuk dirinya sendiri). */
export function descendantsOf(selected: number | null, locations: Location[]): Set<number> {
  if (selected == null) return new Set<number>();
  const result = new Set<number>([selected]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of locations) {
      if (item.parent_id != null && result.has(item.parent_id) && !result.has(item.id)) {
        result.add(item.id);
        changed = true;
      }
    }
  }
  return result;
}

/** Menyusun path nama lokasi dari root hingga ID lokasi yang diminta. */
export function locationPathForId(id: number | null, locations: Location[]): string[] {
  const byId = new Map(locations.map((item) => [item.id, item]));
  const names: string[] = [];
  let current = id;
  let guard = 0;
  while (current != null && guard < locations.length + 1) {
    const item = byId.get(current);
    if (!item) break;
    names.unshift(item.name);
    current = item.parent_id;
    guard += 1;
  }
  return names;
}

/** Menghitung kedalaman indentasi suatu lokasi dalam pohon hierarki. */
export function locationDepth(location: Location, locations: Location[]): number {
  return Math.max(0, locationPathForId(location.id, locations).length - 1);
}

/** Mencari leluhur (atau diri sendiri) dengan jenis lokasi tertentu. */
export function findAncestorByKind(
  id: number | null,
  kind: LocationKind,
  locations: Location[],
): Location | undefined {
  const byId = new Map(locations.map((item) => [item.id, item]));
  let current = id;
  let guard = 0;
  while (current != null && guard < locations.length + 1) {
    const item = byId.get(current);
    if (!item) return undefined;
    if (item.kind === kind) return item;
    current = item.parent_id;
    guard += 1;
  }
  return undefined;
}

/** Menguraikan struktur site, gedung, lantai, dan ruang untuk suatu ID lokasi perangkat. */
export function getDeviceHierarchy(
  roomId: number | null,
  locations: Location[],
): {
  site?: Location;
  building?: Location;
  floor?: Location;
  room?: Location;
} {
  const byId = new Map(locations.map((item) => [item.id, item]));
  const result: {site?: Location; building?: Location; floor?: Location; room?: Location} = {};
  let current = roomId;
  let guard = 0;
  while (current != null && guard < locations.length + 1) {
    const item = byId.get(current);
    if (!item) break;
    if (item.kind === "room" && !result.room) result.room = item;
    else if (item.kind === "floor" && !result.floor) result.floor = item;
    else if (item.kind === "building" && !result.building) result.building = item;
    else if (item.kind === "site" && !result.site) result.site = item;
    current = item.parent_id;
    guard += 1;
  }
  return result;
}

/**
 * Mencari lokasi denah level lantai untuk menampilkan perangkat dalam gedung.
 */
export function findMapFloorLocation(
  roomId: number | null,
  locations: Location[],
): number | null {
  const floor = findAncestorByKind(roomId, "floor", locations);
  if (floor) return floor.id;
  const building = findAncestorByKind(roomId, "building", locations);
  if (building) return building.id;
  return roomId;
}

function clampCut(value: number | null | undefined, fallback = 52): number {
  if (value == null || !Number.isFinite(value)) return fallback;
  return Math.max(20, Math.min(80, value));
}

/**
 * Menghasilkan persegi penyusun bentuk elemen (1 persegi untuk rect, 2 persegi untuk L-shape).
 */
export function getShapeBoxes(
  element: Pick<MapElement, "x" | "y" | "width" | "height" | "shape" | "cut_x" | "cut_y">,
): BoxRect[] {
  const {x, y, width, height, shape} = element;
  if (shape === "rect") {
    return [{x, y, width, height}];
  }
  const cutXRatio = clampCut(element.cut_x, 52) / 100;
  const cutYRatio = clampCut(element.cut_y, 52) / 100;
  const armW = width * cutXRatio;
  const armH = height * cutYRatio;
  if (shape === "l_top_left") {
    // Notch di kanan bawah
    return [
      {x, y, width, height: armH},
      {x, y: y + armH, width: armW, height: height - armH},
    ];
  }
  if (shape === "l_top_right") {
    // Notch di kiri bawah
    return [
      {x, y, width, height: armH},
      {x: x + width - armW, y: y + armH, width: armW, height: height - armH},
    ];
  }
  if (shape === "l_bottom_left") {
    // Notch di kanan atas
    return [
      {x, y, width: armW, height: height - armH},
      {x, y: y + height - armH, width, height: armH},
    ];
  }
  // l_bottom_right: Notch di kiri atas
  return [
    {x: x + width - armW, y, width: armW, height: height - armH},
    {x, y: y + height - armH, width, height: armH},
  ];
}

/**
 * Menghasilkan path SVG tertutup untuk bentuk persegi maupun 4 variasi L-shape.
 */
export function getShapeSvgPath(
  element: Pick<MapElement, "x" | "y" | "width" | "height" | "shape" | "cut_x" | "cut_y">,
  scaleX = 1,
  scaleY = 1,
): string {
  const x = element.x * scaleX;
  const y = element.y * scaleY;
  const w = element.width * scaleX;
  const h = element.height * scaleY;
  const cutXRatio = clampCut(element.cut_x, 52) / 100;
  const cutYRatio = clampCut(element.cut_y, 52) / 100;
  const ix = x + w * cutXRatio;
  const ixLeft = x + w * (1 - cutXRatio);
  const iy = y + h * cutYRatio;
  const iyTop = y + h * (1 - cutYRatio);

  switch (element.shape) {
    case "l_top_left":
      return `M ${x} ${y} H ${x + w} V ${iy} H ${ix} V ${y + h} H ${x} Z`;
    case "l_top_right":
      return `M ${x} ${y} H ${x + w} V ${y + h} H ${ixLeft} V ${iy} H ${x} Z`;
    case "l_bottom_left":
      return `M ${x} ${y} H ${ix} V ${iyTop} H ${x + w} V ${y + h} H ${x} Z`;
    case "l_bottom_right":
      return `M ${ixLeft} ${y} H ${x + w} V ${y + h} H ${x} V ${iyTop} H ${ixLeft} Z`;
    default:
      return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  }
}

/**
 * Memeriksa apakah titik koordinat (x, y) dalam persen berada di dalam geometri elemen peta.
 */
export function pointInMapElement(
  px: number,
  py: number,
  element: Pick<
    MapElement,
    "x" | "y" | "width" | "height" | "shape" | "cut_x" | "cut_y"
  > & {rotation?: number},
): boolean {
  const rot = element.rotation ?? 0;
  let tx = px;
  let ty = py;
  if (rot !== 0) {
    const cx = element.x + element.width / 2;
    const cy = element.y + element.height / 2;
    const rad = (-rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // Konversi ke rasio 16:10 agar rotasi presisi sesuai SVG (1600x1000)
    const dx = (px - cx) * 1.6;
    const dy = py - cy;
    tx = cx + (dx * cos - dy * sin) / 1.6;
    ty = cy + (dx * sin + dy * cos);
  }
  return getShapeBoxes(element).some(
    (box) => tx >= box.x && tx <= box.x + box.width && ty >= box.y && ty <= box.y + box.height,
  );
}

/** Mencari posisi kosong pada kanvas agar elemen baru tidak menumpuk di satu titik. */
export function findFreeSpotOnCanvas(
  width: number,
  height: number,
  existing: MapElement[],
  gridSize = 2,
): {x: number; y: number} {
  const snap = (v: number) =>
    gridSize > 0 ? Math.round(v / gridSize) * gridSize : Number(v.toFixed(1));
  const overlaps = (x: number, y: number) =>
    existing.some((el) => {
      if (el.kind === "corridor" || el.kind === "road" || el.kind === "green_zone") {
        return false;
      }
      return (
        x < el.x + el.width - 1 &&
        x + width > el.x + 1 &&
        y < el.y + el.height - 1 &&
        y + height > el.y + 1
      );
    });

  for (let y = 6; y <= Math.max(6, 94 - height); y += Math.max(4, gridSize * 2)) {
    for (let x = 6; x <= Math.max(6, 94 - width); x += Math.max(4, gridSize * 2)) {
      const sx = Math.max(0, Math.min(100 - width, snap(x)));
      const sy = Math.max(0, Math.min(100 - height, snap(y)));
      if (!overlaps(sx, sy)) return {x: sx, y: sy};
    }
  }
  const offset = (existing.length % 5) * 3;
  return {
    x: Math.max(0, Math.min(100 - width, snap(10 + offset))),
    y: Math.max(0, Math.min(100 - height, snap(12 + offset))),
  };
}

/** Memeriksa apakah dua elemen ruangan bersebelahan atau saling bersentuhan di denah. */
export function areRoomsAdjacent(a: MapElement, b: MapElement, tolerance = 5): boolean {
  const hTouch =
    (Math.abs(a.x + a.width - b.x) <= tolerance || Math.abs(b.x + b.width - a.x) <= tolerance) &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 2;
  const vTouch =
    (Math.abs(a.y + a.height - b.y) <= tolerance || Math.abs(b.y + b.height - a.y) <= tolerance) &&
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 2;
  const overlap =
    a.x < b.x + b.width + tolerance &&
    a.x + a.width + tolerance > b.x &&
    a.y < b.y + b.height + tolerance &&
    a.y + a.height + tolerance > b.y;
  return hTouch || vTouch || overlap;
}

/** Memecah satu elemen ruangan menjadi dua bagian + opsional sekat triplek di garis potong. */
export function computeSplitRoomElements(params: {
  room: MapElement;
  axis: "vertical" | "horizontal";
  ratio: number;
  originalLabel: string;
  newRoomId: number;
  newRoomLabel: string;
  addPartition: boolean;
}): {
  firstRoom: MapElement;
  secondRoom: MapElement;
  partitionElement: MapElement | null;
} {
  const {room, axis, ratio, originalLabel, newRoomId, newRoomLabel, addPartition} = params;
  const clampedRatio = Math.max(0.25, Math.min(0.75, ratio));
  const secondId = `room-${newRoomId}-${Date.now().toString(36)}`;

  if (axis === "vertical") {
    const firstW = Number((room.width * clampedRatio).toFixed(1));
    const secondW = Number((room.width - firstW).toFixed(1));
    const splitX = Number((room.x + firstW).toFixed(1));
    return {
      firstRoom: {
        ...room,
        shape: "rect",
        cut_x: null,
        cut_y: null,
        label: originalLabel,
        width: firstW,
      },
      secondRoom: {
        id: secondId,
        kind: "room",
        label: newRoomLabel,
        category: room.category,
        shape: "rect",
        location_id: newRoomId,
        x: splitX,
        y: room.y,
        width: secondW,
        height: room.height,
        rotation: 0,
      },
      partitionElement: addPartition
        ? {
            id: `partition-${Date.now().toString(36)}`,
            kind: "partition",
            label: "Sekat Triplek",
            category: "default",
            shape: "rect",
            location_id: null,
            x: Math.max(0, Number((splitX - 0.5).toFixed(1))),
            y: room.y,
            width: 1,
            height: room.height,
            rotation: 0,
          }
        : null,
    };
  }

  const firstH = Number((room.height * clampedRatio).toFixed(1));
  const secondH = Number((room.height - firstH).toFixed(1));
  const splitY = Number((room.y + firstH).toFixed(1));
  return {
    firstRoom: {
      ...room,
      shape: "rect",
      cut_x: null,
      cut_y: null,
      label: originalLabel,
      height: firstH,
    },
    secondRoom: {
      id: secondId,
      kind: "room",
      label: newRoomLabel,
      category: room.category,
      shape: "rect",
      location_id: newRoomId,
      x: room.x,
      y: splitY,
      width: room.width,
      height: secondH,
      rotation: 0,
    },
    partitionElement: addPartition
      ? {
          id: `partition-${Date.now().toString(36)}`,
          kind: "partition",
          label: "Sekat Triplek",
          category: "default",
          shape: "rect",
          location_id: null,
          x: room.x,
          y: Math.max(0, Number((splitY - 0.5).toFixed(1))),
          width: room.width,
          height: 1,
          rotation: 0,
        }
      : null,
  };
}

/** Menghitung bentuk gabungan dua ruangan dan mengidentifikasi sekat pembatas di antaranya. */
export function computeMergedRoomElement(
  roomA: MapElement,
  roomB: MapElement,
  mergedLabel: string,
  allElements: MapElement[],
): {mergedRoom: MapElement; borderPartitionIds: string[]} {
  const minX = Number(Math.min(roomA.x, roomB.x).toFixed(1));
  const minY = Number(Math.min(roomA.y, roomB.y).toFixed(1));
  const maxX = Number(Math.max(roomA.x + roomA.width, roomB.x + roomB.width).toFixed(1));
  const maxY = Number(Math.max(roomA.y + roomA.height, roomB.y + roomB.height).toFixed(1));
  const totalW = Number((maxX - minX).toFixed(1));
  const totalH = Number((maxY - minY).toFixed(1));

  // Cek sekat/dinding yang berada di garis perbatasan kedua ruangan
  const ix1 = Math.max(roomA.x, roomB.x) - 2.5;
  const iy1 = Math.max(roomA.y, roomB.y) - 2.5;
  const ix2 = Math.min(roomA.x + roomA.width, roomB.x + roomB.width) + 2.5;
  const iy2 = Math.min(roomA.y + roomA.height, roomB.y + roomB.height) + 2.5;

  const borderPartitionIds = allElements
    .filter((el) => {
      if (el.kind !== "partition" && el.kind !== "wall") return false;
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      return cx >= ix1 && cx <= ix2 && cy >= iy1 && cy <= iy2;
    })
    .map((el) => el.id);

  return {
    mergedRoom: {
      ...roomA,
      label: mergedLabel,
      shape: "rect",
      cut_x: null,
      cut_y: null,
      x: minX,
      y: minY,
      width: Math.max(4, totalW),
      height: Math.max(4, totalH),
    },
    borderPartitionIds,
  };
}

/** Mencari elemen ruangan pada posisi koordinat tertentu. */
export function findContainingRoomElement(
  px: number,
  py: number,
  elements: MapElement[],
): MapElement | undefined {
  return [...elements]
    .reverse()
    .find((el) => el.kind === "room" && pointInMapElement(px, py, el));
}

/** Mencari elemen rak pada posisi koordinat tertentu. */
export function findContainingRackElement(
  px: number,
  py: number,
  elements: MapElement[],
): MapElement | undefined {
  return [...elements]
    .reverse()
    .find((el) => el.kind === "rack" && pointInMapElement(px, py, el));
}

/**
 * Menyusun tata letak visual otomatis apabila suatu Site atau Lantai belum memiliki layout tersimpan.
 */
export function synthesizeDefaultLayout(
  parentLocation: Location | undefined,
  locations: Location[],
): MapElement[] {
  if (!parentLocation) return [];
  const ordered = orderLocations(locations);
  if (parentLocation.kind === "site") {
    const buildings = ordered.filter(
      (item) => item.kind === "building" && item.parent_id === parentLocation.id,
    );
    const total = buildings.length;
    if (total === 0) return [];
    const cols = total === 1 ? 1 : total <= 4 ? 2 : 3;
    const rows = Math.ceil(total / cols);
    const padX = 8;
    const padY = 10;
    const gapX = 6;
    const gapY = 8;
    const cellW = Math.min(38, (100 - padX * 2 - gapX * (cols - 1)) / cols);
    const cellH = Math.min(44, (100 - padY * 2 - gapY * (rows - 1)) / rows);
    const startX = (100 - (cols * cellW + (cols - 1) * gapX)) / 2;
    const startY = (100 - (rows * cellH + (rows - 1) * gapY)) / 2;
    return buildings.map((building, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const centerX = building.map_x;
      const centerY = building.map_y;
      const x =
        centerX != null
          ? Math.max(2, Math.min(98 - cellW, centerX - cellW / 2))
          : startX + col * (cellW + gapX);
      const y =
        centerY != null
          ? Math.max(2, Math.min(98 - cellH, centerY - cellH / 2))
          : startY + row * (cellH + gapY);
      return {
        id: `auto-bld-${building.id}`,
        kind:
          building.subtype === "mess"
            ? "mess"
            : building.subtype === "guard_post"
              ? "guard_post"
              : "building",
        label: building.name,
        category: "office",
        shape: "rect",
        location_id: building.id,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        width: Number(cellW.toFixed(2)),
        height: Number(cellH.toFixed(2)),
        rotation: 0,
      };
    });
  }

  const rooms = ordered.filter(
    (item) => item.kind === "room" && item.parent_id === parentLocation.id,
  );
  if (rooms.length === 0) return [];
  const cols = rooms.length === 1 ? 1 : rooms.length <= 4 ? 2 : 3;
  const rows = Math.ceil(rooms.length / cols);
  const padX = 6;
  const padY = 8;
  const gapX = 4;
  const gapY = 12;
  const cellW = (100 - padX * 2 - gapX * (cols - 1)) / cols;
  const cellH = Math.min(46, (100 - padY * 2 - gapY * (rows - 1)) / rows);
  const elements: MapElement[] = [];

  if (rows >= 2) {
    elements.push({
      id: `auto-corridor-${parentLocation.id}`,
      kind: "corridor",
      label: "Koridor",
      category: "default",
      shape: "rect",
      location_id: null,
      x: padX,
      y: Number((padY + cellH + 2).toFixed(2)),
      width: 100 - padX * 2,
      height: Math.max(6, gapY - 4),
      rotation: 0,
    });
  }

  rooms.forEach((room, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const isServer = room.name.toLocaleLowerCase("id").includes("server");
    elements.push({
      id: `auto-room-${room.id}`,
      kind: "room",
      label: room.name,
      category: isServer ? "server" : "office",
      shape: "rect",
      location_id: room.id,
      x: Number((padX + col * (cellW + gapX)).toFixed(2)),
      y: Number((padY + row * (cellH + gapY)).toFixed(2)),
      width: Number(cellW.toFixed(2)),
      height: Number(cellH.toFixed(2)),
      rotation: 0,
    });
  });

  return elements;
}

/** Menghitung ringkasan status kesehatan agregat perangkat pada suatu lokasi beserta turunannya. */
export function computeLocationHealth(
  locationId: number,
  locations: Location[],
  devices: Device[],
  statusById: Map<number, HealthStatus>,
): LocationHealthSummary {
  const scopeIds = descendantsOf(locationId, locations);
  let healthy = 0;
  let warning = 0;
  let critical = 0;
  let unknown = 0;
  const statuses: HealthStatus[] = [];

  for (const device of devices) {
    if (device.room_id == null || !scopeIds.has(device.room_id)) continue;
    const status = statusById.get(device.id) ?? "unknown";
    statuses.push(status);
    if (status === "healthy") healthy += 1;
    else if (status === "warning") warning += 1;
    else if (status === "critical") critical += 1;
    else unknown += 1;
  }

  return {
    total: statuses.length,
    healthy,
    warning,
    critical,
    unknown,
    problemCount: critical + warning,
    status: worstHealth(statuses),
  };
}

/** Mengelompokkan perangkat yang sudah ditempatkan di denah menjadi marker per rak/perangkat. */
export function buildFloorMarkers(
  devices: Device[],
  statusById: Map<number, HealthStatus>,
): FloorMarker[] {
  const groups = new Map<string, Device[]>();
  for (const device of devices) {
    if (device.floorplan_x == null || device.floorplan_y == null) continue;
    const key = device.physical_group.trim()
      ? `${device.room_id}:${device.physical_group.trim().toLocaleLowerCase("id")}`
      : `device:${device.id}`;
    groups.set(key, [...(groups.get(key) ?? []), device]);
  }
  return [...groups].map(([key, members]) => {
    const first = members[0];
    const status = worstHealth(members.map((device) => statusById.get(device.id) ?? "unknown"));
    return {
      key,
      x: first.floorplan_x!,
      y: first.floorplan_y!,
      devices: members,
      status,
    };
  });
}

/**
 * Menyelesaikan posisi seluruh perangkat pada lantai dengan mekanisme auto-anchoring:
 * 1. Koordinat manual (`floorplan_x` & `floorplan_y`) dipakai bila sudah disimpan.
 * 2. Perangkat tanpa koordinat manual tetapi `physical_group` cocok dengan elemen Rak di ruangannya -> menempel ke Rak.
 * 3. Perangkat tanpa koordinat manual di ruangan terpetakan -> tersusun rapi otomatis di dalam kotak ruangan tersebut.
 */
export function resolveFloorMarkers(
  devices: Device[],
  layoutElements: MapElement[],
  statusById: Map<number, HealthStatus>,
): {markers: FloorMarker[]; unmappedDevices: Device[]} {
  const roomByLocationId = new Map<number, MapElement>();
  const racks = layoutElements.filter((el) => el.kind === "rack");
  for (const el of layoutElements) {
    if (el.kind === "room" && el.location_id != null) {
      roomByLocationId.set(el.location_id, el);
    }
  }

  const manualDevices: Device[] = [];
  const rackBuckets = new Map<string, {x: number; y: number; devices: Device[]}>();
  const autoRoomBuckets = new Map<number, Map<string, Device[]>>();
  const unmappedDevices: Device[] = [];

  for (const device of devices) {
    if (device.floorplan_x != null && device.floorplan_y != null) {
      manualDevices.push(device);
      continue;
    }

    const roomEl = device.room_id != null ? roomByLocationId.get(device.room_id) : undefined;
    const groupNorm = device.physical_group.trim().toLocaleLowerCase("id");

    // Cari rak yang cocok secara nama dan berada di dalam ruangan perangkat (bila ruangan ada)
    const matchedRack = groupNorm
      ? racks.find((rack) => {
          if (rack.label.trim().toLocaleLowerCase("id") !== groupNorm) return false;
          if (!roomEl) return true;
          return pointInMapElement(rack.x + rack.width / 2, rack.y + rack.height / 2, roomEl);
        })
      : undefined;

    if (matchedRack) {
      const key = `rack:${matchedRack.id}`;
      const existing = rackBuckets.get(key) ?? {
        x: Number((matchedRack.x + matchedRack.width / 2).toFixed(2)),
        y: Number((matchedRack.y + matchedRack.height / 2).toFixed(2)),
        devices: [],
      };
      existing.devices.push(device);
      rackBuckets.set(key, existing);
      continue;
    }

    if (roomEl && device.room_id != null) {
      const roomGroupKey = groupNorm ? `group:${groupNorm}` : `device:${device.id}`;
      const byGroup = autoRoomBuckets.get(device.room_id) ?? new Map<string, Device[]>();
      byGroup.set(roomGroupKey, [...(byGroup.get(roomGroupKey) ?? []), device]);
      autoRoomBuckets.set(device.room_id, byGroup);
      continue;
    }

    unmappedDevices.push(device);
  }

  const markers: FloorMarker[] = [...buildFloorMarkers(manualDevices, statusById)];

  for (const [key, bucket] of rackBuckets.entries()) {
    markers.push({
      key,
      x: bucket.x,
      y: bucket.y,
      devices: bucket.devices,
      status: worstHealth(bucket.devices.map((d) => statusById.get(d.id) ?? "unknown")),
    });
  }

  for (const [roomId, groupMap] of autoRoomBuckets.entries()) {
    const roomEl = roomByLocationId.get(roomId);
    if (!roomEl) continue;
    const boxes = getShapeBoxes(roomEl);
    // Gunakan kotak terbesar pada bentuk L-shape / rect agar posisi aman dan luas
    const primaryBox = [...boxes].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const groups = [...groupMap.entries()];
    const innerPadX = Math.min(7, primaryBox.width * 0.16);
    const headerOffsetY = Math.min(11, Math.max(6.5, primaryBox.height * 0.24));
    const innerPadBottom = Math.min(6, primaryBox.height * 0.14);
    const usableW = Math.max(6, primaryBox.width - innerPadX * 2);
    const usableH = Math.max(6, primaryBox.height - headerOffsetY - innerPadBottom);

    const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(groups.length))));
    const rows = Math.max(1, Math.ceil(groups.length / cols));

    groups.forEach(([groupKey, members], idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      let x = primaryBox.x + innerPadX + ((col + 0.5) / cols) * usableW;
      let y = primaryBox.y + headerOffsetY + ((row + 0.5) / rows) * usableH;

      // Hindari menumpuk persis di atas elemen rak di ruangan ini
      const overlapsRack = racks.some((rack) => pointInMapElement(x, y, rack));
      if (overlapsRack && usableW > 12) {
        x = Math.min(primaryBox.x + primaryBox.width - innerPadX, x + usableW * 0.28);
      }

      markers.push({
        key: `auto:${roomId}:${groupKey}`,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        devices: members,
        status: worstHealth(members.map((d) => statusById.get(d.id) ?? "unknown")),
      });
    });
  }

  return {markers, unmappedDevices};
}

/** Mengembalikan label ringkas untuk marker pada denah. */
export function markerLabel(marker: FloorMarker): string {
  return marker.devices.length > 1
    ? marker.devices[0].physical_group || "Kelompok perangkat"
    : marker.devices[0].name;
}

/** Mengekstrak angka tingkat lantai dari nama (mis. "Lantai 2" -> 2, "Basement" -> -1). */
export function extractFloorLevel(floor: Location): number {
  const lower = floor.name.toLocaleLowerCase("id");
  const match = lower.match(/(?:lt\.?|lantai|floor|fl\.?)\s*(-?\d+)|(-?\d+)/);
  if (match) {
    const num = Number(match[1] ?? match[2]);
    if (!Number.isNaN(num)) return num;
  }
  if (lower.includes("basement") || /\bb\d*\b/.test(lower)) return -1;
  if (lower.includes("dasar") || lower.includes("ground")) return 0;
  return floor.sort_order;
}

function compareFloorsAsc(a: Location, b: Location): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  const levelDiff = extractFloorLevel(a) - extractFloorLevel(b);
  if (levelDiff !== 0) return levelDiff;
  return a.name.localeCompare(b.name, "id");
}

function shortFloorName(name: string): string {
  return name.replace(/\bLantai\s+/i, "Lt. ");
}

function shortBuildingName(name: string): string {
  return name.replace(/\bGedung\s+/i, "Gd. ");
}

function edgePairKey(edge: TopologyEdge): string {
  if (edge.target_device_id == null) return edge.id;
  const left = `${edge.source_device_id}:${edge.source_port || ""}`;
  const right = `${edge.target_device_id}:${edge.target_port || ""}`;
  return [left, right].sort().join("<->");
}

function resolveEdgeStatus(
  edge: TopologyEdge,
  sourceStatus: HealthStatus,
  targetStatus: HealthStatus,
): HealthStatus {
  if (!edge.active) return "critical";
  return worstHealth([sourceStatus, targetStatus]);
}

/**
 * Memisahkan koneksi jaringan untuk satu denah lantai/ruang menjadi:
 * - intraEdges: kedua perangkat terlihat di denah aktif (digambar garis SVG)
 * - crossLinksByMarker: satu ujung berada di lantai atau gedung lain (digambar sebagai chip portal)
 */
export function classifyFloorEdges(
  locationId: number,
  locations: Location[],
  allDevices: Device[],
  markers: FloorMarker[],
  edges: TopologyEdge[],
  statusById: Map<number, HealthStatus>,
): {
  intraEdges: IntraFloorEdge[];
  crossLinksByMarker: Map<string, CrossLocationLink[]>;
} {
  const deviceById = new Map(allDevices.map((device) => [device.id, device]));
  const markerByDeviceId = new Map<number, FloorMarker>();
  for (const marker of markers) {
    for (const device of marker.devices) {
      markerByDeviceId.set(device.id, marker);
    }
  }
  const activeScopeIds = descendantsOf(locationId, locations);
  const currentFloor = findAncestorByKind(locationId, "floor", locations);

  const intraEdges: IntraFloorEdge[] = [];
  const seenIntra = new Set<string>();
  const crossLinksByMarker = new Map<string, CrossLocationLink[]>();
  const seenCross = new Set<string>();

  for (const edge of edges) {
    if (edge.target_device_id == null) continue;
    const sourceDevice = deviceById.get(edge.source_device_id);
    const targetDevice = deviceById.get(edge.target_device_id);
    if (!sourceDevice || !targetDevice) continue;

    const sourceMarker = markerByDeviceId.get(sourceDevice.id);
    const targetMarker = markerByDeviceId.get(targetDevice.id);
    const sourceStatus = statusById.get(sourceDevice.id) ?? "unknown";
    const targetStatus = statusById.get(targetDevice.id) ?? "unknown";
    const edgeStatus = resolveEdgeStatus(edge, sourceStatus, targetStatus);

    if (sourceMarker && targetMarker) {
      if (sourceMarker.key === targetMarker.key) continue;
      const key = edgePairKey(edge);
      if (seenIntra.has(key)) continue;
      seenIntra.add(key);
      intraEdges.push({
        id: edge.id,
        sourceMarkerKey: sourceMarker.key,
        targetMarkerKey: targetMarker.key,
        sourceDeviceId: sourceDevice.id,
        targetDeviceId: targetDevice.id,
        sourceDeviceName: sourceDevice.name,
        targetDeviceName: targetDevice.name,
        x1: sourceMarker.x,
        y1: sourceMarker.y,
        x2: targetMarker.x,
        y2: targetMarker.y,
        sourcePort: edge.source_port,
        targetPort: edge.target_port,
        origin: edge.origin,
        media: edge.media === "fiber" ? "fiber" : "lan",
        active: edge.active,
        utilizationPercent: edge.utilization_percent,
        status: edgeStatus,
      });
      continue;
    }

    if (!sourceMarker && !targetMarker) continue;

    const localMarker = sourceMarker ?? targetMarker!;
    const localDevice = sourceMarker ? sourceDevice : targetDevice;
    const remoteDevice = sourceMarker ? targetDevice : sourceDevice;
    const localPort = sourceMarker ? edge.source_port : edge.target_port;
    const remotePort = sourceMarker ? edge.target_port : edge.source_port;

    // Jika perangkat tujuan masih di scope lantai/ruang yang sama (hanya belum ditempatkan di kanvas),
    // jangan tampilkan sebagai portal lintas lantai/gedung.
    if (remoteDevice.room_id != null && activeScopeIds.has(remoteDevice.room_id)) {
      continue;
    }

    const localHier = getDeviceHierarchy(localDevice.room_id, locations);
    const remoteHier = getDeviceHierarchy(remoteDevice.room_id, locations);
    const localFloor = localHier.floor ?? currentFloor;

    if (localFloor && remoteHier.floor && localFloor.id === remoteHier.floor.id) {
      continue;
    }

    const crossKey = `${localMarker.key}:${localDevice.id}:${remoteDevice.id}:${[localPort, remotePort].sort().join("-")}`;
    if (seenCross.has(crossKey)) continue;
    seenCross.add(crossKey);

    let direction: CrossLocationLink["direction"] = "other";
    let targetGroupLabel = remoteDevice.location || "Lokasi lain";
    let targetLabel = remoteDevice.location || remoteDevice.name;
    let targetLocationId: number | null = remoteHier.floor?.id ?? remoteDevice.room_id;

    if (
      localHier.building &&
      remoteHier.building &&
      localHier.building.id !== remoteHier.building.id
    ) {
      direction = "building";
      targetGroupLabel = remoteHier.floor
        ? `${shortBuildingName(remoteHier.building.name)} · ${shortFloorName(remoteHier.floor.name)}`
        : shortBuildingName(remoteHier.building.name);
      targetLabel = `${targetGroupLabel} · ${remoteDevice.name}`;
      targetLocationId = remoteHier.floor?.id ?? remoteHier.building.id;
    } else if (localFloor && remoteHier.floor) {
      const diff = compareFloorsAsc(remoteHier.floor, localFloor);
      direction = diff >= 0 ? "up" : "down";
      targetGroupLabel = shortFloorName(remoteHier.floor.name);
      targetLabel = `${targetGroupLabel} · ${remoteDevice.name}`;
      targetLocationId = remoteHier.floor.id;
    } else if (remoteHier.building) {
      direction = "building";
      targetGroupLabel = shortBuildingName(remoteHier.building.name);
      targetLabel = `${targetGroupLabel} · ${remoteDevice.name}`;
      targetLocationId = remoteHier.building.id;
    }

    const edgeSide: CrossLocationLink["edgeSide"] =
      direction === "up"
        ? "top"
        : direction === "down"
          ? "bottom"
          : localMarker.x < 45
            ? "left"
            : "right";

    const entry: CrossLocationLink = {
      edgeId: edge.id,
      localMarkerKey: localMarker.key,
      markerX: localMarker.x,
      markerY: localMarker.y,
      localDevice,
      remoteDevice,
      direction,
      edgeSide,
      targetGroupLabel,
      targetLabel,
      targetLocationId,
      sourcePort: localPort,
      targetPort: remotePort,
      media: edge.media === "fiber" ? "fiber" : "lan",
      active: edge.active,
      utilizationPercent: edge.utilization_percent,
      status: edgeStatus,
    };

    crossLinksByMarker.set(localMarker.key, [
      ...(crossLinksByMarker.get(localMarker.key) ?? []),
      entry,
    ]);
  }

  return {intraEdges, crossLinksByMarker};
}

/** Mengelompokkan daftar koneksi lintas lantai/gedung berdasarkan lokasi tujuan. */
export function groupCrossLocationLinks(
  crossLinksByMarker: Map<string, CrossLocationLink[]>,
): CrossLocationGroup[] {
  const buckets = new Map<string, CrossLocationGroup>();
  for (const links of crossLinksByMarker.values()) {
    for (const link of links) {
      const key =
        link.targetLocationId != null ? `loc:${link.targetLocationId}` : `lbl:${link.targetGroupLabel}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.links.push(link);
        existing.worstStatus = worstHealth([existing.worstStatus, link.status]);
      } else {
        buckets.set(key, {
          key,
          targetLocationId: link.targetLocationId,
          targetGroupLabel: link.targetGroupLabel,
          direction: link.direction,
          worstStatus: link.status,
          links: [link],
        });
      }
    }
  }
  return [...buckets.values()].sort((a, b) =>
    a.targetGroupLabel.localeCompare(b.targetGroupLabel, "id"),
  );
}

/** Mengagregasikan koneksi backbone antar-gedung di dalam satu site. */
export function computeSiteBackboneEdges(
  siteId: number,
  locations: Location[],
  devices: Device[],
  edges: TopologyEdge[],
  statusById: Map<number, HealthStatus>,
): SiteBackboneEdge[] {
  const buildings = locations.filter(
    (item) => item.kind === "building" && item.parent_id === siteId,
  );
  const locationToBuilding = new Map<number, number>();
  for (const building of buildings) {
    for (const descId of descendantsOf(building.id, locations)) {
      locationToBuilding.set(descId, building.id);
    }
  }

  const deviceById = new Map(devices.map((device) => [device.id, device]));
  const grouped = new Map<
    string,
    {buildingAId: number; buildingBId: number; links: SiteBackboneLinkItem[]}
  >();
  const seenPairs = new Set<string>();

  for (const edge of edges) {
    if (edge.target_device_id == null) continue;
    const sourceDevice = deviceById.get(edge.source_device_id);
    const targetDevice = deviceById.get(edge.target_device_id);
    if (!sourceDevice || !targetDevice) continue;
    if (sourceDevice.room_id == null || targetDevice.room_id == null) continue;

    const buildingA = locationToBuilding.get(sourceDevice.room_id);
    const buildingB = locationToBuilding.get(targetDevice.room_id);
    if (buildingA == null || buildingB == null || buildingA === buildingB) continue;

    const pairKey = edgePairKey(edge);
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    const low = Math.min(buildingA, buildingB);
    const high = Math.max(buildingA, buildingB);
    const groupKey = `${low}-${high}`;
    const linkStatus = resolveEdgeStatus(
      edge,
      statusById.get(sourceDevice.id) ?? "unknown",
      statusById.get(targetDevice.id) ?? "unknown",
    );

    const existing = grouped.get(groupKey) ?? {buildingAId: low, buildingBId: high, links: []};
    existing.links.push({
      edgeId: edge.id,
      sourceDevice,
      targetDevice,
      sourcePort: edge.source_port,
      targetPort: edge.target_port,
      media: edge.media === "fiber" ? "fiber" : "lan",
      active: edge.active,
      utilizationPercent: edge.utilization_percent,
      status: linkStatus,
    });
    grouped.set(groupKey, existing);
  }

  return [...grouped.entries()].map(([key, item]) => {
    const utils = item.links
      .map((link) => link.utilizationPercent)
      .filter((value): value is number => value != null);
    return {
      key,
      buildingAId: item.buildingAId,
      buildingBId: item.buildingBId,
      links: item.links,
      status: worstHealth(item.links.map((link) => link.status)),
      maxUtilization: utils.length ? Math.max(...utils) : null,
      activeCount: item.links.filter((link) => link.active).length,
      hasFiber: item.links.some((link) => link.media === "fiber"),
    };
  });
}



/** Mengambil daftar perangkat tetangga yang terhubung langsung dengan perangkat terpilih. */
export function getDeviceNeighbors(
  device: Device,
  locations: Location[],
  devices: Device[],
  edges: TopologyEdge[],
  statusById: Map<number, HealthStatus>,
): DeviceNeighbor[] {
  const deviceById = new Map(devices.map((item) => [item.id, item]));
  const localHier = getDeviceHierarchy(device.room_id, locations);
  const neighbors: DeviceNeighbor[] = [];
  const seen = new Set<string>();

  for (const edge of edges) {
    const isSource = edge.source_device_id === device.id;
    const isTarget = edge.target_device_id === device.id;
    if (!isSource && !isTarget) continue;

    const remoteId = isSource ? edge.target_device_id : edge.source_device_id;
    const remoteDevice = remoteId != null ? (deviceById.get(remoteId) ?? null) : null;
    const localPort = isSource ? edge.source_port : edge.target_port;
    const remotePort = isSource ? edge.target_port : edge.source_port;

    const dedupeKey = `${remoteId ?? edge.target_name}:${localPort}:${remotePort}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const remoteHier = remoteDevice
      ? getDeviceHierarchy(remoteDevice.room_id, locations)
      : {};
    let scope: DeviceNeighbor["scope"] = "unassigned";
    if (remoteDevice?.room_id != null && device.room_id != null) {
      if (localHier.building && remoteHier.building && localHier.building.id !== remoteHier.building.id) {
        scope = "other_building";
      } else if (localHier.floor && remoteHier.floor && localHier.floor.id !== remoteHier.floor.id) {
        scope = "other_floor";
      } else if (
        (localHier.floor && remoteHier.floor && localHier.floor.id === remoteHier.floor.id) ||
        remoteDevice.room_id === device.room_id
      ) {
        scope = "same_floor";
      }
    }

    const localStatus = statusById.get(device.id) ?? "unknown";
    const remoteStatus = remoteDevice ? (statusById.get(remoteDevice.id) ?? "unknown") : "unknown";

    neighbors.push({
      edgeId: edge.id,
      localPort,
      remotePort,
      remoteDevice,
      remoteName: remoteDevice?.name ?? (edge.target_name || "Perangkat luar"),
      remoteLocationPath: remoteDevice ? locationPathForId(remoteDevice.room_id, locations) : [],
      scope,
      active: edge.active,
      utilizationPercent: edge.utilization_percent,
      status: resolveEdgeStatus(edge, localStatus, remoteStatus),
    });
  }

  return neighbors;
}

/** Mengklasifikasikan cakupan fisik suatu edge di halaman topologi. */
export function classifyTopologyEdgeScope(
  edge: TopologyEdge,
  deviceById: Map<number, Device>,
  locations: Location[],
): "intra_floor" | "inter_floor" | "inter_building" | "other" {
  if (edge.target_device_id == null) return "other";
  const source = deviceById.get(edge.source_device_id);
  const target = deviceById.get(edge.target_device_id);
  if (!source || !target || source.room_id == null || target.room_id == null) return "other";

  const sourceHier = getDeviceHierarchy(source.room_id, locations);
  const targetHier = getDeviceHierarchy(target.room_id, locations);

  if (sourceHier.building && targetHier.building && sourceHier.building.id !== targetHier.building.id) {
    return "inter_building";
  }
  if (sourceHier.floor && targetHier.floor && sourceHier.floor.id !== targetHier.floor.id) {
    return "inter_floor";
  }
  if (sourceHier.floor && targetHier.floor && sourceHier.floor.id === targetHier.floor.id) {
    return "intra_floor";
  }
  return "other";
}

/**
 * Menyusun tata letak node topologi secara terstruktur ke dalam kotak Gedung dan Lantai
 * sehingga seluruh jaringan fisik dan logis dapat terbaca dalam satu kanvas.
 */
export function layoutNodesByLocation(
  nodes: TopologyNode[],
  locations: Location[],
): GroupedTopologyLayout {
  const NODE_W = 130;
  const NODE_H = 74;
  const NODE_GAP_X = 24;
  const NODE_GAP_Y = 22;
  const FLOOR_PAD_X = 20;
  const FLOOR_HEADER_H = 34;
  const FLOOR_PAD_BOTTOM = 18;
  const FLOOR_GAP_Y = 16;
  const BLDG_PAD_X = 18;
  const BLDG_HEADER_H = 44;
  const BLDG_PAD_BOTTOM = 18;
  const BLDG_GAP_X = 36;
  const BLDG_GAP_Y = 32;
  const MARGIN = 28;

  const positions: Record<number, {x: number; y: number}> = {};
  const ordered = orderLocations(locations);
  const buildingLocs = ordered.filter((item) => item.kind === "building");

  const sortNodes = (items: TopologyNode[]) =>
    [...items].sort(
      (a, b) =>
        (roleWeight[a.network_role] ?? 9) - (roleWeight[b.network_role] ?? 9) ||
        a.name.localeCompare(b.name, "id"),
    );

  // Kelompokkan node berdasarkan gedung & lantai
  const nodesByFloor = new Map<number, TopologyNode[]>();
  const directBuildingNodes = new Map<number, TopologyNode[]>();
  const unlocatedNodes: TopologyNode[] = [];

  for (const node of nodes) {
    const hier = getDeviceHierarchy(node.room_id, locations);
    if (hier.floor) {
      nodesByFloor.set(hier.floor.id, [...(nodesByFloor.get(hier.floor.id) ?? []), node]);
    } else if (hier.building) {
      directBuildingNodes.set(hier.building.id, [
        ...(directBuildingNodes.get(hier.building.id) ?? []),
        node,
      ]);
    } else {
      unlocatedNodes.push(node);
    }
  }

  interface DraftFloor {
    id: string;
    locationId: number | null;
    name: string;
    buildingId: number | null;
    nodes: TopologyNode[];
    cols: number;
    width: number;
    height: number;
    status: HealthStatus;
  }

  interface DraftBuilding {
    id: string;
    locationId: number | null;
    name: string;
    floors: DraftFloor[];
    width: number;
    height: number;
    status: HealthStatus;
  }

  const makeDraftFloor = (
    id: string,
    locationId: number | null,
    name: string,
    buildingId: number | null,
    floorNodes: TopologyNode[],
  ): DraftFloor => {
    const sorted = sortNodes(floorNodes);
    const cols = sorted.length <= 1 ? 1 : Math.min(3, Math.max(2, Math.ceil(Math.sqrt(sorted.length))));
    const rows = sorted.length === 0 ? 0 : Math.ceil(sorted.length / cols);
    const innerWidth = Math.max(296, cols * NODE_W + Math.max(0, cols - 1) * NODE_GAP_X);
    const width = FLOOR_PAD_X * 2 + innerWidth;
    const height =
      rows === 0
        ? 72
        : FLOOR_HEADER_H + 10 + rows * NODE_H + (rows - 1) * NODE_GAP_Y + FLOOR_PAD_BOTTOM;
    return {
      id,
      locationId,
      name,
      buildingId,
      nodes: sorted,
      cols,
      width,
      height,
      status: worstHealth(sorted.map((item) => item.status)),
    };
  };

  const draftBuildings: DraftBuilding[] = [];

  for (const building of buildingLocs) {
    const rawFloors = ordered
      .filter((item) => item.kind === "floor" && item.parent_id === building.id)
      // Tampilkan lantai yang lebih tinggi di atas agar menyerupai potongan bangunan
      .sort((a, b) => compareFloorsAsc(b, a));

    const draftFloors: DraftFloor[] = rawFloors.map((floor) =>
      makeDraftFloor(
        `floor-${floor.id}`,
        floor.id,
        floor.name,
        building.id,
        nodesByFloor.get(floor.id) ?? [],
      ),
    );

    const directNodes = directBuildingNodes.get(building.id) ?? [];
    if (directNodes.length > 0 || draftFloors.length === 0) {
      draftFloors.push(
        makeDraftFloor(
          `building-direct-${building.id}`,
          building.id,
          draftFloors.length ? "Perangkat level gedung" : "Area gedung",
          building.id,
          directNodes,
        ),
      );
    }

    const innerWidth = Math.max(...draftFloors.map((item) => item.width), 336);
    for (const floor of draftFloors) {
      floor.width = innerWidth;
    }
    const floorsHeight =
      draftFloors.reduce((total, floor) => total + floor.height, 0) +
      Math.max(0, draftFloors.length - 1) * FLOOR_GAP_Y;
    const width = BLDG_PAD_X * 2 + innerWidth;
    const height = BLDG_HEADER_H + floorsHeight + BLDG_PAD_BOTTOM;

    draftBuildings.push({
      id: `building-${building.id}`,
      locationId: building.id,
      name: building.name,
      floors: draftFloors,
      width,
      height,
      status: worstHealth(draftFloors.map((item) => item.status)),
    });
  }

  if (unlocatedNodes.length > 0) {
    const fallbackFloor = makeDraftFloor(
      "floor-unlocated",
      null,
      "Belum ditempatkan ke ruang",
      null,
      unlocatedNodes,
    );
    draftBuildings.push({
      id: "building-unlocated",
      locationId: null,
      name: "Di luar gedung / belum dipetakan",
      floors: [fallbackFloor],
      width: BLDG_PAD_X * 2 + fallbackFloor.width,
      height: BLDG_HEADER_H + fallbackFloor.height + BLDG_PAD_BOTTOM,
      status: fallbackFloor.status,
    });
  }

  // Susun kartu gedung ke dalam kolom grid yang rapi
  const buildings: BuildingGroupBox[] = [];
  const gridCols = draftBuildings.length <= 1 ? 1 : draftBuildings.length <= 4 ? 2 : 3;

  let rowY = MARGIN;
  let maxRight = 0;

  for (let start = 0; start < draftBuildings.length; start += gridCols) {
    const rowItems = draftBuildings.slice(start, start + gridCols);
    let cursorX = MARGIN;
    let rowMaxHeight = 0;

    for (const draftBuilding of rowItems) {
      const buildingX = cursorX;
      const buildingY = rowY;
      let floorY = buildingY + BLDG_HEADER_H;
      const placedFloors: FloorGroupBox[] = [];

      for (const draftFloor of draftBuilding.floors) {
        const floorX = buildingX + BLDG_PAD_X;
        placedFloors.push({
          id: draftFloor.id,
          locationId: draftFloor.locationId,
          name: draftFloor.name,
          buildingId: draftFloor.buildingId,
          x: floorX,
          y: floorY,
          width: draftFloor.width,
          height: draftFloor.height,
          status: draftFloor.status,
          deviceCount: draftFloor.nodes.length,
        });

        draftFloor.nodes.forEach((node, index) => {
          const col = index % draftFloor.cols;
          const row = Math.floor(index / draftFloor.cols);
          positions[node.id] = {
            x: floorX + FLOOR_PAD_X + col * (NODE_W + NODE_GAP_X),
            y: floorY + FLOOR_HEADER_H + 10 + row * (NODE_H + NODE_GAP_Y),
          };
        });

        floorY += draftFloor.height + FLOOR_GAP_Y;
      }

      buildings.push({
        id: draftBuilding.id,
        locationId: draftBuilding.locationId,
        name: draftBuilding.name,
        x: buildingX,
        y: buildingY,
        width: draftBuilding.width,
        height: draftBuilding.height,
        status: draftBuilding.status,
        floors: placedFloors,
      });

      cursorX += draftBuilding.width + BLDG_GAP_X;
      maxRight = Math.max(maxRight, buildingX + draftBuilding.width);
      rowMaxHeight = Math.max(rowMaxHeight, draftBuilding.height);
    }

    rowY += rowMaxHeight + BLDG_GAP_Y;
  }

  const maxBottom = buildings.reduce((max, item) => Math.max(max, item.y + item.height), 0);

  return {
    positions,
    buildings,
    width: Math.max(1000, maxRight + MARGIN),
    height: Math.max(620, maxBottom + MARGIN),
  };
}
