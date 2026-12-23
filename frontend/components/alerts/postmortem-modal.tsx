"use client";

import {type FormEvent, useState} from "react";
import {Icon} from "@/components/icons";
import {
  DrawerScrim,
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {tactileSound} from "@/lib/tactile-audio";
import type {IncidentRecordItem, RootCauseCategory} from "@/lib/types";

export const ROOT_CAUSE_OPTIONS: Array<{value: RootCauseCategory; label: string}> = [
  {value: "", label: "Pilih kategori penyebab…"},
  {value: "power", label: "Listrik / UPS / Daya"},
  {value: "cable_port", label: "Kabel / Port Fisik"},
  {value: "isp_wan", label: "Jalur ISP / WAN"},
  {value: "config_auth", label: "Konfigurasi / Kredensial"},
  {value: "hardware_fault", label: "Kerusakan Perangkat"},
  {value: "software_load", label: "Beban Layanan / OS"},
  {value: "planned_maintenance", label: "Pemeliharaan Terjadwal"},
  {value: "false_positive", label: "False Positive / Wajar"},
];

export function rootCauseLabel(code: string): string {
  const found = ROOT_CAUSE_OPTIONS.find((item) => item.value === code && code !== "");
  return found?.label ?? (code || "Belum dikategorikan");
}

interface PostmortemModalProps {
  target: {
    incidentId: number;
    title: string;
    locationPath?: string;
    rootCauseCategory?: RootCauseCategory | string;
    resolutionNotes?: string;
  } | null;
  onClose: () => void;
  onSaved: (updated: IncidentRecordItem) => void;
}

/**
 * Modal pencatatan penyebab nyata & solusi (Post-Mortem) untuk memori insiden AI Monitora.
 */
export function PostmortemModal({target, onClose, onSaved}: PostmortemModalProps) {
  const [category, setCategory] = useState<RootCauseCategory>(
    (target?.rootCauseCategory as RootCauseCategory) ?? "",
  );
  const [notes, setNotes] = useState(target?.resolutionNotes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!target) return null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!target || saving) return;
    if (notes.trim().length < 3) {
      tactileSound.error();
      setError("Catatan penyebab dan solusi minimal 3 karakter.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api<IncidentRecordItem>(
        `/ai/incidents/${target.incidentId}/postmortem`,
        {
          method: "PATCH",
          body: JSON.stringify({
            root_cause_category: category,
            resolution_notes: notes.trim(),
          }),
        },
      );
      tactileSound.success();
      onSaved(updated);
      onClose();
    } catch (err) {
      tactileSound.error();
      setError(
        err instanceof ApiError ? err.message : "Gagal menyimpan catatan Post-Mortem.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup modal Post-Mortem" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="postmortem-title"
        className="fixed inset-0 z-[85] grid place-items-center p-3 sm:p-4 pointer-events-none"
      >
        <form
          onSubmit={handleSubmit}
          className="pointer-events-auto w-full max-w-[520px] max-h-[90dvh] flex flex-col rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden t-modal-in"
        >
          <div className="shrink-0 px-4 sm:px-5 py-4 border-b border-line flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Memori Insiden (Post-Mortem)
              </p>
              <h2 id="postmortem-title" className="m-0 mt-0.5 text-[16px] font-semibold text-ink-950 truncate">
                {target.title}
              </h2>
              {target.locationPath && (
                <p className="m-0 mt-0.5 text-[12px] text-ink-500 truncate">{target.locationPath}</p>
              )}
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
            <p className="m-0 text-[12.5px] text-ink-600 leading-relaxed">
              Catatan ini disimpan ke memori AI agar ketika gangguan serupa muncul di perangkat
              atau ruangan yang sama, Monitora langsung mengingatkan penyebab dan solusi yang
              pernah berhasil.
            </p>

            <label className={fieldClasses}>
              <span className={fieldLabelClasses}>Kategori Akar Masalah</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as RootCauseCategory)}
                className={inputClasses}
              >
                {ROOT_CAUSE_OPTIONS.map((opt) => (
                  <option key={opt.value || "empty"} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className={fieldClasses}>
              <span className={fieldLabelClasses}>Penyebab Nyata &amp; Langkah Perbaikan</span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                required
                minLength={3}
                maxLength={2000}
                placeholder="Contoh: Adaptor PoE switch di panel Lantai 2 longgar; sudah diganti unit cadangan dan link kembali normal."
                className={inputClasses}
              />
            </label>

            {error && (
              <div role="alert" className={formErrorClasses}>
                {error}
              </div>
            )}
          </div>

          <div className="shrink-0 px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-line bg-surface-subtle/60 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className={buttonClasses({size: "sm"})}
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className={buttonClasses({size: "sm", variant: "primary"})}
            >
              {saving ? "Menyimpan…" : "Simpan ke Memori"}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
