"use client";

import {useEffect, useMemo, useState} from "react";
import {Icon} from "@/components/icons";
import {StatusBadge} from "@/components/status";
import {
  DrawerScrim,
  Notice,
  buttonClasses,
  fieldClasses,
  fieldHintClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  textareaClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  AlertItem,
  AlertProblemType,
  AlertResolutionCreateInput,
  AlertResolutionRecord,
} from "@/lib/types";

interface ResolveAlertModalProps {
  alert: AlertItem | null;
  playbooks: AlertProblemType[];
  onClose: () => void;
  onResolved: (record: AlertResolutionRecord) => void;
}

/** Popup penyelesaian cepat untuk memilih opsi tindakan yang telah dilakukan Admin. */
export function ResolveAlertModal({
  alert,
  playbooks,
  onClose,
  onResolved,
}: ResolveAlertModalProps) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    setSelectedIds([]);
    setNotes("");
    setError(null);
  }, [alert?.fingerprint, alert?.name, alert?.instance]);

  useEffect(() => {
    if (!alert) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [alert, onClose]);

  if (!alert) return null;

  const targetTitle = alert.web_name || alert.device_name || alert.instance || "Target tidak diketahui";

  function toggleOption(optionId: number) {
    setSelectedIds((prev) =>
      prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId],
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!alert) return;
    if (selectedIds.length === 0 && !notes.trim()) {
      setError("Pilih minimal satu opsi penyelesaian atau tuliskan catatan tindakan.");
      return;
    }

    setSubmitting(true);
    setError(null);
    const payload: AlertResolutionCreateInput = {
      alert_fingerprint: alert.fingerprint || "",
      alert_code: alert.alert_code || matchedPlaybook?.alert_code || "",
      alert_name: alert.name,
      severity: alert.severity,
      instance: alert.instance,
      target_label: targetTitle,
      device_id: alert.device_id ?? null,
      problem_type_id: matchedPlaybook?.id ?? null,
      selected_option_ids: selectedIds,
      notes: notes.trim(),
    };

    try {
      const created = await api<AlertResolutionRecord>("/alerts/resolutions", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onResolved(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan penyelesaian alert.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup popup penyelesaian alert" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="resolve-modal-title"
        className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none"
      >
        <form
          onSubmit={handleSubmit}
          className="pointer-events-auto w-full max-w-[640px] max-h-[88vh] flex flex-col bg-surface border border-line rounded-card shadow-[0_20px_50px_rgba(15,23,42,0.18)] overflow-hidden"
        >
          <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-5 border-b border-line">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusBadge status={alert.severity} />
                {alert.alert_code && (
                  <code className="px-2 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11px] text-ink-600">
                    {alert.alert_code}
                  </code>
                )}
              </div>
              <h2
                id="resolve-modal-title"
                className="mt-2 mb-0 text-[18px] font-semibold text-ink-900 tracking-[-0.01em]"
              >
                Selesaikan: {alert.name}
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-ink-600">
                Target: <strong className="text-ink-900">{targetTitle}</strong>
                {alert.instance && alert.instance !== targetTitle ? ` (${alert.instance})` : ""}
              </p>
              {alert.summary && (
                <p className="mt-1 mb-0 text-[12px] text-ink-500">{alert.summary}</p>
              )}
            </div>
            <button
              type="button"
              className={iconButtonClasses()}
              aria-label="Tutup popup"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 grid gap-4">
            {error && <div className={formErrorClasses}>{error}</div>}

            {alert.latest_resolution && (
              <Notice
                tone="info"
                compact
                title={`Sudah ditindaklanjuti oleh ${alert.latest_resolution.resolved_by_name}`}
                description={
                  alert.latest_resolution.selected_titles.length > 0
                    ? `Tindakan sebelumnya: ${alert.latest_resolution.selected_titles.join("; ")}`
                    : alert.latest_resolution.notes
                }
              />
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className={fieldLabelClasses}>
                  Pilih opsi penyelesaian yang telah dilakukan
                </span>
                {activeOptions.length > 0 && (
                  <span className="text-[12px] text-ink-500">
                    {selectedIds.length} dipilih
                  </span>
                )}
              </div>

              {activeOptions.length > 0 ? (
                <div className="grid gap-2">
                  {activeOptions.map((option) => {
                    const checked = selectedIds.includes(option.id);
                    return (
                      <label
                        key={option.id}
                        className={cn(
                          "flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors duration-150",
                          checked
                            ? "border-blue-700 bg-[#f2f8fd]"
                            : "border-line bg-surface hover:border-line-strong hover:bg-surface-subtle/60",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOption(option.id)}
                          className="mt-0.5 size-4 accent-blue-700 cursor-pointer shrink-0"
                        />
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
                      </label>
                    );
                  })}
                </div>
              ) : (
                <Notice
                  tone="warning"
                  compact
                  title="Belum ada opsi penyelesaian preset untuk alert ini"
                  description="Tuliskan tindakan penanganan pada kolom catatan di bawah. Anda dapat menambahkan opsi tetap di tab Panduan & Opsi Penyelesaian."
                />
              )}
            </div>

            <div className={fieldClasses}>
              <label htmlFor="resolve-notes" className={fieldLabelClasses}>
                Catatan Tambahan {activeOptions.length > 0 ? "(Opsional)" : "(Wajib diisi)"}
              </label>
              <textarea
                id="resolve-notes"
                rows={3}
                className={textareaClasses}
                placeholder="Contoh: Kabel patch cord di port Gi0/3 sudah diganti, koneksi kembali normal."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <p className={fieldHintClasses}>
                Alert akan ditandai &ldquo;Ditindaklanjuti&rdquo; dan dicatat ke tab Riwayat
                Penyelesaian sampai Prometheus memulihkan status target.
              </p>
            </div>
          </div>

          <div className="shrink-0 flex items-center justify-end gap-2 px-6 py-4 border-t border-line bg-surface">
            <button type="button" className={buttonClasses()} onClick={onClose}>
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={submitting}
            >
              {submitting ? "Menyimpan…" : "Simpan Penyelesaian"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
