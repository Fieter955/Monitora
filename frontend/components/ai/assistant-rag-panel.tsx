"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {Icon} from "@/components/icons";
import {buttonClasses} from "@/components/ui";
import {api, ApiError, apiForm} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {AiRagDocument} from "@/lib/types";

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

/**
 * Panel manajemen dokumen RAG (Bahan Panduan) di dalam floating drawer Asisten AI.
 */
export function AssistantRagPanel() {
  const [documents, setDocuments] = useState<AiRagDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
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
          : "Tidak dapat memuat daftar panduan. Coba muat ulang panel.",
      );
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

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

  return (
    <div className="h-full overflow-y-auto bg-canvas p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[15px] font-semibold text-ink-950">Bahan Panduan Asisten</h3>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-medium border border-blue-600/20">
              {documents.length} dokumen
            </span>
          </div>
          <p className="m-0 text-[12.5px] text-ink-600 leading-snug">
            Unggah dokumen SOP agar jawaban asisten sesuai prosedur kantor Anda.
          </p>
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleSyncBuiltin()}
          className={buttonClasses({variant: "default"}, "h-8 px-2.5 text-[12px]")}
        >
          <Icon name="refresh" className={cn("w-3.5 h-3.5", syncing && "animate-spin")} />
          <span>{syncing ? "Memperbarui…" : "Perbarui bawaan"}</span>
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
          "group rounded-xl border-2 border-dashed p-5 text-center transition-all cursor-pointer",
          dragging
            ? "border-blue-600 bg-blue-50/80 scale-[1.005]"
            : "border-line-strong bg-surface hover:border-blue-600/60 hover:bg-blue-50/35",
        )}
      >
        <div
          className={cn(
            "mx-auto size-10 rounded-xl bg-gradient-to-br from-blue-100 to-blue-50 text-navy-800 grid place-items-center mb-2.5 border border-blue-600/15 transition-transform",
            dragging ? "scale-110" : "group-hover:scale-105",
          )}
        >
          <Icon name="upload" className="w-5 h-5" />
        </div>
        <div className="text-[13.5px] font-semibold text-ink-950">
          {uploading
            ? "Sedang membaca dan menyiapkan dokumen…"
            : "Tarik file ke sini, atau klik untuk memilih"}
        </div>
        <div className="mt-0.5 text-[12px] text-ink-500">
          Mendukung PDF, Word (.docx), TXT, dan Markdown (.md)
        </div>
      </div>

      {docError && (
        <div
          role="alert"
          className="rounded-xl border border-[#e1aaa5] bg-danger-bg px-3.5 py-2.5 text-[12.5px] text-danger"
        >
          {docError}
        </div>
      )}
      {docSuccess && (
        <div className="rounded-xl border border-success/30 bg-success-bg px-3.5 py-2.5 text-[12.5px] text-success flex items-center gap-2">
          <Icon name="check" className="w-4 h-4 shrink-0" />
          <span>{docSuccess}</span>
        </div>
      )}

      {loadingDocs ? (
        <div className="space-y-2.5">
          <div className="h-20 rounded-xl bg-surface animate-pulse border border-line" />
          <div className="h-20 rounded-xl bg-surface animate-pulse border border-line" />
        </div>
      ) : documents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-surface p-6 text-center space-y-2">
          <div className="mx-auto size-9 rounded-full bg-blue-50 text-blue-700 grid place-items-center">
            <Icon name="file" className="w-4 h-4" />
          </div>
          <div className="text-[13.5px] font-medium text-ink-900">Belum ada dokumen panduan</div>
          <p className="m-0 text-[12px] text-ink-500">
            Klik &ldquo;Perbarui bawaan&rdquo; di atas atau unggah dokumen SOP Anda.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {documents.map((doc) => {
            const isBuiltin = doc.source_type === "builtin";
            return (
              <article
                key={doc.id}
                className="rounded-xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)] hover:border-blue-600/35 transition-all flex flex-col gap-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-md border font-mono text-[10.5px] font-semibold uppercase shrink-0",
                      getFormatBadgeStyle(doc.file_ext),
                    )}
                  >
                    {doc.file_ext.replace(/^\./, "")}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h4
                      className="m-0 text-[13px] font-semibold text-ink-950 truncate"
                      title={doc.filename}
                    >
                      {doc.filename}
                    </h4>
                    <span
                      className={cn(
                        "mt-1 inline-block px-2 py-0.5 rounded-full text-[10.5px] font-medium",
                        isBuiltin
                          ? "bg-blue-50 text-blue-700"
                          : "bg-surface-subtle text-ink-700",
                      )}
                    >
                      {isBuiltin ? "Bawaan Monitora" : "Unggahan Anda"}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-line/60 flex items-center justify-between text-[11.5px] text-ink-500">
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
    </div>
  );
}
