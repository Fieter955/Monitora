"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {AssistantActionCard} from "@/components/ai/assistant-action-card";
import {AssistantMiniChartCard} from "@/components/ai/assistant-mini-chart-card";
import {AssistantToolSteps} from "@/components/ai/assistant-tool-steps";
import {MarkdownContent} from "@/components/ai/markdown-content";
import {Icon} from "@/components/icons";
import {CopyFeedbackIcon, panelClasses} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  AiChatAskResponse,
  AiChatMessage,
  AiChatSessionDetail,
  AiPageContext,
  AiPendingAction,
  AiSourceChunk,
} from "@/lib/types";

const PAGE_LABELS: Record<string, string> = {
  "/": "Ringkasan",
  "/website": "Website & VM",
  "/telemetri": "Telemetri Jaringan",
  "/peta": "Denah Lokasi",
  "/perangkat": "Perangkat",
  "/alert": "Alert",
  "/laporan": "Laporan",
  "/pengguna": "Pengguna",
  "/pengaturan": "Pengaturan Sistem",
  "/asisten": "Asisten AI",
};

const QUICK_PROMPTS = [
  {
    icon: "alerts" as const,
    accent: "bg-warning-bg text-warning border-warning/20",
    title: "Cari penyebab utama gangguan",
    subtitle: "Pisahkan sumber masalah vs perangkat yang ikut terdampak",
    prompt:
      "Analisis seluruh gangguan aktif saat ini. Kelompokkan mana yang merupakan sumber masalah utama dan mana perangkat atau layanan yang hanya ikut terdampak, lengkap dengan lokasi ruangan dan urutan langkah perbaikannya.",
  },
  {
    icon: "topology" as const,
    accent: "bg-blue-100/70 text-navy-800 border-navy-800/15",
    title: "Cek perangkat yang belum terbaca",
    subtitle: "Periksa perangkat berstatus belum diketahui / kosong",
    prompt:
      "Cek daftar perangkat atau VM yang sedang bermasalah atau belum terbaca datanya saat ini, lalu jalankan pemeriksaan pengaturan untuk menemukan penyebab dan langkah perbaikannya.",
  },
  {
    icon: "telemetry" as const,
    accent: "bg-blue-50 text-blue-700 border-blue-600/20",
    title: "Riwayat gangguan 30 hari terakhir",
    subtitle: "Perangkat sering gangguan, waktu pulih, & solusi",
    prompt:
      "Telusuri riwayat gangguan 30 hari terakhir, sebutkan perangkat atau layanan yang paling sering bermasalah, rata-rata waktu pulihnya, dan catatan solusi yang pernah berhasil.",
  },
  {
    icon: "reports" as const,
    accent: "bg-success-bg text-success border-success/20",
    title: "Buat laporan piket harian",
    subtitle: "Ringkasan 24 jam siap salin ke WA / Telegram",
    prompt:
      "Buatkan Laporan Piket Harian (24 jam terakhir) yang ringkas dan siap disalin ke WhatsApp/Telegram termasuk status ISP, akar masalah, performa website, dan stok cadangan.",
  },
];

const SETTINGS_QUICK_PROMPTS = [
  {
    icon: "info" as const,
    accent: "bg-blue-50 text-blue-700 border-blue-600/20",
    title: "Jelaskan halaman pengaturan ini",
    subtitle: "Ringkasan 3 tab dengan bahasa sederhana",
    prompt:
      "Saya sedang membuka halaman Pengaturan (/pengaturan) dan bingung dengan istilah teknisnya. Tolong jelaskan fungsi tiap tab dengan bahasa sederhana serta beri saran pengaturan apa saja yang sebaiknya saya pakai.",
  },
  {
    icon: "archive" as const,
    accent: "bg-success-bg text-success border-success/20",
    title: "Rekomendasi paket penyimpanan",
    subtitle: "Sesuaikan masa simpan riwayat dengan sisa disk",
    prompt:
      "Bantu saya memilih paket penyimpanan yang pas. Cek kondisi disk dan pengaturan sekarang, lalu tanyakan dulu kebutuhan dan rencana server saya sebelum memberi saran.",
  },
  {
    icon: "topology" as const,
    accent: "bg-blue-100/70 text-navy-800 border-navy-800/15",
    title: "Saran port pantauan IP Hub",
    subtitle: "Pilih port MikroTik yang perlu dicentang",
    prompt:
      "Cek daftar port MikroTik saya saat ini dan bantu saya memilih port mana saja yang sebaiknya dipantau IP-nya sesuai kebutuhan.",
  },
  {
    icon: "check" as const,
    accent: "bg-warning-bg text-warning border-warning/20",
    title: "Cek status mesin penyimpanan",
    subtitle: "Pastikan aturan masa simpan sudah aktif di sistem",
    prompt:
      "Jalankan pemeriksaan pengaturan penyimpanan yang sedang aktif di sistem saat ini, lalu jelaskan hasilnya dengan bahasa sederhana beserta langkah cek mandiri bila diperlukan.",
  },
];

function getPageLabel(rawPage?: string): string {
  const cleaned = (rawPage || "").trim();
  if (!cleaned) return "";
  const basePath = cleaned.split("?")[0].replace(/\/+$/, "") || "/";
  return PAGE_LABELS[basePath] ?? cleaned;
}

const LOADING_PHRASES = [
  "Melacak akar masalah & topologi jaringan…",
  "Menjalankan diagnosa live & membaca grafik…",
  "Menyusun analisis dan tindakan untuk Anda…",
];

export interface LiveNetworkStatus {
  firingAlerts: number;
  onlineDevices: number;
  totalDevices: number;
}

export interface AssistantPendingTrigger {
  id: number;
  prompt: string;
  context?: AiPageContext;
}

interface AssistantChatPanelProps {
  sessionId: number | null;
  onSessionCreated?: (sessionId: number, title: string) => void;
  compact?: boolean;
  userName?: string;
  liveStatus?: LiveNetworkStatus | null;
  pageContext?: AiPageContext | null;
  hasCustomContext?: boolean;
  onClearContext?: () => void;
  pendingTrigger?: AssistantPendingTrigger | null;
  onTriggerConsumed?: (triggerId: number) => void;
}

function serializePageContext(ctx?: AiPageContext | null): AiPageContext | undefined {
  if (!ctx) return undefined;
  const cleaned: AiPageContext = {page: (ctx.page || "").trim()};
  if (ctx.device_id != null && ctx.device_id > 0) cleaned.device_id = ctx.device_id;
  if (ctx.device_name?.trim()) cleaned.device_name = ctx.device_name.trim();
  if (ctx.alert_code?.trim()) cleaned.alert_code = ctx.alert_code.trim();
  if (ctx.alert_name?.trim()) cleaned.alert_name = ctx.alert_name.trim();
  if (ctx.alert_summary?.trim()) cleaned.alert_summary = ctx.alert_summary.trim();
  if (ctx.location_name?.trim()) cleaned.location_name = ctx.location_name.trim();
  if (
    !cleaned.page &&
    !cleaned.device_id &&
    !cleaned.device_name &&
    !cleaned.alert_code &&
    !cleaned.alert_name &&
    !cleaned.alert_summary &&
    !cleaned.location_name
  ) {
    return undefined;
  }
  return cleaned;
}

function TypewriterMarkdown({
  content,
  animate,
  onProgress,
  onComplete,
}: {
  content: string;
  animate: boolean;
  onProgress?: () => void;
  onComplete?: () => void;
}) {
  const [visibleChars, setVisibleChars] = useState(() => (animate ? 0 : content.length));
  const [completed, setCompleted] = useState(() => !animate);
  const onProgressRef = useRef(onProgress);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (!animate || completed) return;

    const total = content.length;
    if (total === 0) {
      const doneTimer = window.setTimeout(() => {
        setCompleted(true);
        onCompleteRef.current?.();
      }, 0);
      return () => window.clearTimeout(doneTimer);
    }

    // Target ~1.2–1.6 detik total durasi agar terasa hidup tapi tidak lambat
    const ticks = 48;
    const step = Math.max(4, Math.ceil(total / ticks));
    let current = 0;

    const timer = window.setInterval(() => {
      current = Math.min(total, current + step);
      setVisibleChars(current);
      onProgressRef.current?.();
      if (current >= total) {
        window.clearInterval(timer);
        setCompleted(true);
        onCompleteRef.current?.();
      }
    }, 28);

    return () => window.clearInterval(timer);
  }, [content, animate, completed]);

  const isTyping = animate && !completed && visibleChars < content.length;
  const shown = isTyping ? content.slice(0, visibleChars) : content;

  return (
    <div>
      <MarkdownContent content={shown} />
      {isTyping && (
        <button
          type="button"
          onClick={() => {
            setVisibleChars(content.length);
            setCompleted(true);
            onCompleteRef.current?.();
          }}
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
  pageContext,
  hasCustomContext = false,
  onClearContext,
  pendingTrigger,
  onTriggerConsumed,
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
  const consumedTriggerIdsRef = useRef<Set<number>>(new Set());
  const sendingRef = useRef(false);
  const completedAnimationIdsRef = useRef<Set<number>>(new Set());
  const justCreatedSessionIdRef = useRef<number | null>(null);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    if (sessionId == null) return;
    if (justCreatedSessionIdRef.current === sessionId) {
      justCreatedSessionIdRef.current = null;
      return;
    }
    let cancelled = false;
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
    if (!sending) return;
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

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleAnimationComplete = useCallback((messageId: number) => {
    completedAnimationIdsRef.current.add(messageId);
    setAnimatedMessageId((prev) => (prev === messageId ? null : prev));
  }, []);

  function resizeTextarea(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }

  const submitQuestion = useCallback(
    async (rawQuestion: string, overrideContext?: AiPageContext | null) => {
      const question = rawQuestion.trim();
      if (!question || sendingRef.current) return;

      setAnimatedMessageId((prev) => {
        if (prev != null) completedAnimationIdsRef.current.add(prev);
        return null;
      });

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
      setLoadingPhraseIdx(0);
      sendingRef.current = true;
      setSending(true);

      const serializedContext = serializePageContext(overrideContext ?? pageContext);

      try {
        const response = await api<AiChatAskResponse>("/ai/chat/ask", {
          method: "POST",
          body: JSON.stringify({
            question,
            session_id: sessionId,
            ...(serializedContext ? {page_context: serializedContext} : {}),
          }),
        });
        const assistantMsg: AiChatMessage = {
          id: response.message_id,
          role: "assistant",
          content: response.answer,
          sources: response.sources,
          tool_steps: response.tool_steps ?? [],
          charts: response.charts ?? [],
          pending_actions: response.pending_actions ?? [],
          created_at: new Date().toISOString(),
        };
        if (!completedAnimationIdsRef.current.has(response.message_id)) {
          setAnimatedMessageId(response.message_id);
        }
        setMessages((prev) => [...prev, assistantMsg]);
        if (sessionId == null && onSessionCreated) {
          justCreatedSessionIdRef.current = response.session_id;
          onSessionCreated(response.session_id, response.session_title);
        }
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : "Maaf, asisten sedang tidak dapat dihubungi. Coba kirim ulang sebentar lagi.",
        );
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [onSessionCreated, pageContext, sessionId],
  );

  useEffect(() => {
    if (!pendingTrigger || loadingHistory) return;
    if (consumedTriggerIdsRef.current.has(pendingTrigger.id)) return;
    consumedTriggerIdsRef.current.add(pendingTrigger.id);
    const timer = window.setTimeout(() => {
      onTriggerConsumed?.(pendingTrigger.id);
      void submitQuestion(pendingTrigger.prompt, pendingTrigger.context);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadingHistory, onTriggerConsumed, pendingTrigger, submitQuestion]);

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

  function handleActionUpdated(messageId: number, updated: AiPendingAction) {
    setMessages((prev) =>
      prev.map((item) => {
        if (item.id !== messageId || !item.pending_actions) return item;
        return {
          ...item,
          pending_actions: item.pending_actions.map((act) =>
            act.id === updated.id ? updated : act,
          ),
        };
      }),
    );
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
  const activeQuickPrompts = pageContext?.page?.startsWith("/pengaturan")
    ? SETTINGS_QUICK_PROMPTS
    : QUICK_PROMPTS;

  const contextParts: string[] = [];
  if (pageContext?.page) contextParts.push(getPageLabel(pageContext.page));
  if (pageContext?.device_name) contextParts.push(pageContext.device_name);
  else if (pageContext?.device_id) contextParts.push(`ID #${pageContext.device_id}`);
  if (pageContext?.alert_code) contextParts.push(pageContext.alert_code);
  else if (pageContext?.alert_name) contextParts.push(pageContext.alert_name);
  const showContextChip = contextParts.length > 0;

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
                      className="absolute inset-0 rounded-full bg-aqua-400/30 blur-md opacity-70"
                      aria-hidden="true"
                    />
                    <span className="relative size-11 rounded-full bg-gradient-to-br from-blue-600 via-blue-700 to-aqua-400 grid place-items-center text-white shadow-md ring-1 ring-white/25">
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
                  {activeQuickPrompts.map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => void submitQuestion(item.prompt)}
                      className="group flex items-center gap-3 text-left rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)] hover:-translate-y-0.5 hover:border-blue-600/40 hover:shadow-md transition-[transform,border-color,box-shadow,background-color] duration-150 ease-[var(--ease-tactile)] t-press cursor-pointer"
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
                        className="w-4 h-4 text-ink-500 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform] duration-150 ease-[var(--ease-tactile)] shrink-0"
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
                      className="absolute inset-0 rounded-full bg-aqua-400/35 blur-xl opacity-70"
                      aria-hidden="true"
                    />
                    <span className="relative size-[76px] rounded-full bg-gradient-to-br from-blue-600 via-blue-700 to-aqua-400 grid place-items-center text-white shadow-[0_8px_28px_rgba(56,189,248,0.28)] ring-1 ring-white/30">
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
                  {activeQuickPrompts.map((item) => (
                    <button
                      key={item.prompt}
                      type="button"
                      onClick={() => void submitQuestion(item.prompt)}
                      className="group flex items-center gap-3.5 text-left rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] hover:-translate-y-0.5 hover:border-blue-600/45 hover:shadow-[0_8px_20px_rgba(18,97,160,0.09)] transition-[transform,border-color,box-shadow,background-color] duration-150 ease-[var(--ease-tactile)] t-press cursor-pointer"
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
                        className="w-4 h-4 text-blue-700 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform] duration-150 ease-[var(--ease-tactile)] shrink-0"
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
                    {msg.tool_steps && msg.tool_steps.length > 0 && (
                      <AssistantToolSteps steps={msg.tool_steps} />
                    )}

                    <div className="rounded-2xl rounded-tl-sm border border-line bg-surface px-4.5 py-3.5 shadow-[var(--shadow-card)]">
                      <TypewriterMarkdown
                        content={msg.content}
                        animate={msg.id === animatedMessageId}
                        onProgress={scrollToBottom}
                        onComplete={() => handleAnimationComplete(msg.id)}
                      />
                      <div className="mt-2.5 pt-2 border-t border-line/60 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyAnswer(msg.id, msg.content)}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-[color,background-color,border-color,opacity] duration-150 cursor-pointer t-press",
                            copiedId === msg.id
                              ? "bg-success-bg text-success border-success/25"
                              : "bg-transparent border-transparent text-ink-500 hover:bg-surface-subtle hover:text-ink-900 opacity-75 group-hover:opacity-100",
                          )}
                          title="Salin jawaban"
                        >
                          <CopyFeedbackIcon copied={copiedId === msg.id} className="w-3.5 h-3.5" />
                          <span>{copiedId === msg.id ? "Tersalin" : "Salin"}</span>
                        </button>
                      </div>
                    </div>

                    {msg.charts && msg.charts.length > 0 && (
                      <div className="space-y-2.5">
                        {msg.charts.map((chart) => (
                          <AssistantMiniChartCard
                            key={chart.id}
                            chart={chart}
                            syncKey={`ai-chart-${msg.id}`}
                          />
                        ))}
                      </div>
                    )}

                    {msg.pending_actions && msg.pending_actions.length > 0 && (
                      <div className="space-y-2.5">
                        {msg.pending_actions.map((action) => (
                          <AssistantActionCard
                            key={action.id}
                            action={action}
                            onUpdated={(updated) => handleActionUpdated(msg.id, updated)}
                          />
                        ))}
                      </div>
                    )}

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
                    <span className="size-1.5 rounded-full bg-blue-600 animate-pulse [animation-delay:0ms]" />
                    <span className="size-1.5 rounded-full bg-blue-600 animate-pulse [animation-delay:150ms]" />
                    <span className="size-1.5 rounded-full bg-aqua-400 animate-pulse [animation-delay:300ms]" />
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
          compact
            ? "px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            : "px-6 pb-[max(1rem,env(safe-area-inset-bottom))] max-[640px]:px-4 max-[640px]:pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        )}
      >
        <div className={cn("mx-auto", compact ? "w-full" : "max-w-[760px]")}>
          {showContextChip && (
            <div className="mb-1.5 px-1 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-600/20 text-[11px] font-medium text-blue-700 max-w-full truncate">
                <Icon name="sparkles" className="w-3 h-3 shrink-0" />
                <span className="truncate">Konteks: {contextParts.join(" · ")}</span>
              </span>
              {hasCustomContext && onClearContext && (
                <button
                  type="button"
                  onClick={onClearContext}
                  className="text-[11px] text-ink-500 hover:text-ink-900 bg-transparent border-0 p-0 cursor-pointer shrink-0"
                >
                  Hapus konteks
                </button>
              )}
            </div>
          )}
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
              className="flex-1 resize-none border-0 bg-transparent py-2 text-[14px] max-[640px]:text-[16px] text-ink-900 placeholder:text-ink-500 focus:outline-none max-h-[132px]"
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
