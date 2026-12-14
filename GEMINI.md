# Catatan Proyek Monitora (`GEMINI.md`)

## Fitur Tersembunyi / Dinonaktifkan Sementara

### Halaman Topologi (`/topologi` — "Jalur Koneksi")
- **Status:** Fitur ini **sebenarnya ada** di codebase (`http://localhost:8080/topologi`), tetapi **sengaja dinonaktifkan dan tidak ditampilkan di frontend**.
- **Tujuan catatan ini:** Sebagai pengingat bahwa suatu saat harus dipilih salah satu dari dua keputusan berikut:
  1. **Hapus sepenuhnya** (bersihkan halaman dan seluruh sisa kode/tautan terkait), atau
  2. **Tampilkan kembali** di frontend.

#### Kondisi Saat Ini
- **Rute `/topologi`:** [`frontend/app/topologi/page.tsx`](frontend/app/topologi/page.tsx) mengembalikan `404` (`notFound()`) melalui flag `TOPOLOGY_PAGE_ENABLED = false`. Kode `TopologyPageContent` masih dipertahankan utuh di file tersebut.
- **Navigasi & Tautan UI:**
  - Sidebar [`frontend/components/app-shell.tsx`](frontend/components/app-shell.tsx): item menu `/topologi` (`Jalur Koneksi`) dikomentari.
  - Halaman Ringkasan [`frontend/app/page.tsx`](frontend/app/page.tsx): tombol `Lihat Jalur Koneksi` ke `/topologi` dikomentari.
  - Halaman Pencari Gangguan [`frontend/app/peta/page.tsx`](frontend/app/peta/page.tsx): tombol `Lihat jalur` ke `/topologi?device=...&scope=path` dikomentari.
  - Smoke test [`frontend/scripts/ui-smoke.mjs`](frontend/scripts/ui-smoke.mjs): pengujian `/topologi` dilewati kecuali `CHECK_TOPOLOGY=1`.
- **Backend (`/topology`):** Endpoint API backend `/topology` dan `advanced_topology` **masih aktif** karena datanya tetap dipakai oleh halaman Ringkasan (`/`), Perangkat (`/perangkat`), dan Pencari Gangguan (`/peta`).

#### Panduan Tindak Lanjut Nanti
- **Jika ingin menampilkan kembali:**
  1. Ubah `TOPOLOGY_PAGE_ENABLED = true` di `frontend/app/topologi/page.tsx`.
  2. Buka kembali komentar tautan `/topologi` di `frontend/components/app-shell.tsx`, `frontend/app/page.tsx`, dan `frontend/app/peta/page.tsx` (serta kembalikan `grid-cols-2` di `peta/page.tsx`).
  3. Hapus guard `CHECK_TOPOLOGY === "1"` di `frontend/scripts/ui-smoke.mjs` bila perlu.
- **Jika ingin menghapus sepenuhnya:**
  1. Hapus `frontend/app/topologi/page.tsx` dan direktori `frontend/app/topologi/`.
  2. Hapus komentar tautan `/topologi` di `frontend/components/app-shell.tsx`, `frontend/app/page.tsx`, `frontend/app/peta/page.tsx`, dan blok `CHECK_TOPOLOGY` di `frontend/scripts/ui-smoke.mjs`.
  3. Evaluasi apakah `advanced_topology` / `enable_advanced_topology` di backend & frontend masih diperlukan.
