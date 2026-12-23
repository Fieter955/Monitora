"use client";

import {useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  DrawerScrim,
  buttonClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerFooterClasses,
  drawerFooterGroupClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  fieldClasses,
  fieldFullClasses,
  fieldHintClasses,
  fieldLabelClasses,
  formErrorClasses,
  formGridClasses,
  iconButtonClasses,
  inputClasses,
  textareaClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {tactileSound} from "@/lib/tactile-audio";
import type {
  AlertProblemCategory,
  AlertProblemType,
  AlertProblemTypeInput,
  AlertResolutionOptionInput,
} from "@/lib/types";

interface PlaybookEditorDrawerProps {
  open: boolean;
  editing: AlertProblemType | null;
  onClose: () => void;
  onSaved: () => void;
}

const CATEGORY_OPTIONS: Array<{value: AlertProblemCategory; label: string}> = [
  {value: "network", label: "Jaringan & Koneksi"},
  {value: "server", label: "Server & Resource"},
  {value: "cctv", label: "CCTV & Lainnya"},
  {value: "other", label: "Lainnya"},
];

function emptyOption(sortOrder: number): AlertResolutionOptionInput {
  return {
    id: null,
    title: "",
    steps: "",
    sort_order: sortOrder,
    is_active: true,
  };
}

/** Drawer editor khusus Admin untuk menambah atau mengubah masalah alert beserta daftar opsi penyelesaiannya. */
export function PlaybookEditorDrawer({
  open,
  editing,
  onClose,
  onSaved,
}: PlaybookEditorDrawerProps) {
  const [alertCode, setAlertCode] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<AlertProblemCategory>("network");
  const [severity, setSeverity] = useState<"critical" | "warning">("warning");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [sortOrder, setSortOrder] = useState(0);
  const [options, setOptions] = useState<AlertResolutionOptionInput[]>([emptyOption(10)]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setAlertCode(editing.alert_code);
      setTitle(editing.title);
      setCategory(editing.category);
      setSeverity(editing.default_severity);
      setDescription(editing.description);
      setIsActive(editing.is_active);
      setSortOrder(editing.sort_order);
      setOptions(
        editing.options.length > 0
          ? editing.options.map((opt, idx) => ({
              id: opt.id,
              title: opt.title,
              steps: opt.steps,
              sort_order: opt.sort_order || (idx + 1) * 10,
              is_active: opt.is_active,
            }))
          : [emptyOption(10)],
      );
    } else {
      setAlertCode("");
      setTitle("");
      setCategory("network");
      setSeverity("warning");
      setDescription("");
      setIsActive(true);
      setSortOrder(200);
      setOptions([emptyOption(10)]);
    }
    setError(null);
  }, [open, editing]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  function updateOption(index: number, patch: Partial<AlertResolutionOptionInput>) {
    setOptions((prev) => prev.map((opt, idx) => (idx === index ? {...opt, ...patch} : opt)));
  }

  function addOption() {
    setOptions((prev) => [...prev, emptyOption((prev.length + 1) * 10)]);
  }

  function removeOption(index: number) {
    setOptions((prev) => prev.filter((_, idx) => idx !== index));
  }

  function moveOption(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= options.length) return;
    setOptions((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next.map((opt, idx) => ({...opt, sort_order: (idx + 1) * 10}));
    });
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!alertCode.trim() || !title.trim()) {
      tactileSound.error();
      setError("Kode alert dan nama masalah wajib diisi.");
      return;
    }
    const cleanedOptions = options
      .map((opt, idx) => ({
        ...opt,
        title: opt.title.trim(),
        steps: opt.steps.trim(),
        sort_order: (idx + 1) * 10,
      }))
      .filter((opt) => opt.title.length > 0);

    if (cleanedOptions.some((opt) => opt.title.length < 2)) {
      tactileSound.error();
      setError("Judul opsi penyelesaian minimal 2 karakter.");
      return;
    }

    setSaving(true);
    setError(null);

    const payload: AlertProblemTypeInput = {
      alert_code: alertCode.trim(),
      title: title.trim(),
      category,
      default_severity: severity,
      description: description.trim(),
      is_active: isActive,
      sort_order: Number(sortOrder) || 0,
      options: cleanedOptions,
    };

    try {
      if (editing) {
        await api<AlertProblemType>(`/alerts/playbooks/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        await api<AlertProblemType>("/alerts/playbooks", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      tactileSound.success();
      onSaved();
      onClose();
    } catch (err) {
      tactileSound.error();
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan panduan masalah.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup editor panduan masalah" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-editor-title"
        className={drawerClasses({wide: true})}
      >
        <div className={drawerHeaderClasses()}>
          <div>
            <h2 id="playbook-editor-title" className={drawerTitleClasses()}>
              {editing ? "Edit Masalah & Opsi Penyelesaian" : "Tambah Masalah Baru"}
            </h2>
            <p className={drawerSubtitleClasses()}>
              Atur definisi masalah alert serta pilihan tindakan yang muncul di popup penyelesaian
            </p>
          </div>
          <button
            type="button"
            className={iconButtonClasses()}
            aria-label="Tutup panel"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className={drawerBodyClasses()}>
            {error && <div className={formErrorClasses}>{error}</div>}

            <div className={formGridClasses}>
              <div className={fieldClasses}>
                <label htmlFor="pb-code" className={fieldLabelClasses}>
                  Kode Alert (Prometheus)
                </label>
                <input
                  id="pb-code"
                  type="text"
                  required
                  className={inputClasses}
                  placeholder="Contoh: WebsiteTidakTersedia"
                  value={alertCode}
                  onChange={(e) => setAlertCode(e.target.value)}
                />
                <p className={fieldHintClasses}>
                  Harus cocok dengan label <code>alertname</code> di Prometheus agar popup otomatis
                  menampilkan opsi ini.
                </p>
              </div>

              <div className={fieldClasses}>
                <label htmlFor="pb-title" className={fieldLabelClasses}>
                  Nama Masalah
                </label>
                <input
                  id="pb-title"
                  type="text"
                  required
                  className={inputClasses}
                  placeholder="Contoh: Website tidak tersedia"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className={fieldClasses}>
                <label htmlFor="pb-category" className={fieldLabelClasses}>
                  Kategori
                </label>
                <select
                  id="pb-category"
                  className={inputClasses}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AlertProblemCategory)}
                >
                  {CATEGORY_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={fieldClasses}>
                <label htmlFor="pb-severity" className={fieldLabelClasses}>
                  Prioritas Default
                </label>
                <select
                  id="pb-severity"
                  className={inputClasses}
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as "critical" | "warning")}
                >
                  <option value="critical">Kritis (Critical)</option>
                  <option value="warning">Peringatan (Warning)</option>
                </select>
              </div>

              <div className={`${fieldClasses} ${fieldFullClasses}`}>
                <label htmlFor="pb-desc" className={fieldLabelClasses}>
                  Deskripsi Masalah
                </label>
                <textarea
                  id="pb-desc"
                  rows={2}
                  className={textareaClasses}
                  placeholder="Penjelasan singkat kondisi pemicu masalah ini"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className={fieldClasses}>
                <label className="inline-flex items-center gap-2 text-[13px] font-medium text-ink-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="size-4 accent-blue-700"
                  />
                  Aktifkan masalah di panduan & popup
                </label>
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-line">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="m-0 text-[15px] font-semibold text-ink-900">
                    Daftar Opsi Penyelesaian ({options.length})
                  </h3>
                  <p className="mt-0.5 mb-0 text-[12px] text-ink-500">
                    Opsi di bawah akan tampil sebagai pilihan tindakan pada popup &ldquo;Selesaikan&rdquo;.
                  </p>
                </div>
                <button
                  type="button"
                  className={buttonClasses({size: "sm"})}
                  onClick={addOption}
                >
                  <Icon name="plus" />
                  Tambah Opsi
                </button>
              </div>

              <div className="grid gap-3">
                {options.map((option, index) => (
                  <div
                    key={option.id ?? `new-${index}`}
                    className="p-3.5 rounded-lg border border-line bg-surface-subtle/40 grid gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-ink-600">
                        Opsi #{index + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <label className="inline-flex items-center gap-1.5 mr-2 text-[12px] text-ink-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={option.is_active}
                            onChange={(e) => updateOption(index, {is_active: e.target.checked})}
                            className="size-3.5 accent-blue-700"
                          />
                          Aktif
                        </label>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          disabled={index === 0}
                          onClick={() => moveOption(index, -1)}
                          title="Geser ke atas"
                        >
                          Naik
                        </button>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          disabled={index === options.length - 1}
                          onClick={() => moveOption(index, 1)}
                          title="Geser ke bawah"
                        >
                          Turun
                        </button>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm", variant: "danger"})}
                          onClick={() => removeOption(index)}
                          title="Hapus opsi ini"
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    </div>

                    <div className={fieldClasses}>
                      <label className={fieldLabelClasses}>Judul Tindakan</label>
                      <input
                        type="text"
                        className={inputClasses}
                        placeholder="Contoh: Restart service Nginx / reverse proxy"
                        value={option.title}
                        onChange={(e) => updateOption(index, {title: e.target.value})}
                      />
                    </div>

                    <div className={fieldClasses}>
                      <label className={fieldLabelClasses}>Langkah / Panduan Singkat (Opsional)</label>
                      <textarea
                        rows={2}
                        className={textareaClasses}
                        placeholder="Detail pemeriksaan atau perintah yang disarankan"
                        value={option.steps}
                        onChange={(e) => updateOption(index, {steps: e.target.value})}
                      />
                    </div>
                  </div>
                ))}

                {options.length === 0 && (
                  <p className="m-0 py-4 text-center text-[13px] text-ink-500 border border-dashed border-line rounded-lg">
                    Belum ada opsi. Klik &ldquo;Tambah Opsi&rdquo; untuk menambahkan langkah
                    penyelesaian.
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className={drawerFooterClasses}>
            <div className={drawerFooterGroupClasses} />
            <div className={drawerFooterGroupClasses}>
              <button type="button" className={buttonClasses()} onClick={onClose}>
                Batal
              </button>
              <button
                type="submit"
                className={buttonClasses({variant: "primary"})}
                disabled={saving}
              >
                {saving ? "Menyimpan…" : "Simpan Panduan"}
              </button>
            </div>
          </div>
        </form>
      </aside>
    </>
  );
}
