"use client";

import {useEffect, useRef, useState} from "react";
import {MarkdownContent} from "@/components/ai/markdown-content";
import {Icon} from "@/components/icons";
import {buttonClasses, panelClasses} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  AiChatAskResponse,
  AiChatMessage,
  AiChatSessionDetail,
  AiSourceChunk,
} from "@/lib/types";

const QUICK_PROMPTS = [
  {
    tag: "Alert Aktif",
    title: "Tindakan Alert Saat Ini",
    prompt: "Apa yang harus dilakukan terhadap alert aktif saat ini?",
  },
  {
    tag: "Panduan /alert",
    title: "Cara Kerja Playbook Alert",
    prompt: "Jelaskan fitur Alert & Panduan Penyelesaian (Apa, Gimana, Kenapa)",
  },
  {
    tag: "Fitur Monitora",
    title: "Ringkasan Semua Fitur",
    prompt: "Jelaskan semua fitur utama yang ada di Monitora (Apa, Gimana, Kenapa)",
  },
  {
    tag: "Kondisi Live",
    title: "Status Perangkat & Website",
    prompt: "Bagaimana kondisi perangkat dan website saat ini?",
  },
];

interface AssistantChatPanelProps {
  sessionId: number | null;
  onSessionCreated?: (sessionId: number, title: string) => void;
  compact?: boolean;
}

export function AssistantChatPanel({
  sessionId,
  onSessionCreated,
  compact = false,
}: AssistantChatPanelProps) {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(sessionId != null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<number, boolean>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tempIdRef = useRef(-1);

  useEffect(() => {
    if (sessionId == null) return;
    let cancelled = false;
    api<AiChatSessionDetail>(`/ai/chat/sessions/${sessionId}`)
      .then((detail) => {
        if (!cancelled) setMessages(detail.messages);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Gagal memuat riwayat sesi.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending]);

  async function submitQuestion(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || sending) return;

    const tempId = tempIdRef.current;
    tempIdRef.current -= 1;
    const optimisticUserMsg: AiChatMessage = {
      id: tempId,
      role: "user",
      content: question,
      sources: [],
      created_at: "",
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput("");
    setError(null);
    setSending(true);

    try {
      const response = await api<AiChatAskResponse>("/ai/chat/ask", {
        method: "POST",
        body: JSON.stringify({
          question,
          session_id: sessionId,
        }),
      });
      const assistantMsg: AiChatMessage = {
        id: response.message_id,
        role: "assistant",
        content: response.answer,
        sources: response.sources,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      if (sessionId == null && onSessionCreated) {
        onSessionCreated(response.session_id, response.session_title);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memproses pertanyaan.");
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitQuestion(input);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion(input);
    }
  }

  function toggleSources(messageId: number) {
    setExpandedSources((prev) => ({...prev, [messageId]: !prev[messageId]}));
  }

  async function handleCopyAnswer(messageId: number, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(messageId);
      setTimeout(() => setCopiedId((prev) => (prev === messageId ? null : prev)), 1800);
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col min-h-0 bg-canvas",
        compact
          ? "h-full"
          : cn(panelClasses, "h-[calc(100vh-230px)] min-h-[540px] p-0 overflow-hidden"),
      )}
    >
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-5 py-5 space-y-5"
      >
        {loadingHistory ? (
          <div className="space-y-3">
            <div className="h-16 rounded-xl bg-surface border border-line animate-pulse" />
            <div className="h-24 rounded-xl bg-surface border border-line animate-pulse w-4/5" />
          </div>
        ) : messages.length === 0 ? (
          <div className="max-w-[680px] mx-auto space-y-5 py-3">
            <div className="rounded-xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
              <div className="flex items-start gap-3.5">
                <span className="size-10 rounded-xl bg-blue-100 text-navy-800 grid place-items-center shrink-0">
                  <Icon name="assistant" className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="m-0 text-[15px] font-semibold text-ink-950">
                    Asisten AI Operasional Monitora
                  </h3>
                  <p className="mt-1 mb-0 text-[13px] leading-relaxed text-ink-600">
                    Fokus membantu tanya jawab seputar fitur Monitora (<strong>Apa</strong>,{" "}
                    <strong>Gimana</strong>, <strong>Kenapa</strong>), kondisi perangkat/website
                    live, langkah penyelesaian alert aktif dari{" "}
                    <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[12px] text-navy-900">
                      /alert
                    </code>
                    , serta dokumen SOP internal.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-500 px-0.5">
                Mulai dari Pertanyaan Cepat
              </div>
              <div
                className={cn(
                  "grid gap-2.5",
                  compact ? "grid-cols-1" : "grid-cols-2 max-[640px]:grid-cols-1",
                )}
              >
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.prompt}
                    type="button"
                    onClick={() => void submitQuestion(item.prompt)}
                    className="group text-left rounded-xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)] hover:border-blue-600/50 hover:bg-blue-50/40 transition-all cursor-pointer"
                  >
                    <span className="inline-block px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-semibold mb-1.5">
                      {item.tag}
                    </span>
                    <div className="text-[13.5px] font-semibold text-ink-900 group-hover:text-navy-900">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-[12px] text-ink-500 line-clamp-2">
                      {item.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
            const hasSources = msg.sources && msg.sources.length > 0;
            const isExpanded = Boolean(expandedSources[msg.id]);

            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-navy-900 text-white px-4 py-2.5 text-[13.5px] leading-relaxed shadow-sm whitespace-pre-wrap">
                    {msg.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex items-start gap-2.5">
                <span className="size-7 mt-0.5 rounded-lg bg-blue-100 text-navy-800 grid place-items-center shrink-0">
                  <Icon name="assistant" className="w-4 h-4" />
                </span>
                <div className="flex-1 min-w-0 max-w-[90%] space-y-2">
                  <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)]">
                    <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-line">
                      <span className="text-[11.5px] font-semibold text-navy-900">
                        Asisten Monitora
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyAnswer(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 text-[11.5px] text-ink-500 hover:text-ink-900 bg-transparent border-0 p-0 cursor-pointer"
                        title="Salin jawaban"
                      >
                        <Icon name="copy" className="w-3.5 h-3.5" />
                        <span>{copiedId === msg.id ? "Tersalin" : "Salin"}</span>
                      </button>
                    </div>
                    <MarkdownContent content={msg.content} />
                  </div>

                  {hasSources && (
                    <div>
                      <button
                        type="button"
                        onClick={() => toggleSources(msg.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-line bg-surface text-[11.5px] font-medium text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                      >
                        <Icon name="file" className="w-3.5 h-3.5" />
                        <span>
                          {isExpanded
                            ? "Sembunyikan referensi"
                            : `${msg.sources.length} Referensi Pengetahuan`}
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="mt-2 grid gap-2">
                          {msg.sources.map((src: AiSourceChunk, idx: number) => (
                            <div
                              key={`${msg.id}-${idx}`}
                              className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[12px] shadow-[var(--shadow-card)]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-ink-900 truncate">
                                  {src.filename}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-surface-subtle text-ink-600 font-mono text-[11px] shrink-0">
                                  skor {src.score.toFixed(2)}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11.5px] font-medium text-blue-700">
                                {src.heading_hierarchy}
                              </div>
                              <div className="mt-1 text-ink-600 line-clamp-3 leading-relaxed">
                                {src.content}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-start gap-2.5">
            <span className="size-7 mt-0.5 rounded-lg bg-blue-100 text-navy-800 grid place-items-center shrink-0">
              <Icon name="assistant" className="w-4 h-4" />
            </span>
            <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)] inline-flex items-center gap-2 text-[13px] text-ink-600">
              <span className="inline-flex gap-1" aria-hidden="true">
                <span className="size-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.2s]" />
                <span className="size-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.1s]" />
                <span className="size-1.5 rounded-full bg-blue-600 animate-bounce" />
              </span>
              <span>Menganalisis alert live &amp; basis pengetahuan…</span>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mb-2 rounded-xl border border-[#e1aaa5] bg-danger-bg px-3.5 py-2.5 text-[12.5px] text-danger"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleFormSubmit}
        className="border-t border-line bg-surface px-4 py-3"
      >
        <div className="flex items-end gap-2 rounded-xl border border-line-strong bg-surface p-2 focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder="Tanya seputar fitur Monitora, alert aktif, atau SOP..."
            disabled={sending}
            className="flex-1 resize-none border-0 bg-transparent px-1.5 py-1 text-[13.5px] text-ink-900 placeholder:text-ink-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || input.trim().length < 2}
            className={buttonClasses({variant: "primary"}, "h-9 px-3.5 shrink-0")}
            aria-label="Kirim pertanyaan"
          >
            <Icon name="send" />
            <span className="max-[480px]:hidden">Kirim</span>
          </button>
        </div>
        <div className="mt-1.5 px-1 flex items-center justify-between text-[11px] text-ink-500">
          <span>Enter untuk kirim · Shift+Enter baris baru</span>
          <span>Khusus Administrator</span>
        </div>
      </form>
    </div>
  );
}
