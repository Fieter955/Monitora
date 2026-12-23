"use client";

import {FormEvent, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  Notice,
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {formatRemainingMaintenance} from "@/lib/telemetry-ui";
import type {Device} from "@/lib/types";

const DURATION_OPTIONS = [
  {minutes: 30, label: "30 Menit"},
  {minutes: 60, label: "1 Jam"},
  {minutes: 240, label: "4 Jam"},
  {minutes: 1440, label: "24 Jam"},
];

/** Modal pengaturan jendela pemeliharaan berbatas waktu agar alert & Telegram ditahan sementara. */
export function MaintenanceModal({
  device,
  onClose,
  onUpdated,
}: {
  device: {id: number; name: string; maintenance_until?: string | null; maintenance_reason?: string};
  onClose: () => void;
  onUpdated: (updated: Device, message: string) => Promise<void> | void;
}) {
  const [duration, setDuration] = useState(60);
  const [reason, setReason] = useState(device.maintenance_reason ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const remaining = formatRemainingMaintenance(device.maintenance_until);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function applyMaintenance(durationMinutes: number | null) {
    setSaving(true);
    setError("");
    try {
      const updated = await api<Device>(`/devices/${device.id}/maintenance`, {
        method: "POST",
        body: JSON.stringify({
          duration_minutes: durationMinutes,
          reason: durationMinutes ? reason.trim() : "",
        }),
      });
      const msg = durationMinutes
        ? `Mode pemeliharaan diaktifkan untuk "${device.name}" selama ${
            durationMinutes < 60
              ? `${durationMinutes} menit`
              : `${Math.round(durationMinutes / 60)} jam`
          }. Alert & notifikasi Telegram akan otomatis aktif kembali saat waktu berakhir.`
        : `Mode pemeliharaan untuk "${device.name}" telah diakhiri. Pemantauan kembali normal.`;
      await onUpdated(updated, msg);
    } catch (reasonErr) {
      setError(
        reasonErr instanceof ApiError
          ? reasonErr.message
          : "Gagal memperbarui mode pemeliharaan.",
      );
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void applyMaintenance(duration);
  }

  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center bg-[rgba(8,36,61,0.45)] p-4 t-scrim-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="maint-modal-title"
        className="w-full max-w-[460px] rounded-card border border-line bg-surface shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 id="maint-modal-title" className="m-0 text-[16px] font-semibold text-ink-900">
              Mode Pemeliharaan
            </h2>
            <p className="mt-0.5 mb-0 text-[12px] text-ink-500 truncate">{device.name}</p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            aria-label="Tutup"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          {remaining && (
            <Notice
              role="status"
              title={`Pemeliharaan sedang aktif (${remaining})`}
              description={
                device.maintenance_reason ||
                "Alert dan notifikasi Telegram untuk target ini sedang ditahan sementara."
              }
            />
          )}

          <p className="m-0 text-[13px] text-ink-600 leading-5">
            Selama jendela pemeliharaan aktif, alert dan notifikasi Telegram untuk perangkat/layanan
            ini ditahan sementara, lalu otomatis aktif kembali begitu waktu berakhir.
          </p>

          <div className={fieldClasses}>
            <span className={fieldLabelClasses}>Pilih Durasi</span>
            <div className="grid grid-cols-4 gap-2">
              {DURATION_OPTIONS.map((opt) => (
                <button
                  key={opt.minutes}
                  type="button"
                  onClick={() => setDuration(opt.minutes)}
                  className={cn(
                    "px-2 py-2 rounded-lg border text-[13px] font-medium cursor-pointer transition-colors",
                    duration === opt.minutes
                      ? "bg-blue-50 border-blue-600 text-blue-800"
                      : "bg-surface border-line-strong text-ink-700 hover:bg-surface-subtle",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className={fieldClasses}>
            <label htmlFor="maint-reason" className={fieldLabelClasses}>
              Alasan / Catatan (opsional)
            </label>
            <input
              id="maint-reason"
              type="text"
              maxLength={255}
              className={inputClasses}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Reboot OS / Update Nginx / Ganti kabel"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
            {remaining ? (
              <button
                type="button"
                className={buttonClasses({variant: "danger"})}
                disabled={saving}
                onClick={() => void applyMaintenance(0)}
              >
                Akhiri Sekarang
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button type="button" className={buttonClasses()} onClick={onClose}>
                Batal
              </button>
              <button
                type="submit"
                className={buttonClasses({variant: "primary"})}
                disabled={saving}
              >
                {saving ? "Menyimpan…" : remaining ? "Perpanjang / Ubah" : "Aktifkan"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
