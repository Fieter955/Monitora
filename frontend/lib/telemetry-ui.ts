import type {ServiceLoadLevel, TelemetryRangeKey} from "@/lib/types";

export const RANGE_OPTIONS: Array<{key: TelemetryRangeKey; label: string}> = [
  {key: "15m", label: "Live 15m"},
  {key: "1h", label: "1 Jam"},
  {key: "6h", label: "6 Jam"},
  {key: "24h", label: "24 Jam"},
  {key: "7d", label: "7 Hari"},
  {key: "30d", label: "30 Hari"},
  {key: "90d", label: "3 Bulan"},
];

export const LOAD_BADGE_MAP: Record<ServiceLoadLevel, {label: string; classes: string}> = {
  normal: {label: "Normal", classes: "text-success bg-success-bg"},
  busy: {label: "Mulai Padat", classes: "text-warning bg-warning-bg"},
  full: {label: "Penuh", classes: "text-danger bg-danger-bg"},
  down: {label: "Gangguan", classes: "text-danger bg-danger-bg"},
  maintenance: {label: "Pemeliharaan", classes: "text-blue-800 bg-blue-50 border border-blue-200"},
  unknown: {label: "Menunggu", classes: "text-ink-600 bg-surface-subtle"},
};

export function formatRemainingMaintenance(until: string | null | undefined): string | null {
  if (!until) return null;
  const endMs = new Date(until).getTime();
  if (!Number.isFinite(endMs)) return null;
  const diffMin = Math.ceil((endMs - Date.now()) / 60_000);
  if (diffMin <= 0) return null;
  if (diffMin < 60) return `sisa ${diffMin} mnt`;
  const hours = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  return remMin > 0 ? `sisa ${hours}j ${remMin}m` : `sisa ${hours} jam`;
}

export const FULL_WIDTH_PANELS = new Set([
  "service-network",
  "service-web-latency",
  "overview-network",
  "linux-network",
  "linux-uptime",
  "windows-network",
  "windows-uptime",
  "network-snmp-traffic",
]);

export function parseRange(raw: string | null): TelemetryRangeKey {
  if (
    raw === "15m" ||
    raw === "1h" ||
    raw === "6h" ||
    raw === "24h" ||
    raw === "7d" ||
    raw === "30d" ||
    raw === "90d" ||
    raw === "custom"
  ) {
    return raw;
  }
  return "6h";
}

export function formatGb(val: number | null): string {
  if (val == null) return "—";
  return new Intl.NumberFormat("id-ID", {maximumFractionDigits: 1}).format(val);
}
