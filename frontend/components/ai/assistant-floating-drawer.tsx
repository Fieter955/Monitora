"use client";

import {usePathname} from "next/navigation";
import {useCallback, useEffect, useRef, useState} from "react";
import {AssistantChatPanel, type AssistantPendingTrigger} from "@/components/ai/assistant-chat-panel";
import {AssistantRagPanel} from "@/components/ai/assistant-rag-panel";
import {AssistantSessionList} from "@/components/ai/assistant-session-list";
import {Icon} from "@/components/icons";
import {iconButtonClasses} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {useMonitoraAssistantTrigger} from "@/lib/events";
import type {AiChatSession, AiPageContext} from "@/lib/types";

type DrawerTab = "chat" | "documents";

const SESSION_STORAGE_KEY = "monitora:assistant-session-id";

function readStoredSessionId(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredSessionId(id: number | null) {
  if (typeof window === "undefined") return;
  try {
    if (id == null) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, String(id));
    }
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function AssistantFloatingDrawer() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [tab, setTab] = useState<DrawerTab>("chat");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<AiChatSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionId, setSessionId] = useState<number | null>(() => readStoredSessionId());
  const [chatResetKey, setChatResetKey] = useState(0);
  const [customContext, setCustomContext] = useState<AiPageContext | null>(null);
  const [pendingTrigger, setPendingTrigger] = useState<AssistantPendingTrigger | null>(null);
  const [urlDeviceId, setUrlDeviceId] = useState<number | null>(null);
  const triggerSeqRef = useRef(0);

  const updateActiveSession = useCallback((nextId: number | null) => {
    setSessionId(nextId);
    writeStoredSessionId(nextId);
  }, []);

  const syncUrlDeviceId = useCallback(() => {
    if (typeof window === "undefined") return;
    const raw = new URLSearchParams(window.location.search).get("device");
    const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : null;
    setUrlDeviceId(parsed);
  }, []);

  function openDrawer() {
    syncUrlDeviceId();
    setHasOpened(true);
    setOpen(true);
  }

  useMonitoraAssistantTrigger((detail) => {
    syncUrlDeviceId();
    setHasOpened(true);
    setOpen(true);
    setTab("chat");
    setCustomContext(detail.context ?? null);
    if (detail.newSession) {
      updateActiveSession(null);
      setChatResetKey((prev) => prev + 1);
    }
    const promptText = detail.prompt?.trim();
    if (promptText) {
      triggerSeqRef.current += 1;
      setPendingTrigger({
        id: triggerSeqRef.current,
        prompt: promptText,
        context: detail.context,
      });
    }
  });

  const handleTriggerConsumed = useCallback((triggerId: number) => {
    setPendingTrigger((current) => (current?.id === triggerId ? null : current));
  }, []);

  const ambientPageContext: AiPageContext = customContext ?? {
    page: pathname || "/",
    ...(urlDeviceId != null ? {device_id: urlDeviceId} : {}),
  };

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => {
    if (!hasOpened) return;
    let cancelled = false;
    setLoadingSessions(true);
    api<AiChatSession[]>("/ai/chat/sessions")
      .then((data) => {
        if (cancelled) return;
        setSessions(data);
        setSessionId((prev) => {
          if (prev != null && !data.some((item) => item.id === prev)) {
            writeStoredSessionId(null);
            setChatResetKey((k) => k + 1);
            return null;
          }
          return prev;
        });
      })
      .catch(() => {
        // Abaikan jika gagal memuat riwayat sesi
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasOpened]);

  async function handleDeleteSession(id: number) {
    try {
      await api(`/ai/chat/sessions/${id}`, {method: "DELETE"});
      setSessions((prev) => prev.filter((item) => item.id !== id));
      if (sessionId === id) {
        updateActiveSession(null);
        setChatResetKey((prev) => prev + 1);
      }
    } catch {
      // Abaikan error hapus sesi
    }
  }

  function handleNewChat() {
    updateActiveSession(null);
    setChatResetKey((prev) => prev + 1);
    setCustomContext(null);
    setTab("chat");
  }

  const showSidebar = tab === "chat" && historyOpen;

  return (
    <>
      <button
        type="button"
        onClick={openDrawer}
        aria-label="Buka Asisten AI Monitora"
        className="fixed bottom-6 right-6 max-[640px]:bottom-[calc(1rem+env(safe-area-inset-bottom))] max-[640px]:right-4 z-[45] h-12 max-[640px]:h-11 pl-3 pr-4 max-[640px]:pl-2.5 max-[640px]:pr-3.5 rounded-full bg-navy-900 text-white shadow-[0_10px_28px_rgba(8,36,61,0.28)] border border-white/15 inline-flex items-center gap-2.5 text-[13.5px] max-[640px]:text-[13px] font-medium hover:bg-navy-800 transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-tactile)] t-press cursor-pointer print:hidden"
      >
        <span className="size-7 rounded-full bg-blue-600/90 grid place-items-center">
          <Icon name="assistant" className="w-4 h-4" />
        </span>
        <span>Asisten AI</span>
      </button>

      {hasOpened && (
        <div aria-hidden={!open} inert={!open}>
          <button
            type="button"
            aria-label="Tutup Asisten AI"
            onClick={() => setOpen(false)}
            className={cn(
              "fixed inset-0 z-[70] bg-[rgba(8,36,61,0.38)] border-0 transition-opacity duration-150 ease-out",
              open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
            )}
          />
          <aside
            aria-label="Asisten AI Monitora"
            className={cn(
              "fixed top-0 right-0 bottom-0 z-[80] h-dvh w-full bg-surface border-l border-line shadow-2xl flex flex-col transition-[transform,opacity,max-width] duration-200 ease-[var(--ease-tactile)]",
              showSidebar ? "max-w-[790px]" : "max-w-[540px]",
              open
                ? "translate-x-0 opacity-100 pointer-events-auto"
                : "translate-x-7 opacity-0 pointer-events-none",
            )}
          >
            <header className="px-4 py-3 border-b border-line bg-surface space-y-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  {tab === "chat" && (
                    <button
                      type="button"
                      onClick={() => setHistoryOpen((prev) => !prev)}
                      aria-label={historyOpen ? "Tutup riwayat percakapan" : "Buka riwayat percakapan"}
                      aria-expanded={historyOpen}
                      title={historyOpen ? "Tutup riwayat" : "Riwayat chat"}
                      className={iconButtonClasses(
                        cn(
                          "shrink-0",
                          historyOpen && "bg-blue-50 text-blue-700 border-blue-600/25",
                        ),
                      )}
                    >
                      <Icon name="sidebar" className="w-4 h-4" />
                    </button>
                  )}
                  <span className="size-8 rounded-lg bg-blue-100 text-navy-800 grid place-items-center shrink-0">
                    <Icon name="assistant" className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="m-0 text-[15px] font-semibold text-ink-950 truncate">
                      Asisten AI Monitora
                    </h2>
                    <p className="m-0 text-[11.5px] text-ink-500 truncate">
                      Baca grafik, kelola web/perangkat &amp; panduan SOP
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {tab === "chat" && (
                    <button
                      type="button"
                      onClick={handleNewChat}
                      className="h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[12px] font-medium text-ink-700 hover:bg-surface-subtle cursor-pointer t-press"
                    >
                      Sesi Baru
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Tutup panel asisten"
                    className={iconButtonClasses()}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Mode Asisten AI"
                className="inline-flex items-center p-0.5 rounded-lg bg-surface-subtle border border-line"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "chat"}
                  onClick={() => setTab("chat")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[12px] font-medium transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-tactile)] t-press cursor-pointer border-0",
                    tab === "chat"
                      ? "bg-surface text-ink-950 shadow-xs"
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
                  onClick={() => setTab("documents")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[12px] font-medium transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-tactile)] t-press cursor-pointer border-0",
                    tab === "documents"
                      ? "bg-surface text-ink-950 shadow-xs"
                      : "bg-transparent text-ink-600 hover:text-ink-900",
                  )}
                >
                  <Icon name="file" className="w-3.5 h-3.5" />
                  <span>Dokumen SOP &amp; Panduan</span>
                </button>
              </div>
            </header>

            <div className="relative flex-1 min-h-0 flex">
              {tab === "chat" ? (
                <>
                  {historyOpen && (
                    <>
                      <button
                        type="button"
                        aria-label="Tutup daftar riwayat"
                        onClick={() => setHistoryOpen(false)}
                        className="hidden max-[759px]:block absolute inset-0 z-10 bg-navy-950/30 border-0 cursor-pointer"
                      />
                      <aside
                        aria-label="Riwayat percakapan"
                        className={cn(
                          "w-[250px] shrink-0 border-r border-line bg-surface flex flex-col min-h-0",
                          "max-[759px]:absolute max-[759px]:inset-y-0 max-[759px]:left-0 max-[759px]:z-20 max-[759px]:w-[272px] max-[759px]:shadow-xl",
                        )}
                      >
                        <div className="p-3 border-b border-line space-y-2">
                          <button
                            type="button"
                            onClick={() => {
                              handleNewChat();
                              if (window.innerWidth < 760) setHistoryOpen(false);
                            }}
                            className="w-full h-9 px-3 rounded-xl bg-gradient-to-br from-navy-900 to-blue-700 text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 border-0 shadow-sm hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <Icon name="plus" className="w-3.5 h-3.5" />
                            <span>Percakapan Baru</span>
                          </button>
                          <div className="flex items-center justify-between px-1">
                            <span className="text-[11.5px] font-semibold text-ink-600">
                              Riwayat chat
                            </span>
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-md bg-surface-subtle text-ink-600">
                              {sessions.length}
                            </span>
                          </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-2.5">
                          <AssistantSessionList
                            sessions={sessions}
                            activeSessionId={sessionId}
                            loading={loadingSessions}
                            onSelectSession={(id) => {
                              if (id !== sessionId) {
                                updateActiveSession(id);
                                setChatResetKey((prev) => prev + 1);
                              }
                              if (window.innerWidth < 760) setHistoryOpen(false);
                            }}
                            onDeleteSession={(id) => void handleDeleteSession(id)}
                          />
                        </div>
                      </aside>
                    </>
                  )}

                  <div className="flex-1 min-w-0 min-h-0">
                    <AssistantChatPanel
                      key={chatResetKey}
                      compact
                      sessionId={sessionId}
                      pageContext={ambientPageContext}
                      hasCustomContext={customContext != null}
                      onClearContext={() => setCustomContext(null)}
                      pendingTrigger={pendingTrigger}
                      onTriggerConsumed={handleTriggerConsumed}
                      onSessionCreated={(newId, title) => {
                        updateActiveSession(newId);
                        const now = new Date().toISOString();
                        setSessions((prev) => {
                          if (prev.some((item) => item.id === newId)) return prev;
                          return [{id: newId, title, created_at: now, updated_at: now}, ...prev];
                        });
                      }}
                    />
                  </div>
                </>
              ) : (
                <div className="flex-1 min-w-0 min-h-0">
                  <AssistantRagPanel />
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
