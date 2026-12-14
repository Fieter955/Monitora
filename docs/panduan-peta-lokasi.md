# 📍 Panduan Peta Lokasi, Site Plan & Denah Multi-Gedung (2D)

> Dokumen ini menjelaskan **konsep**, **hierarki lokasi**, **persiapan gambar denah 2D**,
> serta langkah konfigurasi di halaman **Pencari Gangguan** (`/peta`) dan **Jalur Koneksi** (`/topologi`)
> di aplikasi Monitora — khususnya untuk skenario **2 Gedung × 2 Lantai**.

---

## 1. Konsep Dasar: 3 Lapisan 2D Terhubung

Monitora menggunakan standar operasional **2D bertingkat** (seperti *UniFi, Meraki, Cisco Catalyst Center, Zabbix, dan PRTG*) agar perangkat, ruangan, dan kabel mudah dibaca dalam sekejap tanpa saling menutupi (*zero occlusion*):

```mermaid
flowchart LR
    S["1. Site Plan (Level Site)<br/>Letak Gedung A & B + Backbone Antar-Gedung"]
    F["2. Denah Per Lantai (Level Lantai)<br/>Overlay Kabel + Chip Portal Lintas Lantai/Gedung + Mode 2 Lantai"]
    T["3. Topologi Utuh (/topologi)<br/>Mode Gedung & Lantai dalam 1 Layar"]

    S -- "Klik Gedung / Lantai" --> F
    F -- "Klik Chip Portal (↑ Lt.2 / → Gd.B)" --> F
    F -- "Lihat jalur" --> T
    T -- "Lihat di denah" --> F
```

### 1.1 Hierarki Lokasi (4 Level Wajib Berurutan)

```
Site  ──▶  Building (Gedung)  ──▶  Floor (Lantai)  ──▶  Room (Ruang)
```

| Level        | Keterangan                                                                 | Contoh (2 Gedung × 2 Lantai)       |
| ------------ | -------------------------------------------------------------------------- | ---------------------------------- |
| **Site**     | Kompleks/kampus terluar. Bisa dipasangi **Site Plan 2D** + koordinat GPS.  | Kampus Balai Teknik Pantai         |
| **Building** | Gedung fisik di dalam site. Posisinya dapat digeser di atas Site Plan.     | Gedung Utama, Gedung Laboratorium  |
| **Floor**    | Lantai di dalam gedung. **Denah lantai di-upload di level ini.**           | Lantai 1, Lantai 2                 |
| **Room**     | Ruang di dalam lantai. **Perangkat di-assign ke level ini.**               | Ruang Server, Ruang Rapat, Lobby   |

> [!IMPORTANT]
> **Siapkan maksimal 5 gambar denah 2D:**
> - **1 gambar Site Plan** (tampak atas lokasi Gedung A & Gedung B) — diunggah di level **Site**.
> - **4 gambar Denah Lantai** (masing-masing 1 untuk Gedung A Lt.1, Gedung A Lt.2, Gedung B Lt.1, Gedung B Lt.2) — diunggah di level **Lantai**.

---

## 2. Tips Membuat Gambar Denah 2D yang Bersih

Anda tidak perlu membuat model 3D. Gunakan alat gratis seperti **draw.io / diagrams.net** atau **Excalidraw**:

1. **Pakai warna netral dan minimalis:** latar putih/abu-abu sangat muda, dinding garis tipis abu-abu, tanpa warna blok mencolok atau furnitur berlebihan — supaya ikon status perangkat (**hijau / kuning / merah**) langsung terlihat jelas.
2. **Cantumkan label nama ruangan** yang tegas agar petugas lapangan langsung mengenali area.
3. **Ekspor ke PNG, JPG, atau WebP** (maksimal **10 MB**, disarankan lebar `1600–2400 px` agar tetap tajam saat di-zoom).

---

## 3. Alur Setup Lengkap (2 Gedung × 2 Lantai)

### Langkah 1 — Susun Struktur Lokasi
Buka `/peta` lalu klik **"Atur lokasi & denah"** (khusus **Admin**):

1. Buat **Site** (mis. `Kampus Balai Teknik Pantai`).
2. Buat 2 **Gedung** di bawah Site tersebut (`Gedung A`, `Gedung B`).
3. Buat 2 **Lantai** di bawah masing-masing gedung (`Lantai 1`, `Lantai 2`).
4. Buat **Ruang** di bawah tiap lantai (mis. `Ruang Server`, `Ruang Administrasi`, `Koridor Lt. 2`, dst.).

### Langkah 2 — Unggah Site Plan & Denah Tiap Lantai
Masih di panel **"Atur lokasi & denah"** pada bagian **Unggah denah (Site Plan / Lantai / Ruang)**:

1. Pilih target lokasi pada dropdown (mis. `Site · Kampus ...` untuk Site Plan, lalu berturut-turut setiap `Lantai`).
2. Pilih berkas PNG/JPG/WebP lalu klik **Unggah denah**.
3. Setelah Site Plan terunggah, tutup panel, klik tab **Site Plan**, lalu **seret kartu Gedung A & Gedung B** ke posisi fisiknya di atas Site Plan (posisi otomatis tersimpan).

### Langkah 3 — Hubungkan Perangkat ke Ruang & Posisikan di Denah
1. Di halaman **Perangkat** (`/perangkat`), pastikan setiap perangkat sudah di-assign ke **Ruang** yang tepat.
2. Kembali ke `/peta`, pilih lantai tujuan dari **switcher cepat di atas kanvas**, klik perangkat di panel **Belum ditempatkan**, lalu klik titik posisinya di denah (atau seret ikon untuk menggeser).
3. Perangkat satu rak yang sama dapat diisi field **Rak atau patokan bersama** (mis. `Rack 01`) agar tampil rapi sebagai satu marker bernomor.

---

## 4. Fitur Navigasi & Pelacakan Lintas Lantai / Gedung

1. **Switcher Cepat Gedung & Lantai:** Bar di atas denah menampilkan tombol `Site Plan`, tab tiap gedung, dan tab tiap lantai lengkap dengan dot warna status serta angka gangguan aktif.
2. **Overlay Koneksi Intra-Lantai:** Aktifkan tombol **Tampilkan koneksi** untuk menggambar garis kabel antar-perangkat di lantai yang sama langsung di atas denah (mendukung zoom & pan).
3. **Chip Portal Lintas Lantai / Gedung (`↑ Lt. 2`, `↓ Lt. 1`, `→ Gd. B`):** Jika sebuah switch/router memiliki uplink ke lantai atau gedung lain, chip portal otomatis muncul di bawah ikonnya. Klik chip tersebut untuk **melompat langsung** ke denah lantai/gedung tujuan dan menyorot perangkat lawannya.
4. **Mode Bandingkan 2 Lantai:** Ketika gedung memiliki 2 lantai atau lebih, klik **Bandingkan 2 lantai** untuk melihat denah Lantai 1 dan Lantai 2 secara berdampingan dalam satu layar beserta daftar uplink antar-lantainya.
5. **Topologi Terkelompok di `/topologi`:** Buka menu **Jalur Koneksi** lalu aktifkan mode tata letak **`Gedung & Lantai`** untuk melihat seluruh alur jaringan utuh dalam kotak Gedung dan Lantai sekaligus pembeda garis intra-lantai, antar-lantai, dan backbone antar-gedung. Klik perangkat → **Lihat di denah** untuk kembali ke titik fisiknya di `/peta`.
