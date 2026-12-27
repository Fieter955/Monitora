"use client";

import Link from "next/link";
import {ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  fieldClasses,
  fieldHintClasses,
  fieldLabelClasses,
  inputClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {ApiError, api, apiUploadWithProgress} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  ArchivePreviewResponse,
  ArchiveTarget,
  DataArchiveItem,
  NasBackendType,
  NasConfig,
  NasScanResponse,
  NasTestResponse,
} from "@/lib/types";

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function toDateInputValue(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isoToDateParam(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

function formatDateRange(startIso: string | null, endIso: string | null): string {
  if (!startIso || !endIso) return "Seluruh sistem (Snapshot)";
  const fmt = new Intl.DateTimeFormat("id-ID", {dateStyle: "medium"});
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`;
}

function locationLabel(loc: string): string {
  if (loc === "nas") return "NAS";
  if (loc === "both") return "NAS + Server";
  return "Server Lokal";
}

function statusBadge(status: DataArchiveItem["status"]): {label: string; classes: string} {
  if (status === "mounted") {
    return {label: "Aktif di Grafik", classes: "bg-blue-50 text-blue-700 border border-blue-200"};
  }
  if (status === "stored") {
    return {label: "Tersimpan", classes: "bg-success-bg text-success"};
  }
  if (status === "failed") {
    return {label: "Gagal", classes: "bg-danger-bg text-danger"};
  }
  return {label: "Memproses", classes: "bg-warning-bg text-warning"};
}

export function NasArchiveTab() {
  const [nasConfig, setNasConfig] = useState<NasConfig | null>(null);
  const [archives, setArchives] = useState<DataArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{tone: "info" | "danger"; title: string; text: string} | null>(
    null,
  );

  // State koneksi NAS
  const [nasEnabled, setNasEnabled] = useState(false);
  const [nasBackend, setNasBackend] = useState<NasBackendType>("smb");
  const [nasHost, setNasHost] = useState("");
  const [nasPort, setNasPort] = useState(445);
  const [nasShare, setNasShare] = useState("");
  const [nasBasePath, setNasBasePath] = useState("monitora-archives");
  const [nasUsername, setNasUsername] = useState("");
  const [nasPassword, setNasPassword] = useState("");
  const [nasClearPassword, setNasClearPassword] = useState(false);
  const [nasUseTls, setNasUseTls] = useState(false);
  const [savingNas, setSavingNas] = useState(false);
  const [testingNas, setTestingNas] = useState(false);
  const [nasTestResult, setNasTestResult] = useState<NasTestResponse | null>(null);
  const [showNasConfigForm, setShowNasConfigForm] = useState(false);

  // State form arsip rentang tanggal
  const [rangeStart, setRangeStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 180);
    return toDateInputValue(d);
  });
  const [rangeEnd, setRangeEnd] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 90);
    return toDateInputValue(d);
  });
  const [archiveLabel, setArchiveLabel] = useState("");
  const [includeThanos, setIncludeThanos] = useState(true);
  const [includePostgres, setIncludePostgres] = useState(true);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget>("local_download");
  const [pruneAfter, setPruneAfter] = useState(false);
  const [confirmPrune, setConfirmPrune] = useState(false);
  const [preview, setPreview] = useState<ArchivePreviewResponse | null>(null);
  const [creatingArchive, setCreatingArchive] = useState(false);

  // State full snapshot
  const [snapLabel, setSnapLabel] = useState("");
  const [snapIncludeLibrenms, setSnapIncludeLibrenms] = useState(true);
  const [snapTarget, setSnapTarget] = useState<ArchiveTarget>("local_download");
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);

  // State upload & daftar
  const [scanningNas, setScanningNas] = useState(false);
  const [uploadPushToNas, setUploadPushToNas] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busyArchiveId, setBusyArchiveId] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{id: number; deleteRemote: boolean} | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hydrateNas = useCallback((cfg: NasConfig) => {
    setNasConfig(cfg);
    setNasEnabled(cfg.enabled);
    setNasBackend(cfg.backend_type);
    setNasHost(cfg.host);
    setNasPort(cfg.port || (cfg.backend_type === "s3" ? 9000 : 445));
    setNasShare(cfg.share_or_bucket);
    setNasBasePath(cfg.base_path);
    setNasUsername(cfg.username);
    setNasUseTls(cfg.use_tls);
    setNasPassword("");
    setNasClearPassword(false);
    const ready = cfg.enabled && (cfg.backend_type === "local" || Boolean(cfg.host && cfg.share_or_bucket));
    setArchiveTarget(ready ? "nas" : "local_download");
    setSnapTarget(ready ? "nas" : "local_download");
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, list] = await Promise.all([
        api<NasConfig>("/archives/nas-config"),
        api<DataArchiveItem[]>("/archives"),
      ]);
      hydrateNas(cfg);
      setArchives(list);
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal memuat data arsip",
        text: err instanceof ApiError ? err.message : "Terjadi kesalahan saat membaca layanan arsip.",
      });
    } finally {
      setLoading(false);
    }
  }, [hydrateNas]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const hasActiveJob = useMemo(
    () => archives.some((item) => item.status === "queued" || item.status === "running"),
    [archives],
  );

  useEffect(() => {
    if (!hasActiveJob) return;
    const timer = window.setInterval(() => {
      void api<DataArchiveItem[]>("/archives")
        .then(setArchives)
        .catch(() => null);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJob]);

  // Pratinjau otomatis ketika rentang tanggal atau sumber berubah
  useEffect(() => {
    if (loading || !rangeStart || !rangeEnd) return;
    const startIso = `${rangeStart}T00:00:00Z`;
    const endIso = `${rangeEnd}T23:59:59Z`;
    if (new Date(startIso).getTime() >= new Date(endIso).getTime()) {
      setPreview(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void api<ArchivePreviewResponse>("/archives/preview", {
        method: "POST",
        body: JSON.stringify({
          range_start: startIso,
          range_end: endIso,
          include_thanos: includeThanos,
          include_postgres: includePostgres,
        }),
      })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [includePostgres, includeThanos, loading, rangeEnd, rangeStart]);

  const nasReady = Boolean(
    nasConfig?.enabled &&
      (nasConfig.backend_type === "local" || (nasConfig.host && nasConfig.share_or_bucket)),
  );

  function applyQuickRange(kind: "3m" | "6m" | "last_year") {
    const now = new Date();
    if (kind === "last_year") {
      const y = now.getUTCFullYear() - 1;
      setRangeStart(`${y}-01-01`);
      setRangeEnd(`${y}-12-31`);
      setArchiveLabel(`Arsip Tahunan ${y}`);
      return;
    }
    const end = new Date(now);
    const start = new Date(now);
    if (kind === "3m") {
      end.setUTCDate(end.getUTCDate() - 90);
      start.setUTCDate(start.getUTCDate() - 180);
      setArchiveLabel("Arsip > 3 Bulan Lalu");
    } else {
      end.setUTCDate(end.getUTCDate() - 180);
      start.setUTCDate(start.getUTCDate() - 365);
      setArchiveLabel("Arsip > 6 Bulan Lalu");
    }
    setRangeStart(toDateInputValue(start));
    setRangeEnd(toDateInputValue(end));
  }

  function handleBackendChange(next: NasBackendType) {
    setNasBackend(next);
    if (next === "smb" && (nasPort === 9000 || nasPort === 0)) setNasPort(445);
    if (next === "s3" && (nasPort === 445 || nasPort === 0)) setNasPort(9000);
    setNasTestResult(null);
  }

  async function handleTestNas() {
    setTestingNas(true);
    setNasTestResult(null);
    setFeedback(null);
    try {
      const res = await api<NasTestResponse>("/archives/nas-config/test", {
        method: "POST",
        body: JSON.stringify({
          backend_type: nasBackend,
          host: nasBackend === "local" ? undefined : nasHost.trim(),
          port: nasBackend === "local" ? undefined : Number(nasPort) || (nasBackend === "smb" ? 445 : 9000),
          share_or_bucket: nasBackend === "local" ? undefined : nasShare.trim(),
          base_path: nasBasePath.trim(),
          username: nasUsername.trim(),
          password: nasPassword || undefined,
          use_tls: nasUseTls,
        }),
      });
      setNasTestResult(res);
    } catch (err) {
      setNasTestResult({
        ok: false,
        message: err instanceof ApiError ? err.message : "Gagal menguji koneksi NAS.",
        free_gb: null,
        tested_at: new Date().toISOString(),
      });
    } finally {
      setTestingNas(false);
    }
  }

  async function handleSaveNas(event: FormEvent) {
    event.preventDefault();
    setSavingNas(true);
    setFeedback(null);
    try {
      const updated = await api<NasConfig>("/archives/nas-config", {
        method: "PUT",
        body: JSON.stringify({
          enabled: nasEnabled,
          backend_type: nasBackend,
          host: nasHost.trim(),
          port: nasBackend === "local" ? 445 : Number(nasPort) || (nasBackend === "smb" ? 445 : 9000),
          share_or_bucket: nasShare.trim(),
          base_path: nasBasePath.trim(),
          username: nasUsername.trim(),
          password: nasPassword || undefined,
          clear_password: nasClearPassword,
          use_tls: nasUseTls,
        }),
      });
      hydrateNas(updated);
      setFeedback({
        tone: "info",
        title: "Pengaturan NAS tersimpan",
        text: updated.enabled
          ? "Penyimpanan NAS aktif. Gunakan tombol Uji Koneksi untuk memverifikasi akses tulis."
          : "Pengaturan NAS disimpan dalam keadaan nonaktif.",
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal menyimpan pengaturan NAS",
        text: err instanceof ApiError ? err.message : "Periksa kembali isian koneksi NAS.",
      });
    } finally {
      setSavingNas(false);
    }
  }

  async function handleCreateArchive(event: FormEvent) {
    event.preventDefault();
    if (!includeThanos && !includePostgres) {
      setFeedback({
        tone: "danger",
        title: "Pilih sumber data",
        text: "Centang minimal Data Grafik Riwayat atau Catatan Riwayat.",
      });
      return;
    }
    if (pruneAfter && !confirmPrune) {
      setFeedback({
        tone: "danger",
        title: "Konfirmasi penghapusan diperlukan",
        text: "Centang kotak konfirmasi penghapusan sebelum menjalankan arsip disertai hapus data lama.",
      });
      return;
    }
    setCreatingArchive(true);
    setFeedback(null);
    try {
      const item = await api<DataArchiveItem>("/archives", {
        method: "POST",
        body: JSON.stringify({
          label: archiveLabel.trim(),
          range_start: `${rangeStart}T00:00:00Z`,
          range_end: `${rangeEnd}T23:59:59Z`,
          include_thanos: includeThanos,
          include_postgres: includePostgres,
          target: archiveTarget,
          prune_after_archive: archiveTarget === "nas" ? pruneAfter : false,
          confirm_prune: archiveTarget === "nas" ? confirmPrune : false,
        }),
      });
      setArchives((prev) => [item, ...prev.filter((x) => x.id !== item.id)]);
      setArchiveLabel("");
      setPruneAfter(false);
      setConfirmPrune(false);
      setFeedback({
        tone: "info",
        title: "Proses pengarsipan dimulai",
        text: `Paket "${item.label}" sedang diproses. Pantau progresnya pada tabel daftar arsip di bawah.`,
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal membuat arsip",
        text: err instanceof ApiError ? err.message : "Permintaan pengarsipan ditolak.",
      });
    } finally {
      setCreatingArchive(false);
    }
  }

  async function handleCreateSnapshot() {
    setCreatingSnapshot(true);
    setFeedback(null);
    try {
      const item = await api<DataArchiveItem>("/archives/snapshots", {
        method: "POST",
        body: JSON.stringify({
          label: snapLabel.trim(),
          include_librenms: snapIncludeLibrenms,
          target: snapTarget,
        }),
      });
      setArchives((prev) => [item, ...prev.filter((x) => x.id !== item.id)]);
      setSnapLabel("");
      setFeedback({
        tone: "info",
        title: "Snapshot Full Backup dimulai",
        text: `Snapshot "${item.label}" sedang dibuat di latar belakang.`,
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal membuat snapshot",
        text: err instanceof ApiError ? err.message : "Tidak dapat memulai proses snapshot.",
      });
    } finally {
      setCreatingSnapshot(false);
    }
  }

  async function handleScanNas() {
    setScanningNas(true);
    setFeedback(null);
    try {
      const res = await api<NasScanResponse>("/archives/scan-nas", {method: "POST"});
      const list = await api<DataArchiveItem[]>("/archives");
      setArchives(list);
      setFeedback({tone: "info", title: "Pemindaian NAS selesai", text: res.message});
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal memindai NAS",
        text: err instanceof ApiError ? err.message : "Pastikan koneksi NAS sudah aktif.",
      });
    } finally {
      setScanningNas(false);
    }
  }

  async function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploadProgress(0);
    setFeedback(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("push_to_nas", uploadPushToNas && nasReady ? "true" : "false");
      const created = await apiUploadWithProgress<DataArchiveItem>(
        "/archives/upload",
        form,
        (pct) => setUploadProgress(pct),
      );
      setArchives((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      setFeedback({
        tone: "info",
        title: "Paket arsip berhasil diunggah",
        text: `"${created.label}" siap ditampilkan kembali ke grafik dan laporan.`,
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal mengunggah paket arsip",
        text: err instanceof ApiError ? err.message : "Berkas tidak valid atau koneksi terputus.",
      });
    } finally {
      setUploadProgress(null);
    }
  }

  async function handleMount(id: number) {
    setBusyArchiveId(id);
    setFeedback(null);
    try {
      const updated = await api<DataArchiveItem>(`/archives/${id}/mount`, {method: "POST"});
      setArchives((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setFeedback({
        tone: "info",
        title: "Arsip sedang ditampilkan ke grafik",
        text: "Data historis dipasang secara terpisah sehingga aman dari penghapusan otomatis dan dapat disembunyikan kembali kapan saja.",
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal menampilkan arsip ke grafik",
        text: err instanceof ApiError ? err.message : "Terjadi kesalahan saat memasang arsip.",
      });
    } finally {
      setBusyArchiveId(null);
    }
  }

  async function handleUnmount(id: number) {
    setBusyArchiveId(id);
    setFeedback(null);
    try {
      const updated = await api<DataArchiveItem>(`/archives/${id}/unmount`, {method: "POST"});
      setArchives((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setFeedback({
        tone: "info",
        title: "Arsip disembunyikan dari grafik",
        text: "Ruang penyimpanan lokal dibersihkan kembali; berkas arsip di NAS tetap aman.",
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal melepas arsip",
        text: err instanceof ApiError ? err.message : "Terjadi kesalahan saat melepas tampilan arsip.",
      });
    } finally {
      setBusyArchiveId(null);
    }
  }

  async function confirmDeleteArchive() {
    if (!pendingDelete) return;
    setBusyArchiveId(pendingDelete.id);
    setFeedback(null);
    try {
      await api<void>(
        `/archives/${pendingDelete.id}?delete_remote=${pendingDelete.deleteRemote ? "true" : "false"}`,
        {method: "DELETE"},
      );
      setArchives((prev) => prev.filter((item) => item.id !== pendingDelete.id));
      setPendingDelete(null);
      setFeedback({
        tone: "info",
        title: "Arsip dihapus",
        text: pendingDelete.deleteRemote
          ? "Metadata dan berkas paket arsip di NAS telah dihapus."
          : "Entri arsip dan cache lokal telah dihapus (berkas di NAS tetap aman).",
      });
    } catch (err) {
      setFeedback({
        tone: "danger",
        title: "Gagal menghapus arsip",
        text: err instanceof ApiError ? err.message : "Tidak dapat menghapus entri arsip.",
      });
    } finally {
      setBusyArchiveId(null);
    }
  }

  if (loading) {
    return (
      <section className={panelClasses}>
        <div className={panelBodyClasses}>
          <p className="m-0 text-[13px] text-ink-500">Memuat pengaturan NAS dan daftar arsip…</p>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {feedback && (
        <Notice
          tone={feedback.tone}
          mark={feedback.tone === "danger" ? "!" : "i"}
          role={feedback.tone === "danger" ? "alert" : "status"}
          title={feedback.title}
          description={feedback.text}
        />
      )}

      {/* Bagian 1: Koneksi Penyimpanan NAS */}
      <section className={panelClasses}>
        <div className={cn(panelHeaderClasses, "flex-wrap gap-3")}>
          <div>
            <h2 className={panelTitleClasses}>Koneksi NAS Kantor (Opsional)</h2>
            <p className={panelSubtitleClasses}>
              Tanpa NAS pun, Anda tetap bisa langsung membuat &amp; mengunduh file arsip manual ke komputer lewat bagian di bawah.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={cn(
                "inline-flex items-center px-2.5 py-1 rounded-md text-[12px] font-semibold shrink-0",
                nasReady ? "bg-success-bg text-success" : "bg-surface-subtle text-ink-600",
              )}
            >
              {nasReady ? `NAS Aktif (${nasConfig?.backend_type.toUpperCase()})` : "Mode Unduh Manual Browser"}
            </span>
            <button
              type="button"
              className={buttonClasses({size: "sm"})}
              aria-expanded={showNasConfigForm}
              onClick={() => setShowNasConfigForm((prev) => !prev)}
            >
              {showNasConfigForm ? "Tutup Pengaturan NAS" : "Atur Sambungan NAS"}
            </button>
          </div>
        </div>

        {showNasConfigForm && (
        <form onSubmit={(e) => void handleSaveNas(e)} className={cn(panelBodyClasses, "space-y-4 border-t border-line")}>
          <p className="m-0 text-[12.5px] leading-relaxed text-ink-700 bg-[#f2f8fd] border border-[#c4dff2] rounded-lg px-3.5 py-2.5">
            <strong>Tidak punya NAS?</strong> Tidak masalah — Anda tetap bisa membuat dan mengunduh file arsip langsung ke komputer melalui browser lewat bagian <em>Arsipkan Data per Rentang Tanggal</em> di bawah (pilih <strong>Buat Paket Unduh Manual</strong>). Koneksi NAS di sini hanya diperlukan bila ingin penyimpanan otomatis.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[13.5px] font-medium text-ink-900 cursor-pointer">
              <input
                type="checkbox"
                checked={nasEnabled}
                onChange={(e) => setNasEnabled(e.target.checked)}
                className="size-4 rounded border-line-strong"
              />
              Aktifkan pengiriman otomatis ke penyimpanan NAS
            </label>

            <div className={segmentedTrackClasses} role="radiogroup" aria-label="Protokol NAS">
              {(
                [
                  {id: "smb", label: "Folder Berbagi (SMB — Synology/QNAP/Windows)"},
                  {id: "s3", label: "Penyimpanan S3"},
                  {id: "local", label: "Folder Mount Server"},
                ] as Array<{id: NasBackendType; label: string}>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleBackendChange(opt.id)}
                  className={segmentedItemClasses(nasBackend === opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {nasBackend !== "local" && (
              <>
                <div className={fieldClasses}>
                  <label className={fieldLabelClasses} htmlFor="nas-host">
                    Alamat IP / Hostname NAS
                  </label>
                  <input
                    id="nas-host"
                    className={inputClasses}
                    placeholder="Contoh: 192.168.0.50"
                    value={nasHost}
                    onChange={(e) => setNasHost(e.target.value)}
                  />
                </div>
                <div className={fieldClasses}>
                  <label className={fieldLabelClasses} htmlFor="nas-port">
                    Port {nasBackend === "smb" ? "(default 445)" : "(default 9000)"}
                  </label>
                  <input
                    id="nas-port"
                    type="number"
                    min={1}
                    max={65535}
                    className={inputClasses}
                    value={nasPort}
                    onChange={(e) => setNasPort(Number(e.target.value) || 0)}
                  />
                </div>
                <div className={fieldClasses}>
                  <label className={fieldLabelClasses} htmlFor="nas-share">
                    {nasBackend === "smb" ? "Nama Share Folder" : "Nama Bucket S3"}
                  </label>
                  <input
                    id="nas-share"
                    className={inputClasses}
                    placeholder={nasBackend === "smb" ? "Contoh: backup-ti" : "Contoh: monitora-archive"}
                    value={nasShare}
                    onChange={(e) => setNasShare(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className={fieldClasses}>
              <label className={fieldLabelClasses} htmlFor="nas-basepath">
                Subfolder Arsip
              </label>
              <input
                id="nas-basepath"
                className={inputClasses}
                placeholder="monitora-archives"
                value={nasBasePath}
                onChange={(e) => setNasBasePath(e.target.value)}
              />
              <span className={fieldHintClasses}>
                {nasBackend === "local"
                  ? "Subfolder di dalam mount /var/lib/monitora/nas-mount pada server Docker."
                  : "Folder akan dibuat otomatis bila belum ada."}
              </span>
            </div>

            {nasBackend !== "local" && (
              <>
                <div className={fieldClasses}>
                  <label className={fieldLabelClasses} htmlFor="nas-user">
                    {nasBackend === "smb" ? "Username NAS" : "Access Key"}
                  </label>
                  <input
                    id="nas-user"
                    className={inputClasses}
                    autoComplete="off"
                    value={nasUsername}
                    onChange={(e) => setNasUsername(e.target.value)}
                  />
                </div>
                <div className={fieldClasses}>
                  <label className={fieldLabelClasses} htmlFor="nas-pass">
                    {nasBackend === "smb" ? "Password NAS" : "Secret Key"}
                  </label>
                  <input
                    id="nas-pass"
                    type="password"
                    className={inputClasses}
                    autoComplete="new-password"
                    placeholder={
                      nasConfig?.password_configured
                        ? "•••••••• (tersimpan terenkripsi — kosongkan jika tidak diubah)"
                        : "Masukkan password / secret key"
                    }
                    value={nasPassword}
                    disabled={nasClearPassword}
                    onChange={(e) => setNasPassword(e.target.value)}
                  />
                  {nasConfig?.password_configured && (
                    <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-600 mt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={nasClearPassword}
                        onChange={(e) => setNasClearPassword(e.target.checked)}
                      />
                      Hapus password tersimpan
                    </label>
                  )}
                </div>
              </>
            )}
          </div>

          {nasBackend === "s3" && (
            <label className="inline-flex items-center gap-2 text-[13px] text-ink-700 cursor-pointer">
              <input
                type="checkbox"
                checked={nasUseTls}
                onChange={(e) => setNasUseTls(e.target.checked)}
              />
              Gunakan HTTPS / TLS untuk endpoint S3 NAS
            </label>
          )}

          {nasTestResult && (
            <Notice
              tone={nasTestResult.ok ? "info" : "danger"}
              mark={nasTestResult.ok ? "✓" : "!"}
              title={nasTestResult.ok ? "Koneksi NAS Berhasil" : "Koneksi NAS Gagal"}
              description={
                nasTestResult.free_gb != null
                  ? `${nasTestResult.message} Sisa ruang tersedia: ${nasTestResult.free_gb.toFixed(1)} GB.`
                  : nasTestResult.message
              }
            />
          )}

          {!nasTestResult && nasConfig?.last_test_message && (
            <p className="m-0 text-[12px] text-ink-500">
              Uji terakhir ({nasConfig.last_test_ok ? "Berhasil" : "Gagal"}): {nasConfig.last_test_message}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              className={buttonClasses()}
              disabled={testingNas}
              onClick={() => void handleTestNas()}
            >
              {testingNas ? "Menguji…" : "Uji Koneksi NAS"}
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={savingNas}
            >
              {savingNas ? "Menyimpan…" : "Simpan Pengaturan NAS"}
            </button>
          </div>
        </form>
        )}
      </section>

      {/* Bagian 2: Arsip Selektif Rentang Tanggal + Full Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className={cn(panelClasses, "lg:col-span-2")}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Arsipkan Data per Rentang Tanggal</h2>
              <p className={panelSubtitleClasses}>
                Pindahkan data grafik dan catatan riwayat lama ke paket arsip, lalu legakan ruang disk server setelah keutuhan file arsip terverifikasi aman.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleCreateArchive(e)} className={cn(panelBodyClasses, "space-y-4")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-ink-600">Pilih cepat:</span>
              <button type="button" className={buttonClasses({size: "sm"})} onClick={() => applyQuickRange("3m")}>
                &gt; 3 bulan lalu
              </button>
              <button type="button" className={buttonClasses({size: "sm"})} onClick={() => applyQuickRange("6m")}>
                &gt; 6 bulan lalu
              </button>
              <button type="button" className={buttonClasses({size: "sm"})} onClick={() => applyQuickRange("last_year")}>
                Tahun lalu
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className={fieldClasses}>
                <label className={fieldLabelClasses} htmlFor="arc-start">
                  Dari Tanggal
                </label>
                <input
                  id="arc-start"
                  type="date"
                  className={inputClasses}
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  required
                />
              </div>
              <div className={fieldClasses}>
                <label className={fieldLabelClasses} htmlFor="arc-end">
                  Sampai Tanggal
                </label>
                <input
                  id="arc-end"
                  type="date"
                  className={inputClasses}
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  required
                />
              </div>
              <div className={fieldClasses}>
                <label className={fieldLabelClasses} htmlFor="arc-label">
                  Label (opsional)
                </label>
                <input
                  id="arc-label"
                  className={inputClasses}
                  placeholder="Contoh: Arsip Triwulan 1"
                  value={archiveLabel}
                  onChange={(e) => setArchiveLabel(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <label className="inline-flex items-center gap-2 text-[13px] text-ink-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeThanos}
                  onChange={(e) => setIncludeThanos(e.target.checked)}
                />
                Data Grafik Riwayat
              </label>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePostgres}
                  onChange={(e) => setIncludePostgres(e.target.checked)}
                />
                Catatan Riwayat (Waktu Putus, IP Hub, &amp; Gangguan)
              </label>
            </div>

            {preview && (
              <div className="rounded-lg border border-line bg-surface-subtle p-3.5 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12.5px]">
                  <div>
                    <span className="block text-ink-500">Data Grafik</span>
                    <strong className="text-ink-900 tabular-nums">
                      {preview.minio_reachable ? `${preview.export_block_count} blok (${preview.estimated_export_mb} MB)` : "Belum terjangkau"}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-ink-500">Dapat Dibebaskan</span>
                    <strong className="text-ink-900 tabular-nums">
                      {preview.minio_reachable ? `${preview.prunable_block_count} blok (${preview.estimated_freed_mb} MB)` : "—"}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-ink-500">Riwayat Gangguan</span>
                    <strong className="text-ink-900 tabular-nums">
                      {preview.outage_count + preview.incident_count} baris
                    </strong>
                  </div>
                  <div>
                    <span className="block text-ink-500">Aktivitas IP Hub</span>
                    <strong className="text-ink-900 tabular-nums">{preview.ip_event_count} baris</strong>
                  </div>
                </div>
                {preview.notices.map((notice, idx) => (
                  <p key={idx} className="m-0 text-[12px] text-ink-700">
                    <strong>{notice.title}:</strong> {notice.detail}
                  </p>
                ))}
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <div className={segmentedTrackClasses} role="radiogroup" aria-label="Tujuan penyimpanan arsip">
                <button
                  type="button"
                  disabled={!nasReady}
                  onClick={() => setArchiveTarget("nas")}
                  className={cn(
                    segmentedItemClasses(archiveTarget === "nas"),
                    !nasReady && "opacity-50 cursor-not-allowed",
                  )}
                >
                  Simpan Otomatis ke NAS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setArchiveTarget("local_download");
                    setPruneAfter(false);
                    setConfirmPrune(false);
                  }}
                  className={segmentedItemClasses(archiveTarget === "local_download")}
                >
                  Buat Paket Unduh Manual
                </button>
              </div>

              {archiveTarget === "nas" && (
                <div className="space-y-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-[13px] font-medium text-ink-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pruneAfter}
                      onChange={(e) => {
                        setPruneAfter(e.target.checked);
                        if (!e.target.checked) setConfirmPrune(false);
                      }}
                    />
                    Bersihkan data rentang tanggal ini dari server setelah file arsip di NAS terverifikasi utuh
                  </label>
                  {pruneAfter && (
                    <div className="rounded-lg border border-danger/30 bg-danger-bg p-3">
                      <label className="inline-flex items-start gap-2 text-[12.5px] text-danger cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={confirmPrune}
                          onChange={(e) => setConfirmPrune(e.target.checked)}
                        />
                        <span>
                          Saya memahami data yang berada di dalam rentang tanggal ini (dan berusia lebih dari 26 jam) akan dibersihkan dari penyimpanan aktif server setelah file arsip di NAS terverifikasi utuh. Data tetap dapat ditampilkan kembali ke grafik kapan saja dari arsip NAS.
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-line">
              <button
                type="submit"
                className={buttonClasses({variant: "primary"})}
                disabled={creatingArchive || hasActiveJob}
              >
                {creatingArchive
                  ? "Memulai…"
                  : archiveTarget === "nas" && pruneAfter
                    ? "Arsipkan ke NAS & Bersihkan"
                    : archiveTarget === "nas"
                      ? "Arsipkan ke NAS"
                      : "Buat Paket (.tar.gz)"}
              </button>
            </div>
          </form>
        </section>

        <section className={panelClasses}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Cadangan Penuh Sistem (Backup Darurat)</h2>
              <p className={panelSubtitleClasses}>
                Cadangan menyeluruh database &amp; konfigurasi untuk pemulihan penuh apabila server mengalami kerusakan.
              </p>
            </div>
          </div>
          <div className={cn(panelBodyClasses, "space-y-4")}>
            <div className={fieldClasses}>
              <label className={fieldLabelClasses} htmlFor="snap-label">
                Label Snapshot (opsional)
              </label>
              <input
                id="snap-label"
                className={inputClasses}
                placeholder="Mis. Sebelum Update Server"
                value={snapLabel}
                onChange={(e) => setSnapLabel(e.target.value)}
              />
            </div>

            <label
              className="inline-flex items-center gap-2 text-[13px] text-ink-800 cursor-pointer"
              title="Menyertakan database MariaDB, konfigurasi, dan histori RRD dari LibreNMS"
            >
              <input
                type="checkbox"
                checked={snapIncludeLibrenms}
                onChange={(e) => setSnapIncludeLibrenms(e.target.checked)}
              />
              Sertakan data histori perangkat jaringan (LibreNMS)
            </label>

            <div className={fieldClasses}>
              <span className={fieldLabelClasses}>Tujuan Simpan</span>
              <select
                className={cn(inputClasses, "bg-surface")}
                value={snapTarget}
                onChange={(e) => setSnapTarget(e.target.value as ArchiveTarget)}
              >
                <option value="local_download">Unduh Manual via Browser</option>
                <option value="nas" disabled={!nasReady}>
                  {nasReady ? "Simpan ke NAS" : "Simpan ke NAS (belum aktif)"}
                </option>
              </select>
            </div>

            <p className="m-0 text-[12px] text-ink-500 leading-relaxed">
              Backup darurat dipakai untuk memulihkan seluruh server bila terjadi kerusakan disk atau perangkat — tidak digunakan untuk ditampilkan sementara ke grafik.
            </p>

            <button
              type="button"
              className={cn(buttonClasses({variant: "primary"}), "w-full justify-center")}
              disabled={creatingSnapshot || hasActiveJob}
              onClick={() => void handleCreateSnapshot()}
            >
              {creatingSnapshot ? "Memulai…" : "Buat Snapshot Lengkap"}
            </button>
          </div>
        </section>
      </div>

      {/* Bagian 3: Daftar Arsip, Upload Browser, & Merge / Unmount */}
      <section className={panelClasses}>
        <div className={cn(panelHeaderClasses, "flex-wrap gap-3")}>
          <div>
            <h2 className={panelTitleClasses}>Daftar Paket Arsip ({archives.length})</h2>
            <p className={panelSubtitleClasses}>
              Paket arsip dapat ditampilkan kembali ke halaman Grafik &amp; Laporan kapan saja tanpa mengganggu data terbaru, lalu disembunyikan kembali setelah selesai dilihat.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {nasReady && (
              <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-600 cursor-pointer mr-1">
                <input
                  type="checkbox"
                  checked={uploadPushToNas}
                  onChange={(e) => setUploadPushToNas(e.target.checked)}
                />
                Salin unggahan ke NAS
              </label>
            )}
            <button
              type="button"
              className={buttonClasses({size: "sm"})}
              disabled={scanningNas || !nasReady}
              onClick={() => void handleScanNas()}
              title={nasReady ? "Pindai berkas arsip di folder NAS" : "Aktifkan NAS terlebih dahulu"}
            >
              <Icon name="refresh" className={cn("w-3.5 h-3.5", scanningNas && "animate-spin")} />
              {scanningNas ? "Memindai…" : "Pindai Ulang NAS"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".tar.gz,application/gzip"
              className="hidden"
              onChange={(e) => void handleFileSelected(e)}
            />
            <button
              type="button"
              className={buttonClasses({size: "sm", variant: "primary"})}
              disabled={uploadProgress !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadProgress !== null ? `Mengunggah ${uploadProgress}%` : "Unggah Paket (.tar.gz)"}
            </button>
          </div>
        </div>

        {uploadProgress !== null && (
          <div className="px-5 py-2.5 border-b border-line bg-surface-subtle">
            <div className="flex items-center justify-between text-[12px] text-ink-700 mb-1">
              <span>Mengunggah berkas paket arsip…</span>
              <span className="tabular-nums font-medium">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-line overflow-hidden">
              <div
                className="h-full bg-navy-900 transition-all duration-150"
                style={{width: `${uploadProgress}%`}}
              />
            </div>
          </div>
        )}

        {pendingDelete && (
          <div className="px-5 py-3 border-b border-danger/25 bg-danger-bg flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="m-0 text-[13px] font-semibold text-danger">
                Konfirmasi hapus entri arsip
              </p>
              {archives.find((a) => a.id === pendingDelete.id)?.storage_location !== "local_staging" && (
                <label className="inline-flex items-center gap-2 text-[12px] text-ink-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pendingDelete.deleteRemote}
                    onChange={(e) =>
                      setPendingDelete((prev) =>
                        prev ? {...prev, deleteRemote: e.target.checked} : null,
                      )
                    }
                  />
                  Hapus juga berkas .tar.gz di penyimpanan NAS secara permanen
                </label>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={buttonClasses({size: "sm"})}
                onClick={() => setPendingDelete(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className={buttonClasses({size: "sm", variant: "danger"})}
                disabled={busyArchiveId === pendingDelete.id}
                onClick={() => void confirmDeleteArchive()}
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        )}

        {archives.length === 0 ? (
          <EmptyState
            title="Belum ada paket arsip"
            description="Buat arsip rentang tanggal baru, buat Snapshot Full Backup, atau unggah berkas .tar.gz dari komputer Anda."
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Paket Arsip</th>
                  <th className={thClasses}>Rentang Tanggal</th>
                  <th className={thClasses}>Isi & Ukuran</th>
                  <th className={thClasses}>Lokasi</th>
                  <th className={thClasses}>Status</th>
                  <th className={cn(thClasses, "text-right")}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {archives.map((item) => {
                  const badge = statusBadge(item.status);
                  const isRunning = item.status === "queued" || item.status === "running";
                  const startParam = isoToDateParam(item.range_start);
                  const endParam = isoToDateParam(item.range_end);
                  const totalPg =
                    (item.postgres_counts?.outages ?? 0) +
                    (item.postgres_counts?.ip_events ?? 0) +
                    (item.postgres_counts?.incidents ?? 0);

                  return (
                    <tr key={item.id} className={tableRowClasses}>
                      <td className={tdClasses} title={`ID Paket: ${item.archive_uid}`}>
                        <strong className={tablePrimaryClasses}>{item.label}</strong>
                        <span className="block text-[11.5px] text-ink-500">
                          {item.kind === "full_snapshot" ? "Backup Darurat Penuh" : "Arsip Rentang Tanggal"}
                        </span>
                        {item.warnings.length > 0 && (
                          <span className="block text-[11px] text-warning mt-0.5">
                            {item.warnings[0]}
                          </span>
                        )}
                      </td>
                      <td className={cn(tdClasses, "text-[12.5px] whitespace-nowrap")}>
                        {formatDateRange(item.range_start, item.range_end)}
                        {item.pruned_at && (
                          <span className="block text-[11px] text-ink-500">
                            Data lama sudah dibersihkan
                          </span>
                        )}
                      </td>
                      <td
                        className={cn(tdClasses, "text-[12.5px]")}
                        title={item.sha256 ? `Checksum SHA-256: ${item.sha256}` : undefined}
                      >
                        <strong className="tabular-nums text-ink-900">
                          {formatFileSize(item.size_bytes)}
                        </strong>
                        <span className="block text-[11px] text-ink-500 tabular-nums">
                          {item.kind === "full_snapshot"
                            ? item.include_librenms
                              ? "DB + Config + LibreNMS"
                              : "DB + Config"
                            : `${item.thanos_block_count} blok grafik · ${totalPg} catatan riwayat`}
                        </span>
                      </td>
                      <td className={cn(tdClasses, "text-[12.5px] whitespace-nowrap")}>
                        {locationLabel(item.storage_location)}
                      </td>
                      <td className={tdClasses}>
                        <span
                          className={cn(
                            "inline-flex px-2 py-0.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap",
                            badge.classes,
                          )}
                        >
                          {isRunning ? `${badge.label} ${item.progress_percent}%` : badge.label}
                        </span>
                        {isRunning && (
                          <div className="mt-1.5 w-32 h-1.5 rounded-full bg-line overflow-hidden">
                            <div
                              className="h-full bg-navy-900 transition-all duration-300"
                              style={{width: `${item.progress_percent}%`}}
                            />
                          </div>
                        )}
                        <span className="block text-[11px] text-ink-500 mt-0.5 max-w-[200px]">
                          {item.status === "failed" ? item.error_message || item.progress_stage : item.progress_stage}
                        </span>
                      </td>
                      <td className={cn(tdClasses, "text-right whitespace-nowrap")}>
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {item.kind === "range_archive" &&
                            (item.status === "stored" || item.status === "failed") &&
                            (item.local_file_available || item.storage_location !== "local_staging") && (
                              <button
                                type="button"
                                className={buttonClasses({size: "sm", variant: "primary"})}
                                disabled={busyArchiveId === item.id || hasActiveJob}
                                onClick={() => void handleMount(item.id)}
                              >
                                Tampilkan ke Grafik
                              </button>
                            )}
                          {item.status === "mounted" && (
                            <>
                              {startParam && endParam && (
                                <>
                                  <Link
                                    href={`/telemetri?range=custom&start=${startParam}&end=${endParam}`}
                                    className={buttonClasses({size: "sm"})}
                                  >
                                    Buka Grafik
                                  </Link>
                                  <Link
                                    href={`/laporan?period=custom&start=${startParam}&end=${endParam}`}
                                    className={buttonClasses({size: "sm"})}
                                  >
                                    Laporan
                                  </Link>
                                </>
                              )}
                              <button
                                type="button"
                                className={buttonClasses({size: "sm"})}
                                disabled={busyArchiveId === item.id || hasActiveJob}
                                onClick={() => void handleUnmount(item.id)}
                              >
                                Sembunyikan dari Grafik
                              </button>
                            </>
                          )}
                          {!isRunning && (item.status === "stored" || item.status === "mounted") && (
                            <a
                              href={`/api/v1/archives/${item.id}/download`}
                              className={buttonClasses({size: "sm"})}
                            >
                              Unduh
                            </a>
                          )}
                          {!isRunning && item.status !== "mounted" && (
                            <button
                              type="button"
                              className={buttonClasses({size: "sm"})}
                              onClick={() =>
                                setPendingDelete({
                                  id: item.id,
                                  deleteRemote: false,
                                })
                              }
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
