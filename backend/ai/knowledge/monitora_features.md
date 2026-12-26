# Panduan Lengkap Fitur Aplikasi Monitora

Dokumen ini menjelaskan seluruh fitur dan sub-fitur aktif pada aplikasi **Monitora (Pantau Infrastruktur)** menggunakan kerangka **Apa**, **Gimana**, dan **Kenapa**.

---

## 1. Ringkasan Dashboard (`/`)

### 1.1 Kartu KPI & Status Infrastruktur Global
- **Apa:** Panel ringkasan utama di halaman awal (`/`) yang menampilkan jumlah total perangkat, perangkat online/offline, status layanan website, dan jumlah alert aktif saat ini.
- **Gimana:** Buka halaman **Ringkasan** (`/`) setelah login. Sistem mengambil data terbaru secara otomatis dari backend (`monitoring`, `devices`, dan `alerts`) lalu menampilkannya dalam kartu status berwarna (normal, peringatan, kritis).
- **Kenapa:** Memberikan gambaran kondisi kesehatan infrastruktur secara instan dalam satu layar tanpa harus membuka setiap menu satu per satu.

### 1.2 Ringkasan Alert & Kondisi Layanan Terbaru
- **Apa:** Daftar ringkas alert aktif dan gangguan terbaru langsung di halaman Ringkasan.
- **Gimana:** Klik item alert atau tautan menuju halaman `/alert` untuk melihat detail insiden dan panduan penyelesaiannya.
- **Kenapa:** Mempercepat deteksi dini insiden kritis begitu Admin atau operator membuka aplikasi.

---

## 2. Pemantauan Website (`/website`)

### 2.1 Daftar, Status 2 Lapis (VM vs Web) & Sertifikat SSL
- **Apa:** Fitur pemantauan **2 lapis** untuk layanan website berbasis VM kantor (kesehatan OS VM via Exporter **dan** ketersediaan HTTP/HTTPS + sisa hari SSL via Blackbox Exporter) serta dukungan **Website Eksternal / Hosting Luar** (cPanel/cloud tanpa Server Fisik lokal).
- **Gimana:** Buka menu **Website** (`/website`). Setiap kartu layanan memisahkan badge **`VM: Aktif / Mati`**, **`Web: HTTP 200 · XX ms / Gagal (502)`**, dan **`SSL: XX hari`** sehingga operator langsung tahu apakah yang bermasalah adalah OS VM-nya atau aplikasi web-nya saja (`Web Mati · VM Normal`, `VM & Web Mati`, `Agent VM Bermasalah`).
- **Kenapa:** Mencegah status palsu (*false-green*) saat aplikasi web mati padahal VM masih hidup, sekaligus memantau website eksternal dan mencegah SSL kedaluwarsa.

### 2.2 Tambah, Uji Live URL/SSL, Pemeliharaan & Arsip Website
- **Apa:** Sub-fitur bagi Admin untuk mendaftarkan/mengubah layanan Website (mode **VM Kantor** atau **Website Eksternal**), menguji akses URL & SSL langsung sebelum disimpan (**Tes Akses & SSL**), mengaktifkan **Mode Pemeliharaan** berbatas waktu, serta mengarsipkan dan memulihkan layanan melalui tab **Arsip**.
- **Gimana:** Pada halaman `/website`, klik **Tambah Website** untuk membuka **Web Service Drawer**, pilih mode hosting, isi URL `https://...`, klik **Tes Akses & SSL**, lalu simpan.
- **Kenapa:** Memastikan konfigurasi tervalidasi langsung dari awal dan memberi perlindungan agar data historis tidak hilang saat layanan diarsipkan.

---

## 3. Perangkat Jaringan / Telemetri (`/telemetri`)

### 3.1 Metrik Perangkat Jaringan SNMP & LibreNMS
- **Apa:** Halaman khusus Admin yang menampilkan metrik performa perangkat jaringan (router, switch, access point, firewall) seperti utilisasi CPU, memori, suhu, dan status uplink.
- **Gimana:** Buka menu **Perangkat Jaringan** (`/telemetri`). Backend menyinkronkan data dari **LibreNMS** dan **SNMP Exporter**, kemudian menampilkannya dalam kartu telemetri dan grafik historis.
- **Kenapa:** Membantu Admin mendeteksi bottleneck jaringan, lonjakan CPU/RAM perangkat, atau penurunan kualitas koneksi sebelum menyebabkan putusnya layanan.

### 3.2 Pemantauan Port & Interface Traffic
- **Apa:** Sub-fitur untuk memantau status up/down serta trafik masuk/keluar (RX/TX) pada port atau interface penting perangkat jaringan.
- **Gimana:** Pilih perangkat pada halaman `/telemetri` untuk melihat daftar port aktif, port wajib (*mandatory port*), dan grafik trafik per interface.
- **Kenapa:** Memastikan port uplink krusial selalu aktif dan memudahkan identifikasi port yang mengalami saturasi bandwidth atau putus fisik.

---

## 4. Denah Interaktif (`/peta`)

### 4.1 Peta & Denah Lokasi Infrastruktur
- **Apa:** Visualisasi spasial khusus Admin yang menampilkan peta gedung, ruangan, atau area lokasi perangkat beserta indikator status kesehatan tiap titik.
- **Gimana:** Buka menu **Denah Interaktif** (`/peta`), pilih lokasi atau preset denah, lalu klik pin perangkat untuk melihat status kesehatan dan informasi lokasinya.
- **Kenapa:** Mempercepat tim lapangan menemukan posisi fisik perangkat yang bermasalah di gedung atau ruang server.

### 4.2 Manajemen Pin, Preset Denah & Media Gambar
- **Apa:** Sub-fitur untuk mengunggah gambar denah ruangan, mengatur preset peta, serta menempatkan atau memindahkan posisi pin perangkat di atas denah.
- **Gimana:** Gunakan kontrol edit pada halaman `/peta` untuk memilih gambar denah, menggeser pin perangkat ke koordinat yang sesuai, lalu menyimpan tata letak.
- **Kenapa:** Menjaga denah infrastruktur selalu akurat mengikuti perubahan tata letak fisik ruang server atau penambahan perangkat baru.

---

## 5. Manajemen Perangkat (`/perangkat`)

### 5.1 Inventaris Perangkat Infrastruktur
- **Apa:** Direktori terpusat khusus Admin yang mencatat seluruh aset infrastruktur (server fisik, VM, router, switch, access point, workstation, dan perangkat lain).
- **Gimana:** Buka menu **Perangkat** (`/perangkat`), gunakan kolom pencarian, filter kategori/lokasi/status untuk menemukan perangkat tertentu.
- **Kenapa:** Menjadi sumber data tunggal (*single source of truth*) atas seluruh aset yang dipantau oleh Monitora.

### 5.2 Wizard Tambah & Ubah Perangkat (`Device Wizard Drawer`)
- **Apa:** Sub-fitur formulir bertahap untuk mendaftarkan atau memperbarui konfigurasi perangkat beserta kredensial pemantauan (IP/hostname, metode ICMP/SNMP/Node Exporter, lokasi, dan peran perangkat).
- **Gimana:** Klik tombol **Tambah Perangkat** atau pilih edit pada baris perangkat di `/perangkat`, lengkapi data identitas, jaringan, dan kredensial, jalankan uji konektivitas bila perlu, lalu simpan.
- **Kenapa:** Memastikan setiap perangkat baru langsung terintegrasi ke pipeline pemantauan (Prometheus, Blackbox, atau LibreNMS) dengan konfigurasi yang tervalidasi.

### 5.3 Detail Kesehatan Perangkat (`Device Health Drawer`), Mode Pemeliharaan & Arsip
- **Apa:** Panel samping kesehatan perangkat lengkap (status ping, metrik CPU/RAM/disk, port, dan riwayat alert terkait), tombol **Mode Pemeliharaan** berbatas waktu (`30 mnt` / `1 jam` / `4 jam` / `24 jam`) yang otomatis menahan alert & notifikasi Telegram hingga waktu habis, serta **Soft-Archive & Pulihkan** pada tab **Arsip**.
- **Gimana:** Klik nama perangkat di `/perangkat` atau `/peta` untuk membuka drawer kesehatan perangkat, atau gunakan ikon kunci pas (*wrench*) untuk mengaktifkan jendela pemeliharaan sementara dan ikon arsip untuk memindahkan/memulihkan perangkat.
- **Kenapa:** Memudahkan troubleshooting spesifik satu perangkat, mencegah alarm palsu saat jadwal maintenance, dan menjaga keamanan data historis inventaris.

---

## 6. Alert & Panduan Penyelesaian (`/alert`)

### 6.1 Daftar Alert Aktif Real-Time
- **Apa:** Tab utama di `/alert` yang menampilkan seluruh peringatan gangguan aktif dari Prometheus/Alertmanager maupun pengecekan sistem (misalnya perangkat offline, CPU tinggi, port wajib terputus, atau website down).
- **Gimana:** Buka menu **Alert** (`/alert`). Periksa daftar alert berdasarkan tingkat keparahan (*critical*, *warning*), nama perangkat/instance, dan waktu mulai kejadian.
- **Kenapa:** Memastikan setiap gangguan operasional terlihat jelas dan dapat diprioritaskan penanganannya.

### 6.2 Panduan & Opsi Penyelesaian (Playbook Masalah)
- **Apa:** Katalog pemetaan jenis masalah alert beserta daftar **opsi penyelesaian** langkah demi langkah yang tampil pada modal **Panduan** di setiap alert aktif maupun pada tab **Panduan & Opsi Penyelesaian**.
- **Gimana:** Pada baris alert aktif, klik tombol **Panduan** untuk melihat deskripsi masalah dan daftar opsi tindakan yang disarankan. Admin juga dapat menambah, mengubah, atau menonaktifkan playbook masalah melalui tab **Panduan & Opsi Penyelesaian** (`PlaybookEditorDrawer`).
- **Kenapa:** Membakukan prosedur penanganan insiden (*Standard Operating Procedure*) agar operator atau Admin dapat bertindak cepat dan konsisten saat terjadi gangguan.

### 6.3 Validasi & Pencatatan Penanganan Alert
- **Apa:** Sub-fitur untuk mencatat hasil tindak lanjut atau menandai kondisi alert yang sudah diverifikasi (misalnya *mark normal* / catatan alasan validasi) pada tab **Validasi**.
- **Gimana:** Pilih alert yang telah ditangani atau diverifikasi, isi alasan dan tindakan yang diambil, lalu simpan sebagai catatan audit validasi.
- **Kenapa:** Menyediakan jejak audit penanganan insiden dan membedakan gangguan nyata dari kondisi pemeliharaan atau alarm palsu.

---

## 7. Laporan (`/laporan`)

### 7.1 Pusat Laporan SLA/Uptime, Rekap Insiden, Cetak PDF & Ekspor CSV
- **Apa:** Halaman laporan operasional dengan pilihan periode **`24 Jam Terakhir`**, **`7 Hari Terakhir`**, dan **`30 Hari Terakhir`** yang menampilkan KPI SLA/Uptime (%), jumlah target SLA ≥ 99%, total insiden & rata-rata waktu pulih (**MTTR**), pemisahan **SLA VM vs SLA Web**, serta rekap riwayat insiden & catatan penanganan.
- **Gimana:** Buka menu **Laporan** (`/laporan`), pilih periode waktu, tinjau tabel SLA dan insiden di layar, lalu klik **Cetak / Simpan PDF** untuk mencetak laporan resmi A4 atau **Unduh CSV** untuk olah data lanjutan.
- **Kenapa:** Mendukung evaluasi keandalan infrastruktur dan pelaporan berkala yang terukur kepada pimpinan maupun manajemen.

---

## 8. Autentikasi & Kontrol Akses (`/login`)

### 8.1 Login & Manajemen Sesi
- **Apa:** Mekanisme autentikasi berbasis username/password dengan token JWT yang disimpan aman pada HTTP-only cookie.
- **Gimana:** Masuk melalui halaman `/login`. Sesi akan aktif selama durasi yang dikonfigurasi dan dapat diakhiri melalui tombol keluar pada sidebar.
- **Kenapa:** Melindungi seluruh data infrastruktur dan kontrol konfigurasi agar hanya dapat diakses pengguna terautentikasi.

### 8.2 Pemisahan Peran (Admin vs Non-Admin)
- **Apa:** Kontrol akses berbasis peran (*Role-Based Access Control*) yang membedakan hak akses **Admin** dan pengguna biasa.
- **Gimana:** Pengguna **Admin** dapat mengakses seluruh menu termasuk `/telemetri`, `/peta`, `/perangkat`, `/pengguna`, manajemen playbook di `/alert`, serta fitur **Asisten AI**. Pengguna non-Admin difokuskan pada pemantauan **Ringkasan**, **Website**, **Alert**, dan **Laporan**.
- **Kenapa:** Mencegah perubahan konfigurasi sensitif atau pengunggahan dokumen oleh pengguna yang tidak berwenang.

### 8.3 Manajemen Pengguna (`/pengguna`) & Ubah Kata Sandi Mandiri
- **Apa:** Halaman khusus Admin untuk membuat akun baru (`Administrator` atau `Pengamat`), mengubah profil/peran, menonaktifkan akun, dan mereset kata sandi (dengan proteksi *anti-lockout* agar admin aktif terakhir tidak dapat dinonaktifkan). Semua pengguna juga dapat mengubah kata sandi sendiri melalui ikon kunci di header kanan atas.
- **Gimana:** Admin membuka menu **Pengguna** (`/pengguna`) di sidebar untuk mengelola akun. Pengguna mana pun mengklik ikon kunci di pojok kanan atas untuk mengganti kata sandinya.
- **Kenapa:** Memungkinkan pemisahan akun nyata per staf IT dan pimpinan sehingga jejak audit validasi insiden akurat dan akses dapat dikelola tanpa menyentuh database.

---

## 9. Asisten AI Tanya Jawab Monitora (`/asisten` & Floating Drawer)

### 9.1 Tanya Jawab Berbasis RAG & Konteks Live
- **Apa:** Fitur asisten cerdas khusus Admin yang menjawab pertanyaan seputar aplikasi Monitora, fitur-fiturnya, kondisi alert aktif, panduan penyelesaian masalah, serta dokumen SOP yang diunggah Admin.
- **Gimana:** Klik tombol **Asisten AI** mengambang di pojok kanan bawah halaman mana saja atau buka menu **Asisten AI** (`/asisten`) di sidebar, lalu ketik pertanyaan.
- **Kenapa:** Mempercepat Admin mendapatkan jawaban kontekstual dan langkah penyelesaian insiden tanpa harus mencari manual di berbagai halaman atau dokumen SOP.

### 9.2 Manajemen Dokumen Pengetahuan (SOP)
- **Apa:** Sub-fitur di halaman `/asisten` untuk mengunggah dokumen SOP tambahan (PDF, DOCX, TXT, MD) ke basis pengetahuan vektor `pgvector`.
- **Gimana:** Buka halaman `/asisten`, pilih tab **Dokumen Pengetahuan**, unggah berkas SOP, dan tunggu proses pemotongan sub-judul serta pengindeksan selesai.
- **Kenapa:** Memungkinkan Admin memperkaya pengetahuan Asisten AI sesuai prosedur operasional internal instansi.

### 9.3 Asisten AI Agentic (Baca Grafik & Kelola Web/Perangkat)
- **Apa:** Kemampuan agentic khusus Admin yang memungkinkan Asisten AI membaca/menganalisis grafik telemetri Website serta Perangkat Jaringan secara langsung, dan menyiapkan aksi CRUD penuh untuk Website/VM maupun Perangkat fisik/jaringan.
- **Gimana:** Tanyakan kondisi grafik (misalnya *"baca grafik CPU dan RAM website 6 jam terakhir"* atau *"cek grafik trafik switch 24 jam terakhir"*) untuk melihat analisis angka beserta mini-grafik interaktif di chat. Untuk menambah, mengubah, atau menghapus data, berikan instruksi ke AI; AI akan memvalidasi aturan perangkat/port secara *dry-run* lalu menampilkan kartu konfirmasi **Setujui & Simpan / Batalkan**. Data baru berubah di database dan halaman aktif ter-refresh otomatis setelah Admin menekan **Setujui & Simpan**.
- **Kenapa:** Mempercepat investigasi performa jaringan dan operasional inventori dengan tetap menjaga keamanan perubahan melalui persetujuan manusia (*Human-in-the-Loop*).

### 9.4 Diagnosa AI 1-Klik, RCA Topologi, Live Probe, Laporan Piket & Playbook
- **Apa:** Peningkatan operasional Asisten AI yang mencakup: (1) **Root-Cause Analysis (RCA)** otomatis untuk membedakan akar masalah di hulu vs dampak hilir lintas `Router -> Switch -> AP/CCTV` dan `Server Fisik -> VM`, (2) **Live Diagnostic Probe** aktif (ICMP ping, Exporter `9100`/`9182`, HTTP/SSL Blackbox, RTSP CCTV, serta cek error/utilisasi port SNMP) khusus ke perangkat terdaftar, (3) tombol 1-klik **Diagnosa AI** kontekstual di `/alert`, `/peta`, `/website`, dan detail kesehatan perangkat, (4) **Laporan Piket Harian (24 Jam) & Mingguan (7 Hari)** siap salin ke WhatsApp/Telegram di `/laporan`, dan (5) proposal HITL untuk menyimpan langkah solusi baru langsung ke katalog panduan `/alert`.
- **Gimana:** Klik tombol **Diagnosa AI** atau **Analisis Akar Masalah (AI)** langsung pada baris alert, inspektor denah, detail website, atau drawer perangkat. Di halaman `/laporan`, Admin dapat menekan **Laporan Harian (24 Jam)** atau **Laporan Mingguan (7 Hari)**. Untuk membakukan solusi baru, minta AI menambahkannya ke kode alert terkait lalu tekan **Setujui & Simpan**.
- **Kenapa:** Menghindari kelelahan membaca banyak alert duplikat, mempercepat isolasi masalah di lapangan dengan uji koneksi *real-time*, serta menyederhanakan pelaporan piket dan dokumentasi SOP tim IT.

---

## 10. Pengaturan Sistem, Retensi Thanos & Telegram (`/pengaturan`)

### 10.1 Tiga Tab Pengaturan & Paket Penyimpanan Riwayat
- **Apa:** Halaman khusus Admin yang dibagi menjadi **3 tab terpisah** agar tenang dan mudah dipahami: **Tab 1: Penyimpanan Riwayat**, **Tab 2: Notifikasi Telegram**, dan **Tab 3: Pantauan IP per Port**. Pada tab Penyimpanan Riwayat tersedia sisa ruang disk server, perkiraan kebutuhan 3 tahun, alur umur data 3 tahap, serta 3 paket siap klik: **Hemat Ruang Disk** (rekam 1 menit, detail 14 hari, arsip 1 tahun), **Standar Laporan 3 Bulan** [Disarankan] (rekam 15 detik, detail 3 bulan, ringkasan 5 menit 1 tahun, arsip 1 jam & riwayat putus disimpan selamanya), dan **Arsip Detail Maksimal** (rekam 15 detik, detail 6 bulan, ringkasan 5 menit 2 tahun, arsip 1 jam & riwayat putus disimpan selamanya).
- **Gimana:** Buka menu **Pengaturan** (`/pengaturan`), pilih tab sesuai kebutuhan, lalu pada Tab Penyimpanan Riwayat cukup klik salah satu dari 3 kartu paket. Bila ingin mengatur lebih rinci, buka bagian lipat **Sesuaikan rincian sendiri** yang memakai dropdown bahasa sehari-hari tanpa perlu menghafal kode teknis (`0d`/`90d`/`180d`). Saat angka diubah, sistem menampilkan pemberitahuan dampak otomatis (tambahan ruang disk saat diperpanjang atau peringatan penghapusan permanen saat diperpendek).
- **Kenapa:** Memudahkan Admin mengatur masa simpan data hingga laporan 3 bulan, tahunan, atau selamanya tanpa membingungkan dengan tampilan dinding panjang berisi istilah mesin. Catatan: di Thanos, tahap peringkasan baku pada 2 lapis (`5m` dan `1h`); yang bebas diubah adalah frekuensi data mentah dan umur simpan tiap lapisnya.

### 10.2 Ringkasan Status Sinkronisasi Mesin & Validasi Mandiri
- **Apa:** Bar status 1 baris ringkas di bagian bawah tab Penyimpanan Riwayat yang membandingkan pengaturan tersimpan di database terhadap nilai aktual di proses Prometheus (`/api/v1/status/config`) dan Thanos Compact (`/api/v1/status/flags`).
- **Gimana:** Secara bawaan tampil ringkas (`Tersinkron` / `Perlu dicek`) beserta tombol **Cek Ulang**. Klik **Lihat rincian teknis** bila ingin membuka status 4 komponen serta daftar perintah cek mandiri di server.
- **Kenapa:** Menjaga layar tetap rapi namun tetap memberi bukti nyata dan jalur verifikasi manual agar Admin tidak hanya mengandalkan proses reload otomatis atau jawaban AI.

### 10.3 Konfigurasi Notifikasi Telegram
- **Apa:** Tab kedua khusus pengaturan Bot Token (disimpan terenkripsi di database dengan fallback `.env`), Chat ID/ID Grup, jeda anti-spam, serta pilihan kabar yang dikirim (**ISP Putus/Pulih**, **Insiden Perangkat**, dan **Perubahan IP di Balik Hub**).
- **Gimana:** Buka tab **Notifikasi Telegram** di `/pengaturan`, aktifkan saklar kirim otomatis, isi Bot Token & ID Grup/Chat, centang jenis kabar yang diperlukan, klik **Simpan Pengaturan Telegram**, lalu uji dengan **Kirim Pesan Tes**.
- **Kenapa:** Memudahkan tim IT menerima peringatan kritis langsung di grup Telegram tanpa perlu menyentuh server, terpisah dari formulir penyimpanan riwayat agar tidak membingungkan saat menyimpan.

---

## 11. Deteksi IP Baru & Kehilangan IP Lama di Balik Hub

### 11.1 Pelacakan ARP SNMP & Verifikasi Ping
- **Apa:** Fitur pemantauan perangkat di balik Hub unmanaged / port LAN MikroTik untuk mendeteksi **IP Baru Muncul**, **IP Lama Hilang/Dicabut**, dan **IP Nyambung Kembali** lengkap dengan MAC Address, Vendor, jalur port MikroTik/Hub, dan laporan **CSV & PDF** di tab ketiga halaman `/laporan`.
- **Gimana:** Monitora membaca tabel ARP SNMP (`ipNetToMediaTable`) dari MikroTik secara berkala dan memverifikasi kehilangan IP dengan ping ICMP sebanyak 2 siklus agar tidak menimbulkan alarm palsu.
- **Kenapa:** Meskipun Hub unmanaged tidak memiliki SNMP per-lubang port, seluruh perangkat di baliknya tetap tercatat di tabel ARP MikroTik sehingga aktivitas cabut-colok perangkat tetap terpantau.

### 11.2 Filter Centang Per-Port MikroTik (`track_ip_changes`)
- **Apa:** Pengaturan centang per-port pada halaman `/pengaturan` yang menentukan port MikroTik/Switch mana saja yang dipantau perubahan IP-nya.
- **Gimana:** Centang port LAN yang mengarah ke **Hub kerja / Ruang Server / CCTV**. Jangan centang **port WAN/ISP** (agar tidak merekam IP publik operator) dan matikan **port Wi-Fi tamu** bila tidak ingin laporan kebanjiran keluar-masuknya HP tamu.
- **Kenapa:** Menjaga laporan deteksi IP tetap bersih, fokus pada aset kerja penting, dan mudah diaudit oleh pimpinan maupun tim IT.
