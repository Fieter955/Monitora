"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {AssistantChatPanel} from "@/components/ai/assistant-chat-panel";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {
  buttonClasses,
  iconButtonClasses,
  panelClasses,
  panelTitleClasses,
  tabBarClasses,
  tabItemClasses,
} from "@/components/ui";
import {api, ApiError, apiForm} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {AiChatSession, AiRagDocument} from "@/lib/types";

type AssistantTab = "chat" | "documents";

export default function AsistenPage() {
  const [tab, setTab] = useState<AssistantTab>("chat");
  const [sessions, setSessions] = useState<AiChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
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
      setDocError(err instanceof ApiError ? err.message : "Gagal memuat daftar dokumen.");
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
    return () => {
      cancelled = true;
    };
  }, []);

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
      setDocSuccess(
        `Dokumen "${uploaded.filename}" berhasil diindeks (${uploaded.chunk_count} chunk).`,
      );
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : "Gagal mengunggah dokumen.");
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
      const synced = await api<AiRagDocument>("/ai/documents/sync-builtin", {
        method: "POST",
      });
      setDocSuccess(
        `Basis pengetahuan fitur Monitora berhasil disinkronkan (${synced.chunk_count} chunk).`,
      );
      await loadDocuments();
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : "Gagal menyinkronkan dokumen fitur.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleDeleteDocument(doc: AiRagDocument) {
    if (!window.confirm(`Hapus dokumen SOP "${doc.filename}" dari indeks vektor?`)) return;
    setDocError(null);
    setDocSuccess(null);
    try {
      await api(`/ai/documents/${doc.id}`, {method: "DELETE"});
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : "Gagal menghapus dokumen.");
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Khusus Administrator"
        title="Asisten AI Monitora"
        description="Tanya jawab seputar fitur Monitora (Apa, Gimana, Kenapa), tindakan untuk alert aktif berdasarkan Panduan & Opsi Penyelesaian, serta pengelolaan dokumen SOP."
      />

      <div role="tablist" aria-label="Menu Asisten AI" className={tabBarClasses}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "chat"}
          className={tabItemClasses(tab === "chat")}
          onClick={() => setTab("chat")}
        >
          Tanya Asisten
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "documents"}
          className={tabItemClasses(tab === "documents")}
          onClick={() => {
            setTab("documents");
            void loadDocuments();
          }}
        >
          Dokumen Pengetahuan (SOP)
        </button>
      </div>

      {tab === "chat" ? (
        <div className="grid grid-cols-[280px_minmax(0,1fr)] gap-4 max-[900px]:grid-cols-1">
          <aside
            className={cn(
              panelClasses,
              "p-3.5 flex flex-col gap-3 h-[calc(100vh-230px)] min-h-[540px] max-[900px]:h-auto max-[900px]:min-h-0",
            )}
          >
            <button
              type="button"
              onClick={() => setActiveSessionId(null)}
              className={buttonClasses({variant: "primary"}, "w-full justify-center")}
            >
              <Icon name="plus" />
              <span>Percakapan Baru</span>
            </button>

            <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-500 px-1 pt-1">
              Riwayat Sesi ({sessions.length})
            </div>

            <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
              {loadingSessions ? (
                <div className="space-y-2 px-1">
                  <div className="h-8 rounded-lg bg-surface-subtle animate-pulse" />
                  <div className="h-8 rounded-lg bg-surface-subtle animate-pulse" />
                </div>
              ) : sessions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line-strong px-3 py-4 text-center text-[12.5px] text-ink-500">
                  Belum ada riwayat percakapan.
                </div>
              ) : (
                sessions.map((session) => {
                  const isActive = activeSessionId === session.id;
                  return (
                    <div
                      key={session.id}
                      className={cn(
                        "group flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors border",
                        isActive
                          ? "bg-blue-50 text-navy-900 font-medium border-blue-600/25"
                          : "border-transparent text-ink-700 hover:bg-surface-subtle",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveSessionId(session.id)}
                        className="flex-1 text-left truncate bg-transparent border-0 p-0 text-inherit cursor-pointer"
                        title={session.title}
                      >
                        {session.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(session.id)}
                        aria-label={`Hapus sesi ${session.title}`}
                        className={iconButtonClasses(
                          "size-7 border-0 bg-transparent opacity-60 group-hover:opacity-100 hover:bg-danger-bg hover:text-danger",
                        )}
                      >
                        <Icon name="trash" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          <AssistantChatPanel
            key={activeSessionId ?? "new"}
            sessionId={activeSessionId}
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
      ) : (
        <section className={cn(panelClasses, "space-y-4")} aria-labelledby="rag-docs-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="rag-docs-title" className={panelTitleClasses}>
                Basis Pengetahuan &amp; Dokumen SOP
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-ink-600">
                Dokumen diindeks ke{" "}
                <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[12px]">
                  pgvector
                </code>{" "}
                menggunakan pemotongan sub-judul.
              </p>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncBuiltin()}
              className={buttonClasses({variant: "default"})}
            >
              <Icon name="refresh" />
              <span>{syncing ? "Menyinkronkan…" : "Sinkronkan Fitur Monitora"}</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            onChange={handleFileInputChange}
            className="hidden"
          />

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
              "rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer",
              dragging
                ? "border-blue-600 bg-blue-50/70"
                : "border-line-strong bg-surface-subtle/50 hover:border-blue-600/60 hover:bg-blue-50/30",
            )}
          >
            <div className="mx-auto size-10 rounded-xl bg-blue-100 text-navy-800 grid place-items-center mb-2.5">
              <Icon name="file" className="w-5 h-5" />
            </div>
            <div className="text-[14px] font-semibold text-ink-900">
              {uploading ? "Sedang mengunggah & mengindeks dokumen…" : "Klik atau seret berkas SOP ke sini"}
            </div>
            <div className="mt-1 text-[12.5px] text-ink-500">
              Mendukung format PDF, DOCX, TXT, dan Markdown (.md)
            </div>
          </div>

          {docError && (
            <div
              role="alert"
              className="rounded-xl border border-[#e1aaa5] bg-danger-bg px-3.5 py-2.5 text-[13px] text-danger"
            >
              {docError}
            </div>
          )}
          {docSuccess && (
            <div className="rounded-xl border border-success/30 bg-success-bg px-3.5 py-2.5 text-[13px] text-success">
              {docSuccess}
            </div>
          )}

          {loadingDocs ? (
            <div className="space-y-2">
              <div className="h-10 rounded-lg bg-surface-subtle animate-pulse" />
              <div className="h-10 rounded-lg bg-surface-subtle animate-pulse" />
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface-subtle/40 p-5 text-center text-[13px] text-ink-500">
              Belum ada dokumen terindeks. Klik &ldquo;Sinkronkan Fitur Monitora&rdquo; untuk
              mengindeks panduan fitur bawaan.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-surface-subtle border-b border-line text-left text-ink-600">
                    <th className="py-2.5 px-3.5 font-semibold">Nama Dokumen</th>
                    <th className="py-2.5 px-3.5 font-semibold">Jenis</th>
                    <th className="py-2.5 px-3.5 font-semibold">Format</th>
                    <th className="py-2.5 px-3.5 font-semibold">Chunk</th>
                    <th className="py-2.5 px-3.5 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id} className="border-b border-line last:border-b-0 bg-surface">
                      <td className="py-2.5 px-3.5 font-medium text-ink-900">
                        <span className="inline-flex items-center gap-2">
                          <Icon name="file" className="text-blue-700" />
                          {doc.filename}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <span
                          className={cn(
                            "inline-block px-2 py-0.5 rounded-md text-[11.5px] font-medium",
                            doc.source_type === "builtin"
                              ? "bg-blue-50 text-blue-700"
                              : "bg-surface-subtle text-ink-700",
                          )}
                        >
                          {doc.source_type === "builtin" ? "Bawaan Fitur Monitora" : "SOP Unggahan"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 uppercase font-mono text-[12px] text-ink-600">
                        {doc.file_ext}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-ink-700">{doc.chunk_count}</td>
                      <td className="py-2.5 px-3.5 text-right">
                        {doc.source_type === "upload" ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteDocument(doc)}
                            className={iconButtonClasses()}
                            aria-label={`Hapus ${doc.filename}`}
                          >
                            <Icon name="trash" />
                          </button>
                        ) : (
                          <span className="text-[12px] text-ink-500">Terlindungi</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
