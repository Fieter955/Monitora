"use client";

import {useEffect, useMemo, useState} from "react";
import {Icon} from "@/components/icons";
import {StatusBadge} from "@/components/status";
import {CopyFeedbackIcon, DrawerScrim, Notice, buttonClasses, iconButtonClasses} from "@/components/ui";
import {buildWhatsAppIssueText, getLaypersonAlertGuide} from "@/lib/layperson-ui";
import type {AlertItem, AlertProblemType} from "@/lib/types";

interface AlertGuideModalProps {
  alert: AlertItem | null;
  playbooks: AlertProblemType[];
  isAdmin: boolean;
  onClose: () => void;
  onManagePlaybooks: () => void;
}

/** Popup baca-saja berisi daftar kemungkinan penyebab dan opsi penanganan untuk sebuah alert. */
export function AlertGuideModal({
  alert,
  playbooks,
  isAdmin,
  onClose,
  onManagePlaybooks,
}: AlertGuideModalProps) {
  const [copied, setCopied] = useState(false);

  const matchedPlaybook = useMemo(() => {
    if (!alert) return null;
    const code = (alert.alert_code || "").trim().toLowerCase();
    if (code) {
      const byCode = playbooks.find((item) => item.alert_code.toLowerCase() === code);
      if (byCode) return byCode;
    }
    const name = alert.name.trim().toLowerCase();
    return playbooks.find((item) => item.title.toLowerCase() === name) ?? null;
  }, [alert, playbooks]);

  const activeOptions = useMemo(
    () => (matchedPlaybook?.options ?? []).filter((opt) => opt.is_active),
    [matchedPlaybook],
  );

  const laypersonGuide = useMemo(
    () => (alert ? getLaypersonAlertGuide(alert.alert_code, alert.name) : null),
    [alert],
  );

  useEffect(() => {
    if (!alert) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [alert, onClose]);

  if (!alert) return null;

  const targetTitle =
    alert.web_name || alert.device_name || alert.instance || "Target tidak diketahui";

  async function handleCopyForIt() {
    if (!alert) return;
    const text = buildWhatsAppIssueText({
      serviceName: targetTitle,
      issueTitle: alert.name,
      severity: alert.severity,
      detail: alert.summary,
      activeSince: alert.active_since,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup panduan penyelesaian" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-modal-title"
        className="fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 pointer-events-none"
      >
        <div className="pointer-events-auto w-full max-w-[600px] max-h-[90dvh] flex flex-col bg-surface border border-line rounded-card shadow-[0_20px_50px_rgba(15,23,42,0.18)] overflow-hidden t-modal-in">
          <div className="shrink-0 flex items-start justify-between gap-4 px-4 py-4 sm:px-6 sm:py-5 border-b border-line">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusBadge status={alert.severity} />
                {isAdmin && alert.alert_code && (
                  <code className="px-2 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11px] text-ink-600">
                    {alert.alert_code}
                  </code>
                )}
              </div>
              <h2
                id="guide-modal-title"
                className="mt-2 mb-0 text-[18px] font-semibold text-ink-900 tracking-[-0.01em]"
              >
                Panduan: {alert.name}
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-ink-600">
                Layanan / Perangkat: <strong className="text-ink-900">{targetTitle}</strong>
                {isAdmin && alert.instance && alert.instance !== targetTitle
                  ? ` (${alert.instance})`
                  : ""}
              </p>
              {alert.summary && (
                <p className="mt-1 mb-0 text-[12px] text-ink-500">{alert.summary}</p>
              )}
            </div>
            <button
              type="button"
              className={iconButtonClasses()}
              aria-label="Tutup popup panduan"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 grid gap-4">
            {laypersonGuide && (
              <section className="rounded-xl border border-[#c4dff2] bg-[#f2f8fd] p-4 grid gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="m-0 text-[13px] font-semibold text-navy-900">
                    Penjelasan Singkat
                  </p>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"}, "bg-surface")}
                    onClick={() => void handleCopyForIt()}
                  >
                    <CopyFeedbackIcon copied={copied} className="w-3.5 h-3.5" />
                    <span>{copied ? "Tersalin" : "Salin Info ke WA Tim IT"}</span>
                  </button>
                </div>
                <p className="m-0 text-[13px] leading-relaxed text-ink-900">
                  <strong>Apa artinya:</strong> {laypersonGuide.meaning}
                </p>
                <p className="m-0 text-[13px] leading-relaxed text-ink-800">
                  <strong>Dampak ke layanan:</strong> {laypersonGuide.impact}
                </p>
                <div className="grid gap-1">
                  <span className="text-[12.5px] font-semibold text-ink-900">
                    Langkah awal yang disarankan:
                  </span>
                  <ul className="m-0 pl-5 grid gap-1 text-[12.5px] leading-relaxed text-ink-800">
                    {laypersonGuide.laypersonSteps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {isAdmin && matchedPlaybook?.description && (
              <p className="m-0 text-[13px] leading-relaxed text-ink-700">
                {matchedPlaybook.description}
              </p>
            )}

            {isAdmin && activeOptions.length > 0 ? (
              <div className="grid gap-2.5">
                <p className="m-0 text-[13px] font-semibold text-ink-900">
                  Langkah Teknis Penanganan Tim IT ({activeOptions.length})
                </p>
                <ol className="m-0 pl-0 list-none grid gap-2">
                  {activeOptions.map((option, idx) => (
                    <li
                      key={option.id}
                      className="flex items-start gap-3 p-3 rounded-lg border border-line bg-surface-subtle/35"
                    >
                      <span className="mt-0.5 size-5 rounded-full bg-surface border border-line-strong text-[11px] font-semibold text-ink-700 inline-grid place-items-center shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium text-ink-900">
                          {option.title}
                        </span>
                        {option.steps && (
                          <span className="block mt-1 text-[12px] leading-relaxed text-ink-600">
                            {option.steps}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ) : isAdmin ? (
              <Notice
                tone="info"
                compact
                title="Belum ada panduan teknis khusus untuk alert ini"
                description="Anda dapat menambahkan daftar opsi penyelesaian melalui tab Panduan & Opsi Penyelesaian."
              />
            ) : null}
          </div>

          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-6 sm:py-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-line bg-surface">
            <div>
              {isAdmin && (
                <button
                  type="button"
                  className={buttonClasses({size: "sm"})}
                  onClick={() => {
                    onClose();
                    onManagePlaybooks();
                  }}
                >
                  <Icon name="edit" />
                  Ubah di Panduan
                </button>
              )}
            </div>
            <button type="button" className={buttonClasses({variant: "primary"})} onClick={onClose}>
              Tutup
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
