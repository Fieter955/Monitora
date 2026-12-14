import hashlib
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from core.exceptions import DuplicateDataError, InvalidArgumentError, NotFoundError
from models.alert_playbook import (
    AlertProblemCategory,
    AlertProblemType,
    AlertResolution,
    AlertResolutionOption,
)
from models.device import Device, DeviceKind
from models.user import User
from schemas.alert_playbook import (
    AlertProblemTypeCreate,
    AlertProblemTypeUpdate,
    AlertResolutionCreate,
    AlertResolutionRead,
    AlertResolutionSummary,
    SelectedResolutionOption,
)

SERVICE_KINDS = frozenset(
    {
        DeviceKind.LINUX_SERVER.value,
        DeviceKind.WINDOWS_SERVER.value,
        DeviceKind.WEBSITE.value,
    }
)
VIEWER_VISIBLE_ALERT_CODES = frozenset(
    {
        "WebsiteTidakTersedia",
        "SertifikatSegeraBerakhir",
    }
)

DEFAULT_ALERT_PLAYBOOKS: tuple[dict, ...] = (
    # --- Kategori: Jaringan & Koneksi (8) ---
    {
        "alert_code": "PerangkatJaringanTidakTerjangkau",
        "title": "Perangkat jaringan tidak terjangkau",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "critical",
        "description": "Router, switch, atau access point tidak merespons pemeriksaan SNMP maupun koneksi manajemen.",
        "sort_order": 10,
        "options": (
            (
                "Periksa sumber daya listrik, adaptor, atau UPS perangkat",
                "Pastikan perangkat dalam kondisi menyala dan indikator daya pada panel depan/UPS normal.",
            ),
            (
                "Periksa kabel UTP / fiber optik dan port uplink pada switch/router",
                "Pastikan konektor RJ45/SFP terpasang rapat, lampu link menyala, dan tidak ada kabel tertekuk atau putus.",
            ),
            (
                "Restart perangkat jaringan secara fisik",
                "Matikan daya selama 15-30 detik lalu nyalakan kembali jika perangkat mengalami hang.",
            ),
            (
                "Periksa IP manajemen, VLAN, dan kredensial SNMP perangkat",
                "Cocokkan alamat IP manajemen, routing, dan community/user SNMP dengan profil kredensial di Monitora.",
            ),
        ),
    },
    {
        "alert_code": "PerangkatLANOffline",
        "title": "Perangkat LAN offline",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "critical",
        "description": "Perangkat di jaringan lokal tidak merespons ICMP ping dari server monitoring.",
        "sort_order": 20,
        "options": (
            (
                "Pastikan perangkat dalam kondisi menyala (bukan mati atau mode sleep)",
                "Cek tombol daya / layar perangkat serta pengaturan power saving pada komputer target.",
            ),
            (
                "Cek kabel LAN, patch panel, atau koneksi Wi-Fi perangkat",
                "Pastikan kabel jaringan terhubung ke port switch yang aktif atau SSID Wi-Fi tersambung.",
            ),
            (
                "Cek status port switch dan kemungkinan konflik IP / DHCP",
                "Verifikasi apakah perangkat mendapat IP yang sesuai dan tidak bentrok dengan perangkat lain.",
            ),
            (
                "Periksa firewall lokal perangkat yang memblokir ICMP ping",
                "Izinkan ICMP Echo Request pada Windows Defender Firewall / iptables agar monitoring dapat menjangkau target.",
            ),
        ),
    },
    {
        "alert_code": "PortWajibTerputus",
        "title": "Port wajib terputus",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "critical",
        "description": "Port switch/router yang ditandai sebagai koneksi wajib terdeteksi dalam kondisi down.",
        "sort_order": 30,
        "options": (
            (
                "Cek fisik kabel dan konektor RJ45/SFP pada port terkait",
                "Periksa kondisi fisik kabel patch cord dan pastikan klip pengunci RJ45/SFP tidak longgar.",
            ),
            (
                "Pastikan perangkat di ujung seberang menyala dan tidak hang",
                "Cek kondisi switch/server/AP yang terhubung ke port tersebut.",
            ),
            (
                "Uji ganti kabel patch cord atau pindah sementara ke port cadangan",
                "Gunakan kabel lain yang dipastikan bagus untuk mengisolasi kerusakan port atau kabel.",
            ),
            (
                "Periksa status admin port (shutdown/err-disabled) di switch/router",
                "Masuk ke antarmuka switch/router dan aktifkan ulang interface jika ter-disable otomatis.",
            ),
        ),
    },
    {
        "alert_code": "PerangkatAsingTerdeteksi",
        "title": "Perangkat asing terdeteksi",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "warning",
        "description": "Port cadangan yang seharusnya kosong tiba-tiba aktif dan mendeteksi perangkat terhubung.",
        "sort_order": 40,
        "options": (
            (
                "Identifikasi fisik perangkat yang tercolok pada port cadangan tersebut",
                "Telusuri kabel dari nomor port switch terkait menuju meja/ruangan atau cek MAC address di switch.",
            ),
            (
                "Verifikasi apakah perangkat resmi dari tim IT atau pegawai terkait",
                "Konfirmasi dengan penanggung jawab ruangan apakah ada penambahan perangkat baru.",
            ),
            (
                "Ubah status port menjadi koneksi wajib di menu Perangkat",
                "Jika perangkat resmi dan permanen, perbarui ekspektasi port di Monitora agar tidak memicu alert ulang.",
            ),
            (
                "Cabut kabel atau nonaktifkan (shutdown) port jika tidak dikenal",
                "Amankan jaringan dengan memutus akses perangkat yang tidak memiliki izin.",
            ),
        ),
    },
    {
        "alert_code": "LinkWANPutus",
        "title": "Link WAN terputus",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "critical",
        "description": "Interface WAN pada router gateway terdeteksi dalam status down.",
        "sort_order": 50,
        "options": (
            (
                "Periksa lampu indikator modem/ONT ISP (LOS / PON / Internet)",
                "Jika lampu LOS berkedip merah, kemungkinan terdapat gangguan fiber optik dari sisi ISP.",
            ),
            (
                "Cek kabel koneksi antara modem ISP dan port WAN router gateway",
                "Pastikan kabel UTP/SFP antara perangkat modem ISP dan router MikroTik terpasang baik.",
            ),
            (
                "Restart modem ISP dan periksa status interface WAN di MikroTik",
                "Lakukan power cycle modem selama 30 detik lalu cek apakah interface kembali up.",
            ),
            (
                "Hubungi penyedia layanan internet (ISP) untuk gangguan jalur fisik",
                "Laporkan nomor pelanggan beserta status indikator modem ke pusat bantuan ISP.",
            ),
        ),
    },
    {
        "alert_code": "GangguanISP",
        "title": "Gangguan ISP terindikasi",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "critical",
        "description": "Router gateway lokal aktif, tetapi koneksi menuju target IP internet publik gagal dijangkau.",
        "sort_order": 60,
        "options": (
            (
                "Uji ping/traceroute dari router gateway ke IP publik (1.1.1.1 / 8.8.8.8)",
                "Identifikasi di hop mana paket data mulai terhenti (gateway lokal, modem, atau jaringan ISP).",
            ),
            (
                "Periksa status PPPoE, IP statis, dan default route di MikroTik",
                "Pastikan dial PPPoE tersambung dan gateway route utama berstatus reachable.",
            ),
            (
                "Restart modem ISP atau alihkan ke jalur internet cadangan (failover)",
                "Aktifkan koneksi backup sementara agar operasional kantor tetap berjalan.",
            ),
            (
                "Laporkan tiket gangguan ke pihak ISP terkait",
                "Sertakan hasil traceroute dan waktu mulai gangguan saat melapor ke ISP.",
            ),
        ),
    },
    {
        "alert_code": "GangguanDNS",
        "title": "Layanan DNS bermasalah",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "warning",
        "description": "Koneksi IP ke internet aktif, tetapi proses resolusi nama domain (DNS) gagal.",
        "sort_order": 70,
        "options": (
            (
                "Periksa konfigurasi DNS server pada MikroTik dan DHCP Server",
                "Pastikan alamat DNS primer dan sekunder pada router serta distribusi DHCP sudah benar.",
            ),
            (
                "Uji resolusi domain dengan nslookup/dig ke resolver alternatif",
                "Bandingkan hasil query ke resolver lokal dengan 1.1.1.1 atau 8.8.8.8.",
            ),
            (
                "Flush DNS cache pada router gateway",
                "Bersihkan cache DNS di MikroTik (/ip dns cache flush) untuk membuang record yang korup/kadaluarsa.",
            ),
            (
                "Ganti sementara upstream DNS ke resolver publik yang sehat",
                "Arahkan DNS router ke 1.1.1.1 / 8.8.8.8 jika DNS bawaan ISP sedang bermasalah.",
            ),
        ),
    },
    {
        "alert_code": "DataJaringanTerlambat",
        "title": "Data jaringan terlambat",
        "category": AlertProblemCategory.NETWORK.value,
        "default_severity": "warning",
        "description": "Data sinkronisasi status port/perangkat dari LibreNMS atau SNMP worker tidak terbarui tepat waktu.",
        "sort_order": 80,
        "options": (
            (
                "Periksa status worker sinkronisasi jaringan (network-worker)",
                "Cek log container/service network-worker untuk memastikan proses polling berjalan tanpa error.",
            ),
            (
                "Periksa koneksi antara backend Monitora dan layanan LibreNMS/SNMP",
                "Pastikan API LibreNMS atau agent SNMP dapat diakses oleh server monitoring.",
            ),
            (
                "Pastikan kredensial SNMP perangkat belum berubah",
                "Cek kesesuaian community string atau user SNMP v3 pada perangkat terkait.",
            ),
            (
                "Restart layanan/container worker sinkronisasi",
                "Muat ulang worker agar jadwal polling kembali sinkron.",
            ),
        ),
    },
    # --- Kategori: Layanan Web & SSL (2) ---
    {
        "alert_code": "WebsiteTidakTersedia",
        "title": "Website tidak tersedia",
        "category": AlertProblemCategory.WEB.value,
        "default_severity": "critical",
        "description": "Pemeriksaan HTTP/HTTPS (Blackbox probe) gagal menjangkau website atau mengembalikan status error.",
        "sort_order": 90,
        "options": (
            (
                "Periksa dan restart web server / reverse proxy (Nginx / Apache / IIS / Docker)",
                "Cek apakah service web server aktif dan tidak mengalami crash atau konfigurasi error.",
            ),
            (
                "Periksa status backend aplikasi serta koneksi ke database",
                "Pastikan service aplikasi (API/PHP-FPM/Node/Python) berjalan dan database dapat dihubungi.",
            ),
            (
                "Periksa error log aplikasi, port layanan (80/443), dan aturan firewall",
                "Telusuri log error terbaru serta pastikan port HTTP/HTTPS terbuka untuk server monitoring.",
            ),
            (
                "Periksa domain/DNS dan validitas sertifikat SSL",
                "Pastikan record DNS mengarah ke IP server yang benar dan sertifikat TLS tidak kedaluwarsa.",
            ),
            (
                "Eskalasi ke tim pengembang aplikasi / penyedia hosting",
                "Kirimkan tangkapan error log dan status HTTP (502/503/500/timeout) ke pengelola aplikasi.",
            ),
        ),
    },
    {
        "alert_code": "SertifikatSegeraBerakhir",
        "title": "Sertifikat segera berakhir",
        "category": AlertProblemCategory.WEB.value,
        "default_severity": "warning",
        "description": "Masa berlaku sertifikat TLS/SSL website tersisa kurang dari 14 hari.",
        "sort_order": 100,
        "options": (
            (
                "Jalankan pembaruan sertifikat otomatis (Certbot / ACME / Let's Encrypt)",
                "Jalankan perintah renew (mis. `certbot renew`) dan pastikan cron/timer auto-renew aktif.",
            ),
            (
                "Unggah dan pasang sertifikat SSL baru dari penyedia sertifikat",
                "Untuk sertifikat komersial/wildcard, perbarui file cert & private key pada konfigurasi web server.",
            ),
            (
                "Reload web server / reverse proxy dan verifikasi masa berlaku HTTPS",
                "Jalankan reload Nginx/Apache lalu cek tanggal kedaluwarsa baru melalui browser atau openssl.",
            ),
        ),
    },
    # --- Kategori: Server & Resource (8) ---
    {
        "alert_code": "TargetTidakTerjangkau",
        "title": "Target tidak terjangkau",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "critical",
        "description": "Prometheus gagal mengambil metrik dari exporter server/target (up == 0).",
        "sort_order": 110,
        "options": (
            (
                "Periksa apakah server/VM menyala dan dapat dijangkau via ping/SSH/RDP",
                "Cek kondisi VM di hypervisor (Proxmox/ESXi) atau fisik server di ruang server.",
            ),
            (
                "Periksa status service exporter (node_exporter / windows_exporter)",
                "Pastikan daemon/service exporter berjalan aktif pada OS target.",
            ),
            (
                "Periksa firewall host/jaringan pada port exporter (9100 / 9182)",
                "Pastikan server Monitora diizinkan mengakses port metrik exporter.",
            ),
            (
                "Restart exporter atau server bila sistem mengalami hang",
                "Jalankan ulang service exporter terlebih dahulu sebelum melakukan reboot server.",
            ),
        ),
    },
    {
        "alert_code": "PenggunaanCPUtinggi",
        "title": "Penggunaan CPU tinggi",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "warning",
        "description": "Beban rata-rata CPU melebihi 80% selama lebih dari 2 menit.",
        "sort_order": 120,
        "options": (
            (
                "Identifikasi proses pemakan CPU tertinggi (top/htop/Task Manager)",
                "Catat nama proses, PID, dan aplikasi yang memicu lonjakan pemakaian CPU.",
            ),
            (
                "Cek apakah sedang berjalan backup, cron job, atau query berat terjadwal",
                "Pastikan lonjakan bukan disebabkan oleh tugas pemeliharaan rutin yang wajar.",
            ),
            (
                "Optimasi atau jadwalkan ulang proses berat di luar jam sibuk",
                "Pindahkan jadwal backup/sinkronisasi batch ke malam hari.",
            ),
            (
                "Pantau grafik telemetri untuk memastikan beban kembali turun",
                "Buka menu Telemetri untuk melihat tren CPU selama 1-6 jam terakhir.",
            ),
        ),
    },
    {
        "alert_code": "PenggunaanCPUKritis",
        "title": "Penggunaan CPU kritis",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "critical",
        "description": "Beban CPU melewati ambang kritis (> 95%), berisiko membuat layanan tidak responsif.",
        "sort_order": 130,
        "options": (
            (
                "Hentikan atau restart proses/layanan yang mengalami loop atau hang",
                "Segera hentikan proses bermasalah yang menghabiskan hampir seluruh core CPU.",
            ),
            (
                "Batasi trafik atau worker aplikasi sementara untuk menstabilkan server",
                "Terapkan rate limit atau kurangi jumlah worker agar CPU tidak jenuh.",
            ),
            (
                "Restart VM/server jika sistem tidak lagi responsif",
                "Lakukan reboot terkontrol melalui konsol hypervisor jika SSH/RDP macet.",
            ),
            (
                "Rencanakan penambahan alokasi vCPU pada hypervisor (Proxmox/ESXi)",
                "Jika beban tinggi terjadi berulang pada jam kerja, tingkatkan kapasitas core CPU.",
            ),
        ),
    },
    {
        "alert_code": "PenggunaanMemoriTinggi",
        "title": "Penggunaan memori tinggi",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "warning",
        "description": "Pemakaian RAM melampaui 85% dari total memori fisik yang tersedia.",
        "sort_order": 140,
        "options": (
            (
                "Periksa aplikasi atau container dengan konsumsi RAM terbesar",
                "Gunakan `ps aux --sort=-%mem` / `docker stats` / Resource Monitor untuk melihat pemakaian RAM.",
            ),
            (
                "Cek indikasi memory leak dan jadwalkan restart layanan terkait",
                "Jika pemakaian RAM terus naik tanpa turun, lakukan restart layanan pada waktu aman.",
            ),
            (
                "Evaluasi batas memori (limit/cache) pada database atau web server",
                "Sesuaikan konfigurasi buffer pool database atau memory limit container.",
            ),
        ),
    },
    {
        "alert_code": "PenggunaanMemoriKritis",
        "title": "Penggunaan memori kritis",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "critical",
        "description": "Pemakaian RAM melampaui 95%, berisiko memicu OOM Killer yang mematikan aplikasi.",
        "sort_order": 150,
        "options": (
            (
                "Segera restart layanan/aplikasi yang mengalami lonjakan memori",
                "Bebaskan RAM secepatnya sebelum kernel menghentikan proses penting secara paksa.",
            ),
            (
                "Bersihkan cache sementara atau hentikan proses non-kritis",
                "Matikan sementara service sekunder agar layanan utama tetap hidup.",
            ),
            (
                "Tambah kapasitas RAM / swap pada server atau VM",
                "Ajukan penambahan alokasi memori di Proxmox/ESXi sesuai kebutuhan beban kerja.",
            ),
        ),
    },
    {
        "alert_code": "RuangDiskMenipis",
        "title": "Ruang disk menipis",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "warning",
        "description": "Sisa kapasitas penyimpanan pada partisi aktif kurang dari 15%.",
        "sort_order": 160,
        "options": (
            (
                "Bersihkan file log lama, cache aplikasi, dan file sementara (/var/log, temp)",
                "Gunakan `du -sh` / WinDirStat untuk menemukan folder terbesar dan hapus file yang tidak diperlukan.",
            ),
            (
                "Hapus backup lama atau image/container Docker yang tidak terpakai",
                "Jalankan pembersihan arsip lama dan `docker system prune` secara hati-hati.",
            ),
            (
                "Pindahkan arsip data ke penyimpanan eksternal / NAS",
                "Relokasi file laporan atau rekaman lama dari disk sistem ke storage arsip.",
            ),
            (
                "Rencanakan ekspansi kapasitas partisi disk",
                "Jadwalkan penambahan ukuran virtual disk bila pertumbuhan data memang wajar.",
            ),
        ),
    },
    {
        "alert_code": "RuangDiskKritis",
        "title": "Ruang disk kritis",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "critical",
        "description": "Sisa ruang disk kurang dari 5%. Aplikasi dan database berisiko gagal menulis data.",
        "sort_order": 170,
        "options": (
            (
                "Segera kosongkan ruang disk darurat (truncate log besar / hapus file temp)",
                "Kosongkan file log berukuran gigabyte tanpa menghapus file yang sedang dibuka proses (`truncate -s 0`).",
            ),
            (
                "Hentikan sementara proses yang menulis data masif ke partisi penuh",
                "Cegah disk mencapai 100% penuh yang dapat merusak transaksi database.",
            ),
            (
                "Periksa integritas database dan layanan setelah ruang kembali tersedia",
                "Restart layanan yang sempat gagal menulis dan pastikan aplikasi berjalan normal.",
            ),
            (
                "Lakukan penambahan ukuran disk VM/partisi segera",
                "Perbesar volume disk pada hypervisor dan lakukan resize filesystem.",
            ),
        ),
    },
    {
        "alert_code": "ServiceWindowsBerhenti",
        "title": "Service Windows berhenti",
        "category": AlertProblemCategory.SERVER.value,
        "default_severity": "warning",
        "description": "Layanan (Windows Service) yang dipantau tidak berada pada status running.",
        "sort_order": 180,
        "options": (
            (
                "Buka services.msc dan jalankan ulang (Start) service yang berhenti",
                "Verifikasi apakah service dapat berjalan kembali dengan normal.",
            ),
            (
                "Periksa Event Viewer (Application/System Log) untuk mencari penyebab crash",
                "Catat kode error atau pesan kegagalan sebelum dan saat service berhenti.",
            ),
            (
                "Pastikan dependensi service dan akun Log On masih valid",
                "Cek apakah password akun service kedaluwarsa atau service pendukung sedang mati.",
            ),
            (
                "Atur kebijakan Recovery otomatis pada properti service",
                "Aktifkan opsi Restart the Service pada tab Recovery agar service pulih otomatis.",
            ),
        ),
    },
    # --- Kategori: CCTV & Lainnya (1) ---
    {
        "alert_code": "StreamCCTVTerputus",
        "title": "Stream CCTV terputus",
        "category": AlertProblemCategory.CCTV.value,
        "default_severity": "critical",
        "description": "Kamera CCTV gagal melakukan handshake RTSP atau aliran video tidak tersedia.",
        "sort_order": 190,
        "options": (
            (
                "Cek daya kamera CCTV (adaptor / switch PoE) dan koneksi kabel jaringan",
                "Pastikan port PoE menyuplai daya dengan benar dan indikator link kamera menyala.",
            ),
            (
                "Restart kamera CCTV secara fisik atau melalui antarmuka web kamera",
                "Lakukan reboot kamera untuk memulihkan daemon RTSP yang macet.",
            ),
            (
                "Verifikasi URL RTSP, port, serta username/password kamera",
                "Pastikan stream URL di Monitora sesuai dengan profil RTSP aktif dan kredensial terbaru.",
            ),
            (
                "Cek kondisi NVR atau switch jika beberapa kamera terputus bersamaan",
                "Periksa uplink switch atau kapasitas NVR apabila gangguan terjadi massal.",
            ),
        ),
    },
)


def build_alert_fingerprint(
    alert_code: str, instance: str, active_since: datetime | None
) -> str:
    code = (alert_code or "").strip() or "unknown"
    inst = (instance or "").strip() or "-"
    since = active_since.isoformat() if active_since is not None else ""
    raw = f"{code}|{inst}|{since}"
    if len(raw) <= 255:
        return raw
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]
    return f"{code[:80]}|{digest}"


def ensure_default_playbooks(db: Session) -> None:
    count = db.scalar(select(func.count()).select_from(AlertProblemType))
    if count and count > 0:
        return
    for item in DEFAULT_ALERT_PLAYBOOKS:
        problem = AlertProblemType(
            alert_code=item["alert_code"],
            title=item["title"],
            category=item["category"],
            default_severity=item["default_severity"],
            description=item["description"],
            is_active=True,
            sort_order=item["sort_order"],
        )
        for idx, (opt_title, opt_steps) in enumerate(item["options"], start=1):
            problem.options.append(
                AlertResolutionOption(
                    title=opt_title,
                    steps=opt_steps,
                    sort_order=idx * 10,
                    is_active=True,
                )
            )
        db.add(problem)
    db.commit()


def list_playbooks(
    db: Session,
    *,
    category: str | None = None,
    search: str | None = None,
    include_inactive: bool = False,
) -> list[AlertProblemType]:
    ensure_default_playbooks(db)
    query = select(AlertProblemType).options(selectinload(AlertProblemType.options))
    if not include_inactive:
        query = query.where(AlertProblemType.is_active.is_(True))
    if category and category != "all":
        query = query.where(AlertProblemType.category == category)
    if search and search.strip():
        needle = f"%{search.strip()}%"
        query = query.where(
            or_(
                AlertProblemType.title.ilike(needle),
                AlertProblemType.alert_code.ilike(needle),
                AlertProblemType.description.ilike(needle),
            )
        )
    query = query.order_by(AlertProblemType.sort_order, AlertProblemType.title)
    return list(db.scalars(query))


def _get_playbook_or_404(db: Session, problem_id: int) -> AlertProblemType:
    problem = db.scalar(
        select(AlertProblemType)
        .options(selectinload(AlertProblemType.options))
        .where(AlertProblemType.id == problem_id)
    )
    if problem is None:
        raise NotFoundError("Masalah alert tidak ditemukan")
    return problem


def _check_duplicate_alert_code(
    db: Session, alert_code: str, *, exclude_id: int | None = None
) -> None:
    query = select(AlertProblemType).where(
        func.lower(AlertProblemType.alert_code) == alert_code.casefold()
    )
    if exclude_id is not None:
        query = query.where(AlertProblemType.id != exclude_id)
    if db.scalar(query) is not None:
        raise DuplicateDataError("Kode alert sudah terdaftar dalam panduan")


def create_playbook(db: Session, payload: AlertProblemTypeCreate) -> AlertProblemType:
    ensure_default_playbooks(db)
    _check_duplicate_alert_code(db, payload.alert_code)
    problem = AlertProblemType(
        alert_code=payload.alert_code,
        title=payload.title,
        category=payload.category,
        default_severity=payload.default_severity,
        description=payload.description,
        is_active=payload.is_active,
        sort_order=payload.sort_order,
    )
    for idx, opt in enumerate(payload.options, start=1):
        problem.options.append(
            AlertResolutionOption(
                title=opt.title,
                steps=opt.steps,
                sort_order=opt.sort_order or idx * 10,
                is_active=opt.is_active,
            )
        )
    db.add(problem)
    db.commit()
    return _get_playbook_or_404(db, problem.id)


def update_playbook(
    db: Session, problem_id: int, payload: AlertProblemTypeUpdate
) -> AlertProblemType:
    problem = _get_playbook_or_404(db, problem_id)
    _check_duplicate_alert_code(db, payload.alert_code, exclude_id=problem_id)

    problem.alert_code = payload.alert_code
    problem.title = payload.title
    problem.category = payload.category
    problem.default_severity = payload.default_severity
    problem.description = payload.description
    problem.is_active = payload.is_active
    problem.sort_order = payload.sort_order

    existing_by_id = {opt.id: opt for opt in problem.options}
    retained_ids: set[int] = set()
    updated_options: list[AlertResolutionOption] = []

    for idx, opt_in in enumerate(payload.options, start=1):
        sort_val = opt_in.sort_order if opt_in.sort_order else idx * 10
        if opt_in.id is not None and opt_in.id in existing_by_id:
            opt = existing_by_id[opt_in.id]
            opt.title = opt_in.title
            opt.steps = opt_in.steps
            opt.sort_order = sort_val
            opt.is_active = opt_in.is_active
            retained_ids.add(opt.id)
            updated_options.append(opt)
        else:
            updated_options.append(
                AlertResolutionOption(
                    title=opt_in.title,
                    steps=opt_in.steps,
                    sort_order=sort_val,
                    is_active=opt_in.is_active,
                )
            )

    problem.options = updated_options
    db.commit()
    return _get_playbook_or_404(db, problem.id)


def delete_playbook(db: Session, problem_id: int) -> None:
    problem = _get_playbook_or_404(db, problem_id)
    db.delete(problem)
    db.commit()


def create_alert_resolution(
    db: Session, payload: AlertResolutionCreate, user: User
) -> AlertResolutionRead:
    ensure_default_playbooks(db)

    selected_snapshots: list[dict] = []
    if payload.selected_option_ids:
        opts = list(
            db.scalars(
                select(AlertResolutionOption).where(
                    AlertResolutionOption.id.in_(payload.selected_option_ids)
                )
            )
        )
        opts_by_id = {opt.id: opt for opt in opts}
        for opt_id in payload.selected_option_ids:
            opt = opts_by_id.get(opt_id)
            if opt is not None:
                selected_snapshots.append({"option_id": opt.id, "title": opt.title})

    for custom in payload.custom_options:
        cleaned = custom.strip()
        if cleaned:
            selected_snapshots.append({"option_id": None, "title": cleaned})

    if not selected_snapshots and not payload.notes:
        raise InvalidArgumentError(
            "Pilih minimal satu opsi penyelesaian atau isi catatan tindakan"
        )

    problem_type_id = payload.problem_type_id
    if problem_type_id is None and payload.alert_code:
        matched_problem = db.scalar(
            select(AlertProblemType).where(
                func.lower(AlertProblemType.alert_code) == payload.alert_code.casefold()
            )
        )
        if matched_problem is not None:
            problem_type_id = matched_problem.id

    device_id = payload.device_id
    if device_id is not None and db.get(Device, device_id) is None:
        device_id = None

    fingerprint = payload.alert_fingerprint or build_alert_fingerprint(
        payload.alert_code or payload.alert_name,
        payload.instance,
        None,
    )

    resolution = AlertResolution(
        alert_fingerprint=fingerprint,
        alert_code=payload.alert_code,
        alert_name=payload.alert_name,
        severity=payload.severity,
        instance=payload.instance,
        target_label=payload.target_label or payload.instance,
        device_id=device_id,
        problem_type_id=problem_type_id,
        selected_options=selected_snapshots,
        notes=payload.notes,
        resolved_by_id=user.id,
        resolved_by_name=user.full_name or user.username,
    )
    db.add(resolution)
    db.commit()
    db.refresh(resolution)
    return _to_resolution_read(resolution)


def _to_resolution_read(
    item: AlertResolution, *, sanitize_instance: bool = False
) -> AlertResolutionRead:
    options = [
        SelectedResolutionOption(
            option_id=entry.get("option_id"),
            title=str(entry.get("title", "")),
        )
        for entry in (item.selected_options or [])
        if entry.get("title")
    ]
    instance_val = (
        (item.target_label or "Layanan internal") if sanitize_instance else item.instance
    )
    return AlertResolutionRead(
        id=item.id,
        alert_fingerprint=item.alert_fingerprint,
        alert_code=item.alert_code,
        alert_name=item.alert_name,
        severity=item.severity,
        instance=instance_val,
        target_label=item.target_label,
        device_id=item.device_id,
        problem_type_id=item.problem_type_id,
        selected_options=options,
        notes=item.notes,
        resolved_by_name=item.resolved_by_name,
        resolved_at=item.resolved_at,
    )


def list_alert_resolutions(
    db: Session,
    *,
    is_admin: bool = True,
    search: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[AlertResolutionRead]:
    query = select(AlertResolution)
    if not is_admin:
        service_device_ids = select(Device.id).where(Device.kind.in_(SERVICE_KINDS))
        query = query.where(
            or_(
                AlertResolution.device_id.in_(service_device_ids),
                AlertResolution.alert_code.in_(VIEWER_VISIBLE_ALERT_CODES),
            )
        )
    if search and search.strip():
        needle = f"%{search.strip()}%"
        query = query.where(
            or_(
                AlertResolution.alert_name.ilike(needle),
                AlertResolution.alert_code.ilike(needle),
                AlertResolution.target_label.ilike(needle),
                AlertResolution.instance.ilike(needle),
                AlertResolution.notes.ilike(needle),
                AlertResolution.resolved_by_name.ilike(needle),
            )
        )
    query = query.order_by(AlertResolution.resolved_at.desc(), AlertResolution.id.desc())
    rows = list(db.scalars(query.offset(offset).limit(limit)))
    return [_to_resolution_read(row, sanitize_instance=not is_admin) for row in rows]


def get_latest_resolutions_by_fingerprint(
    db: Session, fingerprints: list[str]
) -> dict[str, AlertResolutionSummary]:
    unique_fps = [fp for fp in set(fingerprints) if fp]
    if not unique_fps:
        return {}
    rows = list(
        db.scalars(
            select(AlertResolution)
            .where(AlertResolution.alert_fingerprint.in_(unique_fps))
            .order_by(AlertResolution.resolved_at.desc(), AlertResolution.id.desc())
        )
    )
    summaries: dict[str, AlertResolutionSummary] = {}
    for row in rows:
        if row.alert_fingerprint in summaries:
            continue
        titles = [
            str(entry.get("title", ""))
            for entry in (row.selected_options or [])
            if entry.get("title")
        ]
        summaries[row.alert_fingerprint] = AlertResolutionSummary(
            id=row.id,
            resolved_by_name=row.resolved_by_name,
            resolved_at=row.resolved_at,
            selected_titles=titles,
            notes=row.notes,
        )
    return summaries
