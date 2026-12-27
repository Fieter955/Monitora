"use client";

import {useCallback, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  CopyFeedbackIcon,
  buttonClasses,
  iconButtonClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import type {Device, SetupCheckStatus, SetupDoctorReport} from "@/lib/types";

const STATUS_BADGE: Record<SetupCheckStatus, {label: string; cls: string}> = {
  pass: {label: "Lulus", cls: "bg-success-bg text-success border-success/25"},
  warn: {label: "Peringatan", cls: "bg-warning-bg text-warning border-warning/25"},
  fail: {label: "Gagal", cls: "bg-danger-bg text-danger border-danger/25"},
  skip: {label: "Dilewati", cls: "bg-surface-subtle text-ink-500 border-line"},
};

interface SetupDoctorModalProps {
  device: Device | null;
  onClose: () => void;
  onCloseParentDrawer?: () => void;
}

/**
 * Modal audit 5 lapis Onboarding & SNMP/Exporter Doctor beserta snippet perintah CLI siap salin.
 */
export function SetupDoctorModal({
  device,
  onClose,
  onCloseParentDrawer,
}: SetupDoctorModalProps) {
  const [report, setReport] = useState<SetupDoctorReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const runAudit = useCallback(async () => {
    if (!device) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api<SetupDoctorReport>(`/ai/doctor/devices/${device.id}`);
      setReport(data);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Tidak dapat menjalankan diagnosa setup saat ini.",
      );
    } finally {
      setLoading(false);
    }
  }, [device]);

  useEffect(() => {
    if (!device) return;
    const timer = window.setTimeout(() => {
      void runAudit();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [device, runAudit]);

  if (!device) return null;

  async function handleCopy(idx: number, cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx((prev) => (prev === idx ? null : prev)), 1800);
    } catch {
      // Abaikan jika clipboard diblokir browser
    }
  }

  return (
    <>
      <button
        type="button"
        className="fixed inset-0 z-[84] bg-[rgba(8,36,61,0.38)] border-0 t-scrim-in"
        aria-label="Tutup Diagnosa Setup"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-doctor-title"
        className="fixed inset-0 z-[85] grid place-items-center p-3 sm:p-4 pointer-events-none"
      >
        <div className="pointer-events-auto w-full max-w-[680px] max-h-[90dvh] flex flex-col rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden t-modal-in">
          <div className="shrink-0 px-4 sm:px-5 py-4 border-b border-line flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Pemeriksaan Koneksi &amp; Pengaturan
              </p>
              <h2
                id="setup-doctor-title"
                className="m-0 mt-0.5 text-[16.5px] font-semibold text-ink-950 truncate"
              >
                {device.web_name || device.name}
              </h2>
              <p className="m-0 mt-0.5 text-[12px] text-ink-500">
                Pemeriksaan otomatis 5 tahap untuk menemukan penyebab data perangkat belum terbaca
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup"
              className={iconButtonClasses()}
            >
              <Icon name="close" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {loading ? (
              <div className="py-10 text-center text-[13.5px] text-ink-600">
                Menjalankan pemeriksaan 5 lapis secara live…
              </div>
            ) : error ? (
              <div
                role="alert"
                className="rounded-xl border border-[#e1aaa5] bg-danger-bg px-4 py-3 text-[13px] text-danger"
              >
                {error}
              </div>
            ) : report ? (
              <>
                <div
                  className={cn(
                    "rounded-xl border px-4 py-3 text-[13px] leading-snug",
                    report.overall_status === "healthy"
                      ? "bg-success-bg/70 border-success/25 text-success"
                      : report.overall_status === "broken"
                        ? "bg-danger-bg/70 border-danger/25 text-danger"
                        : "bg-warning-bg/70 border-warning/30 text-warning",
                  )}
                >
                  <strong className="block font-semibold">
                    {report.overall_status === "healthy"
                      ? "Setup Monitoring Sehat"
                      : report.overall_status === "broken"
                        ? "Ditemukan Kendala Konfigurasi / Koneksi"
                        : "Setup Berjalan Sebagian"}
                  </strong>
                  <span>{report.summary}</span>
                </div>

                <div className="space-y-2">
                  {report.checks.map((chk, idx) => {
                    const badge = STATUS_BADGE[chk.status];
                    return (
                      <div
                        key={`${chk.layer}-${idx}`}
                        className="rounded-xl border border-line bg-surface p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-ink-900">
                            {chk.title}
                          </span>
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded-full text-[10.5px] font-semibold border shrink-0",
                              badge.cls,
                            )}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="m-0 text-[12.5px] text-ink-700 leading-snug">{chk.detail}</p>
                        {chk.recommendation && (
                          <p className="m-0 text-[12px] text-blue-700 leading-snug">
                            <strong>Saran:</strong> {chk.recommendation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {report.cli_snippets.length > 0 && (
                  <details className="rounded-xl border border-line bg-surface-subtle/40 p-3">
                    <summary className="cursor-pointer text-[13px] font-semibold text-ink-900">
                      Lihat perintah teknis untuk tim IT ({report.cli_snippets.length})
                    </summary>
                    <div className="mt-3 space-y-2.5">
                      {report.cli_snippets.map((snip, idx) => (
                        <div
                          key={`${snip.platform}-${idx}`}
                          className="rounded-xl border border-line overflow-hidden"
                        >
                          <div className="px-3 py-2 bg-surface-subtle border-b border-line flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-ink-800">
                              {snip.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(idx, snip.command)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-line-strong bg-surface text-[11px] font-medium text-ink-700 hover:bg-blue-50 cursor-pointer t-press"
                            >
                              <CopyFeedbackIcon copied={copiedIdx === idx} className="w-3 h-3" />
                              <span>{copiedIdx === idx ? "Tersalin" : "Salin"}</span>
                            </button>
                          </div>
                          <pre className="m-0 p-3 bg-navy-950 text-[#e6f0f8] text-[12px] font-mono overflow-x-auto leading-relaxed">
                            <code>{snip.command}</code>
                          </pre>
                          {snip.notes && (
                            <p className="m-0 px-3 py-1.5 bg-surface-subtle/60 border-t border-line text-[11.5px] text-ink-600">
                              {snip.notes}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            ) : null}
          </div>

          <div className="shrink-0 px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-line bg-surface-subtle/60 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void runAudit()}
              disabled={loading}
              className={buttonClasses({size: "sm"})}
            >
              <Icon name="refresh" className="w-3.5 h-3.5" />
              Uji Ulang
            </button>
            <div className="flex items-center gap-2">
              {report && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCloseParentDrawer?.();
                    openMonitoraAssistant({
                      newSession: true,
                      context: {
                        page: "/perangkat",
                        device_id: device.id,
                        device_name: device.web_name || device.name,
                        location_name: device.location || undefined,
                      },
                      prompt: report.suggested_ai_prompt,
                    });
                  }}
                  className={buttonClasses({size: "sm", variant: "primary"})}
                >
                  <Icon name="sparkles" className="w-3.5 h-3.5" />
                  Bantu Perbaiki di AI
                </button>
              )}
              <button type="button" onClick={onClose} className={buttonClasses({size: "sm"})}>
                Tutup
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
