"use client";

import {FormEvent, useEffect, useMemo, useState} from "react";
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
import {cn} from "@/lib/cn";
import {tactileSound} from "@/lib/tactile-audio";
import type {Device, DownstreamPortAssignment} from "@/lib/types";

export type ImpactModalMode = "delete" | "edit" | "stock";

export interface DeviceImpactModalProps {
  mode: ImpactModalMode;
  device: Device;
  childrenDevices: Device[];
  nextName?: string;
  nextPortCount?: number | null;
  onCancel: () => void;
  onConfirm: (assignments?: DownstreamPortAssignment[]) => Promise<void>;
}

/**
 * Modal konfirmasi ketik teks untuk perubahan/penghapusan perangkat perantara
 * yang memengaruhi perangkat lain yang terhubung ke port-nya.
 */
export function DeviceImpactModal({
  mode,
  device,
  childrenDevices,
  nextName,
  nextPortCount,
  onCancel,
  onConfirm,
}: DeviceImpactModalProps) {
  const effectivePortCount = nextPortCount !== undefined ? nextPortCount : device.port_count;
  const hasPortShortage = useMemo(() => {
    if (mode !== "edit" || effectivePortCount == null) return false;
    if (childrenDevices.length > effectivePortCount) return true;
    return childrenDevices.some(
      (c) => c.uplink_port_number != null && c.uplink_port_number > effectivePortCount,
    );
  }, [childrenDevices, effectivePortCount, mode]);

  const [assignments, setAssignments] = useState<Record<number, {action: "connect" | "unplug"; port: number | null}>>(() => {
    const init: Record<number, {action: "connect" | "unplug"; port: number | null}> = {};
    let autoIdx = 1;
    for (const child of childrenDevices) {
      if (mode === "edit" && effectivePortCount != null) {
        const currentPort = child.uplink_port_number;
        if (currentPort != null && currentPort <= effectivePortCount) {
          init[child.id] = {action: "connect", port: currentPort};
        } else if (autoIdx <= effectivePortCount) {
          init[child.id] = {action: "connect", port: null};
          autoIdx += 1;
        } else {
          init[child.id] = {action: "unplug", port: null};
        }
      } else {
        init[child.id] = {action: "connect", port: child.uplink_port_number ?? null};
      }
    }
    return init;
  });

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

  const expectedPhrase = useMemo(() => {
    if (mode === "delete") return "ya hapus perangkat ini";
    if (mode === "stock" || hasPortShortage) return "ya lanjutkan";
    return "ya edit perangkat ini";
  }, [hasPortShortage, mode]);

  const phraseMatches = confirmText.trim().toLowerCase() === expectedPhrase;

  const connectedCount = useMemo(
    () => Object.values(assignments).filter((a) => a.action === "connect").length,
    [assignments],
  );
  const unpluggedCount = childrenDevices.length - connectedCount;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!phraseMatches) {
      setError(`Ketik "${expectedPhrase}" untuk melanjutkan.`);
      return;
    }

    if (mode === "edit") {
      if (effectivePortCount != null && connectedCount > effectivePortCount) {
        setError(
          `Jumlah perangkat terhubung (${connectedCount}) melebihi kapasitas port (${effectivePortCount}). Cabut sebagian perangkat terlebih dahulu.`,
        );
        return;
      }
      const usedPorts = new Set<number>();
      for (const child of childrenDevices) {
        const item = assignments[child.id];
        if (!item || item.action === "unplug") continue;
        if (effectivePortCount != null) {
          if (!item.port || item.port < 1 || item.port > effectivePortCount) {
            setError(`Pilih nomor port 1–${effectivePortCount} untuk ${child.name}.`);
            return;
          }
          if (usedPorts.has(item.port)) {
            setError(`Port ${item.port} dipilih oleh lebih dari satu perangkat.`);
            return;
          }
          usedPorts.add(item.port);
        }
      }
    }

    setSubmitting(true);
    setError("");
    try {
      const payload: DownstreamPortAssignment[] | undefined =
        mode === "edit"
          ? childrenDevices.map((child) => ({
              child_device_id: child.id,
              action: assignments[child.id]?.action ?? "connect",
              port_number:
                assignments[child.id]?.action === "connect"
                  ? (assignments[child.id]?.port ?? null)
                  : null,
            }))
          : undefined;
      await onConfirm(payload);
      tactileSound.success();
    } catch (reason) {
      tactileSound.error();
      setError(reason instanceof Error ? reason.message : "Gagal memproses perubahan perangkat.");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[140] grid place-items-center p-4 bg-[rgba(5,22,35,0.52)] t-scrim-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="impact-modal-title"
    >
      <div className="w-full max-w-[600px] max-h-[90vh] flex flex-col bg-white border border-line rounded-[10px] shadow-[0_24px_60px_rgba(7,29,45,0.28)] overflow-hidden t-modal-in">
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-line shrink-0">
          <div>
            <h2 id="impact-modal-title" className="m-0 text-[17px] font-bold text-ink-900">
              {mode === "delete"
                ? `Hapus Perangkat Perantara: ${device.name}`
                : mode === "stock"
                  ? `Pindahkan ${device.name} ke Stok`
                  : hasPortShortage
                    ? `Masalah Kapasitas Port: ${device.name}`
                    : `Konfirmasi Dampak Edit: ${device.name}`}
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] text-ink-600">
              Terdapat <strong>{childrenDevices.length} perangkat</strong> yang saat ini mencolok
              kabel ke <strong>{device.name}</strong>.
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            onClick={onCancel}
            disabled={submitting}
            aria-label="Tutup"
          >
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-4 overflow-y-auto">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          {mode === "delete" || mode === "stock" ? (
            <Notice
              tone="danger"
              mark="!"
              title="Semua perangkat terhubung akan menjadi nganggur (tidak terhubung)"
              description={`Jika ${device.name} ${mode === "delete" ? "dihapus" : "dicopot ke stok"}, seluruh ${childrenDevices.length} perangkat di bawah ini akan kehilangan koneksi dan memicu alert "Perangkat tidak terhubung ke sumber jaringan" di /alert, /peta, dan /perangkat.`}
            />
          ) : hasPortShortage ? (
            <Notice
              tone="danger"
              mark="!"
              title={`Jumlah port baru (${effectivePortCount}) tidak cukup untuk ${childrenDevices.length} perangkat`}
              description="Pilih perangkat mana yang tetap dicolok (beserta nomor port barunya) dan perangkat mana yang dicabut (tidak usah dicolok). Perangkat yang dicabut akan memicu alert nganggur."
            />
          ) : (
            <Notice
              tone="warning"
              mark="!"
              title="Perubahan berdampak ke seluruh perangkat terhubung"
              description={
                nextName && nextName !== device.name
                  ? `Nama perangkat induk pada seluruh ${childrenDevices.length} perangkat terhubung akan otomatis berubah menjadi "${nextName}". Pemindahan nomor port juga tercatat otomatis pada perangkat terkait.`
                  : `Setiap perubahan port kabel pada perangkat ini akan tercatat langsung ke perangkat yang terhubung. Perangkat yang dicabut akan memicu alert nganggur.`
              }
            />
          )}

          <div className="border border-line rounded-lg overflow-hidden">
            <div className="px-3.5 py-2 bg-surface-subtle border-b border-line flex items-center justify-between text-[12px] font-semibold text-ink-700">
              <span>Daftar perangkat yang terhubung</span>
              {mode === "edit" && (
                <span className="tabular-nums">
                  {connectedCount} dicolok · {unpluggedCount} dicabut
                </span>
              )}
            </div>
            <div className="divide-y divide-line max-h-[240px] overflow-y-auto">
              {childrenDevices.map((child) => {
                const state = assignments[child.id] ?? {
                  action: "connect",
                  port: child.uplink_port_number,
                };
                return (
                  <div
                    key={child.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-ink-900 truncate">{child.name}</div>
                      <div className="text-[11.5px] text-ink-500">
                        Saat ini: {child.uplink_port_number ? `Port ${child.uplink_port_number}` : "Terhubung"}
                      </div>
                    </div>

                    {mode === "edit" ? (
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Status koneksi ${child.name}`}
                          className={cn(inputClasses, "w-auto py-1 px-2 text-[12px]")}
                          value={state.action}
                          onChange={(e) => {
                            const nextAction = e.target.value as "connect" | "unplug";
                            setAssignments((prev) => ({
                              ...prev,
                              [child.id]: {
                                action: nextAction,
                                port: nextAction === "connect" ? state.port : null,
                              },
                            }));
                          }}
                        >
                          <option value="connect">Tetap Dicolok</option>
                          <option value="unplug">Cabut (Nganggur)</option>
                        </select>

                        {state.action === "connect" && effectivePortCount != null && (
                          <select
                            aria-label={`Nomor port untuk ${child.name}`}
                            className={cn(inputClasses, "w-auto py-1 px-2 text-[12px] tabular-nums")}
                            value={state.port ?? ""}
                            onChange={(e) => {
                              const nextPort = e.target.value ? Number(e.target.value) : null;
                              setAssignments((prev) => ({
                                ...prev,
                                [child.id]: {action: "connect", port: nextPort},
                              }));
                            }}
                          >
                            <option value="">Pilih Port…</option>
                            {Array.from({length: effectivePortCount}, (_, i) => i + 1).map((p) => (
                              <option key={p} value={p}>
                                Port {p}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 text-[11px] font-semibold">
                        Akan menjadi nganggur
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className={fieldClasses}>
            <label htmlFor="impact-confirm-input" className={fieldLabelClasses}>
              Ketik <code className="px-1.5 py-0.5 rounded bg-surface-subtle text-ink-900 font-mono">{expectedPhrase}</code> untuk konfirmasi
            </label>
            <input
              id="impact-confirm-input"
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
              className={buttonClasses({
                variant: mode === "delete" ? "danger" : "primary",
              })}
              disabled={submitting || !phraseMatches}
            >
              {submitting
                ? "Memproses…"
                : mode === "delete"
                  ? "Ya, hapus perangkat ini"
                  : mode === "stock"
                    ? "Pindahkan ke Stok"
                    : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
