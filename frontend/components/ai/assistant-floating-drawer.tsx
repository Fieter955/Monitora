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
        className="fixed bottom-6 right-6 z-[45] h-12 pl-3 pr-4 rounded-full bg-navy-900 text-white shadow-[0_10px_28px_rgba(8,36,61,0.28)] border border-white/15 inline-flex items-center gap-2.5 text-[13.5px] font-medium hover:bg-navy-800 active:scale-[0.98] transition-all cursor-pointer print:hidden"
      >
        <span className="size-7 rounded-full bg-blue-600/90 grid place-items-center">
          <Icon name="assistant" className="w-4 h-4" />
        </span>
        <span>Asisten AI</span>
      </button>

      {open && (
        <>
          <DrawerScrim label="Tutup Asisten AI" onClick={() => setOpen(false)} />
          <aside
            aria-label="Asisten AI Monitora"
            className="fixed top-0 right-0 bottom-0 z-[70] w-full max-w-[490px] bg-surface border-l border-line shadow-2xl flex flex-col"
          >
            <header className="px-4 py-3.5 border-b border-line flex items-center justify-between gap-3 bg-surface">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="size-8 rounded-lg bg-blue-100 text-navy-800 grid place-items-center shrink-0">
                  <Icon name="assistant" className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="m-0 text-[15px] font-semibold text-ink-950 truncate">
                    Asisten AI Monitora
                  </h2>
                  <p className="m-0 text-[12px] text-ink-500 truncate">
                    Fitur Monitora, alert aktif &amp; dokumen SOP
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSessionId(null)}
                  className="h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[12px] font-medium text-ink-700 hover:bg-surface-subtle cursor-pointer"
                >
                  Sesi Baru
                </button>
                <Link
                  href="/asisten"
                  onClick={() => setOpen(false)}
                  className="h-8 px-2.5 rounded-lg border border-line-strong bg-surface text-[12px] font-medium text-blue-700 no-underline inline-flex items-center hover:bg-blue-50"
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
