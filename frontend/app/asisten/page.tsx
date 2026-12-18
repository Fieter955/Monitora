"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
  AssistantChatPanel,
  type LiveNetworkStatus,
} from "@/components/ai/assistant-chat-panel";
import {Icon} from "@/components/icons";
import {buttonClasses, iconButtonClasses, panelClasses} from "@/components/ui";
import {api, ApiError, apiForm} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {AiChatSession, AiRagDocument, MonitoringSummary, User} from "@/lib/types";

type AssistantTab = "chat" | "documents";

function groupSessionsByDate(sessions: AiChatSession[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  const groups: {label: string; items: AiChatSession[]}[] = [
    {label: "Hari ini", items: []},
    {label: "Kemarin", items: []},
    {label: "Lebih lama", items: []},
  ];

  for (const s of sessions) {
    const ts = new Date(s.updated_at || s.created_at).getTime();
    if (Number.isNaN(ts) || ts >= startOfToday) {
      groups[0].items.push(s);
    } else if (ts >= startOfYesterday) {
      groups[1].items.push(s);
    } else {
      groups[2].items.push(s);
    }
  }

  return groups.filter((g) => g.items.length > 0);
}

function getFormatBadgeStyle(ext: string) {
  const normalized = ext.toLowerCase().replace(/^\./, "");
  switch (normalized) {
    case "pdf":
      return "bg-danger-bg text-danger border-[#e1aaa5]";
    case "docx":
    case "doc":
      return "bg-blue-50 text-blue-700 border-blue-600/25";
    case "md":
      return "bg-blue-100/70 text-navy-900 border-navy-800/20";
    default:
      return "bg-surface-subtle text-ink-700 border-line-strong";
  }
}

export default function AsistenPage() {
  const [tab, setTab] = useState<AssistantTab>("chat");
  const [sessions, setSessions] = useState<AiChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  const [userName, setUserName] = useState<string>("");
  const [liveStatus, setLiveStatus] = useState<LiveNetworkStatus | null>(null);

  const [documents, setDocuments] = useState<AiRagDocument[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [docSuccess, setDocSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    setDocError(null);
    try {
      const data = await api<AiRagDocument[]>("/ai/documents");
      setDocuments(data);
    } catch (err) {
      setDocError(
        err instanceof ApiError
          ? err.message
          : "Tidak dapat memuat daftar panduan. Coba muat ulang halaman.",
      );
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    api<AiChatSession[]>("/ai/chat/sessions")
      .then((data) => {
        if (!cancelled) setSessions(data);
      })
      .catch(() => {
        // Abaikan jika gagal memuat awal
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });

    api<User>("/auth/me")
      .then((u) => {
        if (!cancelled && u.full_name) setUserName(u.full_name);
      })
      .catch(() => {
        // Abaikan jika gagal
      });

    api<MonitoringSummary>("/monitoring/summary")
      .then((summary) => {
        if (!cancelled && summary.available) {
          setLiveStatus({
            firingAlerts: summary.firing_alerts,
            onlineDevices: summary.online_devices,
            totalDevices: summary.total_devices,
          });
        }
      })
      .catch(() => {
        // Abaikan jika ringkasan tidak tersedia
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const groupedSessions = useMemo(() => groupSessionsByDate(sessions), [sessions]);

  async function handleDeleteSession(id: number) {
    try {
      await api(`/ai/chat/sessions/${id}`, {method: "DELETE"});
      setSessions((prev) => prev.filter((item) => item.id !== id));
      if (activeSessionId === id) {
        setActiveSessionId(null);
      }
    } catch {
      // Abaikan error hapus sesi
    }
  }

  async function uploadFile(file: File) {
    setUploading(true);
    setDocError(null);
    setDocSuccess(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const uploaded = await apiForm<AiRagDocument>("/ai/documents/upload", form);
      setDocuments((prev) => [uploaded, ...prev]);
      setDocSuccess(`Dokumen "${uploaded.filename}" berhasil ditambahkan.`);
    } catch (err) {
      setDocError(
        err instanceof ApiError
          ? err.message
          : "Gagal menambahkan dokumen. Pastikan formatnya PDF, Word, TXT, atau Markdown.",
      );
    } finally {
      setUploading(false);
    }
  }

  function handleFileInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void uploadFile(file);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  async function handleSyncBuiltin() {
    setSyncing(true);
    setDocError(null);
    setDocSuccess(null);
    try {
      await api<AiRagDocument>("/ai/documents/sync-builtin", {
        method: "POST",
      });
      setDocSuccess("Panduan bawaan Monitora berhasil diperbarui.");
      await loadDocuments();
    } catch (err) {
      setDocError(
        err instanceof ApiError
          ? err.message
          : "Gagal memperbarui panduan bawaan. Coba lagi sebentar lagi.",
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleDeleteDocument(doc: AiRagDocument) {
    if (
      !window.confirm(
        `Hapus "${doc.filename}"? Asisten tidak akan memakai dokumen ini lagi untuk menjawab.`,
      )
    ) {
      return;
    }
    setDocError(null);
    setDocSuccess(null);
    try {
      await api(`/ai/documents/${doc.id}`, {method: "DELETE"});
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : "Gagal menghapus dokumen.");
    }
  }

  function renderSessionList(onSelect?: () => void) {
    if (loadingSessions) {
      return (
        <div className="space-y-2 px-1">
          <div className="h-9 rounded-xl bg-surface-subtle animate-pulse" />
          <div className="h-9 rounded-xl bg-surface-subtle animate-pulse" />
          <div className="h-9 rounded-xl bg-surface-subtle animate-pulse w-4/5" />
        </div>
      );
    }

    if (sessions.length === 0) {
      return (
        <div className="rounded-xl border border-dashed border-line-strong bg-surface-subtle/40 px-3.5 py-6 text-center space-y-2">
          <div className="mx-auto size-9 rounded-full bg-blue-50 text-blue-700 grid place-items-center">
            <Icon name="assistant" className="w-4 h-4" />
          </div>
          <p className="m-0 text-[12.5px] text-ink-500 leading-relaxed">
            Belum ada percakapan sebelumnya. Mulai dengan bertanya di sebelah kanan.
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {groupedSessions.map((group) => (
          <div key={group.label} className="space-y-1">
            <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500">
              {group.label}
            </div>
            {group.items.map((session) => {
              const isActive = activeSessionId === session.id;
              return (
                <div
                  key={session.id}
                  className={cn(
                    "group flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] transition-all border",
                    isActive
                      ? "bg-blue-50 text-navy-900 font-medium border-blue-600/25 shadow-[var(--shadow-card)]"
                      : "border-transparent text-ink-700 hover:bg-surface-subtle",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full shrink-0 transition-colors",
                      isActive ? "bg-blue-600" : "bg-transparent group-hover:bg-line-strong",
                    )}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSessionId(session.id);
                      onSelect?.();
                    }}
                    className="flex-1 text-left truncate bg-transparent border-0 p-0 text-inherit cursor-pointer"
                    title={session.title}
                  >
                    {session.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSession(session.id)}
                    aria-label={`Hapus percakapan ${session.title}`}
                    className={iconButtonClasses(
                      "size-7 border-0 bg-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-[900px]:opacity-70 hover:bg-danger-bg hover:text-danger",
                    )}
                  >
                    <Icon name="trash" className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Ringkas + Segmented Control */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 text-ink-950 font-semibold text-[clamp(22px,2.2vw,28px)] leading-[1.15] tracking-[-0.02em]">
            Asisten Monitora
          </h1>
          <p className="mt-1 mb-0 text-[13.5px] text-ink-600">
            Tanya kondisi jaringan, gangguan yang terjadi, atau cara memakai Monitora.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Menu Asisten"
          className="inline-flex items-center p-1 rounded-full bg-surface border border-line shadow-[var(--shadow-card)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "chat"}
            onClick={() => setTab("chat")}
            className={cn(
              "inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-[13px] font-medium transition-all cursor-pointer border-0",
              tab === "chat"
                ? "bg-navy-900 text-white shadow-sm"
                : "bg-transparent text-ink-600 hover:text-ink-900",
            )}
          >
            <Icon name="assistant" className="w-3.5 h-3.5" />
            <span>Percakapan</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "documents"}
            onClick={() => {
              setTab("documents");
              void loadDocuments();
            }}
            className={cn(
              "inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-[13px] font-medium transition-all cursor-pointer border-0",
              tab === "documents"
                ? "bg-navy-900 text-white shadow-sm"
                : "bg-transparent text-ink-600 hover:text-ink-900",
            )}
          >
            <Icon name="file" className="w-3.5 h-3.5" />
            <span>Bahan Panduan</span>
          </button>
        </div>
      </header>

      {tab === "chat" ? (
        <div className="space-y-3">
          {/* Bar kontrol mobile untuk riwayat */}
          <div className="hidden max-[900px]:flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen((prev) => !prev)}
              className={buttonClasses({variant: "default"}, "h-9 px-3 text-[13px]")}
            >
              <Icon name="sidebar" className="w-4 h-4" />
              <span>
                {mobileHistoryOpen
                  ? "Tutup riwayat"
                  : `Percakapan sebelumnya (${sessions.length})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSessionId(null);
                setMobileHistoryOpen(false);
              }}
              className="h-9 px-3.5 rounded-xl bg-gradient-to-br from-navy-900 to-blue-700 text-white text-[13px] font-medium inline-flex items-center gap-1.5 border-0 shadow-sm cursor-pointer"
            >
              <Icon name="plus" className="w-4 h-4" />
              <span>Tanya hal baru</span>
            </button>
          </div>

          {mobileHistoryOpen && (
            <div className={cn(panelClasses, "hidden max-[900px]:block p-3 max-h-[260px] overflow-y-auto")}>
              {renderSessionList(() => setMobileHistoryOpen(false))}
            </div>
          )}

          <div
            className={cn(
              "grid gap-4 transition-all",
              sidebarOpen
                ? "grid-cols-[272px_minmax(0,1fr)] max-[900px]:grid-cols-1"
                : "grid-cols-[52px_minmax(0,1fr)] max-[900px]:grid-cols-1",
            )}
          >
            {/* Sidebar Riwayat Desktop (Bisa Dilipat) */}
            {sidebarOpen ? (
              <aside
                className={cn(
                  panelClasses,
                  "p-3.5 flex flex-col gap-3 h-[calc(100vh-204px)] min-h-[560px] max-[900px]:hidden",
                )}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSessionId(null)}
                    className="flex-1 h-10 px-3.5 rounded-xl bg-gradient-to-br from-navy-900 to-blue-700 text-white text-[13px] font-medium inline-flex items-center justify-center gap-2 border-0 shadow-sm hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Icon name="plus" className="w-4 h-4" />
                    <span>Tanya hal baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    aria-label="Lipat riwayat percakapan"
                    title="Lipat riwayat"
                    className={iconButtonClasses("size-10 shrink-0")}
                  >
                    <Icon name="sidebar" className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between px-1 pt-1">
                  <span className="text-[12px] font-semibold text-ink-600">
                    Percakapan sebelumnya
                  </span>
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-md bg-surface-subtle text-ink-600">
                    {sessions.length}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto pr-0.5">{renderSessionList()}</div>
              </aside>
            ) : (
              <aside
                className={cn(
                  panelClasses,
                  "p-2 flex flex-col items-center gap-2.5 h-[calc(100vh-204px)] min-h-[560px] max-[900px]:hidden",
                )}
              >
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="Buka riwayat percakapan"
                  title="Buka riwayat"
                  className={iconButtonClasses("size-9")}
                >
                  <Icon name="sidebar" className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSessionId(null)}
                  aria-label="Tanya hal baru"
                  title="Tanya hal baru"
                  className="size-9 rounded-xl bg-gradient-to-br from-navy-900 to-blue-700 text-white grid place-items-center border-0 shadow-sm hover:brightness-110 cursor-pointer"
                >
                  <Icon name="plus" className="w-4 h-4" />
                </button>
              </aside>
            )}

            <AssistantChatPanel
              key={activeSessionId ?? "new"}
              sessionId={activeSessionId}
              userName={userName}
              liveStatus={liveStatus}
              onSessionCreated={(newId, title) => {
                setActiveSessionId(newId);
                const now = new Date().toISOString();
                setSessions((prev) => [
                  {id: newId, title, created_at: now, updated_at: now},
                  ...prev,
                ]);
              }}
            />
          </div>
        </div>
      ) : (
        <section className={cn(panelClasses, "space-y-5 p-6 max-[640px]:p-4")} aria-labelledby="rag-docs-title">
          {/* Header & Aksi Utama */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 id="rag-docs-title" className="m-0 text-[18px] font-semibold text-ink-950">
                  Bahan Panduan Asisten
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[12px] font-medium border border-blue-600/20">
                  {documents.length} dokumen aktif
                </span>
              </div>
              <p className="m-0 text-[13.5px] text-ink-600 max-w-[620px]">
                Asisten menjawab berdasarkan dokumen di sini. Tambahkan dokumen SOP agar jawabannya
                sesuai prosedur kantor Anda.
              </p>
              <details className="pt-1 text-[12px] text-ink-500">
                <summary className="cursor-pointer select-none hover:text-ink-700 w-fit">
                  Detail teknis
                </summary>
                <p className="mt-1 mb-0">
                  Dokumen diindeks ke{" "}
                  <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11.5px]">
                    pgvector
                  </code>{" "}
                  menggunakan pemotongan sub-judul otomatis untuk pencarian semantik.
                </p>
              </details>
            </div>

            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncBuiltin()}
              className={buttonClasses({variant: "default"})}
            >
              <Icon name="refresh" className={syncing ? "animate-spin" : undefined} />
              <span>{syncing ? "Memperbarui…" : "Perbarui panduan bawaan"}</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            onChange={handleFileInputChange}
            className="hidden"
          />

          {/* Dropzone Besar */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={cn(
              "group rounded-2xl border-2 border-dashed p-7 text-center transition-all cursor-pointer",
              dragging
                ? "border-blue-600 bg-blue-50/80 scale-[1.005]"
                : "border-line-strong bg-surface-subtle/50 hover:border-blue-600/60 hover:bg-blue-50/35",
            )}
          >
            <div
              className={cn(
                "mx-auto size-12 rounded-2xl bg-gradient-to-br from-blue-100 to-blue-50 text-navy-800 grid place-items-center mb-3 border border-blue-600/15 transition-transform",
                dragging ? "scale-110" : "group-hover:scale-105",
              )}
            >
              <Icon name="upload" className="w-6 h-6" />
            </div>
            <div className="text-[14.5px] font-semibold text-ink-950">
              {uploading
                ? "Sedang membaca dan menyiapkan dokumen…"
                : "Tarik file ke sini, atau klik untuk memilih"}
            </div>
            <div className="mt-1 text-[12.5px] text-ink-500">
              Mendukung PDF, Word (.docx), TXT, dan Markdown (.md)
            </div>
          </div>

          {docError && (
            <div
              role="alert"
              className="rounded-xl border border-[#e1aaa5] bg-danger-bg px-4 py-3 text-[13px] text-danger"
            >
              {docError}
            </div>
          )}
          {docSuccess && (
            <div className="rounded-xl border border-success/30 bg-success-bg px-4 py-3 text-[13px] text-success flex items-center gap-2">
              <Icon name="check" className="w-4 h-4 shrink-0" />
              <span>{docSuccess}</span>
            </div>
          )}

          {/* Daftar Dokumen Berbasis Kartu */}
          {loadingDocs ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="h-24 rounded-2xl bg-surface-subtle animate-pulse" />
              <div className="h-24 rounded-2xl bg-surface-subtle animate-pulse" />
              <div className="h-24 rounded-2xl bg-surface-subtle animate-pulse" />
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-surface-subtle/40 p-8 text-center space-y-2">
              <div className="mx-auto size-10 rounded-full bg-blue-50 text-blue-700 grid place-items-center">
                <Icon name="file" className="w-5 h-5" />
              </div>
              <div className="text-[14px] font-medium text-ink-900">
                Belum ada dokumen panduan
              </div>
              <p className="m-0 text-[13px] text-ink-500">
                Klik &ldquo;Perbarui panduan bawaan&rdquo; di atas atau unggah dokumen SOP Anda.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {documents.map((doc) => {
                const isBuiltin = doc.source_type === "builtin";
                return (
                  <article
                    key={doc.id}
                    className="group rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] hover:border-blue-600/35 hover:shadow-md transition-all flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={cn(
                          "px-2 py-1 rounded-lg border font-mono text-[11px] font-semibold uppercase shrink-0",
                          getFormatBadgeStyle(doc.file_ext),
                        )}
                      >
                        {doc.file_ext.replace(/^\./, "")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3
                          className="m-0 text-[13.5px] font-semibold text-ink-950 truncate"
                          title={doc.filename}
                        >
                          {doc.filename}
                        </h3>
                        <span
                          className={cn(
                            "mt-1 inline-block px-2 py-0.5 rounded-full text-[11px] font-medium",
                            isBuiltin
                              ? "bg-blue-50 text-blue-700"
                              : "bg-surface-subtle text-ink-700",
                          )}
                        >
                          {isBuiltin ? "Bawaan Monitora" : "Unggahan Anda"}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-line/60 flex items-center justify-between text-[12px] text-ink-500">
                      <span>{isBuiltin ? "Terlindungi (bawaan)" : "Siap digunakan"}</span>
                      {!isBuiltin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteDocument(doc)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-ink-500 hover:text-danger hover:bg-danger-bg bg-transparent border-0 cursor-pointer transition-colors"
                          aria-label={`Hapus ${doc.filename}`}
                        >
                          <Icon name="trash" className="w-3.5 h-3.5" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
