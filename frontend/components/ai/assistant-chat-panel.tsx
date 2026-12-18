"use client";

import {useEffect, useRef, useState} from "react";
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
  "Apa yang harus dilakukan terhadap alert aktif saat ini?",
  "Jelaskan fitur Alert & Panduan Penyelesaian (Apa, Gimana, Kenapa)",
  "Jelaskan semua fitur utama yang ada di Monitora",
  "Bagaimana kondisi perangkat dan website saat ini?",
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

  return (
    <div
      className={cn(
        "flex flex-col min-h-0",
        compact ? "h-full" : cn(panelClasses, "h-[calc(100vh-230px)] min-h-[520px] p-0 overflow-hidden"),
      )}
    >
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-surface-50/40"
      >
        {loadingHistory ? (
          <p className="text-[13px] text-ink-500">Memuat riwayat percakapan…</p>
        ) : messages.length === 0 ? (
          <div className="space-y-4 py-4">
            <div className="rounded-xl border border-line-200 bg-white p-4">
              <p className="m-0 text-[14px] font-semibold text-ink-900">
                Asisten AI Monitora
              </p>
              <p className="mt-1 mb-0 text-[13px] leading-5 text-ink-600">
                Tanyakan apa saja seputar fitur Monitora (Apa, Gimana, Kenapa), status
                perangkat/website, serta tindakan untuk alert aktif berdasarkan{" "}
                <strong>Panduan &amp; Opsi Penyelesaian</strong> di <code>/alert</code>.
              </p>
            </div>
            <div className="grid gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500">
                Pertanyaan Cepat
              </span>
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitQuestion(prompt)}
                  className="text-left px-3 py-2 rounded-lg border border-line-200 bg-white text-[13px] text-ink-700 hover:border-blue-300 hover:bg-blue-50/40 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
            const hasSources = msg.sources && msg.sources.length > 0;
            const isExpanded = Boolean(expandedSources[msg.id]);

            return (
              <div
                key={msg.id}
                className={cn("flex flex-col gap-1.5", isUser ? "items-end" : "items-start")}
              >
                <div
                  className={cn(
                    "max-w-[88%] rounded-xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap",
                    isUser
                      ? "bg-navy-800 text-white"
                      : "bg-white border border-line-200 text-ink-900 shadow-xs",
                  )}
                >
                  {msg.content}
                </div>
                {!isUser && hasSources && (
                  <div className="max-w-[88%]">
                    <button
                      type="button"
                      onClick={() => toggleSources(msg.id)}
                      className="text-[11.5px] font-medium text-blue-700 hover:underline bg-transparent border-0 p-0 cursor-pointer"
                    >
                      {isExpanded
                        ? "Sembunyikan referensi RAG"
                        : `Lihat ${msg.sources.length} referensi pengetahuan`}
                    </button>
                    {isExpanded && (
                      <div className="mt-1.5 space-y-1.5">
                        {msg.sources.map((src: AiSourceChunk, idx: number) => (
                          <div
                            key={`${msg.id}-${idx}`}
                            className="rounded-lg border border-line-200 bg-white px-3 py-2 text-[12px] text-ink-700"
                          >
                            <div className="font-semibold text-ink-900">
                              {src.filename} — {src.heading_hierarchy}
                            </div>
                            <div className="mt-0.5 text-ink-600 line-clamp-3">
                              {src.content}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-xl border border-line-200 bg-white px-3.5 py-2.5 text-[13px] text-ink-500">
              Sedang menganalisis konteks live &amp; basis pengetahuan…
            </div>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleFormSubmit}
        className="border-t border-line-200 bg-white p-3 flex items-end gap-2"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          placeholder="Tanya seputar fitur Monitora, alert aktif, atau SOP..."
          disabled={sending}
          className="flex-1 resize-none rounded-lg border border-line-300 bg-white px-3 py-2 text-[13.5px] text-ink-900 placeholder:text-ink-400 focus:outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={sending || input.trim().length < 2}
          className={buttonClasses({variant: "primary"}, "h-[42px] px-3.5 shrink-0")}
          aria-label="Kirim pertanyaan"
        >
          <Icon name="send" />
          <span className="max-[480px]:hidden">Kirim</span>
        </button>
      </form>
    </div>
  );
}
