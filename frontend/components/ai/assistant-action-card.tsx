"use client";

import {useState} from "react";
import {Icon} from "@/components/icons";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import {dispatchMonitoraDataMutated} from "@/lib/events";
import type {AiActionDecisionResponse, AiPendingAction} from "@/lib/types";

const ACTION_BADGE_MAP = {
  create: {label: "Tambah", cls: "bg-blue-50 text-blue-700 border-blue-600/25"},
  update: {label: "Ubah", cls: "bg-warning-bg text-warning border-warning/25"},
  delete: {label: "Hapus", cls: "bg-danger-bg text-danger border-danger/25"},
} as const;

const STATUS_BADGE_MAP = {
  pending: {label: "Menunggu Konfirmasi", cls: "bg-warning-bg text-warning border-warning/25"},
  approved: {label: "Disetujui & Disimpan", cls: "bg-success-bg text-success border-success/25"},
  cancelled: {label: "Dibatalkan", cls: "bg-surface-subtle text-ink-600 border-line"},
  failed: {label: "Gagal Diterapkan", cls: "bg-danger-bg text-danger border-danger/25"},
  expired: {label: "Kedaluwarsa", cls: "bg-surface-subtle text-ink-500 border-line"},
} as const;

/**
 * Kartu konfirmasi Human-in-the-Loop (Setujui / Batalkan) untuk perubahan CRUD dari Asisten AI.
 */
export function AssistantActionCard({
  action,
  onUpdated,
}: {
  action: AiPendingAction;
  onUpdated: (updated: AiPendingAction) => void;
}) {
  const [submitting, setSubmitting] = useState<"confirm" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const kindMeta = ACTION_BADGE_MAP[action.action_kind];
  const statusMeta = STATUS_BADGE_MAP[action.status];
  const isPending = action.status === "pending";
  const isDelete = action.action_kind === "delete";
  const hasBefore = action.summary_items.some((item) => item.before != null && item.before !== "");

  async function decide(mode: "confirm" | "cancel") {
    if (submitting) return;
    setSubmitting(mode);
    setError(null);
    try {
      const response = await api<AiActionDecisionResponse>(`/ai/actions/${action.id}/${mode}`, {
        method: "POST",
      });
      onUpdated(response.action);
      if (response.mutated) {
        dispatchMonitoraDataMutated({
          entity: response.entity,
          operation: response.operation,
          deviceId: response.device_id,
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Tidak dapat memproses keputusan aksi saat ini. Coba ulangi.",
      );
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div
      className={cn(
        "rounded-xl border bg-surface p-3.5 shadow-[var(--shadow-card)] space-y-2.5",
        isPending && isDelete ? "border-danger/35" : isPending ? "border-blue-600/30" : "border-line",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "px-2 py-0.5 rounded-full text-[10.5px] font-semibold border",
                kindMeta.cls,
              )}
            >
              {kindMeta.label}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-surface-subtle text-ink-600 border border-line">
              {action.target_category === "web"
                ? "Website / VM"
                : action.target_category === "playbook"
                  ? "Panduan Alert"
                  : action.target_category === "incident"
                    ? "Post-Mortem Insiden"
                    : action.target_category === "system_settings"
                      ? "Pengaturan Sistem"
                      : "Perangkat"}
            </span>
          </div>
          <div className="text-[13px] font-semibold text-ink-950 leading-snug">{action.title}</div>
        </div>
        <span
          className={cn(
            "shrink-0 px-2 py-0.5 rounded-full text-[10.5px] font-medium border",
            statusMeta.cls,
          )}
        >
          {statusMeta.label}
        </span>
      </div>

      {action.summary_items.length > 0 && (
        <div className="rounded-lg border border-line overflow-x-auto">
          <table className="w-full border-collapse text-[11.5px]">
            <thead className="bg-surface-subtle border-b border-line">
              <tr>
                <th className="px-2.5 py-1.5 text-left font-medium text-ink-500">Field</th>
                {hasBefore && (
                  <th className="px-2.5 py-1.5 text-left font-medium text-ink-500">Sebelum</th>
                )}
                <th className="px-2.5 py-1.5 text-left font-medium text-ink-500">
                  {hasBefore ? "Sesudah" : "Nilai"}
                </th>
              </tr>
            </thead>
            <tbody>
              {action.summary_items.map((item, idx) => (
                <tr key={`${item.field}-${idx}`} className="border-b border-line last:border-b-0">
                  <td className="px-2.5 py-1.5 font-medium text-ink-700 whitespace-nowrap">
                    {item.label}
                  </td>
                  {hasBefore && (
                    <td className="px-2.5 py-1.5 text-ink-500 break-words">
                      {item.before ?? "—"}
                    </td>
                  )}
                  <td
                    className={cn(
                      "px-2.5 py-1.5 font-medium break-words",
                      item.after === "DIHAPUS" ? "text-danger" : "text-ink-900",
                    )}
                  >
                    {item.after ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {action.impact_warnings.length > 0 && (
        <div className="rounded-lg border border-warning/30 bg-warning-bg px-3 py-2 text-[11.5px] text-warning space-y-1">
          {action.impact_warnings.map((warn, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <Icon name="alerts" className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{warn}</span>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[#e1aaa5] bg-danger-bg px-2.5 py-1.5 text-[11.5px] text-danger"
        >
          {error}
        </div>
      )}

      {action.result_detail && !isPending && (
        <div
          className={cn(
            "text-[11.5px] leading-snug",
            action.status === "approved"
              ? "text-success"
              : action.status === "failed"
                ? "text-danger"
                : "text-ink-600",
          )}
        >
          {action.result_detail}
        </div>
      )}

      {isPending && (
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void decide("cancel")}
            className="h-8 px-3 rounded-lg border border-line-strong bg-surface text-[12px] font-medium text-ink-700 hover:bg-surface-subtle disabled:opacity-50 cursor-pointer t-press"
          >
            {submitting === "cancel" ? "Membatalkan…" : "Batalkan"}
          </button>
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void decide("confirm")}
            className={cn(
              "h-8 px-3 rounded-lg border-0 text-white text-[12px] font-medium disabled:opacity-50 cursor-pointer transition-[filter,opacity,background-color] duration-150 t-press inline-flex items-center gap-1.5",
              isDelete
                ? "bg-danger hover:brightness-110"
                : "bg-gradient-to-br from-navy-900 to-blue-700 hover:brightness-110",
            )}
          >
            <Icon name="check" className="w-3.5 h-3.5" />
            <span>
              {submitting === "confirm"
                ? "Memproses…"
                : isDelete
                  ? "Setujui & Hapus"
                  : "Setujui & Simpan"}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
