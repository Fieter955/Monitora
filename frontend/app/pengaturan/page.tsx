"use client";

import {FormEvent, useCallback, useEffect, useMemo, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {NasArchiveTab} from "@/components/settings/nas-archive-tab";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  fieldClasses,
  fieldHintClasses,
  fieldLabelClasses,
  inputClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tabBarClasses,
  tabItemClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant, useMonitoraDataRefresh} from "@/lib/events";
import type {
  IpTrackingPortItem,
  RetentionPreviewResponse,
  RuntimeVerification,
  SystemSettings,
  TelegramDispatchResponse,
  User,
} from "@/lib/types";

type SettingsTab = "storage" | "telegram" | "ports" | "archives";
type ScrapeIntervalOption = 15 | 30 | 60 | 120 | 300;

interface StoragePreset {
  id: "hemat" | "standar" | "maksimal";
  title: string;
  badge?: string;
  summary: string;
  facts: string;
  scrapeInterval: ScrapeIntervalOption;
  retentionRaw: string;
  retention5m: string;
  retention1h: string;
  dbDays: number;
}

const STORAGE_PRESETS: StoragePreset[] = [
  {
    id: "hemat",
    title: "Hemat Ruang Disk",
    summary:
      "Data dicatat tiap 1 menit. Cocok jika sisa ruang disk server terbatas namun tetap butuh laporan 3 bulan.",
    facts: "Detail 14 hari · Arsip 1 tahun",
    scrapeInterval: 60,
    retentionRaw: "14d",
    retention5m: "90d",
    retention1h: "1y",
    dbDays: 365,
  },
  {
    id: "standar",
    title: "Standar Laporan 3 Bulan",
    badge: "Disarankan",
    summary:
      "Grafik 3 bulan terakhir terekam tajam tiap 15 detik, sementara ringkasan tahunan dan catatan waktu putus disimpan selamanya.",
    facts: "Detail 3 bulan · Arsip selamanya",
    scrapeInterval: 15,
    retentionRaw: "90d",
    retention5m: "1y",
    retention1h: "0d",
    dbDays: 0,
  },
  {
    id: "maksimal",
    title: "Arsip Detail Maksimal",
    summary:
      "Menyimpan grafik tajam 15-detikan selama 6 bulan penuh sebelum mulai diringkas oleh sistem.",
    facts: "Detail 6 bulan · Arsip selamanya",
    scrapeInterval: 15,
    retentionRaw: "180d",
    retention5m: "2y",
    retention1h: "0d",
    dbDays: 0,
  },
];

const INTERVAL_OPTIONS: Array<{value: ScrapeIntervalOption; label: string}> = [
  {value: 15, label: "Tiap 15 detik (Paling tajam — disarankan)"},
  {value: 30, label: "Tiap 30 detik (Seimbang)"},
  {value: 60, label: "Tiap 1 menit (Hemat ruang)"},
  {value: 120, label: "Tiap 2 menit"},
  {value: 300, label: "Tiap 5 menit (Paling hemat)"},
];

const RAW_OPTIONS: Array<{value: string; label: string}> = [
  {value: "14d", label: "14 hari"},
  {value: "30d", label: "1 bulan (30 hari)"},
  {value: "90d", label: "3 bulan (90 hari — pas untuk laporan triwulan)"},
  {value: "180d", label: "6 bulan (180 hari)"},
  {value: "1y", label: "1 tahun"},
  {value: "0d", label: "Simpan selamanya (tanpa dihapus)"},
];

const M5_OPTIONS: Array<{value: string; label: string}> = [
  {value: "90d", label: "3 bulan (90 hari)"},
  {value: "180d", label: "6 bulan (180 hari)"},
  {value: "1y", label: "1 tahun"},
  {value: "2y", label: "2 tahun"},
  {value: "3y", label: "3 tahun"},
  {value: "0d", label: "Simpan selamanya"},
];

const H1_OPTIONS: Array<{value: string; label: string}> = [
  {value: "1y", label: "1 tahun"},
  {value: "3y", label: "3 tahun"},
  {value: "5y", label: "5 tahun"},
  {value: "10y", label: "10 tahun"},
  {value: "0d", label: "Simpan selamanya (sangat ringan di disk)"},
];

const DB_DAY_OPTIONS: Array<{value: number; label: string}> = [
  {value: 90, label: "3 bulan (90 hari)"},
  {value: 180, label: "6 bulan (180 hari)"},
  {value: 365, label: "1 tahun (365 hari)"},
  {value: 1095, label: "3 tahun"},
  {value: 0, label: "Simpan selamanya (ukuran teks sangat kecil)"},
];

function humanInterval(seconds: number): string {
  if (seconds < 60) return `${seconds} detik`;
  const mins = Math.round(seconds / 60);
  return `${mins} menit`;
}

function humanDuration(value: string): string {
  if (value === "0d") return "Selamanya";
  if (value === "30d") return "1 bulan";
  if (value === "90d") return "3 bulan";
  if (value === "180d") return "6 bulan";
  if (value.endsWith("y")) return `${value.slice(0, -1)} tahun`;
  if (value.endsWith("w")) return `${value.slice(0, -1)} minggu`;
  if (value.endsWith("d")) return `${value.slice(0, -1)} hari`;
  return value;
}

function humanDbDays(days: number): string {
  if (days <= 0) return "Selamanya";
  if (days === 90) return "3 bulan";
  if (days === 180) return "6 bulan";
  if (days === 365) return "1 tahun";
  if (days === 1095) return "3 tahun";
  return `${days} hari`;
}

function parseDurationDaysApprox(value: string): number | null {
  if (value === "0d") return null;
  const num = Number.parseInt(value.slice(0, -1), 10);
  if (!Number.isFinite(num)) return null;
  if (value.endsWith("y")) return num * 365;
  if (value.endsWith("w")) return num * 7;
  if (value.endsWith("d")) return num;
  return null;
}

function withCustomOption<T extends string | number>(
  options: Array<{value: T; label: string}>,
  current: T,
  formatCustom: (value: T) => string,
): Array<{value: T; label: string}> {
  if (options.some((item) => item.value === current)) return options;
  return [...options, {value: current, label: `${formatCustom(current)} (Kustom saat ini)`}];
}

function matchPresetId(
  scrapeInterval: ScrapeIntervalOption,
  retentionRaw: string,
  retention5m: string,
  retention1h: string,
  dbDays: number,
): StoragePreset["id"] | "custom" {
  const found = STORAGE_PRESETS.find(
    (preset) =>
      preset.scrapeInterval === scrapeInterval &&
      preset.retentionRaw === retentionRaw &&
      preset.retention5m === retention5m &&
      preset.retention1h === retention1h &&
      preset.dbDays === dbDays,
  );
  return found?.id ?? "custom";
}

function isRecommendedPort(port: IpTrackingPortItem): boolean {
  if (port.is_wan_isp) return false;
  const reason = port.recommendation_reason.toLowerCase();
  return (
    port.oper_status === "up" &&
    !reason.includes("tidak disarankan") &&
    !reason.includes("tamu") &&
    !reason.includes("guest")
  );
}

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTab>("storage");
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [ports, setPorts] = useState<IpTrackingPortItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingStorage, setSavingStorage] = useState(false);
  const [savingTelegram, setSavingTelegram] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [savingPorts, setSavingPorts] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showCustomStorage, setShowCustomStorage] = useState(false);
  const [showTechVerification, setShowTechVerification] = useState(false);

  // State penyimpanan riwayat
  const [scrapeInterval, setScrapeInterval] = useState<ScrapeIntervalOption>(15);
  const [retentionRaw, setRetentionRaw] = useState("30d");
  const [retention5m, setRetention5m] = useState("180d");
  const [retention1h, setRetention1h] = useState("3y");
  const [dbDays, setDbDays] = useState(365);
  const [confirmShorten, setConfirmShorten] = useState(false);
  const [preview, setPreview] = useState<RetentionPreviewResponse | null>(null);
  const [verification, setVerification] = useState<RuntimeVerification | null>(null);

  // State Telegram
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgClearToken, setTgClearToken] = useState(false);
  const [tgChatId, setTgChatId] = useState("");
  const [tgCooldown, setTgCooldown] = useState(15);
  const [tgIsp, setTgIsp] = useState(true);
  const [tgIncidents, setTgIncidents] = useState(true);
  const [tgIpChanges, setTgIpChanges] = useState(false);
  const [tgStatus, setTgStatus] = useState<{ok: boolean; text: string} | null>(null);

  const hydrateStorageFields = useCallback((data: SystemSettings) => {
    setScrapeInterval(data.scrape_interval_seconds);
    setRetentionRaw(data.retention_raw);
    setRetention5m(data.retention_5m);
    setRetention1h(data.retention_1h);
    setDbDays(data.db_event_retention_days);
    setConfirmShorten(false);
    const matched = matchPresetId(
      data.scrape_interval_seconds,
      data.retention_raw,
      data.retention_5m,
      data.retention_1h,
      data.db_event_retention_days,
    );
    setShowCustomStorage(matched === "custom");
  }, []);

  const hydrateFromSettings = useCallback(
    (data: SystemSettings) => {
      setSettings(data);
      hydrateStorageFields(data);
      setVerification(data.verification);
      setTgEnabled(data.telegram_enabled);
      setTgChatId(data.telegram_chat_id);
      setTgCooldown(data.telegram_cooldown_minutes);
      setTgIsp(data.telegram_notify_isp);
      setTgIncidents(data.telegram_notify_incidents);
      setTgIpChanges(data.telegram_notify_ip_changes);
      setTgToken("");
      setTgClearToken(false);
    },
    [hydrateStorageFields],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const me = await api<User>("/auth/me");
      setUser(me);
      if (me.role !== "admin") {
        setLoading(false);
        return;
      }
      const [sysData, portData] = await Promise.all([
        api<SystemSettings>("/system/settings"),
        api<IpTrackingPortItem[]>("/system/ip-tracking-ports"),
      ]);
      hydrateFromSettings(sysData);
      setPorts(portData);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat pengaturan sistem.");
    } finally {
      setLoading(false);
    }
  }, [hydrateFromSettings]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadAll(), 0);
    return () => window.clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    if (
      tabParam === "storage" ||
      tabParam === "telegram" ||
      tabParam === "ports" ||
      tabParam === "archives"
    ) {
      setActiveTab(tabParam);
    }
  }, []);

  useMonitoraDataRefresh(() => {
    void loadAll();
  });

  const hasStorageChanges = useMemo(() => {
    if (!settings) return false;
    return (
      scrapeInterval !== settings.scrape_interval_seconds ||
      retentionRaw !== settings.retention_raw ||
      retention5m !== settings.retention_5m ||
      retention1h !== settings.retention_1h ||
      dbDays !== settings.db_event_retention_days
    );
  }, [dbDays, retention1h, retention5m, retentionRaw, scrapeInterval, settings]);

  const activePresetId = useMemo(
    () => matchPresetId(scrapeInterval, retentionRaw, retention5m, retention1h, dbDays),
    [dbDays, retention1h, retention5m, retentionRaw, scrapeInterval],
  );

  const trackedPortCount = useMemo(
    () => ports.filter((item) => item.track_ip_changes).length,
    [ports],
  );

  const rawOptions = useMemo(
    () => withCustomOption(RAW_OPTIONS, retentionRaw, humanDuration),
    [retentionRaw],
  );
  const m5Options = useMemo(
    () => withCustomOption(M5_OPTIONS, retention5m, humanDuration),
    [retention5m],
  );
  const h1Options = useMemo(
    () => withCustomOption(H1_OPTIONS, retention1h, humanDuration),
    [retention1h],
  );
  const dbDayOptions = useMemo(
    () => withCustomOption(DB_DAY_OPTIONS, dbDays, humanDbDays),
    [dbDays],
  );

  useEffect(() => {
    if (!settings || user?.role !== "admin" || !hasStorageChanges) return;
    const timer = window.setTimeout(() => {
      void api<RetentionPreviewResponse>("/system/settings/preview", {
        method: "POST",
        body: JSON.stringify({
          scrape_interval_seconds: scrapeInterval,
          retention_raw: retentionRaw,
          retention_5m: retention5m,
          retention_1h: retention1h,
          db_event_retention_days: dbDays,
        }),
      })
        .then(setPreview)
        .catch(() => null);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [
    dbDays,
    hasStorageChanges,
    retention1h,
    retention5m,
    retentionRaw,
    scrapeInterval,
    settings,
    user?.role,
  ]);

  function applyPreset(preset: StoragePreset) {
    setScrapeInterval(preset.scrapeInterval);
    setRetentionRaw(preset.retentionRaw);
    setRetention5m(preset.retention5m);
    setRetention1h(preset.retention1h);
    setDbDays(preset.dbDays);
    setConfirmShorten(false);
    setError("");
    setMessage("");
  }

  function resetStorageDraft() {
    if (!settings) return;
    hydrateStorageFields(settings);
    setPreview(null);
    setError("");
  }

  async function handleSaveStorage(event: FormEvent) {
    event.preventDefault();
    if (!hasStorageChanges) return;
    if (preview?.requires_destructive_confirm && !confirmShorten) {
      setError(
        "Perubahan ini memperpendek masa simpan dan dapat menghapus data lama secara permanen. Centang kotak konfirmasi terlebih dahulu.",
      );
      return;
    }
    setSavingStorage(true);
    setError("");
    setMessage("");
    try {
      const updated = await api<SystemSettings>("/system/settings", {
        method: "PUT",
        body: JSON.stringify({
          scrape_interval_seconds: scrapeInterval,
          retention_raw: retentionRaw,
          retention_5m: retention5m,
          retention_1h: retention1h,
          db_event_retention_days: dbDays,
          confirm_destructive_shorten: confirmShorten,
        }),
      });
      hydrateFromSettings(updated);
      setPreview(null);
      setMessage(updated.reload_message || "Pengaturan penyimpanan berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan pengaturan penyimpanan.");
    } finally {
      setSavingStorage(false);
    }
  }

  async function handleSaveTelegram(event: FormEvent) {
    event.preventDefault();
    setSavingTelegram(true);
    setError("");
    setMessage("");
    try {
      const updated = await api<SystemSettings>("/system/settings", {
        method: "PUT",
        body: JSON.stringify({
          telegram_enabled: tgEnabled,
          telegram_bot_token: tgToken.trim() ? tgToken.trim() : null,
          clear_telegram_token: tgClearToken,
          telegram_chat_id: tgChatId.trim(),
          telegram_cooldown_minutes: tgCooldown,
          telegram_notify_isp: tgIsp,
          telegram_notify_incidents: tgIncidents,
          telegram_notify_ip_changes: tgIpChanges,
        }),
      });
      hydrateFromSettings(updated);
      setMessage("Pengaturan notifikasi Telegram berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan pengaturan Telegram.");
    } finally {
      setSavingTelegram(false);
    }
  }

  async function handleReverify() {
    setVerifying(true);
    setError("");
    try {
      const next = await api<RuntimeVerification>("/system/settings/verify", {method: "POST"});
      setVerification(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal mengecek status mesin monitoring.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleTestTelegram() {
    setSendingTest(true);
    setTgStatus(null);
    try {
      const res = await api<TelegramDispatchResponse>("/system/settings/telegram/test", {
        method: "POST",
        body: JSON.stringify({
          override_bot_token: tgToken.trim() || null,
          override_chat_id: tgChatId.trim() || null,
        }),
      });
      setTgStatus({ok: res.sent, text: res.detail});
    } catch (err) {
      setTgStatus({
        ok: false,
        text: err instanceof ApiError ? err.message : "Gagal mengirim pesan tes Telegram.",
      });
    } finally {
      setSendingTest(false);
    }
  }

  async function handleSavePorts() {
    if (ports.length === 0) return;
    setSavingPorts(true);
    setError("");
    setMessage("");
    try {
      const updated = await api<IpTrackingPortItem[]>("/system/ip-tracking-ports", {
        method: "PUT",
        body: JSON.stringify({
          ports: ports.map((p) => ({port_id: p.port_id, track_ip_changes: p.track_ip_changes})),
        }),
      });
      setPorts(updated);
      setMessage("Pilihan port pantauan IP berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan pilihan port.");
    } finally {
      setSavingPorts(false);
    }
  }

  function askAiForCurrentTab() {
    const promptByTab: Record<SettingsTab, string> = {
      storage:
        "Saya sedang membuka tab Penyimpanan Riwayat di /pengaturan. Jelaskan singkat perbedaan 3 paket yang ada dan cek sisa ruang disk server saat ini, lalu tanyakan dulu kebutuhan serta rencana server saya sebelum menyarankan paket yang paling pas.",
      telegram:
        "Saya sedang membuka tab Notifikasi Telegram di /pengaturan. Jelaskan singkat langkah menghubungkan Bot Token dan ID Grup Telegram, lalu bantu saya menentukan jenis kabar apa saja yang cocok diaktifkan sesuai kebutuhan.",
      ports:
        "Saya sedang membuka tab Pantauan IP per Port di /pengaturan. Jelaskan singkat maksud fitur ini, cek daftar port saya saat ini, lalu bantu saya menentukan port mana saja yang perlu dicentang sesuai kebutuhan.",
      archives:
        "Saya sedang membuka tab Arsip & NAS di /pengaturan. Jelaskan singkat dengan bahasa sederhana cara mengarsipkan data ke NAS, keamanan hapus data setelah verifikasi SHA-256, dan cara membuka kembali data arsip.",
    };
    openMonitoraAssistant({
      newSession: true,
      context: {page: "/pengaturan"},
      prompt: promptByTab[activeTab],
    });
  }

  if (user && user.role !== "admin") {
    return (
      <>
        <PageHeader
          eyebrow="Pengaturan Sistem"
          title="Pengaturan"
          description="Halaman pengaturan penyimpanan, Telegram, dan pantauan port hanya tersedia untuk administrator"
        />
        <section className={panelClasses}>
          <EmptyState
            title="Akses terbatas untuk administrator"
            description="Hubungi administrator jaringan untuk mengubah pengaturan sistem"
          />
        </section>
      </>
    );
  }

  const estimatedMb =
    hasStorageChanges && preview
      ? preview.estimate.estimated_total_3y_mb
      : settings?.estimate.estimated_total_3y_mb ?? 0;
  const estimatedGb = estimatedMb / 1024;
  const freeGb = settings?.disk.free_gb ?? 0;
  const usageRatio = freeGb > 0 ? estimatedGb / freeGb : 1;
  const capacityLabel =
    usageRatio < 0.25 ? "Sangat lega" : usageRatio < 0.7 ? "Cukup aman" : "Perlu perhatian";
  const capacityTone =
    usageRatio < 0.25
      ? "bg-success-bg text-success"
      : usageRatio < 0.7
        ? "bg-warning-bg text-warning"
        : "bg-danger-bg text-danger";

  const rawDays = parseDurationDaysApprox(retentionRaw);
  const m5Days = parseDurationDaysApprox(retention5m);
  const rawIsForever = retentionRaw === "0d";
  const m5IsShorterThanRaw =
    rawDays != null && m5Days != null && m5Days <= rawDays;

  const matchedChecks = verification?.checks.filter((chk) => chk.matched).length ?? 0;
  const totalChecks = verification?.checks.length ?? 0;

  return (
    <>
      <PageHeader
        eyebrow="Pengaturan Sistem"
        title="Pengaturan"
        description="Atur lama penyimpanan riwayat monitoring, sambungan Telegram, dan port MikroTik yang dipantau"
        actions={
          <button
            type="button"
            className={buttonClasses({size: "sm"})}
            onClick={askAiForCurrentTab}
          >
            <Icon name="sparkles" className="w-4 h-4 text-blue-700" />
            Tanya Saran AI
          </button>
        }
      />

      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Perlu perhatian" description={error} />
      )}
      {message && (
        <Notice tone="info" mark="i" role="status" title="Tersimpan" description={message} />
      )}

      <div className={tabBarClasses} role="tablist" aria-label="Bagian pengaturan">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "storage"}
          onClick={() => setActiveTab("storage")}
          className={tabItemClasses(activeTab === "storage")}
        >
          Penyimpanan Riwayat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "telegram"}
          onClick={() => setActiveTab("telegram")}
          className={tabItemClasses(activeTab === "telegram")}
        >
          Notifikasi Telegram
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ports"}
          onClick={() => setActiveTab("ports")}
          className={tabItemClasses(activeTab === "ports", "inline-flex items-center gap-2")}
        >
          <span>Pantauan IP per Port</span>
          {ports.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-surface-subtle border border-line text-[11px] font-medium text-ink-600 tabular-nums">
              {trackedPortCount} aktif
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "archives"}
          onClick={() => setActiveTab("archives")}
          className={tabItemClasses(activeTab === "archives")}
        >
          Arsip &amp; NAS
        </button>
      </div>

      {activeTab === "archives" ? (
        <NasArchiveTab />
      ) : loading && !settings ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Memuat pengaturan sistem…</div>
        </section>
      ) : activeTab === "storage" ? (
        <div className="grid gap-5">
          <form onSubmit={handleSaveStorage} className={panelClasses}>
            {/* Bar Kapasitas Ringkas */}
            {settings && (
              <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 bg-surface-subtle/65 border-b border-line">
                <div className="min-w-[220px] flex-1 max-w-[460px]">
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="font-medium text-ink-900">Ruang penyimpanan server</span>
                    <span className="text-ink-600 tabular-nums">
                      Tersedia <strong className="text-ink-900">{settings.disk.free_gb.toFixed(1)} GB</strong>{" "}
                      dari {settings.disk.total_gb.toFixed(1)} GB
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-line/70 overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width] duration-300",
                        settings.disk.used_percent >= 85
                          ? "bg-danger"
                          : settings.disk.used_percent >= 70
                            ? "bg-warning"
                            : "bg-blue-600",
                      )}
                      style={{width: `${Math.min(100, Math.max(2, settings.disk.used_percent))}%`}}
                    />
                  </div>
                  <p className="mt-1 mb-0 text-[12px] text-ink-500 tabular-nums">
                    {settings.disk.used_percent.toFixed(1)}% terpakai saat ini
                  </p>
                </div>

                <div className="flex items-center gap-3 text-right max-[640px]:text-left">
                  <div>
                    <span className="block text-[12px] text-ink-500">Perkiraan kebutuhan 3 tahun</span>
                    <strong className="text-[16px] font-semibold text-ink-950 font-mono tabular-nums">
                      ±{estimatedGb.toFixed(2)} GB
                    </strong>
                  </div>
                  <span
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[12px] font-medium whitespace-nowrap",
                      capacityTone,
                    )}
                  >
                    {capacityLabel}
                  </span>
                </div>
              </div>
            )}

            <div className={cn(panelBodyClasses, "grid gap-6")}>
              {/* 3 Kartu Paket Penyimpanan */}
              <div className="grid gap-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className={panelTitleClasses}>Pilih paket penyimpanan</h2>
                    <p className={panelSubtitleClasses}>
                      Pilih satu paket siap pakai yang paling sesuai dengan kebutuhan laporan Anda
                    </p>
                  </div>
                  {activePresetId === "custom" && (
                    <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-[12px] font-medium text-ink-600">
                      Menggunakan rincian kustom
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 max-[860px]:grid-cols-1 gap-3">
                  {STORAGE_PRESETS.map((preset) => {
                    const selected = activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        aria-pressed={selected}
                        className={cn(
                          "flex flex-col justify-between text-left p-4 rounded-xl border cursor-pointer transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-tactile)]",
                          selected
                            ? "border-blue-700 bg-blue-50/45 shadow-[0_0_0_1px_rgba(18,97,160,0.2)]"
                            : "border-line bg-surface hover:border-line-strong hover:bg-surface-subtle/50",
                        )}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-[14px] font-semibold text-ink-950 leading-5">
                              {preset.title}
                            </span>
                            {preset.badge ? (
                              <span className="shrink-0 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-600/20 text-[11px] font-medium text-blue-700">
                                {preset.badge}
                              </span>
                            ) : (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "mt-0.5 size-4 rounded-full border shrink-0 grid place-items-center",
                                  selected
                                    ? "border-blue-700 bg-blue-700"
                                    : "border-line-strong bg-surface",
                                )}
                              >
                                {selected && <span className="size-1.5 rounded-full bg-white" />}
                              </span>
                            )}
                          </div>
                          <p className="mt-2 mb-0 text-[13px] leading-5 text-ink-600">
                            {preset.summary}
                          </p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-line/80 flex items-center justify-between gap-2 text-[12px]">
                          <span className="font-medium text-ink-700 tabular-nums">
                            {preset.facts}
                          </span>
                          {selected && (
                            <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                              <Icon name="check" className="w-3.5 h-3.5" />
                              Dipilih
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Alur Umur Data 3 Tahap */}
              <div className="grid gap-2.5">
                <h3 className="m-0 text-[13px] font-medium text-ink-700">
                  Alur umur data dari pilihan ini
                </h3>
                <div className="grid grid-cols-3 max-[780px]:grid-cols-1 gap-2.5 p-3.5 rounded-xl bg-surface-subtle border border-line">
                  <div className="p-3 rounded-lg bg-surface border border-line">
                    <span className="block text-[12px] font-medium text-blue-700">
                      Tahap 1 · Grafik Tajam
                    </span>
                    <strong className="mt-1 block text-[14px] font-semibold text-ink-950 tabular-nums">
                      {rawIsForever
                        ? "Disimpan selamanya"
                        : `Hari ini s.d. ${humanDuration(retentionRaw)}`}
                    </strong>
                    <p className="mt-1 mb-0 text-[12px] leading-4 text-ink-600">
                      Dicatat tiap {humanInterval(scrapeInterval)} sehingga lonjakan singkat terlihat jelas.
                    </p>
                  </div>

                  <div className="p-3 rounded-lg bg-surface border border-line">
                    <span className="block text-[12px] font-medium text-ink-600">
                      Tahap 2 · Ringkasan 5 Menit
                    </span>
                    <strong className="mt-1 block text-[14px] font-semibold text-ink-950 tabular-nums">
                      {rawIsForever
                        ? "Tidak perlu diringkas"
                        : m5IsShorterThanRaw
                          ? `Ditutup oleh Tahap 1`
                          : `Hingga ${humanDuration(retention5m)}`}
                    </strong>
                    <p className="mt-1 mb-0 text-[12px] leading-4 text-ink-600">
                      {rawIsForever
                        ? "Data detail penuh sudah dipertahankan tanpa batas penghapusan."
                        : "Data diringkas per 5 menit agar hemat ruang namun pola harian tetap utuh."}
                    </p>
                  </div>

                  <div className="p-3 rounded-lg bg-surface border border-line">
                    <span className="block text-[12px] font-medium text-ink-600">
                      Tahap 3 · Arsip Tahunan &amp; Catatan
                    </span>
                    <strong className="mt-1 block text-[14px] font-semibold text-ink-950 tabular-nums">
                      {retention1h === "0d"
                        ? "Arsip disimpan selamanya"
                        : `Hingga ${humanDuration(retention1h)}`}
                    </strong>
                    <p className="mt-1 mb-0 text-[12px] leading-4 text-ink-600">
                      Ringkasan per 1 jam disimpan {humanDuration(retention1h).toLowerCase()}; catatan
                      waktu putus internet disimpan {humanDbDays(dbDays).toLowerCase()}.
                    </p>
                  </div>
                </div>
              </div>

              {/* Akordeon Kustom */}
              <div className="border border-line rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowCustomStorage((prev) => !prev)}
                  aria-expanded={showCustomStorage}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-surface hover:bg-surface-subtle/60 border-0 cursor-pointer text-left transition-colors"
                >
                  <div>
                    <span className="block text-[13.5px] font-medium text-ink-900">
                      Sesuaikan rincian sendiri
                    </span>
                    <span className="block text-[12px] text-ink-500">
                      Ubah frekuensi pencatatan atau lama simpan tiap tahap menggunakan pilihan bahasa sehari-hari
                    </span>
                  </div>
                  <span className="text-[12.5px] font-medium text-blue-700 whitespace-nowrap">
                    {showCustomStorage ? "Sembunyikan rincian" : "Atur rinci"}
                  </span>
                </button>

                {showCustomStorage && (
                  <div className="p-4 pt-3 border-t border-line bg-surface-subtle/35 grid grid-cols-2 max-[780px]:grid-cols-1 gap-4">
                    <div className={fieldClasses}>
                      <label htmlFor="scrape-interval" className={fieldLabelClasses}>
                        Seberapa sering data dicatat
                      </label>
                      <select
                        id="scrape-interval"
                        className={inputClasses}
                        value={scrapeInterval}
                        onChange={(e) =>
                          setScrapeInterval(Number(e.target.value) as ScrapeIntervalOption)
                        }
                      >
                        {INTERVAL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <small className={fieldHintClasses}>
                        Makin rapat pencatatan, grafik makin tajam namun ruang disk bertambah lebih cepat.
                      </small>
                    </div>

                    <div className={fieldClasses}>
                      <label htmlFor="ret-raw" className={fieldLabelClasses}>
                        Simpan grafik detail penuh selama
                      </label>
                      <select
                        id="ret-raw"
                        className={inputClasses}
                        value={retentionRaw}
                        onChange={(e) => setRetentionRaw(e.target.value)}
                      >
                        {rawOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <small className={fieldHintClasses}>
                        Data tajam sebelum mulai diringkas menjadi rata-rata 5 menit.
                      </small>
                    </div>

                    <div className={fieldClasses}>
                      <label htmlFor="ret-5m" className={fieldLabelClasses}>
                        Simpan ringkasan 5 menit selama
                      </label>
                      <select
                        id="ret-5m"
                        className={inputClasses}
                        value={retention5m}
                        onChange={(e) => setRetention5m(e.target.value)}
                      >
                        {m5Options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className={fieldClasses}>
                      <label htmlFor="ret-1h" className={fieldLabelClasses}>
                        Simpan arsip ringkasan 1 jam selama
                      </label>
                      <select
                        id="ret-1h"
                        className={inputClasses}
                        value={retention1h}
                        onChange={(e) => setRetention1h(e.target.value)}
                      >
                        {h1Options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className={cn(fieldClasses, "col-span-full")}>
                      <label htmlFor="db-retention" className={fieldLabelClasses}>
                        Simpan catatan waktu putus internet &amp; riwayat IP
                      </label>
                      <select
                        id="db-retention"
                        className={cn(inputClasses, "max-w-[420px]")}
                        value={dbDays}
                        onChange={(e) => setDbDays(Number(e.target.value))}
                      >
                        {dbDayOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <small className={fieldHintClasses}>
                        Disimpan di database dalam bentuk catatan teks yang ukurannya sangat ringan.
                      </small>
                    </div>
                  </div>
                )}
              </div>

              {/* Dampak Perubahan (hanya tampil saat ada perubahan) */}
              {hasStorageChanges && preview && (
                <div className="grid gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-surface-subtle border border-line text-[12.5px] text-ink-700">
                    <span className="tabular-nums">
                      Ringkasan 1 jam hanya membutuhkan ±
                      {preview.estimate.estimated_1h_mb_per_year.toFixed(0)} MB per tahun.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openMonitoraAssistant({
                          newSession: true,
                          context: {page: "/pengaturan"},
                          prompt: `Saya ingin mengubah pengaturan penyimpanan menjadi catat tiap ${humanInterval(scrapeInterval)}, detail penuh ${humanDuration(retentionRaw)}, ringkasan 5 menit ${humanDuration(retention5m)}, arsip 1 jam ${humanDuration(retention1h)}, dan catatan waktu putus ${humanDbDays(dbDays)}. Tolong jelaskan dampaknya dengan bahasa sederhana dan apakah aman untuk sisa disk server.`,
                        })
                      }
                      className="text-blue-700 font-medium bg-transparent border-0 p-0 cursor-pointer hover:underline"
                    >
                      Tanya dampak perubahan ini ke AI
                    </button>
                  </div>

                  {preview.notices.map((notice, idx) => (
                    <Notice
                      key={idx}
                      compact
                      tone={
                        notice.level === "danger"
                          ? "danger"
                          : notice.level === "warning"
                            ? "warning"
                            : "info"
                      }
                      mark={notice.level === "info" ? "i" : "!"}
                      title={notice.title}
                      description={notice.detail}
                    />
                  ))}

                  {preview.requires_destructive_confirm && (
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-danger/35 bg-danger-bg text-[13px] text-[#762018] cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={confirmShorten}
                        onChange={(e) => setConfirmShorten(e.target.checked)}
                      />
                      <span>
                        Saya memahami bahwa memperpendek masa simpan akan menghapus data lama secara permanen pada siklus pembersihan berikutnya.
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Footer Simpan Penyimpanan */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line">
                <span className="text-[13px] text-ink-500">
                  {hasStorageChanges
                    ? "Ada perubahan yang belum disimpan"
                    : "Pengaturan penyimpanan saat ini sudah tersimpan"}
                </span>
                <div className="flex items-center gap-2">
                  {hasStorageChanges && (
                    <button
                      type="button"
                      className={buttonClasses({size: "sm"})}
                      onClick={resetStorageDraft}
                      disabled={savingStorage}
                    >
                      Kembalikan
                    </button>
                  )}
                  <button
                    type="submit"
                    className={buttonClasses({variant: "primary"})}
                    disabled={savingStorage || !hasStorageChanges}
                  >
                    {savingStorage ? "Menyimpan…" : "Simpan Penyimpanan"}
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Bar Ringkas Sinkronisasi Mesin */}
          {verification && (
            <section className={panelClasses} aria-label="Status sinkronisasi mesin monitoring">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-md text-[12px] font-medium whitespace-nowrap",
                      verification.verified
                        ? "bg-success-bg text-success"
                        : "bg-warning-bg text-warning",
                    )}
                  >
                    {verification.verified ? "Tersinkron" : "Perlu dicek"}
                  </span>
                  <span className="text-[13px] text-ink-700">
                    {matchedChecks} dari {totalChecks} komponen mesin monitoring sudah memakai aturan ini
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="text-[13px] font-medium text-blue-700 bg-transparent border-0 px-2 py-1 cursor-pointer hover:underline"
                    onClick={() => setShowTechVerification((prev) => !prev)}
                  >
                    {showTechVerification ? "Sembunyikan rincian teknis" : "Lihat rincian teknis"}
                  </button>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={() => void handleReverify()}
                    disabled={verifying}
                  >
                    <Icon name="refresh" className={verifying ? "animate-spin" : undefined} />
                    {verifying ? "Mengecek…" : "Cek Ulang"}
                  </button>
                </div>
              </div>

              {showTechVerification && (
                <div className="p-5 pt-4 border-t border-line grid gap-4 bg-surface-subtle/35">
                  <p className="m-0 text-[12.5px] text-ink-600">{verification.summary}</p>
                  <div className="grid grid-cols-2 max-[780px]:grid-cols-1 gap-2.5">
                    {verification.checks.map((chk, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-lg bg-surface border border-line text-[12px] grid gap-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-ink-900">{chk.setting_label}</strong>
                          <span
                            className={cn(
                              "px-1.5 py-0.5 rounded text-[11px] font-medium",
                              chk.matched
                                ? "bg-success-bg text-success"
                                : chk.reachable
                                  ? "bg-danger-bg text-danger"
                                  : "bg-warning-bg text-warning",
                            )}
                          >
                            {chk.matched ? "Cocok" : chk.reachable ? "Berbeda" : "Tidak terjangkau"}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-ink-700">
                          Target: <strong>{chk.expected}</strong> · Aktif: <strong>{chk.actual}</strong>
                        </div>
                        <small className="text-ink-500">{chk.detail}</small>
                      </div>
                    ))}
                  </div>

                  <div className="p-3.5 rounded-lg bg-surface border border-line text-[12px] grid gap-1.5">
                    <strong className="text-ink-900">
                      Perintah cek mandiri di server (opsional)
                    </strong>
                    <ol className="m-0 pl-5 grid gap-1.5 text-ink-700 leading-snug">
                      {verification.manual_validation_steps.map((step, i) => (
                        <li key={i} className="break-words">
                          <code className="text-[11px] bg-surface-subtle px-1.5 py-0.5 rounded border border-line">
                            {step}
                          </code>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      ) : activeTab === "telegram" ? (
        <form onSubmit={handleSaveTelegram} className={panelClasses}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Notifikasi Telegram</h2>
              <p className={panelSubtitleClasses}>
                Kirim peringatan otomatis ke grup atau chat Telegram tim IT tanpa perlu membuka server
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-[13px] font-medium text-ink-900 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={tgEnabled}
                onChange={(e) => setTgEnabled(e.target.checked)}
              />
              Kirim notifikasi otomatis ke Telegram
            </label>
          </div>

          <div className={cn(panelBodyClasses, "grid gap-5")}>
            <details className="rounded-xl border border-[#c4dff2] bg-[#f2f8fd] px-4 py-3 text-[13px] text-[#123f5c]">
              <summary className="font-semibold cursor-pointer">
                Panduan 3 langkah mudah mendapatkan Token Bot &amp; ID Grup Telegram
              </summary>
              <ol className="m-0 mt-2.5 pl-5 grid gap-1.5 leading-relaxed">
                <li>
                  Buka Telegram, cari akun resmi <strong>@BotFather</strong>, kirim perintah{" "}
                  <code className="px-1 py-0.5 rounded bg-white border border-[#c4dff2] text-[12px]">/newbot</code>,
                  lalu salin <strong>Token Bot</strong> yang diberikan ke kolom di bawah.
                </li>
                <li>
                  Masukkan bot tersebut ke grup Telegram Tim IT (atau kirim pesan pertama langsung ke bot), lalu kirim satu pesan contoh seperti <em>halo</em> di dalam grup.
                </li>
                <li>
                  Cari <strong>ID Grup</strong> (biasanya diawali tanda minus <code className="px-1 py-0.5 rounded bg-white border border-[#c4dff2] text-[12px]">-100...</code>) menggunakan bot pencari ID seperti <strong>@userinfobot</strong> atau teruskan pesan grup tersebut, tempel ke kolom ID Grup, lalu klik <strong>Kirim Pesan Tes</strong>.
                </li>
              </ol>
            </details>

            {tgStatus && (
              <Notice
                compact
                tone={tgStatus.ok ? "info" : "danger"}
                mark={tgStatus.ok ? "i" : "!"}
                title={tgStatus.ok ? "Pesan tes berhasil dikirim" : "Pesan tes belum terkirim"}
                description={tgStatus.text}
              />
            )}

            <div className="grid grid-cols-3 max-[860px]:grid-cols-1 gap-4">
              <div className={fieldClasses}>
                <label htmlFor="tg-token" className={fieldLabelClasses}>
                  Token Bot Telegram
                </label>
                <input
                  id="tg-token"
                  type="password"
                  className={inputClasses}
                  value={tgToken}
                  onChange={(e) => {
                    setTgToken(e.target.value);
                    if (e.target.value) setTgClearToken(false);
                  }}
                  placeholder={
                    settings?.telegram_token_configured
                      ? "Tersimpan aman — kosongkan jika tidak diubah"
                      : "Contoh: 123456:ABC-DEF..."
                  }
                />
                <small className={fieldHintClasses}>
                  Token disimpan terenkripsi. Bila kosong, sistem memakai bawaan server.
                </small>
                {settings?.telegram_token_source === "database" && (
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-600 mt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tgClearToken}
                      onChange={(e) => setTgClearToken(e.target.checked)}
                    />
                    Hapus token yang tersimpan di aplikasi
                  </label>
                )}
              </div>

              <div className={fieldClasses}>
                <label htmlFor="tg-chat" className={fieldLabelClasses}>
                  ID Grup atau Chat Tujuan
                </label>
                <input
                  id="tg-chat"
                  className={cn(inputClasses, "font-mono")}
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  placeholder="Contoh: -1001234567890"
                />
                <small className={fieldHintClasses}>
                  Untuk grup Telegram, biasanya diawali tanda minus (-100...).
                </small>
              </div>

              <div className={fieldClasses}>
                <label htmlFor="tg-cooldown" className={fieldLabelClasses}>
                  Jeda antar pesan berulang (menit)
                </label>
                <input
                  id="tg-cooldown"
                  type="number"
                  min={1}
                  max={1440}
                  className={inputClasses}
                  value={tgCooldown}
                  onChange={(e) => setTgCooldown(Math.max(1, Number(e.target.value) || 15))}
                />
                <small className={fieldHintClasses}>
                  Mencegah pesan peringatan yang sama dikirim berturut-turut terlalu sering.
                </small>
              </div>
            </div>

            <div className="pt-2 border-t border-line grid gap-3">
              <span className="text-[13px] font-medium text-ink-900">
                Pilih kabar yang dikirim ke Telegram
              </span>
              <div className="grid gap-2.5">
                <label className="flex items-start gap-3 p-3 rounded-lg border border-line bg-surface-subtle/40 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={tgIsp}
                    onChange={(e) => setTgIsp(e.target.checked)}
                  />
                  <div>
                    <span className="block text-[13.5px] font-medium text-ink-900">
                      Koneksi internet (ISP) putus dan pulih
                    </span>
                    <span className="block text-[12px] text-ink-600">
                      Memberi tahu saat jalur internet utama kantor mati lalu kembali normal.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3 rounded-lg border border-line bg-surface-subtle/40 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={tgIncidents}
                    onChange={(e) => setTgIncidents(e.target.checked)}
                  />
                  <div>
                    <span className="block text-[13.5px] font-medium text-ink-900">
                      Insiden perangkat jaringan &amp; server
                    </span>
                    <span className="block text-[12px] text-ink-600">
                      Mengirim ringkasan akar masalah saat router, switch, atau website mengalami gangguan.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3 rounded-lg border border-line bg-surface-subtle/40 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={tgIpChanges}
                    onChange={(e) => setTgIpChanges(e.target.checked)}
                  />
                  <div>
                    <span className="block text-[13.5px] font-medium text-ink-900">
                      Perangkat baru dicolok atau dicabut di balik Hub
                    </span>
                    <span className="block text-[12px] text-ink-600">
                      Mencatat perubahan alamat IP pada port MikroTik yang Anda aktifkan di tab Pantauan IP per Port.
                    </span>
                  </div>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line">
              <button
                type="button"
                className={buttonClasses({size: "sm"})}
                disabled={sendingTest}
                onClick={() => void handleTestTelegram()}
              >
                <Icon name="send" className="w-4 h-4" />
                {sendingTest ? "Mengirim…" : "Kirim Pesan Tes"}
              </button>
              <button
                type="submit"
                className={buttonClasses({variant: "primary"})}
                disabled={savingTelegram}
              >
                {savingTelegram ? "Menyimpan…" : "Simpan Pengaturan Telegram"}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <section className={panelClasses}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Pantauan IP per Port</h2>
              <p className={panelSubtitleClasses}>
                Pilih lubang kabel pada MikroTik atau switch yang mengarah ke jaringan kerja atau Hub ruangan
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={buttonClasses({size: "sm"})}
                onClick={askAiForCurrentTab}
              >
                <Icon name="sparkles" className="w-3.5 h-3.5 text-blue-700" />
                Minta Saran Port ke AI
              </button>
              {ports.length > 0 && (
                <button
                  type="button"
                  className={buttonClasses({variant: "primary", size: "sm"})}
                  disabled={savingPorts}
                  onClick={() => void handleSavePorts()}
                >
                  {savingPorts ? "Menyimpan…" : "Simpan Pilihan Port"}
                </button>
              )}
            </div>
          </div>

          <div className={cn(panelBodyClasses, "grid gap-4")}>
            <div className="p-3.5 rounded-xl bg-surface-subtle border border-line text-[13px] leading-5 text-ink-700">
              Pilih lubang kabel (port) pada router MikroTik yang mengarah ke jaringan kerja atau Hub ruangan. Sistem akan mencatat saat ada perangkat baru dicolok atau perangkat lama terputus. Jalur utama internet (ISP) dikunci otomatis, dan jalur Wi-Fi tamu sebaiknya tidak dicentang agar laporan tetap rapi.
            </div>

            {ports.length === 0 ? (
              <EmptyState
                title="Belum ada port MikroTik atau switch yang terbaca"
                description="Pastikan perangkat router atau switch sudah terdaftar dan terbaca lewat SNMP"
              />
            ) : (
              <div className="overflow-x-auto border border-line rounded-xl">
                <table className="w-full border-collapse text-[13px]">
                  <thead className="bg-surface-subtle border-b border-line">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium text-ink-500">Pantau</th>
                      <th className="px-4 py-2.5 text-left font-medium text-ink-500">
                        Nama Port &amp; Perangkat
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-ink-500">
                        Status Kabel
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-ink-500">
                        Terhubung Ke
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-ink-500">Saran</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ports.map((port) => {
                      const recommended = isRecommendedPort(port);
                      return (
                        <tr key={port.port_id} className="border-b border-line last:border-b-0">
                          <td className="px-4 py-3 align-middle">
                            <input
                              type="checkbox"
                              aria-label={`Pantau IP di ${port.device_name} ${port.port_name}`}
                              checked={port.track_ip_changes}
                              disabled={port.is_wan_isp}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setPorts((prev) =>
                                  prev.map((item) =>
                                    item.port_id === port.port_id
                                      ? {...item, track_ip_changes: checked}
                                      : item,
                                  ),
                                );
                              }}
                            />
                          </td>
                          <td className="px-4 py-3 align-middle">
                            <strong className="text-ink-900">{port.port_name}</strong>
                            <span className="block text-[12px] text-ink-500">
                              {port.device_name}
                              {port.alias ? ` · ${port.alias}` : ""}
                            </span>
                          </td>
                          <td className="px-4 py-3 align-middle whitespace-nowrap">
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded-md text-[12px] font-medium",
                                port.is_wan_isp
                                  ? "bg-blue-50 text-blue-700"
                                  : port.oper_status === "up"
                                    ? "bg-success-bg text-success"
                                    : "bg-surface-subtle text-ink-500",
                              )}
                            >
                              {port.is_wan_isp
                                ? "Jalur Internet/ISP"
                                : port.oper_status === "up"
                                  ? "Tersambung"
                                  : "Tidak ada kabel"}
                            </span>
                          </td>
                          <td className="px-4 py-3 align-middle text-ink-700">
                            {port.downstream_device_name || "—"}
                          </td>
                          <td className="px-4 py-3 align-middle">
                            <span
                              className={cn(
                                "inline-block px-2 py-0.5 rounded-md text-[11.5px] font-medium whitespace-nowrap",
                                port.is_wan_isp
                                  ? "bg-surface-subtle text-ink-600"
                                  : recommended
                                    ? "bg-blue-50 text-blue-700"
                                    : "bg-surface-subtle text-ink-500",
                              )}
                            >
                              {port.is_wan_isp
                                ? "Jalur Internet/ISP — Dikunci"
                                : recommended
                                  ? "Disarankan"
                                  : "Opsional / Wi-Fi"}
                            </span>
                            <span className="block mt-1 text-[12px] text-ink-500">
                              {port.recommendation_reason}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {ports.length > 0 && (
              <div className="flex justify-end pt-3 border-t border-line">
                <button
                  type="button"
                  className={buttonClasses({variant: "primary"})}
                  disabled={savingPorts}
                  onClick={() => void handleSavePorts()}
                >
                  {savingPorts ? "Menyimpan…" : "Simpan Pilihan Port"}
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
