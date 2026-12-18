"use client";

import {useMemo} from "react";
import {Icon} from "@/components/icons";
import {iconButtonClasses} from "@/components/ui";
import {cn} from "@/lib/cn";
import type {AiChatSession} from "@/lib/types";

export function groupSessionsByDate(sessions: AiChatSession[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  const groups: {label: string; items: AiChatSession[]}[] = [
    {label: "Hari ini", items: []},
    {label: "Kemarin", items: []},
    {label: "Lebih lama", items: []},
  ];

  for (const s of sessions) {
    const ts = new Date(s.updated_at || s.created_at).getTime();
    if (Number.isNaN(ts) || ts >= startOfToday) {
      groups[0].items.push(s);
    } else if (ts >= startOfYesterday) {
      groups[1].items.push(s);
    } else {
      groups[2].items.push(s);
    }
  }

  return groups.filter((g) => g.items.length > 0);
}

interface AssistantSessionListProps {
  sessions: AiChatSession[];
  activeSessionId: number | null;
  loading?: boolean;
  onSelectSession: (id: number) => void;
  onDeleteSession: (id: number) => void;
}

/**
 * Daftar riwayat sesi percakapan Asisten AI yang dikelompokkan berdasarkan tanggal.
 */
export function AssistantSessionList({
  sessions,
  activeSessionId,
  loading = false,
  onSelectSession,
  onDeleteSession,
}: AssistantSessionListProps) {
  const groupedSessions = useMemo(() => groupSessionsByDate(sessions), [sessions]);

  if (loading) {
    return (
      <div className="space-y-2 px-1">
        <div className="h-9 rounded-xl bg-surface-subtle animate-pulse" />
        <div className="h-9 rounded-xl bg-surface-subtle animate-pulse" />
        <div className="h-9 rounded-xl bg-surface-subtle animate-pulse w-4/5" />
      </div>
    );
  }

  if (sessions.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line-strong bg-surface-subtle/40 px-3.5 py-6 text-center space-y-2">
        <div className="mx-auto size-9 rounded-full bg-blue-50 text-blue-700 grid place-items-center">
          <Icon name="assistant" className="w-4 h-4" />
        </div>
        <p className="m-0 text-[12.5px] text-ink-500 leading-relaxed">
          Belum ada percakapan sebelumnya. Mulai dengan bertanya di panel chat.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {groupedSessions.map((group) => (
        <div key={group.label} className="space-y-1">
          <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-500">
            {group.label}
          </div>
          {group.items.map((session) => {
            const isActive = activeSessionId === session.id;
            return (
              <div
                key={session.id}
                className={cn(
                  "group flex items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] transition-all border",
                  isActive
                    ? "bg-blue-50 text-navy-900 font-medium border-blue-600/25 shadow-[var(--shadow-card)]"
                    : "border-transparent text-ink-700 hover:bg-surface-subtle",
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full shrink-0 transition-colors",
                    isActive ? "bg-blue-600" : "bg-transparent group-hover:bg-line-strong",
                  )}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  onClick={() => onSelectSession(session.id)}
                  className="flex-1 text-left truncate bg-transparent border-0 p-0 text-inherit cursor-pointer"
                  title={session.title}
                >
                  {session.title}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(session.id)}
                  aria-label={`Hapus percakapan ${session.title}`}
                  className={iconButtonClasses(
                    "size-7 border-0 bg-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-[900px]:opacity-70 hover:bg-danger-bg hover:text-danger",
                  )}
                >
                  <Icon name="trash" className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
