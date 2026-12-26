# Panduan Fitur Aplikasi Monitora

Dokumen ini berisi ringkasan praktis seluruh fitur aktif di aplikasi **Monitora (Pantau Infrastruktur)** dengan bahasa sehari-hari yang mudah dipahami.

---

## 1. Ringkasan Dashboard (`/`)

### 1.1 Kartu KPI & Status Infrastruktur Global
Halaman awal **Ringkasan** (`/`) menampilkan gambaran cepat kondisi infrastruktur dalam satu layar, mulai dari total perangkat, status online/offline, kesehatan layanan website, hingga jumlah alert aktif. Datanya diperbarui otomatis dari backend agar Admin langsung tahu kondisi jaringan saat pertama kali login.

### 1.2 Ringkasan Alert & Kondisi Layanan Terbaru
Di halaman Ringkasan juga tersedia daftar singkat alert aktif dan gangguan terbaru. Admin bisa langsung mengklik alert tersebut untuk membuka detail dan langkah penanganannya di halaman `/alert`, sehingga masalah penting cepat tertangani.

---

## 2. Pemantauan Website (`/website`)

### 2.1 Daftar, Status 2 Lapis (VM vs Web) & Sertifikat SSL
Menu **Website** (`/website`) memantau layanan web dalam dua lapis terpisah: kesehatan OS VM (via Exporter) dan akses HTTP/HTTPS beserta sisa masa aktif SSL (via Blackbox Exporter), termasuk website eksternal/hosting luar. Setiap kartu menampilkan badge `VM`, `Web`, dan `SSL` sehingga Admin langsung tahu apakah yang bermasalah adalah VM-nya atau aplikasi web-nya saja, sekaligus mencegah SSL kedaluwarsa.

### 2.2 Tambah, Uji Live URL/SSL, Pemeliharaan & Arsip Website
Untuk mendaftarkan atau mengubah website, klik **Tambah Website** di `/website`, pilih mode **VM Kantor** atau **Website Eksternal**, isi URL, lalu gunakan **Tes Akses & SSL** sebelum menyimpan. Di sini Admin juga bisa menyalakan **Mode Pemeliharaan** sementara atau memindahkan layanan ke tab **Arsip** agar riwayat datanya tetap aman.

---

## 3. Perangkat Jaringan / Telemetri (`/telemetri`)

### 3.1 Metrik Perangkat Jaringan SNMP & LibreNMS
Halaman **Perangkat Jaringan** (`/telemetri`) khusus Admin menampilkan performa router, switch, access point, dan firewall seperti CPU, memori, suhu, dan status uplink. Data ditarik dari **LibreNMS** dan **SNMP Exporter** dalam bentuk kartu dan grafik agar potensi bottleneck atau lonjakan beban terlihat lebih awal.

### 3.2 Pemantauan Port & Interface Traffic
Saat memilih perangkat di `/telemetri`, Admin bisa melihat status up/down serta trafik masuk/keluar (RX/TX) tiap port dan interface penting. Port wajib (*mandatory port*) ikut ditandai supaya jalur uplink utama yang putus atau penuh bandwidth langsung terdeteksi.

---

## 4. Denah Interaktif (`/peta`)

### 4.1 Peta & Denah Lokasi Infrastruktur
Menu **Denah Interaktif** (`/peta`) khusus Admin menampilkan tata letak gedung, lantai, dan ruangan beserta pin perangkat yang menunjukkan status kesehatannya. Klik pin perangkat untuk melihat detail lokasi dan kondisinya, sehingga tim lapangan lebih cepat menemukan titik fisik gangguan.

### 4.2 Manajemen Pin, Preset Denah & Media Gambar
Admin dapat mengunggah gambar denah ruangan, mengatur preset peta, serta menggeser pin perangkat sesuai posisi sebenarnya lalu menyimpannya. Denah pun tetap akurat mengikuti perubahan ruang server atau penambahan perangkat baru.

---

## 5. Manajemen Perangkat (`/perangkat`)

### 5.1 Inventaris Perangkat Infrastruktur
Halaman **Perangkat** (`/perangkat`) menjadi pusat pencatatan seluruh aset infrastruktur, mulai dari server fisik, VM, router, switch, access point, hingga workstation. Gunakan kotak pencarian serta filter kategori, lokasi, atau status untuk menemukan perangkat dengan cepat.

### 5.2 Wizard Tambah & Ubah Perangkat (`Device Wizard Drawer`)
Klik **Tambah Perangkat** atau tombol edit di `/perangkat` untuk membuka wizard pengisian data identitas, IP/hostname, lokasi, metode monitoring (ICMP/SNMP/Exporter), dan kredensial. Uji konektivitas bisa langsung dijalankan sebelum disimpan agar perangkat terhubung mulus ke Prometheus, Blackbox, atau LibreNMS.

### 5.3 Detail Kesehatan Perangkat (`Device Health Drawer`), Mode Pemeliharaan & Arsip
Klik nama perangkat di `/perangkat` atau `/peta` untuk membuka panel kesehatan lengkap (ping, CPU/RAM/disk, port, dan riwayat alert). Gunakan ikon kunci pas untuk menyalakan **Mode Pemeliharaan** berbatas waktu (`30 mnt` hingga `24 jam`) agar alarm dan Telegram ditahan sementara saat perbaikan, atau gunakan fitur arsip/pulihkan agar riwayat inventaris tidak hilang.

---

## 6. Alert & Panduan Penyelesaian (`/alert`)

### 6.1 Daftar Alert Aktif Real-Time
Menu **Alert** (`/alert`) menampilkan semua peringatan gangguan aktif dari Prometheus/Alertmanager dan pengecekan sistem beserta tingkat keparahan (*critical*/*warning*), target, dan waktu mulai. Daftar ini memudahkan tim memprioritaskan gangguan yang paling mendesak.

### 6.2 Panduan & Opsi Penyelesaian (Playbook Masalah)
Pada setiap alert aktif terdapat tombol **Panduan** berisi penjelasan singkat masalah dan opsi langkah perbaikan. Admin dapat menambah, mengubah, atau menonaktifkan playbook lewat tab **Panduan & Opsi Penyelesaian** agar penanganan insiden tim IT tetap konsisten.

### 6.3 Validasi & Pencatatan Penanganan Alert
Lewat tab **Validasi**, Admin dapat mencatat alasan dan tindak lanjut pada alert yang sudah dicek atau dianggap kondisi wajar/pemeliharaan. Catatan ini menjadi jejak audit supaya gangguan nyata mudah dibedakan dari alarm palsu.

---

## 7. Laporan (`/laporan`)

### 7.1 Pusat Laporan SLA/Uptime, Rekap Insiden, Cetak PDF & Ekspor CSV
Halaman **Laporan** (`/laporan`) menyediakan ringkasan operasional untuk periode `24 Jam`, `7 Hari`, dan `30 Hari`, mencakup SLA/Uptime (%), target SLA ≥ 99%, jumlah insiden, MTTR, pemisahan SLA VM vs Web, dan riwayat penanganan. Admin bisa langsung menekan **Cetak / Simpan PDF** untuk laporan rapi A4 atau **Unduh CSV** bila perlu diolah lagi.

---

## 8. Autentikasi & Kontrol Akses (`/login` & `/pengguna`)

### 8.1 Login & Manajemen Sesi
Akses aplikasi dilindungi halaman `/login` menggunakan akun username/password dengan token JWT yang tersimpan aman di HTTP-only cookie. Klik tombol keluar di sidebar saat selesai menggunakan aplikasi.

### 8.2 Pemisahan Peran (Admin vs Non-Admin)
Pengguna **Admin** punya akses penuh termasuk `/telemetri`, `/peta`, `/perangkat`, `/pengguna`, pengaturan playbook di `/alert`, `/pengaturan`, dan **Asisten AI**. Pengguna biasa (**Pengamat**) hanya bisa memantau **Ringkasan**, **Website**, **Alert**, dan **Laporan** agar konfigurasi penting tetap aman.

### 8.3 Manajemen Pengguna (`/pengguna`) & Ubah Kata Sandi Mandiri
Admin mengelola akun staf melalui menu **Pengguna** (`/pengguna`), termasuk tambah akun, ubah peran, nonaktifkan akun (dengan proteksi agar admin terakhir tidak terkunci), dan reset kata sandi. Semua pengguna juga bisa mengganti kata sandi sendiri kapan saja lewat ikon kunci di pojok kanan atas.

---

## 9. Asisten AI Monitora

### 9.1 Tanya Jawab & Identitas Asisten AI
Asisten AI resmi khusus Admin di aplikasi Monitora bernama **Piter**, yang bertugas membantu segala hal seputar aplikasi Monitora: cara pakai fitur, status perangkat dan alert aktif, panduan perbaikan, hingga isi dokumen SOP. Cukup klik tombol **Asisten AI** di pojok kanan bawah halaman mana saja untuk mulai bertanya dengan bahasa sehari-hari.

### 9.2 Bahan Panduan (Dokumen SOP RAG)
Di dalam panel **Asisten AI**, buka tab **Bahan Panduan (RAG)** untuk mengunggah dokumen SOP internal kantor berformat PDF, DOCX, TXT, atau MD. Dokumen akan otomatis dipecah per sub-judul dan diindeks ke `pgvector` agar jawaban asisten sesuai prosedur kantor.

### 9.3 Asisten AI Agentic (Baca Grafik & Kelola Web/Perangkat)
Kemampuan **Asisten AI Agentic** memungkinkan asisten membaca grafik telemetri Website serta Perangkat Jaringan secara langsung lalu menampilkan mini-grafik interaktif di dalam chat. Untuk menambah, mengubah, atau menghapus data Website/VM maupun Perangkat, asisten selalu membuat kartu konfirmasi **Setujui & Simpan / Batalkan** terlebih dahulu—database baru berubah setelah Admin menyetujuinya.

### 9.4 Diagnosa AI 1-Klik, RCA Topologi, Live Probe & Laporan Piket
Admin dapat menekan tombol **Diagnosa AI** langsung dari alert, denah, website, atau drawer perangkat untuk menjalankan analisis akar masalah (RCA hulu vs dampak hilir) dan uji koneksi *live* (ping, Exporter, HTTP/SSL, RTSP CCTV, serta error port SNMP). Asisten juga membantu menyusun **Laporan Piket Harian (24 Jam)** atau **Mingguan (7 Hari)** siap salin ke WA/Telegram di `/laporan`, serta menyiapkan proposal penyimpanan solusi baru ke katalog panduan `/alert`.

---

## 10. Pengaturan Sistem, Retensi Thanos & Telegram (`/pengaturan`)

### 10.1 Tiga Tab Pengaturan & Paket Penyimpanan Riwayat
Halaman **Pengaturan** (`/pengaturan`) dibagi menjadi 3 tab sederhana: **Penyimpanan Riwayat**, **Notifikasi Telegram**, dan **Pantauan IP per Port**. Pada tab Penyimpanan Riwayat, Admin cukup memilih salah satu paket siap pakai—**Hemat Ruang Disk**, **Standar Laporan 3 Bulan** (disarankan), atau **Arsip Detail Maksimal**—atau membuka lipatan **Sesuaikan rincian sendiri** dengan peringatan dampak disk/penghapusan otomatis. Catatan: tahap peringkasan Thanos baku di 2 lapis (`5m` dan `1h`), yang bisa diubah bebas adalah frekuensi rekam mentah (`15s`–`5m`) dan umur simpan tiap lapisnya.

### 10.2 Ringkasan Status Sinkronisasi Mesin & Validasi Mandiri
Di bagian bawah tab Penyimpanan Riwayat terdapat status ringkas (`Tersinkron` atau `Perlu dicek`) yang membandingkan isi database dengan kondisi aktual di Prometheus dan Thanos Compact. Tekan **Cek Ulang** atau buka **Lihat rincian teknis** untuk memeriksa sendiri perintah validasi manualnya di server.

### 10.3 Konfigurasi Notifikasi Telegram
Tab **Notifikasi Telegram** dipakai untuk mengatur Bot Token (tersimpan terenkripsi), Chat ID/ID Grup, jeda anti-spam, serta jenis kabar yang dikirim (ISP putus/pulih, insiden perangkat, dan perubahan IP di balik Hub). Setelah disimpan, tekan **Kirim Pesan Tes** untuk memastikan notifikasi masuk ke grup.

---

## 11. Deteksi IP Baru & Kehilangan IP Lama di Balik Hub

### 11.1 Pelacakan ARP SNMP & Verifikasi Ping
Fitur ini memantau perangkat di balik Hub unmanaged atau port LAN MikroTik dengan membaca tabel ARP SNMP (`ipNetToMediaTable`) secara berkala. Perubahan IP baru muncul, hilang/dicabut, atau tersambung kembali diverifikasi dengan ping ICMP sebanyak 2 siklus agar tidak memicu laporan palsu, lalu ditampilkan lengkap dengan ekspor **CSV & PDF** di tab ketiga `/laporan`.

### 11.2 Filter Centang Per-Port MikroTik (`track_ip_changes`)
Di tab **Pantauan IP per Port** halaman `/pengaturan`, centang port LAN yang mengarah ke Hub kerja, ruang server, atau CCTV. Biarkan port **WAN/ISP** tidak dicentang (agar tidak mencatat IP publik) dan matikan port **Wi-Fi tamu** bila tidak ingin laporan dipenuhi keluar-masuknya HP tamu.
