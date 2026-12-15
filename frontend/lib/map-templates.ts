import type {Location, MapElement} from "@/lib/types";

export interface MapTemplate {
  id: string;
  targetKind: "floor" | "site";
  name: string;
  description: string;
  elements: Omit<MapElement, "id">[];
}

export const MAP_TEMPLATES: MapTemplate[] = [
  {
    id: "floor-corridor-middle",
    targetKind: "floor",
    name: "Koridor Tengah",
    description: "Ruangan di sisi atas dan bawah dengan lorong tengah, tangga, dan toilet.",
    elements: [
      {kind: "room", label: "Ruang 1", category: "office", shape: "rect", location_id: null, x: 6, y: 8, width: 28, height: 34, rotation: 0},
      {kind: "room", label: "Ruang 2", category: "office", shape: "rect", location_id: null, x: 36, y: 8, width: 28, height: 34, rotation: 0},
      {kind: "room", label: "Ruang Server", category: "server", shape: "rect", location_id: null, x: 66, y: 8, width: 28, height: 34, rotation: 0},
      {kind: "rack", label: "Rack 01", category: "server", shape: "rect", location_id: null, x: 84, y: 16, width: 8, height: 14, rotation: 0},
      {kind: "corridor", label: "Koridor Utama", category: "default", shape: "rect", location_id: null, x: 6, y: 44, width: 88, height: 12, rotation: 0},
      {kind: "room", label: "Ruang Rapat", category: "office", shape: "rect", location_id: null, x: 6, y: 58, width: 34, height: 34, rotation: 0},
      {kind: "room", label: "Ruang Kerja", category: "office", shape: "rect", location_id: null, x: 42, y: 58, width: 26, height: 34, rotation: 0},
      {kind: "stairs", label: "Tangga", category: "default", shape: "rect", location_id: null, x: 70, y: 58, width: 11, height: 18, rotation: 0},
      {kind: "toilet", label: "Toilet", category: "public", shape: "rect", location_id: null, x: 83, y: 58, width: 11, height: 18, rotation: 0},
    ],
  },
  {
    id: "floor-open-office-partition",
    targetKind: "floor",
    name: "Open Office + Sekat Triplek",
    description: "Ruang kerja besar dengan sekat triplek, ruang rapat, dan ruang server.",
    elements: [
      {kind: "room", label: "Divisi Teknis", category: "office", shape: "rect", location_id: null, x: 6, y: 8, width: 30, height: 42, rotation: 0},
      {kind: "partition", label: "Sekat Triplek", category: "default", shape: "rect", location_id: null, x: 35.5, y: 8, width: 1, height: 42, rotation: 0},
      {kind: "room", label: "Divisi Admin", category: "office", shape: "rect", location_id: null, x: 36, y: 8, width: 30, height: 42, rotation: 0},
      {kind: "room", label: "Ruang Server", category: "server", shape: "rect", location_id: null, x: 68, y: 8, width: 26, height: 42, rotation: 0},
      {kind: "rack", label: "Rack 01", category: "server", shape: "rect", location_id: null, x: 84, y: 14, width: 8, height: 14, rotation: 0},
      {kind: "corridor", label: "Lorong Depan", category: "default", shape: "rect", location_id: null, x: 6, y: 52, width: 88, height: 10, rotation: 0},
      {kind: "room", label: "Ruang Rapat", category: "noc", shape: "rect", location_id: null, x: 6, y: 64, width: 42, height: 28, rotation: 0},
      {kind: "room", label: "Pantry / Umum", category: "utility", shape: "rect", location_id: null, x: 50, y: 64, width: 30, height: 28, rotation: 0},
      {kind: "door", label: "Pintu Utama", category: "default", shape: "rect", location_id: null, x: 84, y: 54, width: 6, height: 6, rotation: 0},
    ],
  },
  {
    id: "floor-lab-row",
    targetKind: "floor",
    name: "Deretan Lab / Ruang Sejajar",
    description: "Empat ruang lab/kerja sejajar dengan lorong akses di bagian depan.",
    elements: [
      {kind: "room", label: "Lab 1", category: "noc", shape: "rect", location_id: null, x: 6, y: 10, width: 21, height: 54, rotation: 0},
      {kind: "room", label: "Lab 2", category: "noc", shape: "rect", location_id: null, x: 28, y: 10, width: 21, height: 54, rotation: 0},
      {kind: "room", label: "Lab 3", category: "office", shape: "rect", location_id: null, x: 50, y: 10, width: 21, height: 54, rotation: 0},
      {kind: "room", label: "Lab 4", category: "office", shape: "rect", location_id: null, x: 72, y: 10, width: 22, height: 54, rotation: 0},
      {kind: "corridor", label: "Koridor Depan", category: "default", shape: "rect", location_id: null, x: 6, y: 68, width: 74, height: 14, rotation: 0},
      {kind: "stairs", label: "Tangga", category: "default", shape: "rect", location_id: null, x: 82, y: 68, width: 12, height: 18, rotation: 0},
    ],
  },
  {
    id: "floor-l-shape",
    targetKind: "floor",
    name: "Denah Bentuk L",
    description: "Ruangan sudut berbentuk huruf L beserta ruang pendukung dan tangga.",
    elements: [
      {kind: "room", label: "Aula / Ruang Utama", category: "office", shape: "l_top_left", cut_x: 46, cut_y: 48, location_id: null, x: 8, y: 10, width: 58, height: 78, rotation: 0},
      {kind: "room", label: "Ruang Teknis", category: "server", shape: "rect", location_id: null, x: 38, y: 50, width: 28, height: 38, rotation: 0},
      {kind: "room", label: "Ruang Rapat", category: "noc", shape: "rect", location_id: null, x: 68, y: 10, width: 24, height: 42, rotation: 0},
      {kind: "stairs", label: "Tangga", category: "default", shape: "rect", location_id: null, x: 68, y: 56, width: 11, height: 18, rotation: 0},
      {kind: "toilet", label: "Toilet", category: "public", shape: "rect", location_id: null, x: 81, y: 56, width: 11, height: 18, rotation: 0},
    ],
  },
  {
    id: "site-two-buildings",
    targetKind: "site",
    name: "Kompleks 2 Gedung",
    description: "Dua gedung utama dipisahkan jalan kompleks, area parkir, gerbang, dan taman.",
    elements: [
      {kind: "green_zone", label: "Taman", category: "default", shape: "rect", location_id: null, x: 6, y: 8, width: 88, height: 16, rotation: 0},
      {kind: "building", label: "Gedung Utama", category: "office", shape: "rect", location_id: null, x: 10, y: 28, width: 34, height: 38, rotation: 0},
      {kind: "building", label: "Gedung Pendukung", category: "server", shape: "rect", location_id: null, x: 56, y: 28, width: 34, height: 38, rotation: 0},
      {kind: "road", label: "Jalan Kompleks", category: "default", shape: "rect", location_id: null, x: 6, y: 70, width: 88, height: 10, rotation: 0},
      {kind: "parking", label: "Parkir", category: "default", shape: "rect", location_id: null, x: 10, y: 82, width: 36, height: 12, rotation: 0},
      {kind: "gate", label: "Gerbang", category: "default", shape: "rect", location_id: null, x: 76, y: 82, width: 12, height: 12, rotation: 0},
    ],
  },
  {
    id: "site-single-building",
    targetKind: "site",
    name: "Gedung Utama + Halaman",
    description: "Satu gedung utama di tengah area terbuka dengan parkir dan gerbang depan.",
    elements: [
      {kind: "green_zone", label: "Halaman", category: "default", shape: "rect", location_id: null, x: 8, y: 8, width: 84, height: 54, rotation: 0},
      {kind: "building", label: "Gedung Kantor", category: "office", shape: "rect", location_id: null, x: 26, y: 16, width: 48, height: 38, rotation: 0},
      {kind: "road", label: "Jalan Akses", category: "default", shape: "rect", location_id: null, x: 8, y: 66, width: 84, height: 10, rotation: 0},
      {kind: "parking", label: "Parkir Tamu", category: "default", shape: "rect", location_id: null, x: 12, y: 80, width: 38, height: 14, rotation: 0},
      {kind: "gate", label: "Gerbang Utama", category: "default", shape: "rect", location_id: null, x: 72, y: 80, width: 14, height: 14, rotation: 0},
    ],
  },
];

function makeId(kind: string, idx: number): string {
  return `${kind}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
}

/**
 * Menerapkan template denah ke daftar lokasi anak yang sudah ada di lantai/site target.
 */
export function instantiateTemplate(
  template: MapTemplate,
  childLocations: Location[],
): MapElement[] {
  const bindKind = template.targetKind === "site" ? "building" : "room";
  const usedIds = new Set<number>();

  return template.elements.map((item, idx) => {
    if (item.kind !== bindKind) {
      return {...item, id: makeId(item.kind, idx)};
    }
    const lowerLabel = item.label.trim().toLocaleLowerCase("id");
    let matched = childLocations.find(
      (loc) => !usedIds.has(loc.id) && loc.name.trim().toLocaleLowerCase("id") === lowerLabel,
    );
    if (!matched) {
      matched = childLocations.find((loc) => !usedIds.has(loc.id));
    }
    if (matched) {
      usedIds.add(matched.id);
      return {
        ...item,
        id: makeId(item.kind, idx),
        location_id: matched.id,
        label: matched.name,
      };
    }
    return {...item, id: makeId(item.kind, idx)};
  });
}

/**
 * Menyalin tata letak dari lantai/site lain dan mencocokkan nama ruangan yang tersedia.
 */
export function cloneLayoutFromSource(
  sourceElements: MapElement[],
  targetChildLocations: Location[],
  targetKind: "floor" | "site",
): MapElement[] {
  const bindKind = targetKind === "site" ? "building" : "room";
  const usedIds = new Set<number>();

  return sourceElements.map((item, idx) => {
    if (item.kind !== bindKind) {
      return {...item, id: makeId(item.kind, idx), location_id: null};
    }
    const lowerLabel = item.label.trim().toLocaleLowerCase("id");
    const matched = targetChildLocations.find(
      (loc) => !usedIds.has(loc.id) && loc.name.trim().toLocaleLowerCase("id") === lowerLabel,
    );
    if (matched) {
      usedIds.add(matched.id);
      return {
        ...item,
        id: makeId(item.kind, idx),
        location_id: matched.id,
        label: matched.name,
      };
    }
    return {
      ...item,
      id: makeId(item.kind, idx),
      location_id: null,
    };
  });
}
