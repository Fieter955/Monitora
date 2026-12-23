"use client";

import Link from "next/link";
import {FormEvent, useCallback, useEffect, useMemo, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  fieldClasses,
  fieldHintClasses,
  fieldLabelClasses,
  formErrorClasses,
  iconButtonClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tabBarClasses,
  tabItemClasses,
  tableActionsClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {Role, User} from "@/lib/types";

type RoleFilter = "all" | Role;

export default function UsersPage() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<RoleFilter>("all");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [resetTarget, setResetTarget] = useState<User | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const me = await api<User>("/auth/me");
      setCurrentUser(me);
      if (me.role === "admin") {
        const list = await api<User[]>("/users");
        setUsers(list);
      }
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Gagal memuat data pengguna.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const filtered = useMemo(() => {
    if (filter === "all") return users;
    return users.filter((u) => u.role === filter);
  }, [filter, users]);

  const adminCount = useMemo(() => users.filter((u) => u.role === "admin").length, [users]);
  const viewerCount = useMemo(() => users.filter((u) => u.role === "viewer").length, [users]);

  if (currentUser && currentUser.role !== "admin") {
    return (
      <>
        <PageHeader
          eyebrow="Kontrol Akses"
          title="Manajemen Pengguna"
          description="Halaman pengelolaan akun hanya tersedia untuk Administrator"
        />
        <Notice
          tone="warning"
          mark="!"
          title="Akses terbatas untuk Administrator"
          description="Anda dapat mengubah kata sandi akun Anda sendiri melalui ikon kunci di kanan atas."
        />
        <div className="mt-4">
          <Link className={buttonClasses({variant: "primary"})} href="/">
            Kembali ke Ringkasan
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Kontrol Akses"
        title="Pengguna"
        description="Kelola akun Administrator dan Pengamat (pimpinan/operator) beserta hak aksesnya"
        actions={
          <>
            <button type="button" className={buttonClasses()} onClick={() => void load()}>
              <Icon name="refresh" />
              Perbarui
            </button>
            <button
              type="button"
              className={buttonClasses({variant: "primary"})}
              onClick={() => setCreating(true)}
            >
              <Icon name="plus" />
              Tambah Pengguna
            </button>
          </>
        }
      />

      {message && <Notice role="status" title="Perubahan disimpan" description={message} />}
      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Terjadi kendala" description={error} />
      )}

      <div className={tabBarClasses} role="tablist" aria-label="Filter peran pengguna">
        <button
          type="button"
          role="tab"
          aria-selected={filter === "all"}
          className={tabItemClasses(filter === "all")}
          onClick={() => setFilter("all")}
        >
          Semua ({users.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "admin"}
          className={tabItemClasses(filter === "admin")}
          onClick={() => setFilter("admin")}
        >
          Administrator ({adminCount})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "viewer"}
          className={tabItemClasses(filter === "viewer")}
          onClick={() => setFilter("viewer")}
        >
          Pengamat ({viewerCount})
        </button>
      </div>

      <section className={panelClasses}>
        <div className={panelHeaderClasses}>
          <div>
            <h2 className={panelTitleClasses}>Daftar Akun Terdaftar</h2>
            <p className={panelSubtitleClasses}>
              Peran Pengamat hanya dapat melihat ringkasan, website, alert, dan laporan tanpa
              mengakses IP/inventaris internal
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-ink-600">Memuat daftar pengguna…</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Belum ada pengguna pada kategori ini"
            description='Klik "Tambah Pengguna" untuk membuat akun baru'
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th className={thClasses}>Nama</th>
                  <th className={thClasses}>Username</th>
                  <th className={thClasses}>Peran</th>
                  <th className={thClasses}>Status</th>
                  <th className={cn(thClasses, "text-right")}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const isSelf = currentUser?.id === item.id;
                  return (
                    <tr key={item.id} className={tableRowClasses}>
                      <td className={tdClasses}>
                        <strong className={tablePrimaryClasses}>
                          {item.full_name}
                          {isSelf && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-medium">
                              Anda
                            </span>
                          )}
                        </strong>
                      </td>
                      <td className={cn(tdClasses, "font-mono text-[13px] text-ink-700")}>
                        {item.username}
                      </td>
                      <td className={tdClasses}>
                        <span
                          className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded-md text-[12px] font-medium",
                            item.role === "admin"
                              ? "bg-navy-900/10 text-navy-900 border border-navy-900/15"
                              : "bg-surface-subtle text-ink-700 border border-line",
                          )}
                        >
                          {item.role === "admin" ? "Administrator" : "Pengamat"}
                        </span>
                      </td>
                      <td className={tdClasses}>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[12px] font-medium",
                            item.is_active
                              ? "bg-success-bg text-success"
                              : "bg-surface-subtle text-ink-500",
                          )}
                        >
                          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                          {item.is_active ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className={cn(tdClasses, tableActionsClasses)}>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          onClick={() => setResetTarget(item)}
                        >
                          <Icon name="key" className="w-3.5 h-3.5" />
                          Reset Sandi
                        </button>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          onClick={() => setEditing(item)}
                        >
                          <Icon name="edit" className="w-3.5 h-3.5" />
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {creating && (
        <UserFormModal
          user={null}
          isSelf={false}
          onClose={() => setCreating(false)}
          onSaved={async (msg) => {
            setCreating(false);
            setMessage(msg);
            await load();
          }}
        />
      )}

      {editing && (
        <UserFormModal
          user={editing}
          isSelf={currentUser?.id === editing.id}
          onClose={() => setEditing(null)}
          onSaved={async (msg) => {
            setEditing(null);
            setMessage(msg);
            await load();
          }}
        />
      )}

      {resetTarget && (
        <ResetPasswordModal
          user={resetTarget}
          onClose={() => setResetTarget(null)}
          onSaved={(msg) => {
            setResetTarget(null);
            setMessage(msg);
          }}
        />
      )}
    </>
  );
}

function UserFormModal({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: User | null;
  isSelf: boolean;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [username, setUsername] = useState(user?.username ?? "");
  const [fullName, setFullName] = useState(user?.full_name ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "viewer");
  const [isActive, setIsActive] = useState(user?.is_active ?? true);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (user) {
        await api<User>(`/users/${user.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            full_name: fullName.trim(),
            role,
            is_active: isActive,
          }),
        });
        await onSaved(`Akun "${user.username}" berhasil diperbarui.`);
      } else {
        await api<User>("/users", {
          method: "POST",
          body: JSON.stringify({
            username: username.trim(),
            full_name: fullName.trim(),
            password,
            role,
            is_active: isActive,
          }),
        });
        await onSaved(`Akun "${username.trim()}" berhasil dibuat.`);
      }
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Gagal menyimpan data pengguna.");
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
        className="w-full max-w-[460px] rounded-card border border-line bg-surface shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-line">
          <h2 className="m-0 text-[16px] font-semibold text-ink-900">
            {user ? `Edit Akun: ${user.username}` : "Tambah Pengguna Baru"}
          </h2>
          <button type="button" className={iconButtonClasses()} aria-label="Tutup" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          {!user && (
            <div className={fieldClasses}>
              <label htmlFor="u-username" className={fieldLabelClasses}>
                Username
              </label>
              <input
                id="u-username"
                required
                minLength={3}
                pattern="^[A-Za-z0-9._-]+$"
                className={inputClasses}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Contoh: pimpinan.btp"
              />
              <small className={fieldHintClasses}>Hanya huruf, angka, titik, garis bawah, atau strip.</small>
            </div>
          )}

          <div className={fieldClasses}>
            <label htmlFor="u-fullname" className={fieldLabelClasses}>
              Nama Lengkap
            </label>
            <input
              id="u-fullname"
              required
              minLength={2}
              className={inputClasses}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Contoh: Kepala Balai Teknik Pantai"
            />
          </div>

          {!user && (
            <div className={fieldClasses}>
              <label htmlFor="u-password" className={fieldLabelClasses}>
                Kata Sandi Awal
              </label>
              <input
                id="u-password"
                type="password"
                required
                minLength={8}
                className={inputClasses}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 8 karakter"
              />
            </div>
          )}

          <div className={fieldClasses}>
            <label htmlFor="u-role" className={fieldLabelClasses}>
              Peran Akses
            </label>
            <select
              id="u-role"
              className={inputClasses}
              value={role}
              disabled={isSelf}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              <option value="viewer">Pengamat (Hanya baca Ringkasan, Website, Alert &amp; Laporan)</option>
              <option value="admin">Administrator (Akses penuh seluruh fitur &amp; Asisten AI)</option>
            </select>
            {isSelf && (
              <small className={fieldHintClasses}>
                Anda tidak dapat menurunkan peran akun yang sedang digunakan.
              </small>
            )}
          </div>

          <label className="flex items-center gap-2.5 text-[14px] text-ink-900 cursor-pointer">
            <input
              type="checkbox"
              className="size-4 accent-blue-700"
              checked={isActive}
              disabled={isSelf}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span>Akun aktif (dapat masuk ke Monitora)</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button type="button" className={buttonClasses()} onClick={onClose}>
              Batal
            </button>
            <button type="submit" className={buttonClasses({variant: "primary"})} disabled={saving}>
              {saving ? "Menyimpan…" : user ? "Simpan Perubahan" : "Buat Akun"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ResetPasswordModal({
  user,
  onClose,
  onSaved,
}: {
  user: User;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await api<{message: string}>(`/users/${user.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({new_password: newPassword}),
      });
      onSaved(res.message);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Gagal mereset kata sandi.");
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
        className="w-full max-w-[420px] rounded-card border border-line bg-surface shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 border-b border-line">
          <h2 className="m-0 text-[16px] font-semibold text-ink-900">
            Reset Sandi: {user.username}
          </h2>
          <button type="button" className={iconButtonClasses()} aria-label="Tutup" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="p-5 grid gap-4">
          {error && (
            <div className={formErrorClasses} role="alert">
              {error}
            </div>
          )}

          <div className={fieldClasses}>
            <label htmlFor="reset-pw" className={fieldLabelClasses}>
              Kata Sandi Baru
            </label>
            <input
              id="reset-pw"
              type="password"
              required
              minLength={8}
              className={inputClasses}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimal 8 karakter"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button type="button" className={buttonClasses()} onClick={onClose}>
              Batal
            </button>
            <button type="submit" className={buttonClasses({variant: "primary"})} disabled={saving}>
              {saving ? "Menyimpan…" : "Reset Kata Sandi"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
