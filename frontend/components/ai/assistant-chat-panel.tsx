"use client";

import {useEffect, useRef, useState} from "react";
import {MarkdownContent} from "@/components/ai/markdown-content";
import {Icon} from "@/components/icons";
import {panelClasses} from "@/components/ui";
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
    icon: "alerts" as const,
    accent: "bg-warning-bg text-warning border-warning/20",
    title: "Ada masalah apa sekarang?",
    subtitle: "Lihat gangguan aktif dan langkah penanganannya",
    prompt: "Apa yang harus dilakukan terhadap alert aktif saat ini?",
  },
  {
    icon: "globe" as const,
    accent: "bg-success-bg text-success border-success/20",
    title: "Apakah jaringan aman?",
    subtitle: "Cek kondisi perangkat dan website saat ini",
    prompt: "Bagaimana kondisi perangkat dan website saat ini?",
  },
  {
    icon: "info" as const,
    accent: "bg-blue-50 text-blue-700 border-blue-600/20",
    title: "Cara membaca peringatan",
    subtitle: "Pahami arti peringatan dan cara menindaklanjutinya",
    prompt: "Jelaskan fitur Alert & Panduan Penyelesaian (Apa, Gimana, Kenapa)",
  },
  {
    icon: "sparkles" as const,
    accent: "bg-blue-100/70 text-navy-800 border-navy-800/15",
    title: "Apa saja fitur Monitora?",
    subtitle: "Kenali fungsi utama yang tersedia di aplikasi",
    prompt: "Jelaskan semua fitur utama yang ada di Monitora (Apa, Gimana, Kenapa)",
  },
];

const LOADING_PHRASES = [
  "Memeriksa kondisi jaringan…",
  "Membaca panduan & SOP…",
  "Menyusun jawaban untuk Anda…",
];

export interface LiveNetworkStatus {
  firingAlerts: number;
  onlineDevices: number;
  totalDevices: number;
}

interface AssistantChatPanelProps {
  sessionId: number | null;
  onSessionCreated?: (sessionId: number, title: string) => void;
  compact?: boolean;
  userName?: string;
  liveStatus?: LiveNetworkStatus | null;
}

function TypewriterMarkdown({
  content,
  animate,
  onProgress,
}: {
  content: string;
  animate: boolean;
  onProgress?: () => void;
}) {
  const [visibleChars, setVisibleChars] = useState(() => (animate ? 0 : content.length));

  useEffect(() => {
    if (!animate) {
      setVisibleChars(content.length);
      return;
    }

    const total = content.length;
    if (total === 0) return;

    // Target ~1.2–1.6 detik total durasi agar terasa hidup tapi tidak lambat
    const ticks = 48;
    const step = Math.max(4, Math.ceil(total / ticks));
    let current = 0;
    setVisibleChars(0);

    const timer = window.setInterval(() => {
      current = Math.min(total, current + step);
      setVisibleChars(current);
      onProgress?.();
      if (current >= total) {
        window.clearInterval(timer);
      }
    }, 28);

    return () => window.clearInterval(timer);
  }, [content, animate, onProgress]);

  const isTyping = animate && visibleChars < content.length;
  const shown = isTyping ? content.slice(0, visibleChars) : content;

  return (
    <div>
      <MarkdownContent content={shown} />
      {isTyping && (
        <button
          type="button"
          onClick={() => setVisibleChars(content.length)}
          className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-700 hover:text-navy-900 bg-blue-50 hover:bg-blue-100/70 border border-blue-600/20 rounded-full px-2.5 py-0.5 cursor-pointer transition-colors"
        >
          Tampilkan semua
        </button>
      )}
    </div>
  );
}

export function AssistantChatPanel({
  sessionId,
  onSessionCreated,
  compact = false,
  userName,
  liveStatus,
}: AssistantChatPanelProps) {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(sessionId != null);
  const [sending, setSending] = useState(false);
  const [loadingPhraseIdx, setLoadingPhraseIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [animatedMessageId, setAnimatedMessageId] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const tempIdRef = useRef(-1);

  useEffect(() => {
    if (sessionId == null) return;
    let cancelled = false;
    setLoadingHistory(true);
    api<AiChatSessionDetail>(`/ai/chat/sessions/${sessionId}`)
      .then((detail) => {
        if (!cancelled) {
          setMessages(detail.messages);
          setAnimatedMessageId(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Tidak dapat memuat percakapan sebelumnya. Coba lagi sebentar lagi.",
          );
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
    if (!sending) {
      setLoadingPhraseIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setLoadingPhraseIdx((prev) => (prev + 1) % LOADING_PHRASES.length);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending]);

  function scrollToBottom() {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }

  function resizeTextarea(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }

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
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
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
      setAnimatedMessageId(response.message_id);
      setMessages((prev) => [...prev, assistantMsg]);
      if (sessionId == null && onSessionCreated) {
        onSessionCreated(response.session_id, response.session_title);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Maaf, asisten sedang tidak dapat dihubungi. Coba kirim ulang sebentar lagi.",
      );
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

  function toggleSourceChip(key: string) {
    setExpandedSources((prev) => ({...prev, [key]: !prev[key]}));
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

  const firstName = userName?.trim().split(/\s+/)[0] || "";

  return (
    <div
      className={cn(
        "flex flex-col min-h-0 bg-canvas",
        compact
          ? "h-full"
          : cn(
              panelClasses,
              "h-[calc(100vh-204px)] min-h-[560px] p-0 overflow-hidden shadow-[0_2px_12px_rgba(8,36,61,0.05)]",
            ),
      )}
    >
      <div
        ref={scrollRef}
        className={cn(
          "flex-1 overflow-y-auto",
          compact ? "px-4 py-4 space-y-4" : "px-6 py-6 space-y-6 max-[640px]:px-4",
        )}
      >
        {loadingHistory ? (
          <div className="max-w-[720px] mx-auto space-y-4 py-2">
            <div className="flex justify-end">
              <div className="h-11 w-48 rounded-2xl bg-surface border border-line animate-pulse" />
            </div>
            <div className="flex items-start gap-3">
              <div className="size-8 rounded-full bg-blue-100 animate-pulse shrink-0" />
              <div className="h-28 w-4/5 rounded-2xl bg-surface border border-line animate-pulse" />
            </div>
          </div>
        ) : messages.length === 0 ? (
          compact ? (
            <div className="space-y-4 py-2">
              <div className="rounded-2xl bg-navy-950 text-white p-5 relative overflow-hidden">
                <div
                  className="pointer-events-none absolute -top-12 right-0 size-40 rounded-full bg-aqua-400/20 blur-2xl"
                  aria-hidden="true"
                />
                <div className="relative flex items-center gap-3.5">
                  <div className="relative size-11 shrink-0 grid place-items-center">
                    <span
                      className="absolute inset-0 rounded-full bg-aqua-400/40 blur-md animate-orb-glow"
                      aria-hidden="true"
                    />
                    <span className="relative size-11 rounded-full bg-gradient-to-br from-blue-600 via-blue-700 to-aqua-400 grid place-items-center text-white shadow-md ring-1 ring-white/25 animate-orb-float">
                      <Icon name="sparkles" className="w-5 h-5" />
                    </span>
                  </div>
                  <div className="min-w-0">
                    <h3 className="m-0 text-[15px] font-semibold text-white">
                      Halo! Ada yang bisa dibantu?
                    </h3>
                    <p className="mt-0.5 mb-0 text-[12.5px] text-[#b8cad8] leading-snug">
                      Tanya kondisi jaringan, gangguan aktif, atau panduan Monitora.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500 px-0.5">
                  Coba tanyakan
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {QUICK_PROMPTS.map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => void submitQuestion(item.prompt)}
                      className="group flex items-center gap-3 text-left rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)] hover:-translate-y-0.5 hover:border-blue-600/40 hover:shadow-md transition-all cursor-pointer"
                    >
                      <span
                        className={cn(
                          "size-9 rounded-lg border grid place-items-center shrink-0",
                          item.accent,
                        )}
                      >
                        <Icon name={item.icon} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-ink-900">
                          {item.title}
                        </div>
                        <div className="text-[12px] text-ink-500 truncate">{item.subtitle}</div>
                      </div>
                      <Icon
                        name="arrow-right"
                        className="w-4 h-4 text-ink-500 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all shrink-0"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-[740px] mx-auto space-y-6 py-2">
              {/* Hero Sambutan Gelap Navy */}
              <div className="relative overflow-hidden rounded-2xl bg-navy-950 text-white px-6 py-8 sm:px-10 sm:py-9 text-center shadow-[0_14px_36px_rgba(8,36,61,0.18)] border border-white/10">
                <div
                  className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[380px] h-[220px] rounded-full bg-aqua-400/20 blur-3xl"
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute -bottom-24 -right-12 w-[260px] h-[200px] rounded-full bg-blue-600/25 blur-3xl"
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute inset-0 opacity-[0.14]"
                  style={{
                    backgroundImage:
                      "radial-gradient(rgba(255,255,255,0.45) 1px, transparent 1px)",
                    backgroundSize: "20px 20px",
                  }}
                  aria-hidden="true"
                />

                <div className="relative flex flex-col items-center">
                  {/* Orb AI */}
                  <div className="relative size-[84px] grid place-items-center mb-4">
                    <span
                      className="absolute inset-0 rounded-full bg-aqua-400/45 blur-xl animate-orb-glow"
                      aria-hidden="true"
                    />
                    <span className="relative size-[76px] rounded-full bg-gradient-to-br from-blue-600 via-blue-700 to-aqua-400 grid place-items-center text-white shadow-[0_8px_28px_rgba(56,189,248,0.35)] ring-1 ring-white/30 animate-orb-float">
                      <Icon name="sparkles" className="w-8 h-8" />
                    </span>
                  </div>

                  {/* Chip Status Live */}
                  {liveStatus && (
                    <div
                      className={cn(
                        "mb-3 inline-flex items-center gap-2 px-3 py-1 rounded-full text-[12px] font-medium border backdrop-blur-xs",
                        liveStatus.firingAlerts > 0
                          ? "bg-amber-500/15 border-amber-300/30 text-amber-100"
                          : "bg-emerald-500/15 border-emerald-300/30 text-emerald-100",
                      )}
                    >
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          liveStatus.firingAlerts > 0
                            ? "bg-amber-400 animate-pulse"
                            : "bg-emerald-400",
                        )}
                        aria-hidden="true"
                      />
                      <span>
                        {liveStatus.firingAlerts > 0
                          ? `${liveStatus.firingAlerts} peringatan aktif · ${liveStatus.onlineDevices}/${liveStatus.totalDevices} perangkat aktif`
                          : `Jaringan aman · ${liveStatus.onlineDevices}/${liveStatus.totalDevices} perangkat aktif`}
                      </span>
                    </div>
                  )}

                  <h2 className="m-0 text-[clamp(21px,2.5vw,26px)] font-semibold tracking-[-0.02em] text-white">
                    {firstName
                      ? `Halo, ${firstName}! Mau dibantu apa hari ini?`
                      : "Halo! Mau dibantu apa hari ini?"}
                  </h2>
                  <p className="mt-2 mb-0 max-w-[500px] text-[14px] leading-relaxed text-[#b8cad8]">
                    Tanya soal kondisi jaringan, masalah yang sedang terjadi, atau cara memakai
                    Monitora dengan bahasa sehari-hari.
                  </p>
                </div>
              </div>

              {/* 4 Kartu Pertanyaan Cepat */}
              <div className="space-y-2.5">
                <div className="text-[12px] font-medium text-ink-500 px-0.5">
                  Pilih topik untuk mulai cepat, atau ketik pertanyaan di bawah:
                </div>
                <div className="grid grid-cols-2 max-[640px]:grid-cols-1 gap-3">
                  {QUICK_PROMPTS.map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => void submitQuestion(item.prompt)}
                      className="group flex items-center gap-3.5 text-left rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] hover:-translate-y-0.5 hover:border-blue-600/45 hover:shadow-[0_8px_20px_rgba(18,97,160,0.09)] transition-all duration-200 cursor-pointer"
                    >
                      <span
                        className={cn(
                          "size-11 rounded-xl border grid place-items-center shrink-0 transition-transform duration-200 group-hover:scale-105",
                          item.accent,
                        )}
                      >
                        <Icon name={item.icon} className="w-5 h-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold text-ink-950 group-hover:text-navy-900">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-[12.5px] text-ink-500 line-clamp-2">
                          {item.subtitle}
                        </div>
                      </div>
                      <Icon
                        name="arrow-right"
                        className="w-4 h-4 text-blue-700 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all shrink-0"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className={cn("mx-auto space-y-6", compact ? "w-full" : "max-w-[760px]")}>
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const hasSources = msg.sources && msg.sources.length > 0;

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end animate-msg-in">
                    <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-gradient-to-br from-navy-900 to-blue-700 text-white px-4 py-3 text-[14px] leading-relaxed shadow-[0_4px_12px_rgba(11,48,79,0.16)] whitespace-pre-wrap">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="group flex items-start gap-3 animate-msg-in">
                  <span
                    className="size-8 mt-0.5 rounded-full bg-gradient-to-br from-navy-900 via-blue-700 to-aqua-400 text-white grid place-items-center shrink-0 shadow-sm ring-2 ring-blue-100"
                    aria-hidden="true"
                  >
                    <Icon name="sparkles" className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0 max-w-[72ch] space-y-2.5">
                    <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4.5 py-3.5 shadow-[var(--shadow-card)]">
                      <TypewriterMarkdown
                        content={msg.content}
                        animate={msg.id === animatedMessageId}
                        onProgress={scrollToBottom}
                      />
                      <div className="mt-2.5 pt-2 border-t border-line/60 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyAnswer(msg.id, msg.content)}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer",
                            copiedId === msg.id
                              ? "bg-success-bg text-success border-success/25"
                              : "bg-transparent border-transparent text-ink-500 hover:bg-surface-subtle hover:text-ink-900 opacity-75 group-hover:opacity-100",
                          )}
                          title="Salin jawaban"
                        >
                          <Icon
                            name={copiedId === msg.id ? "check" : "copy"}
                            className="w-3.5 h-3.5"
                          />
                          <span>{copiedId === msg.id ? "Tersalin" : "Salin"}</span>
                        </button>
                      </div>
                    </div>

                    {hasSources && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11.5px] text-ink-500 mr-0.5">Sumber:</span>
                          {msg.sources.map((src: AiSourceChunk, idx: number) => {
                            const chipKey = `${msg.id}-${idx}`;
                            const isOpen = Boolean(expandedSources[chipKey]);
                            return (
                              <button
                                key={chipKey}
                                type="button"
                                onClick={() => toggleSourceChip(chipKey)}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11.5px] font-medium transition-colors cursor-pointer",
                                  isOpen
                                    ? "bg-blue-50 border-blue-600/35 text-navy-900"
                                    : "bg-surface border-line text-ink-700 hover:border-blue-600/40 hover:bg-blue-50/50",
                                )}
                              >
                                <Icon name="file" className="w-3 h-3 text-blue-700" />
                                <span className="max-w-[200px] truncate">{src.filename}</span>
                              </button>
                            );
                          })}
                        </div>

                        {msg.sources.map((src: AiSourceChunk, idx: number) => {
                          const chipKey = `${msg.id}-${idx}`;
                          if (!expandedSources[chipKey]) return null;
                          return (
                            <div
                              key={`${chipKey}-detail`}
                              className="rounded-xl border border-blue-600/20 bg-surface px-3.5 py-2.5 text-[12.5px] shadow-[var(--shadow-card)] animate-msg-in"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-ink-900 truncate">
                                  {src.filename}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleSourceChip(chipKey)}
                                  className="text-[11px] text-ink-500 hover:text-ink-900 bg-transparent border-0 p-0 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              </div>
                              {src.heading_hierarchy && (
                                <div className="mt-0.5 text-[11.5px] font-medium text-blue-700">
                                  {src.heading_hierarchy}
                                </div>
                              )}
                              <div className="mt-1 text-ink-600 leading-relaxed line-clamp-4">
                                {src.content}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex items-start gap-3 animate-msg-in">
                <span
                  className="size-8 mt-0.5 rounded-full bg-gradient-to-br from-navy-900 via-blue-700 to-aqua-400 text-white grid place-items-center shrink-0 shadow-sm ring-2 ring-blue-100"
                  aria-hidden="true"
                >
                  <Icon name="sparkles" className="w-4 h-4 animate-pulse" />
                </span>
                <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)] inline-flex items-center gap-2.5 text-[13.5px]">
                  <span className="inline-flex gap-1" aria-hidden="true">
                    <span className="size-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.2s]" />
                    <span className="size-1.5 rounded-full bg-blue-600 animate-bounce [animation-delay:-0.1s]" />
                    <span className="size-1.5 rounded-full bg-aqua-400 animate-bounce" />
                  </span>
                  <span className="font-medium animate-shimmer-text">
                    {LOADING_PHRASES[loadingPhraseIdx]}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className={cn(
            "mx-auto mb-2 rounded-xl border border-[#e1aaa5] bg-danger-bg px-3.5 py-2.5 text-[13px] text-danger",
            compact ? "mx-4" : "w-[calc(100%-3rem)] max-w-[760px]",
          )}
        >
          {error}
        </div>
      )}

      {/* Kotak Input Melayang */}
      <form
        onSubmit={handleFormSubmit}
        className={cn(
          "bg-gradient-to-t from-canvas via-canvas/95 to-transparent pt-2",
          compact ? "px-3.5 pb-3" : "px-6 pb-4 max-[640px]:px-4",
        )}
      >
        <div className={cn("mx-auto", compact ? "w-full" : "max-w-[760px]")}>
          <div className="flex items-end gap-2 rounded-2xl border border-line-strong bg-surface p-2 pl-3.5 shadow-[0_6px_24px_rgba(8,36,61,0.08)] focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                resizeTextarea(e.target);
              }}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder="Ketik pertanyaan Anda di sini…"
              disabled={sending}
              className="flex-1 resize-none border-0 bg-transparent py-2 text-[14px] text-ink-900 placeholder:text-ink-500 focus:outline-none max-h-[132px]"
            />
            <button
              type="submit"
              disabled={sending || input.trim().length < 2}
              className="size-10 rounded-xl bg-gradient-to-br from-navy-900 to-blue-700 text-white grid place-items-center shrink-0 shadow-sm hover:brightness-110 active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer border-0"
              aria-label="Kirim pertanyaan"
              title="Kirim pertanyaan"
            >
              <Icon name="send" className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-1.5 px-2 flex items-center justify-between text-[11px] text-ink-500 max-[480px]:hidden">
            <span>Enter untuk kirim · Shift+Enter baris baru</span>
            <span>Jawaban berdasarkan kondisi jaringan &amp; dokumen panduan</span>
          </div>
        </div>
      </form>
    </div>
  );
}
