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

  async function handleUploadFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setDocError(null);
    setDocSuccess(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const uploaded = await apiForm<AiRagDocument>("/ai/documents/upload", form);
      setDocuments((prev) => [uploaded, ...prev]);
      setDocSuccess(`Dokumen "${uploaded.filename}" berhasil diindeks (${uploaded.chunk_count} chunk).`);
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : "Gagal mengunggah dokumen.");
    } finally {
      setUploading(false);
    }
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
        <div className="grid grid-cols-[270px_minmax(0,1fr)] gap-4 max-[900px]:grid-cols-1">
          <aside className={cn(panelClasses, "p-3 flex flex-col gap-3 h-[calc(100vh-230px)] min-h-[520px] max-[900px]:h-auto max-[900px]:min-h-0")}>
            <button
              type="button"
              onClick={() => setActiveSessionId(null)}
              className={buttonClasses({variant: "primary"}, "w-full justify-center")}
            >
              <Icon name="plus" />
              <span>Percakapan Baru</span>
            </button>

            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500 px-1">
              Riwayat Sesi
            </div>

            <div className="flex-1 overflow-y-auto space-y-1">
              {loadingSessions ? (
                <p className="text-[12.5px] text-ink-500 px-2">Memuat riwayat…</p>
              ) : sessions.length === 0 ? (
                <p className="text-[12.5px] text-ink-500 px-2">Belum ada riwayat percakapan.</p>
              ) : (
                sessions.map((session) => {
                  const isActive = activeSessionId === session.id;
                  return (
                    <div
                      key={session.id}
                      className={cn(
                        "group flex items-center gap-1 rounded-lg px-2.5 py-2 text-[13px] transition-colors",
                        isActive
                          ? "bg-blue-50 text-navy-900 font-medium border border-blue-200"
                          : "text-ink-700 hover:bg-surface-100",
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
                        className={iconButtonClasses("size-7 opacity-70 hover:opacity-100")}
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
        <section className={panelClasses} aria-labelledby="rag-docs-title">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 id="rag-docs-title" className={panelTitleClasses}>
                Basis Pengetahuan &amp; Dokumen SOP
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-ink-600">
                Dokumen diindeks ke <code>pgvector</code> menggunakan pemotongan sub-judul
                (mendukung PDF, DOCX, TXT, dan MD).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncBuiltin()}
                className={buttonClasses({variant: "default"})}
              >
                <Icon name="refresh" />
                <span>{syncing ? "Menyinkronkan…" : "Sinkronkan Fitur Monitora"}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md"
                onChange={(e) => void handleUploadFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className={buttonClasses({variant: "primary"})}
              >
                <Icon name="plus" />
                <span>{uploading ? "Mengunggah…" : "Unggah Dokumen SOP"}</span>
              </button>
            </div>
          </div>

          {docError && (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700"
            >
              {docError}
            </div>
          )}
          {docSuccess && (
            <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">
              {docSuccess}
            </div>
          )}

          {loadingDocs ? (
            <p className="text-[13px] text-ink-500">Memuat daftar dokumen…</p>
          ) : documents.length === 0 ? (
            <p className="text-[13px] text-ink-500">
              Belum ada dokumen terindeks. Klik &ldquo;Sinkronkan Fitur Monitora&rdquo; untuk
              mengindeks panduan fitur bawaan.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-line-200 text-left text-ink-500">
                    <th className="py-2.5 px-3 font-medium">Nama Dokumen</th>
                    <th className="py-2.5 px-3 font-medium">Jenis</th>
                    <th className="py-2.5 px-3 font-medium">Format</th>
                    <th className="py-2.5 px-3 font-medium">Jumlah Chunk</th>
                    <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id} className="border-b border-line-100">
                      <td className="py-2.5 px-3 font-medium text-ink-900">
                        <span className="inline-flex items-center gap-2">
                          <Icon name="file" className="text-ink-500" />
                          {doc.filename}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-ink-700">
                        {doc.source_type === "builtin" ? "Bawaan Fitur Monitora" : "SOP Unggahan"}
                      </td>
                      <td className="py-2.5 px-3 uppercase text-ink-600">{doc.file_ext}</td>
                      <td className="py-2.5 px-3 text-ink-700">{doc.chunk_count}</td>
                      <td className="py-2.5 px-3 text-right">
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
                          <span className="text-[12px] text-ink-400">Terlindungi</span>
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
