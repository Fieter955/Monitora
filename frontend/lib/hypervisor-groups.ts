import type {Device, HypervisorFilter, HypervisorHost} from "@/lib/types";

export type HypervisorGroupKey = "esxi" | "proxmox" | "other";

export interface HypervisorGroupMeta {
  key: HypervisorGroupKey;
  label: string;
  description: string;
}

export const HYPERVISOR_OPTIONS: Array<{key: HypervisorFilter; label: string}> = [
  {key: "all", label: "Semua server induk"},
  {key: "esxi", label: "Server ESXi"},
  {key: "proxmox", label: "Server Proxmox"},
  {key: "other", label: "Fisik / Lainnya"},
];

export const HYPERVISOR_GROUPS: readonly HypervisorGroupMeta[] = [
  {
    key: "esxi",
    label: "Server ESXi",
    description: "VM pada server fisik ESXi",
  },
  {
    key: "proxmox",
    label: "Server Proxmox",
    description: "VM pada server fisik Proxmox",
  },
  {
    key: "other",
    label: "Fisik / Lainnya",
    description: "Server fisik mandiri & layanan web eksternal",
  },
];

export function resolveHypervisorGroup(
  host: HypervisorHost | null | undefined,
): HypervisorGroupKey {
  if (host === "esxi") return "esxi";
  if (host === "proxmox") return "proxmox";
  return "other";
}

export function hypervisorPlatformLabel(host: HypervisorHost | string | null | undefined): string {
  if (host === "esxi") return "VMware ESXi";
  if (host === "proxmox") return "Proxmox VE";
  return "Baremetal / Lainnya";
}

export interface HypervisorGroupBucket<T> {
  meta: HypervisorGroupMeta;
  items: T[];
}

export interface PhysicalHostGroupBucket<T> {
  key: string;
  label: string;
  description: string;
  hostDevice: Device | null;
  isOther: boolean;
  items: T[];
}

/**
 * Mengelompokkan item berdasarkan server fisik induk dengan urutan standar
 * (Server ESXi -> Server Proxmox -> Fisik / Lainnya) dan menyembunyikan grup kosong.
 */
export function groupByHypervisor<T>(
  items: readonly T[],
  getHost: (item: T) => HypervisorHost | null | undefined,
): HypervisorGroupBucket<T>[] {
  const buckets: Record<HypervisorGroupKey, T[]> = {
    esxi: [],
    proxmox: [],
    other: [],
  };

  for (const item of items) {
    buckets[resolveHypervisorGroup(getHost(item))].push(item);
  }

  return HYPERVISOR_GROUPS.filter((meta) => buckets[meta.key].length > 0).map((meta) => ({
    meta,
    items: buckets[meta.key],
  }));
}

/**
 * Mengelompokkan VM / layanan berdasarkan entitas server fisik dinamis di /perangkat
 * (dengan fallback grup ESXi/Proxmox untuk VM lama yang belum ditautkan ke server fisik spesifik).
 */
export function groupByPhysicalHost<T>(
  items: readonly T[],
  physicalHosts: readonly Device[],
  getParentId: (item: T) => number | null | undefined,
  getLegacyHost: (item: T) => HypervisorHost | null | undefined,
): PhysicalHostGroupBucket<T>[] {
  const hostById = new Map(physicalHosts.map((host) => [host.id, host]));
  const bucketsByHostId = new Map<number, T[]>();
  const legacyBuckets: Record<HypervisorGroupKey, T[]> = {
    esxi: [],
    proxmox: [],
    other: [],
  };

  for (const item of items) {
    const parentId = getParentId(item);
    if (parentId != null && hostById.has(parentId)) {
      bucketsByHostId.set(parentId, [...(bucketsByHostId.get(parentId) ?? []), item]);
      continue;
    }
    legacyBuckets[resolveHypervisorGroup(getLegacyHost(item))].push(item);
  }

  const result: PhysicalHostGroupBucket<T>[] = [];
  for (const host of physicalHosts) {
    const bucketItems = bucketsByHostId.get(host.id);
    if (!bucketItems?.length) continue;
    const platform = hypervisorPlatformLabel(host.hypervisor_host);
    result.push({
      key: `host-${host.id}`,
      label: host.name,
      description: [platform, host.address].filter(Boolean).join(" · "),
      hostDevice: host,
      isOther: false,
      items: bucketItems,
    });
  }

  for (const meta of HYPERVISOR_GROUPS) {
    const bucketItems = legacyBuckets[meta.key];
    if (!bucketItems.length) continue;
    result.push({
      key: `legacy-${meta.key}`,
      label: meta.label,
      description: meta.description,
      hostDevice: null,
      isOther: meta.key === "other",
      items: bucketItems,
    });
  }

  return result;
}
