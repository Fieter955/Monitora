# Panduan Aktivasi SNMP MikroTik & Troubleshooting Deploy Monitora

## 1. Aktivasi SNMP di MikroTik

```routeros
# 1. Menghidupkan fitur SNMP di MikroTik
/snmp set enabled=yes contact="Admin BTP" location="Balai Teknik Pantai"

# 2. Membuat password community 'public_v2' (Hanya-baca & khusus IP laptop/server 192.168.30.236)
/snmp community add name=mikrotik_monitora addresses=192.168.30.236/32 read-access=yes

# 3. Membuka izin firewall port UDP 161 khusus untuk laptop/server Monitora
/ip firewall filter add chain=input protocol=udp dst-port=161 src-address=192.168.30.236 action=accept comment="Allow SNMP from Monitora" place-before=1
```

---

## 2. Troubleshooting Deploy & Deteksi CPU/RAM/Disk MikroTik di Server

### Masalah A — Tampilan/perubahan belum muncul setelah `git pull` & `docker compose build`

- **Penyebab:**
  1. `git pull` gagal (`Aborting`) karena ada editan lokal pada file tracked di server (misalnya `backend/models/device.py`, `backend/services/librenms.py`, `infra/snmp/auth.yml`), sehingga server tertahan di commit lama.
  2. `docker compose build` atau `docker compose restart` hanya membangun image baru tanpa membuat ulang container yang sedang berjalan; container tetap memakai image lama sampai dibuat ulang (`up -d`).
  3. Cache browser atau cache resolusi DNS Nginx (`resolver 127.0.0.11 valid=10s`).

- **Solusi:**
  1. Cek commit aktif dan status file lokal di server:
     ```bash
     git log -1 --oneline
     git status --short
     ```
  2. Simpan sementara perubahan lokal tracked ke stash (tanpa `-u` agar `.env` tetap aman) lalu pull dari `origin/main`:
     ```bash
     git stash push -m "backup-sebelum-pull"
     git pull origin main
     ```
  3. Pastikan `SNMP_COMMUNITY` sudah diisi di `.env` server (dipakai entrypoint `snmp-exporter` di `compose.yaml` untuk merender `/tmp/auth.yml`):
     ```bash
     grep "^SNMP_COMMUNITY=" .env
     ```
  4. Rebuild dan buat ulang container aplikasi:
     ```bash
     docker compose up -d --build frontend backend network-worker snmp-exporter
     ```
  5. Setelah status container `healthy` (tunggu >10 detik agar DNS Nginx ter-refresh), lakukan *hard refresh* browser (`Ctrl + Shift + R`) atau cek isi build di dalam container:
     ```bash
     docker compose exec frontend grep -rn "Koneksi ISP" .next/
     ```

---

### Masalah B — CPU/RAM/Disk MikroTik belum terdeteksi meski sudah `docker compose build`

- **Penyebab:**
  1. Service `prometheus` di `compose.yaml` memakai image jadi (`image: quay.io/prometheus/prometheus:v3.11.3`), bukan `build:`, sehingga `docker compose build` melewatinya.
  2. Ketika perubahan hanya terjadi di `./infra/prometheus/prometheus.yml` atau `./infra/prometheus/rules.yml` (definisi service di `compose.yaml` tidak berubah), `docker compose up -d` membiarkan container `prometheus` lama tetap berjalan.
  3. `prometheus.yml` dan `rules.yml` di-mount sebagai *single-file bind mount*; saat `git pull` mengganti inode file di host, container `prometheus` lama masih membaca file inode lama (`module: [if_mib]` saja tanpa `hrDevice, hrStorage, system`), dan resolusi DNS internal Docker antarcontainer lama bisa ikut kedaluwarsa (`wget: bad address 'snmp-exporter:9116'`).

- **Solusi:**
  1. Buat ulang container `prometheus` agar bind-mount baru dan DNS jaringan internal terbaca, lalu restart `grafana`:
     ```bash
     docker compose up -d --force-recreate prometheus
     docker compose restart grafana
     ```
  2. Verifikasi di dalam container `prometheus` bahwa konfigurasi modul SNMP baru sudah aktif:
     ```bash
     docker compose exec prometheus grep -A6 "job_name: snmp" /etc/prometheus/prometheus.yml
     ```
     Pastikan muncul `module: [if_mib, hrDevice, hrStorage, system]`.
  3. Uji query `hrProcessorLoad` dan kesehatan target `snmp` setelah menunggu ~15–30 detik (1–2 siklus scrape):
     ```bash
     docker compose exec prometheus wget -qO- "http://127.0.0.1:9090/api/v1/query?query=hrProcessorLoad"
     docker compose exec prometheus wget -qO- "http://127.0.0.1:9090/api/v1/targets" | grep -o '"scrapePool":"snmp"[^}]*'
     ```
     Jika sehat, `targets` menampilkan `"health":"up","lastError":""` dan `hrProcessorLoad` mengembalikan nilai per core CPU (`hrDeviceIndex` 1–4 pada RB1100AHx4; nilai `"0"` wajar saat router idle).

---

## 3. Patokan Praktis Update Container di Server

| Jenis Perubahan Setelah `git pull` | Perintah yang Dijalankan |
| :--- | :--- |
| Kode aplikasi (`frontend/`, `backend/`) | `docker compose up -d --build frontend backend network-worker` |
| Config *single-file bind mount* (`infra/prometheus/*.yml`, `infra/nginx/default.conf`, `infra/alertmanager/*.yml`, `infra/blackbox/*.yml`) | `docker compose up -d --force-recreate <nama_service>` (misal `prometheus` atau `gateway`) |
| Dashboard Grafana di `infra/grafana/dashboards/` (mount per folder) | `docker compose restart grafana` |
