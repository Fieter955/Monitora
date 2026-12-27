"use client";

import Link from "next/link";
import {useState} from "react";
import {rootCauseLabel} from "@/components/alerts/postmortem-modal";
import {Icon} from "@/components/icons";
import {buttonClasses, panelClasses} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import type {
  AutoTriageSnapshot,
  TelegramDispatchResponse,
  TriageIncidentCard,
} from "@/lib/types";

interface AutoTriageBannerProps {
  snapshot: AutoTriageSnapshot | null;
  compact?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onOpenPostmortem?: (card: TriageIncidentCard) => void;
}

/**
 * Panel Auto-Triage Proaktif yang merangkum akar masalah otomatis, hasil live probe,
 * memori kasus masa lalu (Past-Case Recall), stok gudang, dan pengiriman Telegram 1-klik.
 */
export function AutoTriageBanner({
  snapshot,
  compact = false,
  refreshing = false,
  onRefresh,
  onOpenPostmortem,
}: AutoTriageBannerProps) {
  const [sendingTg, setSendingTg] = useState(false);
  const [tgNotice, setTgNotice] = useState<{ok: boolean; text: string} | null>(null);

  if (!snapshot || snapshot.incidents.length === 0) return null;

  const visibleIncidents = compact ? snapshot.incidents.slice(0, 2) : snapshot.incidents.slice(0, 6);

  async function handleSendTelegram() {
    if (sendingTg) return;
    setSendingTg(true);
    setTgNotice(null);
    try {
      const res = await api<TelegramDispatchResponse>("/ai/triage/notify-telegram", {
        method: "POST",
        body: JSON.stringify({mode: "triage"}),
      });
      setTgNotice({ok: res.sent, text: res.detail});
    } catch (err) {
      setTgNotice({
        ok: false,
        text:
          err instanceof ApiError ? err.message : "Gagal mengirim ringkasan triage ke Telegram.",
      });
    } finally {
      setSendingTg(false);
    }
  }

  return (
    <section
      className={cn(
        panelClasses,
        "mb-5 overflow-hidden border-blue-600/25 bg-gradient-to-b from-blue-50/60 to-surface",
      )}
      aria-label="Ringkasan Auto-Triage Insiden"
    >
      <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-navy-900 text-white text-[11px] font-semibold">
              <Icon name="sparkles" className="w-3 h-3" />
              Analisis Akar Masalah Otomatis
            </span>
            <span className="text-[12.5px] font-medium text-ink-700 tabular-nums">
              {snapshot.raw_active_alerts} peringatan aktif →{" "}
              <strong className="text-ink-950">{snapshot.active_incident_count} akar masalah</strong>
              {snapshot.compressed_downstream_alerts > 0 && (
                <span className="text-ink-500">
                  {" "}
                  ({snapshot.compressed_downstream_alerts} dampak ikutan dikelompokkan)
                </span>
              )}
            </span>
          </div>
          {snapshot.isp_outage_active && (
            <p className="m-0 text-[12px] font-medium text-danger">
              Terindikasi gangguan internet dari penyedia (ISP) — abaikan sementara peringatan layanan berbasis internet.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!compact && onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className={buttonClasses({size: "sm"})}
            >
              <Icon name="refresh" className="w-3.5 h-3.5" />
              {refreshing ? "Memeriksa…" : "Periksa Ulang"}
            </button>
          )}
          <button
            type="button"
            disabled={sendingTg || !snapshot.telegram_configured}
            title={
              snapshot.telegram_configured
                ? "Kirim ringkasan akar masalah ini ke grup Telegram Admin"
                : "Aktifkan Token Bot & ID Grup di menu Pengaturan → Notifikasi Telegram"
            }
            onClick={() => void handleSendTelegram()}
            className={buttonClasses({size: "sm"})}
          >
            {sendingTg ? "Mengirim…" : "Kirim ke Telegram"}
          </button>
          {compact && (
            <Link className={buttonClasses({size: "sm", variant: "primary"})} href="/alert">
              Lihat Detail Gangguan
            </Link>
          )}
        </div>
      </div>

      {tgNotice && (
        <div
          role="status"
          className={cn(
            "px-5 py-2 text-[12px] border-b border-line",
            tgNotice.ok ? "bg-success-bg text-success" : "bg-danger-bg text-danger",
          )}
        >
          {tgNotice.text}
        </div>
      )}

      <div className="p-4 grid gap-3">
        {visibleIncidents.map((card) => {
          const topPast = card.similar_past_incidents[0] ?? null;
          return (
            <article
              key={card.incident_id}
              className={cn(
                "rounded-xl border bg-surface p-3.5 shadow-[var(--shadow-card)] grid gap-2.5",
                card.severity === "critical" ? "border-danger/30" : "border-warning/35",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded-full text-[10.5px] font-semibold border",
                        card.severity === "critical"
                          ? "bg-danger-bg text-danger border-danger/25"
                          : "bg-warning-bg text-warning border-warning/25",
                      )}
                    >
                      {card.severity === "critical" ? "Kritis" : "Peringatan"}
                    </span>
                    {card.downstream_count > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-surface-subtle border border-line text-ink-700">
                        {card.downstream_count} perangkat/layanan ikut terdampak
                      </span>
                    )}
                    {card.past_occurrences_30d > 1 && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 border border-amber-300/60 text-amber-800 tabular-nums">
                        Berulang {card.past_occurrences_30d}x / 30 hari
                      </span>
                    )}
                  </div>
                  <h3 className="m-0 text-[14.5px] font-semibold text-ink-950">{card.title}</h3>
                  <p className="m-0 text-[12px] text-ink-500">
                    {card.location_path || "Lokasi belum tercatat"}
                    {card.uplink_summary ? ` · Jalur induk: ${card.uplink_summary}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {onOpenPostmortem && !compact && (
                    <button
                      type="button"
                      className={buttonClasses({size: "sm"})}
                      onClick={() => onOpenPostmortem(card)}
                    >
                      Catat Penyebab &amp; Solusi
                    </button>
                  )}
                  <button
                    type="button"
                    className={buttonClasses(
                      {size: "sm"},
                      "border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                    )}
                    onClick={() =>
                      openMonitoraAssistant({
                        newSession: true,
                        context: {
                          page: "/alert",
                          device_id: card.root_device_id,
                          device_name: card.root_device_name || card.title,
                          location_name: card.location_path || undefined,
                          alert_code: card.alert_codes[0] ?? undefined,
                          alert_name: card.title,
                          alert_summary: card.triage_verdict || undefined,
                        },
                        prompt: `Investigasi lebih dalam insiden "${card.title}" (ID insiden #${card.incident_id}) di lokasi "${card.location_path || "-"}". Tinjau hasil probe otomatis, memori insiden terdahulu, dan berikan langkah perbaikan paling prioritas.`,
                      })
                    }
                  >
                    <Icon name="sparkles" className="w-3.5 h-3.5" />
                    Investigasi AI
                  </button>
                </div>
              </div>

              {card.triage_verdict && (
                <div className="rounded-lg bg-surface-subtle border border-line px-3 py-2 text-[12.5px] text-ink-800 leading-snug">
                  <strong className="text-ink-950">Diagnosa otomatis:</strong> {card.triage_verdict}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                {card.downstream_names.length > 0 && (
                  <span className="text-ink-600">
                    <strong>Dampak:</strong> {card.downstream_names.slice(0, 4).join(", ")}
                    {card.downstream_count > 4 ? ` (+${card.downstream_count - 4} lainnya)` : ""}
                  </span>
                )}
                {card.stock_hint && (
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-md border",
                      card.stock_hint.available_count > 0 && card.stock_hint.sufficient_ports
                        ? "bg-success-bg/70 border-success/25 text-success"
                        : "bg-surface-subtle border-line text-ink-600",
                    )}
                  >
                    Stok cadangan: {card.stock_hint.note}
                  </span>
                )}
              </div>

              {topPast && (
                <div className="rounded-lg bg-blue-50/75 border border-blue-600/20 px-3 py-2 text-[12px] text-navy-900 leading-snug">
                  <strong>Ingatan Kasus Serupa ({topPast.match_reason}):</strong>{" "}
                  {topPast.root_cause_category
                    ? `[${rootCauseLabel(topPast.root_cause_category)}] `
                    : ""}
                  {topPast.resolution_notes ||
                    `Pernah terjadi pada ${new Intl.DateTimeFormat("id-ID", {
                      dateStyle: "medium",
                    }).format(new Date(topPast.started_at))} (belum ada catatan solusi).`}
                </div>
              )}
            </article>
          );
        })}

        {compact && snapshot.incidents.length > visibleIncidents.length && (
          <p className="m-0 text-[12px] text-ink-500">
            +{snapshot.incidents.length - visibleIncidents.length} akar masalah lainnya dapat dilihat
            di halaman <Link href="/alert" className="text-blue-700 hover:underline">Gangguan &amp; Peringatan</Link>.
          </p>
        )}
      </div>
    </section>
  );
}
