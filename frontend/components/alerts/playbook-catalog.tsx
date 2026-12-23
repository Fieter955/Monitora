"use client";

import {useMemo, useState} from "react";
import {PlaybookEditorDrawer} from "@/components/alerts/playbook-editor-drawer";
import {Icon} from "@/components/icons";
import {EmptyState, StatusBadge} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
  tableActionsClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import type {AlertProblemCategory, AlertProblemType} from "@/lib/types";

interface PlaybookCatalogProps {
  playbooks: AlertProblemType[];
  loading: boolean;
  isAdmin: boolean;
  onChanged: () => void;
}

const CATEGORY_TABS: Array<{key: "all" | AlertProblemCategory; label: string}> = [
  {key: "all", label: "Semua"},
  {key: "network", label: "Jaringan & Koneksi"},
  {key: "server", label: "Server & Resource"},
  {key: "cctv", label: "CCTV & Lainnya"},
];

const CATEGORY_LABEL: Record<AlertProblemCategory, string> = {
  network: "Jaringan & Koneksi",
  server: "Server & Resource",
  cctv: "CCTV",
  other: "Lainnya",
};

/** Tabel master pemetaan Masalah Alert -> Opsi Penyelesaian yang dapat dikelola Admin. */
export function PlaybookCatalog({
  playbooks,
  loading,
  isAdmin,
  onChanged,
}: PlaybookCatalogProps) {
  const [category, setCategory] = useState<"all" | AlertProblemCategory>("all");
  const [search, setSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<AlertProblemType | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playbooks.filter((item) => {
      if (category !== "all") {
        if (category === "cctv") {
          if (item.category !== "cctv" && item.category !== "other") return false;
        } else if (item.category !== category) {
          return false;
        }
      }
      if (!q) return true;
      const inHeader =
        item.title.toLowerCase().includes(q) ||
        item.alert_code.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      const inOptions = item.options.some(
        (opt) =>
          opt.title.toLowerCase().includes(q) || opt.steps.toLowerCase().includes(q),
      );
      return inHeader || inOptions;
    });
  }, [playbooks, category, search]);

  function openCreate() {
    setEditing(null);
    setDrawerOpen(true);
  }

  function openEdit(item: AlertProblemType) {
    setEditing(item);
    setDrawerOpen(true);
  }

  async function handleDelete(item: AlertProblemType) {
    if (!window.confirm(`Hapus panduan masalah "${item.title}" beserta seluruh opsi penyelesaiannya?`)) {
      return;
    }
    setDeletingId(item.id);
    setActionError(null);
    try {
      await api(`/alerts/playbooks/${item.id}`, {method: "DELETE"});
      onChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Gagal menghapus panduan masalah.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <>
      {actionError && (
        <Notice tone="danger" mark="!" title="Gagal memproses perubahan" description={actionError} />
      )}

      <section className={panelClasses} aria-labelledby="playbook-catalog-title">
        <div className={`${panelHeaderClasses} flex-wrap`}>
          <div>
            <h2 id="playbook-catalog-title" className={panelTitleClasses}>
              Tabel Masalah &amp; Opsi Penyelesaian
            </h2>
            <p className={panelSubtitleClasses}>
              {isAdmin
                ? "Kelola definisi masalah perangkat jaringan, layanan web, dan server beserta pilihan solusi yang muncul pada popup"
                : "Daftar standar langkah penanganan untuk setiap jenis masalah alert"}
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              className={buttonClasses({variant: "primary", size: "sm"})}
              onClick={openCreate}
            >
              <Icon name="plus" />
              Tambah Masalah
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-line bg-surface-subtle/35">
          <div className={segmentedTrackClasses} role="group" aria-label="Filter kategori masalah">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={segmentedItemClasses(category === tab.key)}
                onClick={() => setCategory(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full max-w-[280px] max-[640px]:max-w-none">
            <Icon
              name="search"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
            />
            <input
              type="search"
              className={`${inputClasses} pl-9 h-8 text-[13px]`}
              placeholder="Cari masalah atau solusi…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className="min-h-32 flex items-center justify-center p-6 text-ink-600">
            Memuat panduan penyelesaian…
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Tidak ada masalah yang cocok"
            description="Coba ubah filter kategori atau kata kunci pencarian"
          />
        ) : (
          <>
            <div className={`${tableWrapClasses} max-[760px]:hidden`}>
              <table className={dataTableClasses}>
                <thead>
                  <tr>
                    <th scope="col" className={thClasses}>
                      Masalah &amp; Kode Alert
                    </th>
                    <th scope="col" className={thClasses}>
                      Kategori
                    </th>
                    <th scope="col" className={thClasses}>
                      Opsi Penyelesaian
                    </th>
                    {isAdmin && (
                      <th scope="col" className={thClasses}>
                        <span className="sr-only">Aksi</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((item) => {
                    const activeOpts = item.options.filter((opt) => opt.is_active);
                    const displayedOpts = isAdmin ? item.options : activeOpts;

                    return (
                      <tr key={item.id} className={tableRowClasses}>
                        <td className={`${tdClasses} align-top max-w-[320px]`}>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={tablePrimaryClasses}>{item.title}</span>
                            {!item.is_active && (
                              <span className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line text-[11px] font-medium text-ink-500">
                                Nonaktif
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11px] text-ink-600">
                              {item.alert_code}
                            </code>
                            <StatusBadge status={item.default_severity} />
                          </div>
                          {item.description && (
                            <span className={`${tableSecondaryClasses} mt-1.5`}>
                              {item.description}
                            </span>
                          )}
                        </td>

                        <td className={`${tdClasses} align-top whitespace-nowrap`}>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-[12px] font-medium text-ink-700">
                            {CATEGORY_LABEL[item.category] ?? item.category}
                          </span>
                        </td>

                        <td className={`${tdClasses} align-top`}>
                          {displayedOpts.length > 0 ? (
                            <ol className="m-0 pl-4 grid gap-1 text-[13px] text-ink-800">
                              {displayedOpts.map((opt) => (
                                <li key={opt.id} className={!opt.is_active ? "opacity-50 line-through" : undefined}>
                                  <span className="font-medium text-ink-900">{opt.title}</span>
                                  {opt.steps && (
                                    <span className="block text-[12px] text-ink-500">{opt.steps}</span>
                                  )}
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <span className="text-[13px] text-ink-500 italic">
                              Belum ada opsi penyelesaian
                            </span>
                          )}
                        </td>

                        {isAdmin && (
                          <td className={`${tdClasses} align-top`}>
                            <div className={tableActionsClasses}>
                              <button
                                type="button"
                                className={buttonClasses({size: "sm"})}
                                onClick={() => openEdit(item)}
                              >
                                <Icon name="edit" />
                                Edit
                              </button>
                              <button
                                type="button"
                                className={buttonClasses({size: "sm", variant: "danger"})}
                                disabled={deletingId === item.id}
                                onClick={() => void handleDelete(item)}
                                title="Hapus masalah"
                              >
                                <Icon name="trash" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="hidden max-[760px]:grid divide-y divide-line">
              {filtered.map((item) => {
                const activeOpts = item.options.filter((opt) => opt.is_active);
                const displayedOpts = isAdmin ? item.options : activeOpts;

                return (
                  <article key={`mobile-pb-${item.id}`} className="p-4 grid gap-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                        <strong className="font-semibold text-[14px] leading-5 text-ink-900 break-words">
                          {item.title}
                        </strong>
                        {!item.is_active && (
                          <span className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line text-[11px] font-medium text-ink-500">
                            Nonaktif
                          </span>
                        )}
                      </div>
                      <StatusBadge status={item.default_severity} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[11px] text-ink-600 break-all">
                        {item.alert_code}
                      </code>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-[12px] font-medium text-ink-700">
                        {CATEGORY_LABEL[item.category] ?? item.category}
                      </span>
                    </div>

                    {item.description && (
                      <p className="m-0 text-[12.5px] leading-5 text-ink-600 break-words">
                        {item.description}
                      </p>
                    )}

                    {displayedOpts.length > 0 ? (
                      <details className="rounded-lg border border-line bg-surface-subtle/35 px-3 py-2">
                        <summary className="text-[12.5px] font-medium text-ink-800 cursor-pointer">
                          Opsi penyelesaian ({displayedOpts.length})
                        </summary>
                        <ol className="m-0 mt-2 pl-4 grid gap-1.5 text-[13px] text-ink-800">
                          {displayedOpts.map((opt) => (
                            <li key={opt.id} className={!opt.is_active ? "opacity-50 line-through" : undefined}>
                              <span className="font-medium text-ink-900 break-words">{opt.title}</span>
                              {opt.steps && (
                                <span className="block text-[12px] text-ink-500 break-words">{opt.steps}</span>
                              )}
                            </li>
                          ))}
                        </ol>
                      </details>
                    ) : (
                      <span className="text-[12.5px] text-ink-500 italic">
                        Belum ada opsi penyelesaian
                      </span>
                    )}

                    {isAdmin && (
                      <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-line/70">
                        <button
                          type="button"
                          className={buttonClasses({size: "sm"})}
                          onClick={() => openEdit(item)}
                        >
                          <Icon name="edit" />
                          Edit
                        </button>
                        <button
                          type="button"
                          className={buttonClasses({size: "sm", variant: "danger"})}
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item)}
                          aria-label={`Hapus masalah ${item.title}`}
                          title="Hapus masalah"
                        >
                          <Icon name="trash" />
                          Hapus
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      <PlaybookEditorDrawer
        open={drawerOpen}
        editing={editing}
        onClose={() => setDrawerOpen(false)}
        onSaved={onChanged}
      />
    </>
  );
}
