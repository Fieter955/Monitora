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

export function getRangeOptionLabel(
  opt: {key: TelemetryRangeKey; label: string},
  isAdmin: boolean,
): string {
  if (!isAdmin && opt.key === "15m") return "15 Menit";
  return opt.label;
}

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

const DIAGNOSIS_LABEL_MAP: Record<string, string> = {
  "Web Mati · VM Normal": "Web Tidak Bisa Dibuka · Mesin Virtual (VM) Aktif",
  "VM & Web Mati": "Mesin Virtual (VM) & Web Mati",
  "Agent VM Bermasalah": "Pantauan Mesin Virtual (VM) Terputus (Web Aktif)",
  "VM Mati": "Mesin Virtual (VM) Mati",
  "Beban VM Kritis": "Beban Mesin Virtual (VM) Kritis",
  "Beban VM Padat": "Beban Mesin Virtual (VM) Mulai Padat",
  "VM & Web Normal": "Mesin Virtual (VM) & Web Normal",
  "Web Eksternal Mati": "Website Eksternal Tidak Bisa Dibuka",
  "SSL Kedaluwarsa": "Keamanan HTTPS Kedaluwarsa",
  "SSL Segera Berakhir": "Keamanan HTTPS Segera Berakhir",
};

/** Menerjemahkan label diagnosis teknis menjadi bahasa ramah awam dengan istilah Mesin Virtual (VM). */
export function formatDiagnosisLabel(label?: string | null): string | undefined {
  if (!label) return undefined;
  return DIAGNOSIS_LABEL_MAP[label] ?? label;
}

/** Merapikan kalimat ringkasan status layanan agar konsisten memakai istilah Mesin Virtual (VM) dan ramah awam. */
export function formatServiceStatusSummary(
  summary?: string | null,
  isAdmin = false,
): string {
  const raw = (summary || "").trim();
  if (!raw) return "";
  let next = raw
    .replace(/endpoint website/gi, "halaman website")
    .replace(/Sertifikat SSL\/TLS/gi, "Keamanan HTTPS (SSL)")
    .replace(/Sertifikat SSL/gi, "Keamanan HTTPS (SSL)");

  if (!isAdmin) {
    next = next
      .replace(/agent exporter\/VM/gi, "pemantau Mesin Virtual (VM)")
      .replace(/Server VM\s*\/\s*exporter/gi, "Mesin Virtual (VM)");
  } else {
    next = next
      .replace(/agent exporter\/VM/gi, "agen pemantau Mesin Virtual (VM)")
      .replace(/Server VM\s*\/\s*exporter/gi, "Mesin Virtual (VM) / exporter");
  }

  return next
    .replace(/Mesin Virtual\s*\(VM\)/gi, "__MV_KEEP__")
    .replace(/\bServer\s+VM\b/g, "Mesin Virtual (VM)")
    .replace(/\bVM\b/g, "Mesin Virtual (VM)")
    .replace(/__MV_KEEP__/g, "Mesin Virtual (VM)");
}

/** Memformat badge status respon website agar mudah dibaca pengguna awam dan informatif bagi admin. */
export function formatWebResponseBadge(
  webOnline: boolean | null | undefined,
  httpStatus: number | null | undefined,
  latencyMs: number | null | undefined,
  isAdmin: boolean,
): {text: string; title?: string} {
  if (webOnline === true) {
    const speedLabel =
      latencyMs == null
        ? null
        : latencyMs < 500
          ? "Cepat"
          : latencyMs <= 1500
            ? "Cukup"
            : "Lambat";
    const title = httpStatus ? `Respon HTTP ${httpStatus}` : undefined;
    if (speedLabel == null) {
      return {text: "Web: Bisa Dibuka", title};
    }
    if (isAdmin) {
      return {
        text: `Web: Bisa Dibuka · ${speedLabel} (${Math.round(latencyMs!)} ms)`,
        title,
      };
    }
    return {text: `Web: Bisa Dibuka · ${speedLabel}`, title};
  }
  if (webOnline === false) {
    if (isAdmin && httpStatus) {
      return {
        text: `Web: Tidak Bisa Dibuka (HTTP ${httpStatus})`,
        title: `Kode status HTTP ${httpStatus}`,
      };
    }
    return {text: "Web: Tidak Bisa Dibuka"};
  }
  return {text: "Web: Menunggu"};
}
