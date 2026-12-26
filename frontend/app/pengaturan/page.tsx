"use client";

import {FormEvent, useCallback, useEffect, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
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

const INTERVAL_OPTIONS: Array<{value: 15 | 30 | 60 | 120 | 300; label: string}> = [
  {value: 15, label: "15 detik (Sangat rapat)"},
  {value: 30, label: "30 detik (Seimbang)"},
  {value: 60, label: "1 menit (Hemat disk)"},
  {value: 120, label: "2 menit"},
  {value: 300, label: "5 menit (Paling hemat)"},
];

const RAW_PRESETS = ["14d", "30d", "90d", "180d", "0d"];
const M5_PRESETS = ["90d", "180d", "1y", "2y", "0d"];
const H1_PRESETS = ["1y", "3y", "5y", "10y", "0d"];

function formatDurationLabel(value: string): string {
  if (value === "0d") return "Selamanya (0d)";
  if (value === "90d") return "3 bulan (90d)";
  if (value === "180d") return "6 bulan (180d)";
  if (value.endsWith("y")) return `${value.slice(0, -1)} tahun (${value})`;
  if (value.endsWith("d")) return `${value.slice(0, -1)} hari (${value})`;
  return value;
}

export default function SettingsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [ports, setPorts] = useState<IpTrackingPortItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [savingPorts, setSavingPorts] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Form state retensi
  const [scrapeInterval, setScrapeInterval] = useState<15 | 30 | 60 | 120 | 300>(15);
  const [retentionRaw, setRetentionRaw] = useState("30d");
  const [retention5m, setRetention5m] = useState("180d");
  const [retention1h, setRetention1h] = useState("3y");
  const [dbDays, setDbDays] = useState(365);
  const [confirmShorten, setConfirmShorten] = useState(false);
  const [preview, setPreview] = useState<RetentionPreviewResponse | null>(null);
  const [verification, setVerification] = useState<RuntimeVerification | null>(null);

  // Form state Telegram
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgClearToken, setTgClearToken] = useState(false);
  const [tgChatId, setTgChatId] = useState("");
  const [tgCooldown, setTgCooldown] = useState(15);
  const [tgIsp, setTgIsp] = useState(true);
  const [tgIncidents, setTgIncidents] = useState(true);
  const [tgIpChanges, setTgIpChanges] = useState(false);
  const [tgStatus, setTgStatus] = useState<{ok: boolean; text: string} | null>(null);

  const hydrateFromSettings = useCallback((data: SystemSettings) => {
    setSettings(data);
    setScrapeInterval(data.scrape_interval_seconds);
    setRetentionRaw(data.retention_raw);
    setRetention5m(data.retention_5m);
    setRetention1h(data.retention_1h);
    setDbDays(data.db_event_retention_days);
    setConfirmShorten(false);
    setVerification(data.verification);
    setTgEnabled(data.telegram_enabled);
    setTgChatId(data.telegram_chat_id);
    setTgCooldown(data.telegram_cooldown_minutes);
    setTgIsp(data.telegram_notify_isp);
    setTgIncidents(data.telegram_notify_incidents);
    setTgIpChanges(data.telegram_notify_ip_changes);
    setTgToken("");
    setTgClearToken(false);
  }, []);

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

  useMonitoraDataRefresh(() => {
    void loadAll();
  });

  // Preview konsekuensi otomatis setiap kali nilai retensi / interval berubah
  useEffect(() => {
    if (!settings || user?.role !== "admin") return;
    const validDur = /^(0d|[1-9][0-9]{0,3}[dwy])$/;
    if (!validDur.test(retentionRaw) || !validDur.test(retention5m) || !validDur.test(retention1h)) {
      return;
    }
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
    }, 250);
    return () => window.clearTimeout(timer);
  }, [dbDays, retention1h, retention5m, retentionRaw, scrapeInterval, settings, user?.role]);

  async function handleSaveSettings(event: FormEvent) {
    event.preventDefault();
    if (preview?.requires_destructive_confirm && !confirmShorten) {
      setError(
        "Perubahan ini memperpendek masa simpan dan dapat menghapus data lama secara permanen. Centang kotak konfirmasi terlebih dahulu.",
      );
      return;
    }
    setSaving(true);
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
      setMessage(updated.reload_message || "Pengaturan berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan pengaturan sistem.");
    } finally {
      setSaving(false);
    }
  }

  async function handleReverify() {
    setVerifying(true);
    setError("");
    try {
      const next = await api<RuntimeVerification>("/system/settings/verify", {method: "POST"});
      setVerification(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menjalankan verifikasi runtime.");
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
        text: err instanceof ApiError ? err.message : "Gagal mengirim tes Telegram.",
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
      setMessage("Daftar port pelacakan IP baru/hilang MikroTik berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan daftar port pelacakan IP.");
    } finally {
      setSavingPorts(false);
    }
  }

  if (user && user.role !== "admin") {
    return (
      <>
        <PageHeader
          eyebrow="Konfigurasi Sistem"
          title="Pengaturan Monitora"
          description="Halaman pengaturan penyimpanan, retensi, dan Telegram hanya tersedia untuk administrator"
        />
        <section className={panelClasses}>
          <EmptyState
            title="Akses terbatas untuk administrator"
            description="Hubungi administrator jaringan untuk mengubah retensi data atau integrasi Telegram"
          />
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Konfigurasi Sistem"
        title="Pengaturan Retensi, Pelacakan IP & Telegram"
        description="Atur berapa rapat dan berapa lama data monitoring disimpan, pilih port MikroTik untuk deteksi IP di balik Hub, dan hubungkan notifikasi Telegram"
        actions={
          <button
            type="button"
            className={buttonClasses(
              {size: "sm"},
              "border-blue-600/35 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
            )}
            onClick={() =>
              openMonitoraAssistant({
                newSession: true,
                context: {page: "/pengaturan"},
                prompt:
                  "Periksa pengaturan penyimpanan/retensi Thanos dan sisa disk server saat ini. Jelaskan konsekuensi tiap lapis (RAW, 5m, 1h, dan log PostgreSQL), berikan rekomendasi optimal untuk laporan 3 bulan & arsip jangka panjang, serta ingatkan langkah validasi mandirinya.",
              })
            }
          >
            <Icon name="sparkles" className="w-4 h-4" />
            Minta Rekomendasi AI
          </button>
        }
      />

      {error && <Notice tone="danger" mark="!" role="alert" title="Perhatian" description={error} />}
      {message && <Notice tone="info" mark="✓" role="status" title="Berhasil" description={message} />}

      {loading && !settings ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Memuat pengaturan sistem…</div>
        </section>
      ) : (
        <div className="grid gap-6">
          <form onSubmit={handleSaveSettings} className="grid gap-6">
            {/* 1. Penyimpanan & Retensi Thanos */}
            <section className={panelClasses} aria-labelledby="retention-title">
              <div className={panelHeaderClasses}>
                <div>
                  <h2 id="retention-title" className={panelTitleClasses}>
                    Penyimpanan &amp; Siklus Umur Data (Prometheus &amp; Thanos)
                  </h2>
                  <p className={panelSubtitleClasses}>
                    Thanos menyimpan 3 lapis baku: Data Mentah (RAW), Ringkasan 5 Menit, dan Ringkasan 1 Jam (isi <code>0d</code> untuk simpan selamanya tanpa dihapus)
                  </p>
                </div>
                {settings && (
                  <div className="text-right text-[12px] font-mono tabular-nums text-ink-600 shrink-0">
                    <div>
                      Sisa Disk: <strong className="text-ink-900">{settings.disk.free_gb.toFixed(1)} GB</strong> /{" "}
                      {settings.disk.total_gb.toFixed(1)} GB
                    </div>
                    <div className="text-[11px] text-ink-500">
                      ±{settings.estimate.active_series.toLocaleString("id-ID")} seri aktif
                    </div>
                  </div>
                )}
              </div>

              <div className={cn(panelBodyClasses, "grid gap-5")}>
                {settings && (
                  <div className="grid gap-1.5">
                    <div className="flex justify-between text-[12px] text-ink-600">
                      <span>Penggunaan disk server saat ini</span>
                      <span className="font-mono font-medium">{settings.disk.used_percent.toFixed(1)}%</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-surface-subtle border border-line overflow-hidden">
                      <div
                        className={cn(
                          "h-full transition-all",
                          settings.disk.used_percent >= 85
                            ? "bg-danger"
                            : settings.disk.used_percent >= 70
                              ? "bg-warning"
                              : "bg-blue-600",
                        )}
                        style={{width: `${Math.min(100, Math.max(2, settings.disk.used_percent))}%`}}
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 max-[780px]:grid-cols-1 gap-4">
                  <div className={fieldClasses}>
                    <label htmlFor="scrape-interval" className={fieldLabelClasses}>
                      Frekuensi Rekam Sampel Mentah (scrape_interval)
                    </label>
                    <select
                      id="scrape-interval"
                      className={inputClasses}
                      value={scrapeInterval}
                      onChange={(e) => setScrapeInterval(Number(e.target.value) as 15 | 30 | 60 | 120 | 300)}
                    >
                      {INTERVAL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <small className={fieldHintClasses}>
                      Makin rapat = grafik &amp; lonjakan singkat makin tajam, tapi disk RAW lebih cepat penuh.
                    </small>
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="db-retention" className={fieldLabelClasses}>
                      Masa Simpan Log Putus &amp; IP Hub (PostgreSQL, hari)
                    </label>
                    <input
                      id="db-retention"
                      type="number"
                      min={0}
                      max={36500}
                      className={inputClasses}
                      value={dbDays}
                      onChange={(e) => setDbDays(Math.max(0, Number(e.target.value) || 0))}
                    />
                    <small className={fieldHintClasses}>
                      Isi <code>0</code> untuk menyimpan riwayat putus ISP &amp; deteksi IP selamanya (ukurannya sangat kecil).
                    </small>
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="ret-raw" className={fieldLabelClasses}>
                      Masa Simpan Data Mentah (RAW)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="ret-raw"
                        className={cn(inputClasses, "font-mono")}
                        value={retentionRaw}
                        onChange={(e) => setRetentionRaw(e.target.value.trim())}
                        placeholder="90d"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {RAW_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setRetentionRaw(p)}
                          className={cn(
                            "px-2 py-0.5 rounded border text-[11px] cursor-pointer",
                            retentionRaw === p
                              ? "bg-blue-50 border-blue-600 text-blue-700 font-semibold"
                              : "bg-surface border-line text-ink-600 hover:bg-surface-subtle",
                          )}
                        >
                          {formatDurationLabel(p)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="ret-5m" className={fieldLabelClasses}>
                      Masa Simpan Ringkasan 5 Menit (5m)
                    </label>
                    <input
                      id="ret-5m"
                      className={cn(inputClasses, "font-mono")}
                      value={retention5m}
                      onChange={(e) => setRetention5m(e.target.value.trim())}
                      placeholder="180d"
                    />
                    <div className="flex flex-wrap gap-1 mt-1">
                      {M5_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setRetention5m(p)}
                          className={cn(
                            "px-2 py-0.5 rounded border text-[11px] cursor-pointer",
                            retention5m === p
                              ? "bg-blue-50 border-blue-600 text-blue-700 font-semibold"
                              : "bg-surface border-line text-ink-600 hover:bg-surface-subtle",
                          )}
                        >
                          {formatDurationLabel(p)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={cn(fieldClasses, "col-span-full")}>
                    <label htmlFor="ret-1h" className={fieldLabelClasses}>
                      Masa Simpan Ringkasan 1 Jam (1h) — Bisa lebih dari 3 tahun atau Selamanya
                    </label>
                    <input
                      id="ret-1h"
                      className={cn(inputClasses, "font-mono max-w-[260px]")}
                      value={retention1h}
                      onChange={(e) => setRetention1h(e.target.value.trim())}
                      placeholder="0d"
                    />
                    <div className="flex flex-wrap gap-1 mt-1">
                      {H1_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setRetention1h(p)}
                          className={cn(
                            "px-2 py-0.5 rounded border text-[11px] cursor-pointer",
                            retention1h === p
                              ? "bg-blue-50 border-blue-600 text-blue-700 font-semibold"
                              : "bg-surface border-line text-ink-600 hover:bg-surface-subtle",
                          )}
                        >
                          {formatDurationLabel(p)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Consequence Notices */}
                {preview && (
                  <div className="grid gap-2.5 pt-2 border-t border-line">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-700 bg-surface-subtle px-3.5 py-2.5 rounded-lg border border-line">
                      <span>
                        <strong>Estimasi kebutuhan 3 tahun:</strong> ±
                        {(preview.estimate.estimated_total_3y_mb / 1024).toFixed(2)} GB (Ringkasan 1 jam hanya ±
                        {preview.estimate.estimated_1h_mb_per_year.toFixed(0)} MB/tahun)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          openMonitoraAssistant({
                            newSession: true,
                            context: {page: "/pengaturan"},
                            prompt: `Saya ingin mengubah setelan ke interval=${scrapeInterval}s, RAW=${retentionRaw}, 5m=${retention5m}, 1h=${retention1h}, logDB=${dbDays} hari. Jelaskan apa yang akan terjadi jika diperpanjang/diperpendek, apakah aman untuk disk server, dan apa langkah validasinya.`,
                          })
                        }
                        className="text-blue-700 font-semibold bg-transparent border-0 p-0 cursor-pointer hover:underline"
                      >
                        Tanya AI tentang dampak angka ini →
                      </button>
                    </div>

                    {preview.notices.map((notice, idx) => (
                      <Notice
                        key={idx}
                        compact
                        tone={notice.level === "danger" ? "danger" : notice.level === "warning" ? "warning" : "info"}
                        mark={notice.level === "info" ? "i" : "!"}
                        title={notice.title}
                        description={notice.detail}
                      />
                    ))}

                    {preview.requires_destructive_confirm && (
                      <label className="flex items-start gap-2.5 p-3 rounded-lg border border-danger/35 bg-danger-bg text-[12.5px] text-[#762018] cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={confirmShorten}
                          onChange={(e) => setConfirmShorten(e.target.checked)}
                        />
                        <span>
                          Saya memahami bahwa memperpendek masa simpan akan menyebabkan data lama dihapus secara permanen oleh Thanos Compact / worker pada siklus berikutnya.
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 2. Panel Validasi Mandiri (Live Check vs Config) */}
            {verification && (
              <section className={panelClasses} aria-labelledby="verify-title">
                <div className={panelHeaderClasses}>
                  <div>
                    <h2 id="verify-title" className={panelTitleClasses}>
                      Status Validasi Live &amp; Langkah Cek Mandiri
                    </h2>
                    <p className={panelSubtitleClasses}>
                      {verification.summary}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={() => void handleReverify()}
                    disabled={verifying}
                  >
                    <Icon name="refresh" className={verifying ? "animate-spin" : undefined} />
                    {verifying ? "Menguji…" : "Uji Validasi Ulang"}
                  </button>
                </div>
                <div className={cn(panelBodyClasses, "grid gap-4")}>
                  <div className="grid grid-cols-2 max-[780px]:grid-cols-1 gap-2.5">
                    {verification.checks.map((chk, idx) => (
                      <div
                        key={idx}
                        className={cn(
                          "p-3 rounded-lg border text-[12px] grid gap-1",
                          chk.matched
                            ? "border-success/30 bg-success-bg/50"
                            : chk.reachable
                              ? "border-danger/30 bg-danger-bg/50"
                              : "border-warning/35 bg-warning-bg/50",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-ink-900">{chk.setting_label}</strong>
                          <span
                            className={cn(
                              "px-1.5 py-0.5 rounded text-[10.5px] font-bold",
                              chk.matched
                                ? "bg-success text-white"
                                : chk.reachable
                                  ? "bg-danger text-white"
                                  : "bg-warning text-white",
                            )}
                          >
                            {chk.matched ? "COCOK" : chk.reachable ? "BEDA" : "OFFLINE"}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-ink-700">
                          Target: <strong>{chk.expected}</strong> · Aktif: <strong>{chk.actual}</strong>
                        </div>
                        <small className="text-ink-600">{chk.detail}</small>
                      </div>
                    ))}
                  </div>

                  <div className="p-3.5 rounded-lg bg-surface-subtle border border-line text-[12px] grid gap-1.5">
                    <strong className="text-ink-900">Checklist Verifikasi Manual (agar tidak hanya percaya otomatis / AI):</strong>
                    <ol className="m-0 pl-5 grid gap-1 text-ink-700 leading-snug">
                      {verification.manual_validation_steps.map((step, i) => (
                        <li key={i} className="break-words">
                          <code className="text-[11px] bg-white px-1 py-0.5 rounded border border-line">{step}</code>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              </section>
            )}

            {/* 3. Integrasi Telegram */}
            <section className={panelClasses} aria-labelledby="telegram-title">
              <div className={panelHeaderClasses}>
                <div>
                  <h2 id="telegram-title" className={panelTitleClasses}>
                    Integrasi Notifikasi Telegram
                  </h2>
                  <p className={panelSubtitleClasses}>
                    Kirim peringatan otomatis ke grup/chat Telegram Admin (Token disimpan terenkripsi; fallback ke <code>.env</code> bila kosong)
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink-900 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={tgEnabled}
                    onChange={(e) => setTgEnabled(e.target.checked)}
                  />
                  Aktifkan Telegram
                </label>
              </div>
              <div className={cn(panelBodyClasses, "grid gap-4")}>
                {tgStatus && (
                  <Notice
                    compact
                    tone={tgStatus.ok ? "info" : "danger"}
                    mark={tgStatus.ok ? "✓" : "!"}
                    title={tgStatus.ok ? "Tes Telegram berhasil" : "Tes Telegram gagal"}
                    description={tgStatus.text}
                  />
                )}
                <div className="grid grid-cols-3 max-[780px]:grid-cols-1 gap-4">
                  <div className={fieldClasses}>
                    <label htmlFor="tg-token" className={fieldLabelClasses}>
                      Bot Token Telegram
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
                          ? `Tersimpan (${settings.telegram_token_source}) — kosongkan jika tetap`
                          : "123456:ABC-DEF..."
                      }
                    />
                    {settings?.telegram_token_source === "database" && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-600 mt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tgClearToken}
                          onChange={(e) => setTgClearToken(e.target.checked)}
                        />
                        Hapus token tersimpan di database
                      </label>
                    )}
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="tg-chat" className={fieldLabelClasses}>
                      Chat ID / ID Grup
                    </label>
                    <input
                      id="tg-chat"
                      className={cn(inputClasses, "font-mono")}
                      value={tgChatId}
                      onChange={(e) => setTgChatId(e.target.value)}
                      placeholder="-1001234567890"
                    />
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="tg-cooldown" className={fieldLabelClasses}>
                      Cooldown Anti-Spam (menit)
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
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-1 text-[13px] text-ink-800">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tgIsp}
                      onChange={(e) => setTgIsp(e.target.checked)}
                    />
                    ISP / Internet putus &amp; pulih
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tgIncidents}
                      onChange={(e) => setTgIncidents(e.target.checked)}
                    />
                    Insiden perangkat (Auto-Triage)
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tgIpChanges}
                      onChange={(e) => setTgIpChanges(e.target.checked)}
                    />
                    Perubahan IP baru / dicabut di balik Hub
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line">
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    disabled={sendingTest}
                    onClick={() => void handleTestTelegram()}
                  >
                    <Icon name="send" className="w-4 h-4" />
                    {sendingTest ? "Mengirim…" : "Kirim Pesan Tes Telegram"}
                  </button>
                  <button
                    type="submit"
                    className={buttonClasses({variant: "primary"})}
                    disabled={saving}
                  >
                    {saving ? "Menyimpan & Menerapkan…" : "Simpan Pengaturan Sistem"}
                  </button>
                </div>
              </div>
            </section>
          </form>

          {/* 4. Filter Port Pelacakan IP Baru/Hilang MikroTik */}
          <section className={panelClasses} aria-labelledby="ip-ports-title">
            <div className={panelHeaderClasses}>
              <div>
                <h2 id="ip-ports-title" className={panelTitleClasses}>
                  Filter Port Pelacakan IP Baru &amp; Hilang di Balik Hub
                </h2>
                <p className={panelSubtitleClasses}>
                  Pilih port MikroTik/Switch mana saja yang dipantau tabel ARP-nya untuk mencatat perangkat baru dicolok atau dicabut
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={buttonClasses(
                    {size: "sm"},
                    "border-blue-600/35 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                  )}
                  onClick={() =>
                    openMonitoraAssistant({
                      newSession: true,
                      context: {page: "/pengaturan"},
                      prompt:
                        "Jelaskan secara sederhana maksud pengaturan centang per-port untuk pelacakan IP baru dan hilang di MikroTik ini, kenapa port Wi-Fi tamu dan WAN/ISP tidak selalu perlu dicentang, dan berikan rekomendasi port mana saja yang sebaiknya diaktifkan berdasarkan kondisi port saya saat ini.",
                    })
                  }
                >
                  <Icon name="sparkles" className="w-3.5 h-3.5" />
                  Jelaskan Maksud Pengaturan Ini (AI)
                </button>
                {ports.length > 0 && (
                  <button
                    type="button"
                    className={buttonClasses({variant: "primary", size: "sm"})}
                    disabled={savingPorts}
                    onClick={() => void handleSavePorts()}
                  >
                    {savingPorts ? "Menyimpan…" : "Simpan Filter Port"}
                  </button>
                )}
              </div>
            </div>
            <div className={panelBodyClasses}>
              {ports.length === 0 ? (
                <EmptyState
                  title="Belum ada port SNMP MikroTik/Switch"
                  description="Tambahkan dan jalankan discovery SNMP pada router MikroTik agar daftar port muncul di sini"
                />
              ) : (
                <div className="overflow-x-auto border border-line rounded-lg">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="bg-surface-subtle border-b border-line">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium text-ink-600">Pantau</th>
                        <th className="px-3 py-2 text-left font-medium text-ink-600">Perangkat / Port</th>
                        <th className="px-3 py-2 text-left font-medium text-ink-600">Status Link</th>
                        <th className="px-3 py-2 text-left font-medium text-ink-600">Jalur Hilir</th>
                        <th className="px-3 py-2 text-left font-medium text-ink-600">Rekomendasi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ports.map((port) => (
                        <tr key={port.port_id} className="border-b border-line last:border-b-0">
                          <td className="px-3 py-2">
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
                          <td className="px-3 py-2">
                            <strong className="text-ink-900">{port.port_name}</strong>
                            <span className="block text-[11px] text-ink-500">
                              {port.device_name}
                              {port.alias ? ` · ${port.alias}` : ""}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded text-[11px] font-semibold",
                                port.is_wan_isp
                                  ? "bg-blue-50 text-blue-700"
                                  : port.oper_status === "up"
                                    ? "bg-success-bg text-success"
                                    : "bg-surface-subtle text-ink-500",
                              )}
                            >
                              {port.is_wan_isp ? "WAN / ISP" : port.oper_status === "up" ? "UP" : "DOWN"}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-ink-700">
                            {port.downstream_device_name || "—"}
                          </td>
                          <td className="px-3 py-2 text-[11.5px] text-ink-600">
                            {port.recommendation_reason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
