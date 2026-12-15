import type {HypervisorFilter, HypervisorHost} from "@/lib/types";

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

export interface HypervisorGroupBucket<T> {
  meta: HypervisorGroupMeta;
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
