"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import {AssistantChatPanel} from "@/components/ai/assistant-chat-panel";
import {Icon} from "@/components/icons";
import {DrawerScrim, iconButtonClasses} from "@/components/ui";

export function AssistantFloatingDrawer() {
  const [open, setOpen] = useState(false);
  const [sessionId, setSessionId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Buka Asisten AI Monitora"
        className="fixed bottom-6 right-6 z-[45] h-12 px-4 rounded-full bg-navy-900 text-white shadow-lg border border-white/15 inline-flex items-center gap-2 text-[13.5px] font-medium hover:bg-navy-800 transition-colors print:hidden"
      >
        <Icon name="assistant" />
        <span>Asisten AI</span>
      </button>

      {open && (
        <>
          <DrawerScrim label="Tutup Asisten AI" onClick={() => setOpen(false)} />
          <aside
            aria-label="Asisten AI Monitora"
            className="fixed top-0 right-0 bottom-0 z-[70] w-full max-w-[460px] bg-white border-l border-line-200 shadow-2xl flex flex-col"
          >
            <header className="px-4 py-3 border-b border-line-200 flex items-center justify-between gap-3 bg-white">
              <div className="min-w-0">
                <h2 className="m-0 text-[15px] font-semibold text-ink-900 truncate">
                  Asisten AI Monitora
                </h2>
                <p className="m-0 text-[12px] text-ink-500 truncate">
                  Fokus fitur Monitora, alert aktif &amp; SOP
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSessionId(null)}
                  className="h-8 px-2.5 rounded-lg border border-line-200 bg-white text-[12px] font-medium text-ink-700 hover:bg-surface-50"
                >
                  Sesi Baru
                </button>
                <Link
                  href="/asisten"
                  onClick={() => setOpen(false)}
                  className="h-8 px-2.5 rounded-lg border border-line-200 bg-white text-[12px] font-medium text-blue-700 no-underline inline-flex items-center hover:bg-blue-50/50"
                >
                  Buka Penuh
                </Link>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Tutup panel asisten"
                  className={iconButtonClasses()}
                >
                  <Icon name="close" />
                </button>
              </div>
            </header>
            <div className="flex-1 min-h-0">
              <AssistantChatPanel
                key={sessionId ?? "new"}
                compact
                sessionId={sessionId}
                onSessionCreated={(newId) => setSessionId(newId)}
              />
            </div>
          </aside>
        </>
      )}
    </>
  );
}
