"use client";

import { FormEvent, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import {
  Notice,
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import { tactileSound } from "@/lib/tactile-audio";

/** Rincian perbedaan antara data yang dicatat pengguna dan hasil deteksi SNMP. */
export interface SnmpMismatchDiff {
  model?: {
    userValue: string;
    snmpValue: string;
  };
  portCount?: {
    userValue: number | null;
    snmpValue: number;
  };
}

/** Properti untuk modal konfirmasi perbedaan data SNMP. */
export interface SnmpMismatchModalProps {
  deviceName: string;
  diff: SnmpMismatchDiff;
  onCancel: () => void;
  onConfirmUseSnmp: () => Promise<void>;
}

/**
 * Modal konfirmasi wajib ketik "ya" ketika data model atau jumlah port yang dicatat pengguna
 * berbeda dengan data aktual yang terdeteksi oleh SNMP.
 */
export function SnmpMismatchModal({
  deviceName,
  diff,
  onCancel,
  onConfirmUseSnmp,
}: SnmpMismatchModalProps) {
  const [confirmText, setConfirmText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, submitting]);

  const expectedPhrase = "ya";
  const phraseMatches = confirmText.trim().toLowerCase() === expectedPhrase;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!phraseMatches) {
      tactileSound.error();
      setError(`Ketik "${expectedPhrase}" untuk melanjutkan dengan data SNMP.`);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onConfirmUseSnmp();
      tactileSound.success();
    } catch (reason) {
      tactileSound.error();
      setError(reason instanceof Error ? reason.message : "Gagal menerapkan data SNMP.");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[140] grid place-items-center p-4 bg-[rgba(5,22,35,0.52)] t-scrim-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="snmp-mismatch-title"
    >
      <div className="w-full max-w-[560px] max-h-[90vh] flex flex-col bg-white border border-line rounded-[10px] shadow-[0_24px_60px_rgba(7,29,45,0.28)] overflow-hidden t-modal-in">
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line shrink-0">
          <div>
            <h2 id="snmp-mismatch-title" className="m-0 text-[17px] font-bold text-ink-900">
              Data SNMP Berbeda dengan Catatan Pengguna
            </h2>
            <p className="m-0 mt-1 text-[13px] text-ink-500">
              Perangkat <strong>{deviceName}</strong> menggunakan pemantauan SNMP. Data yang akurat
              adalah hasil deteksi langsung dari SNMP.
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            onClick={onCancel}
            disabled={submitting}
            aria-label="Tutup modal konfirmasi SNMP"
          >
            <Icon name="close" />
          </button>
        </header>

        <form className="flex-1 min-h-0 overflow-y-auto px-5 py-4 grid gap-4" onSubmit={handleSubmit}>
          <Notice
            tone="warning"
            title="Mencegah kesalahan data inventaris & pemetaan port"
            description="Untuk mencegah error pada pemetaan port dan inventaris, sistem akan otomatis memakai data yang terdeteksi oleh SNMP saat Anda melanjutkan."
          />

          {error && <div className={formErrorClasses}>{error}</div>}

          <div className="border border-line rounded-[8px] overflow-hidden">
            <div className="grid grid-cols-[130px_1fr_1fr] bg-[#f8fafc] border-b border-line px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">
              <span>Parameter</span>
              <span>Dicatat Pengguna</span>
              <span>Terdeteksi SNMP (Benar)</span>
            </div>

            {diff.model && (
              <div className="grid grid-cols-[130px_1fr_1fr] items-center px-3 py-2.5 text-[13px] border-b border-line last:border-b-0">
                <span className="font-semibold text-ink-700">Nama Model</span>
                <span className="text-ink-500 line-through break-words pr-2">
                  {diff.model.userValue || "—"}
                </span>
                <span className="font-semibold text-emerald-700 break-words">
                  {diff.model.snmpValue}
                </span>
              </div>
            )}

            {diff.portCount && (
              <div className="grid grid-cols-[130px_1fr_1fr] items-center px-3 py-2.5 text-[13px] border-b border-line last:border-b-0">
                <span className="font-semibold text-ink-700">Jumlah Port</span>
                <span className="text-ink-500 line-through tabular-nums">
                  {diff.portCount.userValue != null ? `${diff.portCount.userValue} port` : "—"}
                </span>
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {diff.portCount.snmpValue} port
                </span>
              </div>
            )}
          </div>

          <div className={fieldClasses}>
            <label htmlFor="snmp-mismatch-confirm-input" className={fieldLabelClasses}>
              Ketik{" "}
              <code className="px-1.5 py-0.5 rounded bg-surface-subtle text-ink-900 font-mono">
                {expectedPhrase}
              </code>{" "}
              untuk melanjutkan dengan data SNMP
            </label>
            <input
              id="snmp-mismatch-confirm-input"
              className={inputClasses}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={expectedPhrase}
              autoFocus
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              className={buttonClasses()}
              onClick={onCancel}
              disabled={submitting}
            >
              Batal
            </button>
            <button
              type="submit"
              className={buttonClasses({ variant: "primary" })}
              disabled={submitting || !phraseMatches}
            >
              {submitting ? "Menerapkan data SNMP…" : "Gunakan Data SNMP & Lanjutkan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
