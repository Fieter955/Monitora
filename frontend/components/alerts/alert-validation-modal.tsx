"use client";

import {useEffect, useMemo, useState} from "react";
import {Icon} from "@/components/icons";
import {StatusBadge} from "@/components/status";
import {
  DrawerScrim,
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  textareaClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {tactileSound} from "@/lib/tactile-audio";
import type {AlertItem, AlertValidationAction} from "@/lib/types";

interface AlertValidationModalProps {
  alert: AlertItem | null;
  onClose: () => void;
  onValidated: () => void;
}

interface ActionOption {
  value: AlertValidationAction;
  label: string;
  hint: string;
}

function getValidationOptions(alertCode?: string, hasDeviceId?: boolean): ActionOption[] {
  switch (alertCode) {
    case "PerangkatAsingTerdeteksi":
      return [
        ...(hasDeviceId
          ? [
              {
                value: "set_ports_required" as const,
                label: "Tetapkan port aktif sebagai koneksi resmi",
                hint: "Mengubah port cadangan yang aktif menjadi port wajib di Monitora agar tidak dianggap perangkat asing.",
              },
            ]
          : []),
        {
          value: "mark_normal",
          label: "Tandai kondisi saat ini wajar",
          hint: "Menyembunyikan alert ini dari daftar aktif tanpa mengubah konfigurasi port.",
        },
      ];
    case "PortWajibTerputus":
      return [
        ...(hasDeviceId
          ? [
              {
                value: "set_ports_spare" as const,
                label: "Ubah port terputus menjadi port cadangan",
                hint: "Port tidak lagi ditandai wajib terhubung karena perangkat memang dilepas/dipindah.",
              },
            ]
          : []),
        {
          value: "mark_normal",
          label: "Tandai kondisi saat ini wajar",
          hint: "Menyembunyikan alert ini dari daftar aktif tanpa mengubah konfigurasi port.",
        },
      ];
    case "PerangkatTidakTerhubung":
      return [
        ...(hasDeviceId
          ? [
              {
                value: "move_to_stock" as const,
                label: "Pindahkan perangkat ke Stok",
                hint: "Melepas perangkat dari peta ruangan karena sedang tidak digunakan.",
              },
            ]
          : []),
        {
          value: "mark_normal",
          label: "Tandai perangkat standalone / wajar",
          hint: "Perangkat tetap di peta tanpa kabel induk dan tidak lagi memunculkan alert ini.",
        },
      ];
    default:
      return [
        {
          value: "mark_normal",
          label: "Tandai kondisi saat ini wajar",
          hint: "Menyembunyikan alert ini dari daftar aktif karena kondisi sudah diperiksa dan memang disengaja.",
        },
      ];
  }
}

function AlertValidationDialog({
  alert,
  onClose,
  onValidated,
}: {
  alert: AlertItem;
  onClose: () => void;
  onValidated: () => void;
}) {
  const options = useMemo(
    () => getValidationOptions(alert.alert_code, alert.device_id != null),
    [alert.alert_code, alert.device_id],
  );
  const [action, setAction] = useState<AlertValidationAction>(
    () => options[0]?.value ?? "mark_normal",
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const targetTitle =
    alert.web_name || alert.device_name || alert.instance || "Target tidak diketahui";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api("/monitoring/alerts/validate", {
        method: "POST",
        body: JSON.stringify({
          alert_code: alert.alert_code || alert.name,
          instance: alert.instance,
          device_id: alert.device_id,
          summary: alert.summary,
          action,
          reason: reason.trim(),
        }),
      });
      tactileSound.success();
      onValidated();
      onClose();
    } catch (err) {
      tactileSound.error();
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan validasi alert.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup modal validasi alert" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="validate-modal-title"
        className="fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 pointer-events-none"
      >
        <form
          onSubmit={handleSubmit}
          className="pointer-events-auto w-full max-w-[540px] max-h-[90dvh] flex flex-col bg-surface border border-line rounded-card shadow-[0_20px_50px_rgba(15,23,42,0.18)] overflow-hidden t-modal-in"
        >
          <div className="shrink-0 flex items-start justify-between gap-4 px-4 py-4 sm:px-6 sm:py-5 border-b border-line">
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
                id="validate-modal-title"
                className="mt-2 mb-0 text-[18px] font-semibold text-ink-900 tracking-[-0.01em]"
              >
                Validasi Kondisi Wajar
              </h2>
              <p className="mt-1 mb-0 text-[13px] text-ink-600">
                {alert.name} · <strong className="text-ink-900">{targetTitle}</strong>
              </p>
              {alert.summary && (
                <p className="mt-1 mb-0 text-[12px] text-ink-500">{alert.summary}</p>
              )}
            </div>
            <button
              type="button"
              className={iconButtonClasses()}
              aria-label="Tutup modal validasi"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 grid gap-4">
            <div className="grid gap-2">
              <span className={fieldLabelClasses}>Pilih tindakan validasi</span>
              {options.map((opt) => (
                <label
                  key={opt.value}
                  className="flex items-start gap-3 p-3 rounded-lg border border-line bg-surface-subtle/35 cursor-pointer hover:border-line-strong"
                >
                  <input
                    type="radio"
                    name="validation-action"
                    value={opt.value}
                    checked={action === opt.value}
                    onChange={() => setAction(opt.value)}
                    className="mt-1"
                  />
                  <div className="min-w-0">
                    <span className="block text-[13px] font-medium text-ink-900">
                      {opt.label}
                    </span>
                    <span className="block mt-0.5 text-[12px] text-ink-600">{opt.hint}</span>
                  </div>
                </label>
              ))}
            </div>

            <label className={fieldClasses}>
              <span className={fieldLabelClasses}>Catatan validasi (opsional)</span>
              <textarea
                className={textareaClasses}
                rows={3}
                placeholder="Mis. Perangkat resmi milik staf baru / service memang sengaja dihentikan"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>

            {error && <p className={formErrorClasses}>{error}</p>}
          </div>

          <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-4 py-3.5 sm:px-6 sm:py-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-line bg-surface">
            <button type="button" className={buttonClasses()} onClick={onClose}>
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={saving}
            >
              {saving ? "Menyimpan…" : "Konfirmasi Wajar"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

/** Modal validasi manusia untuk menyatakan kondisi alert saat ini wajar agar tidak tampil di daftar alert. */
export function AlertValidationModal({
  alert,
  onClose,
  onValidated,
}: AlertValidationModalProps) {
  if (!alert) return null;
  const dialogKey = `${alert.alert_code || alert.name}-${alert.instance}-${alert.device_id ?? "none"}`;
  return (
    <AlertValidationDialog
      key={dialogKey}
      alert={alert}
      onClose={onClose}
      onValidated={onValidated}
    />
  );
}
