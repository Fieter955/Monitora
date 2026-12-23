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

/** Modal ubah kata sandi mandiri untuk semua pengguna yang sedang masuk. */
export function ChangePasswordModal({onClose}: {onClose: () => void}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (newPassword.length < 8) {
      setError("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Konfirmasi kata sandi baru tidak cocok.");
      return;
    }
    setSaving(true);
    try {
      const res = await api<{message: string}>("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setSuccess(res.message);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Gagal memperbarui kata sandi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center bg-[rgba(8,36,61,0.45)] p-4 t-scrim-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-pw-title"
        className="w-full max-w-[420px] rounded-card border border-line bg-surface shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-line">
          <div>
            <h2 id="change-pw-title" className="m-0 text-[16px] font-semibold text-ink-900">
              Ubah Kata Sandi
            </h2>
            <p className="mt-0.5 mb-0 text-[12px] text-ink-500">
              Perbarui kata sandi akun Anda secara aman
            </p>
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
          {success && (
            <Notice role="status" title="Berhasil" description={success} />
          )}

          <div className={fieldClasses}>
            <label htmlFor="cp-current" className={fieldLabelClasses}>
              Kata Sandi Saat Ini
            </label>
            <input
              id="cp-current"
              type="password"
              required
              autoComplete="current-password"
              className={inputClasses}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>

          <div className={fieldClasses}>
            <label htmlFor="cp-new" className={fieldLabelClasses}>
              Kata Sandi Baru
            </label>
            <input
              id="cp-new"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className={inputClasses}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimal 8 karakter"
            />
          </div>

          <div className={fieldClasses}>
            <label htmlFor="cp-confirm" className={fieldLabelClasses}>
              Konfirmasi Kata Sandi Baru
            </label>
            <input
              id="cp-confirm"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className={inputClasses}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button type="button" className={buttonClasses()} onClick={onClose}>
              Tutup
            </button>
            <button
              type="submit"
              className={buttonClasses({variant: "primary"})}
              disabled={saving}
            >
              {saving ? "Menyimpan…" : "Simpan Kata Sandi"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
