import type {MetricUnit, TelemetryPanel, TelemetryServiceCard} from "@/lib/types";

export interface LaypersonAlertGuide {
  plainTitle: string;
  meaning: string;
  impact: string;
  laypersonSteps: string[];
}

/** Kode alert yang relevan untuk ditampilkan pada katalog panduan akun Pengamat (non-IT). */
export const VIEWER_RELEVANT_ALERT_CODES = new Set<string>([
  "WebsiteTidakTersedia",
  "SertifikatSegeraBerakhir",
  "TargetTidakTerjangkau",
  "PenggunaanCPUtinggi",
  "PenggunaanCPUKritis",
  "PenggunaanMemoriTinggi",
  "PenggunaanMemoriKritis",
  "RuangDiskMenipis",
  "RuangDiskKritis",
  "ServiceWindowsBerhenti",
  "GangguanISP",
  "GangguanDNS",
]);

/** Kamus penjelasan bahasa sehari-hari untuk setiap kode gangguan Monitora. */
export const LAYPERSON_ALERT_GUIDES: Record<string, LaypersonAlertGuide> = {
  TargetTidakTerjangkau: {
    plainTitle: "Server Layanan Tidak Merespons",
    meaning:
      "Sistem pemantau tidak menerima jawaban dari server layanan ini selama lebih dari 1 menit.",
    impact:
      "Layanan website di dalamnya mungkin ikut tidak dapat dibuka, atau hanya program pemantaunya yang berhenti sementara.",
    laypersonSteps: [
      "Coba buka halaman website terkait untuk memastikan apakah layanan masih bisa dipakai bekerja.",
      "Klik tombol 'Salin Info ke WA Tim IT' agar teknisi segera memeriksa kondisi server layanan di ruang server.",
    ],
  },
  WebsiteTidakTersedia: {
    plainTitle: "Halaman Website Tidak Bisa Dibuka",
    meaning:
      "Alamat website gagal dimuat atau menampilkan pesan kesalahan saat diperiksa otomatis.",
    impact:
      "Pegawai maupun masyarakat untuk sementara belum dapat membuka atau memakai aplikasi website ini.",
    laypersonSteps: [
      "Tunggu 1–2 menit lalu tekan Perbarui untuk memastikan bukan gangguan jaringan sesaat.",
      "Salin info gangguan ini dan teruskan ke WhatsApp / Telegram Tim IT agar layanan web segera dihidupkan kembali.",
    ],
  },
  SertifikatSegeraBerakhir: {
    plainTitle: "Masa Berlaku Keamanan HTTPS Segera Berakhir",
    meaning:
      "Sertifikat pengaman gembok HTTPS pada alamat website ini akan habis masa berlakunya dalam waktu kurang dari 14 hari.",
    impact:
      "Saat ini website masih bisa dibuka normal, tetapi jika terlambat diperpanjang maka browser akan memunculkan peringatan 'Situs Tidak Aman'.",
    laypersonSteps: [
      "Layanan masih aman dipakai bekerja hari ini — tidak perlu panik.",
      "Teruskan pengingat ini ke Tim IT agar perpanjangan sertifikat HTTPS dijadwalkan sebelum tanggal berakhir.",
    ],
  },
  PenggunaanCPUtinggi: {
    plainTitle: "Beban Prosesor Server Layanan Mulai Padat",
    meaning:
      "Pemakaian prosesor (otak hitung) pada server layanan melewati 80% selama lebih dari 2 menit.",
    impact:
      "Website masih dapat diakses, tetapi mungkin terasa sedikit lebih lambat pada jam sibuk.",
    laypersonSteps: [
      "Layanan tetap bisa digunakan seperti biasa; hindari mengunggah berkas berukuran sangat besar bersamaan bila memungkinkan.",
      "Beri tahu Tim IT jika kelambatan berlangsung terus-menerus lebih dari 15 menit.",
    ],
  },
  PenggunaanCPUKritis: {
    plainTitle: "Beban Prosesor Server Layanan Sangat Penuh",
    meaning:
      "Pemakaian prosesor pada server layanan melampaui 95% (hampir habis).",
    impact:
      "Halaman website berisiko sangat lambat dibuka atau gagal memproses penyimpanan data sementara waktu.",
    laypersonSteps: [
      "Simpan pekerjaan Anda dan hindari menekan tombol kirim berulang-ulang jika halaman terasa lambat.",
      "Segera salin info gangguan ini ke Tim IT agar beban server layanan ditertibkan.",
    ],
  },
  PenggunaanMemoriTinggi: {
    plainTitle: "Memori Kerja (RAM) Server Layanan Mulai Padat",
    meaning:
      "Kapasitas memori kerja sementara (RAM) pada server layanan telah terpakai lebih dari 85%.",
    impact:
      "Aplikasi masih berjalan normal, namun ruang napas server mulai sempit apabila jumlah pengguna bertambah.",
    laypersonSteps: [
      "Aplikasi masih dapat digunakan; pantau apakah muncul kelambatan.",
      "Teruskan info ini ke Tim IT untuk pengecekan pemakaian memori layanan.",
    ],
  },
  PenggunaanMemoriKritis: {
    plainTitle: "Memori Kerja (RAM) Server Layanan Hampir Habis",
    meaning:
      "Pemakaian memori kerja (RAM) melampaui 95% sehingga server layanan berisiko menutup program secara mendadak.",
    impact:
      "Aplikasi website berisiko terputus tiba-tiba atau gagal memuat data.",
    laypersonSteps: [
      "Segera teruskan info gangguan ini ke Tim IT agar layanan dimulai ulang secara aman atau kapasitasnya ditambah.",
    ],
  },
  RuangDiskMenipis: {
    plainTitle: "Ruang Penyimpanan Data Mulai Menipis",
    meaning:
      "Sisa ruang penyimpanan file/database pada server layanan tinggal kurang dari 15%.",
    impact:
      "Website masih berjalan normal saat ini, tetapi ruang simpan perlu dibersihkan sebelum benar-benar penuh.",
    laypersonSteps: [
      "Layanan masih aman digunakan.",
      "Kirimkan info ini ke Tim IT agar file arsip/log lama dibersihkan secara terjadwal.",
    ],
  },
  RuangDiskKritis: {
    plainTitle: "Ruang Penyimpanan Data Hampir Penuh (< 5%)",
    meaning:
      "Sisa kapasitas penyimpanan pada server layanan tinggal kurang dari 5%.",
    impact:
      "Unggah dokumen baru atau penyimpanan data ke aplikasi berisiko gagal apabila ruang penyimpanan habis sepenuhnya.",
    laypersonSteps: [
      "Tunda unggah berkas berukuran besar untuk sementara.",
      "Segera salin info ini ke Tim IT untuk pembersihan darurat atau penambahan kapasitas penyimpanan.",
    ],
  },
  ServiceWindowsBerhenti: {
    plainTitle: "Program Pendukung di Server Windows Berhenti",
    meaning:
      "Salah satu layanan latar belakang (Windows Service) yang dipantau sedang tidak berjalan.",
    impact:
      "Fitur tertentu yang bergantung pada program tersebut mungkin tidak berjalan otomatis sampai dinyalakan kembali.",
    laypersonSteps: [
      "Teruskan info ini ke Tim IT untuk memastikan apakah program tersebut perlu dinyalakan kembali atau memang sengaja dihentikan.",
    ],
  },
  GangguanISP: {
    plainTitle: "Jalur Internet Utama Kantor (ISP) Sedang Gangguan",
    meaning:
      "Perangkat router di dalam kantor menyala normal, tetapi sambungan keluar menuju internet dari penyedia layanan (ISP) terputus.",
    impact:
      "Akses internet luar terhambat, namun aplikasi internal di jaringan lokal kantor umumnya tetap berjalan.",
    laypersonSteps: [
      "Periksa apakah lampu indikator merah (LOS) pada modem internet menyala berkedip.",
      "Koordinasikan dengan Tim IT untuk pelaporan tiket gangguan ke pihak penyedia internet (ISP).",
    ],
  },
  LinkWANPutus: {
    plainTitle: "Kabel Jalur Internet Utama Terputus",
    meaning:
      "Lubang port penerima internet utama pada router kantor terdeteksi tidak tersambung.",
    impact:
      "Seluruh koneksi internet kantor menuju luar terputus sampai sambungan modem ke router pulih.",
    laypersonSteps: [
      "Pastikan modem internet dari penyedia (ISP) dalam keadaan menyala (adaptor listrik tidak terlepas).",
      "Segera hubungi Tim IT untuk memeriksa kabel antara modem internet dan router utama.",
    ],
  },
  GangguanDNS: {
    plainTitle: "Pembacaan Alamat Website Internet (DNS) Bermasalah",
    meaning:
      "Jalur kabel internet sebenarnya aktif, tetapi sistem penerjemah nama alamat web (DNS) gagal merespons.",
    impact:
      "Pengguna kesulitan membuka alamat website luar menggunakan nama domain meski internet tampak tersambung.",
    laypersonSteps: [
      "Sampaikan info gangguan ini ke Tim IT agar pengaturan alamat DNS pada router kantor dialihkan ke server cadangan.",
    ],
  },
  PerangkatJaringanTidakTerjangkau: {
    plainTitle: "Perangkat Jaringan (Router / Switch / Wi-Fi) Tidak Terjangkau",
    meaning:
      "Perangkat pembagi jaringan di ruangan terkait tidak merespons pemeriksaan dari pusat monitoring.",
    impact:
      "Komputer, Wi-Fi, atau kamera CCTV di area ruangan tersebut kemungkinan ikut kehilangan koneksi jaringan.",
    laypersonSteps: [
      "Cek apakah listrik di ruangan tersebut menyala dan adaptor perangkat tidak tercabut.",
      "Teruskan lokasi perangkat ini ke Tim IT untuk pengecekan kabel dan daya di lapangan.",
    ],
  },
  PerangkatLANOffline: {
    plainTitle: "Perangkat Kantor Tidak Merespons (Mati / Terputus)",
    meaning:
      "Komputer atau perangkat lokal ini tidak menjawab panggilan koneksi (Ping) dari sistem pemantau.",
    impact:
      "Perangkat sedang dimatikan, masuk mode tidur (sleep), atau kabel LAN / Wi-Fi-nya terlepas.",
    laypersonSteps: [
      "Pastikan perangkat memang sedang dinyalakan dan tersambung ke Wi-Fi atau kabel LAN ruangan.",
      "Jika perangkat seharusnya menyala 24 jam, laporkan ke Tim IT.",
    ],
  },
  PortWajibTerputus: {
    plainTitle: "Kabel Jaringan Penting Terlepas / Mati",
    meaning:
      "Lubang port kabel pada switch/router yang ditandai wajib menyala saat ini terdeteksi mati.",
    impact:
      "Perangkat atau ruangan yang tersambung ke kabel tersebut kemungkinan kehilangan akses jaringan.",
    laypersonSteps: [
      "Periksa apakah ada perangkat di ruangan tujuan yang baru saja dimatikan atau kabelnya tersenggol.",
      "Hubungi Tim IT dengan menyalin info gangguan ini.",
    ],
  },
  PerangkatAsingTerdeteksi: {
    plainTitle: "Ada Kabel Baru Dicolok ke Lubang Cadangan",
    meaning:
      "Lubang port cadangan yang biasanya kosong mendeteksi adanya perangkat baru yang dicolok.",
    impact:
      "Tidak mengganggu layanan, namun perlu dipastikan bahwa perangkat tersebut resmi milik kantor.",
    laypersonSteps: [
      "Konfirmasikan ke Tim IT apakah baru saja ada pemasangan komputer atau perangkat tambahan di ruangan tersebut.",
    ],
  },
  PerangkatTidakTerhubung: {
    plainTitle: "Perangkat di Denah Belum Dihubungkan Kabelnya",
    meaning:
      "Perangkat ini sudah ditempatkan di denah ruangan, tetapi catatan sambungan kabel ke induknya belum terhubung.",
    impact:
      "Jalur pelacakan kabel pada denah belum lengkap sampai perangkat dihubungkan atau dipindah ke Stok.",
    laypersonSteps: [
      "Minta Administrator melengkapi sambungan kabel perangkat pada menu Denah Interaktif atau Inventaris Perangkat.",
    ],
  },
  StreamCCTVTerputus: {
    plainTitle: "Siaran Video Kamera CCTV Terputus",
    meaning:
      "Kamera CCTV tidak mengirimkan aliran video saat diperiksa oleh sistem pemantau.",
    impact:
      "Rekaman atau tampilan pantauan langsung pada titik kamera tersebut sedang tidak aktif.",
    laypersonSteps: [
      "Periksa apakah suplai listrik/adaptor kamera di lokasi menyala.",
      "Teruskan info ini ke Tim IT atau petugas keamanan gedung.",
    ],
  },
  DataJaringanTerlambat: {
    plainTitle: "Pembaruan Data Perangkat Jaringan Tertunda",
    meaning:
      "Catatan kondisi port perangkat jaringan belum diperbarui sesuai jadwal rutinnya.",
    impact:
      "Layanan kantor umumnya tetap berjalan normal; hanya tampilan status terbaru di portal yang sedikit tertunda.",
    laypersonSteps: [
      "Tekan tombol Perbarui setelah 1–2 menit, atau beri tahu Tim IT bila peringatan tidak hilang.",
    ],
  },
};

/** Mengambil panduan bahasa awam berdasarkan kode alert atau fallback otomatis yang tetap mudah dipahami. */
export function getLaypersonAlertGuide(
  alertCode?: string | null,
  alertName?: string | null,
): LaypersonAlertGuide {
  const key = (alertCode || "").trim();
  if (key && LAYPERSON_ALERT_GUIDES[key]) {
    return LAYPERSON_ALERT_GUIDES[key];
  }
  return {
    plainTitle: alertName?.trim() || "Peringatan Layanan Kantor",
    meaning:
      "Sistem pemantau mendeteksi kondisi yang melewati batas normal pada layanan atau perangkat terkait.",
    impact:
      "Sebagian fungsi layanan mungkin melambat atau memerlukan pemeriksaan lebih lanjut oleh teknisi.",
    laypersonSteps: [
      "Periksa apakah layanan terkait masih dapat dibuka dan digunakan bekerja.",
      "Klik tombol 'Salin Info ke WA Tim IT' untuk meneruskan rincian peringatan ini kepada petugas teknis.",
    ],
  };
}

/** Menerjemahkan pesan sistem/koneksi backend (seperti error Prometheus) agar tidak menakutkan orang awam. */
export function formatSystemNoticeMessage(
  raw: string | null | undefined,
  isAdmin: boolean,
): string {
  const text = (raw || "").trim();
  if (!text) {
    return "Sistem pengumpul data pemantauan sedang memuat ulang atau belum terhubung. Daftar layanan tetap aman dan akan diperbarui otomatis.";
  }
  if (/prometheus|connecterror|connection refused|httpconnection|timed out|httperror/i.test(text)) {
    if (!isAdmin) {
      return "Sistem pengumpul data pemantauan sedang memuat ulang atau belum terhubung. Daftar layanan tetap aman dan akan diperbarui otomatis.";
    }
    return "Mesin pengumpul metrik (Prometheus) sementara belum terhubung. Daftar perangkat & layanan tetap ditampilkan sambil menunggu koneksi pulih.";
  }
  return replaceBareVmTerm(text);
}

/** Memastikan istilah VM tertulis lengkap sebagai Mesin Virtual (VM) tanpa menggandakan yang sudah ada. */
export function replaceBareVmTerm(text: string): string {
  if (!text) return "";
  return text
    .replace(/Mesin Virtual\s*\(VM\)/gi, "__MV_PLACEHOLDER__")
    .replace(/\bServer\s+VM\b/g, "Mesin Virtual (VM)")
    .replace(/\bVM\b/g, "Mesin Virtual (VM)")
    .replace(/__MV_PLACEHOLDER__/g, "Mesin Virtual (VM)");
}

const OUTAGE_CAUSE_LABELS: Record<string, string> = {
  isp_upstream: "Gangguan jalur internet dari penyedia (ISP)",
  wan_link: "Kabel jalur internet utama (WAN) terputus",
  lan_or_router: "Router jaringan utama kantor tidak terjangkau",
  dns: "Gangguan pembacaan alamat internet (DNS)",
  https: "Koneksi internet aman (HTTPS) keluar terhambat",
  device_offline: "Perangkat tidak merespons / mati",
  icmp_down: "Perangkat tidak merespons panggilan jaringan (Ping)",
  snmp_down: "Komunikasi pemantau perangkat jaringan terputus",
  web_down: "Halaman website tidak dapat dibuka",
  vm_down: "Mesin Virtual (VM) tidak merespons",
};

/** Memformat kolom keterangan riwayat putus di laporan agar tidak pernah membocorkan kode snake_case mentah. */
export function formatOutageCause(
  summary: string | null | undefined,
  causeCode: string | null | undefined,
): string {
  const cleanSummary = (summary || "").trim();
  if (cleanSummary && !/^[a-z0-9_]+$/.test(cleanSummary)) {
    return replaceBareVmTerm(cleanSummary);
  }
  const codeKey = (cleanSummary || causeCode || "").trim().toLowerCase();
  if (codeKey && OUTAGE_CAUSE_LABELS[codeKey]) {
    return OUTAGE_CAUSE_LABELS[codeKey];
  }
  return "Gangguan konektivitas tercatat";
}

/** Memberikan petunjuk satu baris cara membaca arah garis grafik bagi orang non-IT. */
export function getPanelReadingHint(panelId: string, unit: MetricUnit): string | null {
  if (panelId.includes("errors")) {
    return "Cara baca: Garis datar di angka 0 = sambungan sehat tanpa paket data rusak";
  }
  if (unit === "ms") {
    return "Cara baca: Garis makin rendah = halaman makin cepat dibuka";
  }
  if (unit === "percent") {
    return "Cara baca: Di bawah 75% = aman · 75–89% = mulai padat · 90% ke atas = penuh/kritis";
  }
  if (unit === "state") {
    return "Cara baca: Garis di atas (Aktif) = layanan berjalan · turun ke bawah (Mati) = sempat terputus";
  }
  if (unit === "Bps" || unit === "bps") {
    return "Cara baca: Garis naik menandakan aktivitas pertukaran data sedang ramai";
  }
  if (unit === "seconds") {
    return "Cara baca: Garis naik stabil berarti perangkat terus menyala tanpa restart";
  }
  return null;
}

/** Memformat waktu respon milidetik ke satuan detik yang mudah dipahami orang non-IT. */
export function formatLaypersonLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 100) return "< 0,1 detik";
  return `${(ms / 1000).toLocaleString("id-ID", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} detik`;
}

/** Menyusun pesan WhatsApp/Telegram siap kirim untuk meneruskan laporan gangguan ke Tim IT. */
export function buildWhatsAppIssueText(input: {
  serviceName: string;
  issueTitle: string;
  severity?: string | null;
  detail?: string | null;
  webUrl?: string | null;
  activeSince?: string | null;
}): string {
  const sevRaw = (input.severity || "").toLowerCase();
  const severityLabel =
    sevRaw === "critical" || sevRaw === "danger" || sevRaw === "down"
      ? "Kritis"
      : sevRaw === "warning" || sevRaw === "busy"
        ? "Peringatan"
        : "Informasi";
  const lines = [
    "[Info Gangguan Monitora - BTP]",
    `Gangguan: ${input.issueTitle} (${severityLabel})`,
    `Layanan/Perangkat: ${input.serviceName}`,
  ];
  const cleanUrl = (input.webUrl || "").trim();
  if (/^https?:\/\//i.test(cleanUrl)) {
    lines.push(`Alamat web: ${cleanUrl}`);
  }
  lines.push(`Keterangan: ${input.detail?.trim() || "Tidak ada keterangan tambahan"}`);
  if (input.activeSince) {
    const parsed = new Date(input.activeSince);
    const formattedTime = Number.isNaN(parsed.getTime())
      ? input.activeSince
      : new Intl.DateTimeFormat("id-ID", {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(parsed);
    lines.push(`Mulai terjadi: ${formattedTime}`);
  }
  lines.push("Mohon bantuan Tim IT untuk pengecekan. Terima kasih.");
  return lines.join("\n");
}

/** Menyusun kesimpulan kalimat manusia dari kartu layanan dan panel grafik untuk ditampilkan di atas grafik detail. */
export function summarizeServicePanels(
  panels: TelemetryPanel[],
  serviceCard: TelemetryServiceCard | null,
  rangeLabel: string,
): {tone: "info" | "warning" | "danger"; title: string; summary: string} {
  const findMean = (panelMatch: string): number | null => {
    const panel = panels.find((p) => p.id.includes(panelMatch));
    const vals = (panel?.series ?? []).map((s) => s.mean).filter((v): v is number => v != null);
    if (vals.length === 0) return null;
    return vals.reduce((acc, v) => acc + v, 0) / vals.length;
  };

  const findMax = (panelMatch: string): number | null => {
    const panel = panels.find((p) => p.id.includes(panelMatch));
    const vals = (panel?.series ?? []).map((s) => s.max).filter((v): v is number => v != null);
    if (vals.length === 0) return null;
    return Math.max(...vals);
  };

  const avgLatencyMs = findMean("latency");
  const avgCpu = findMean("cpu");
  const maxCpu = findMax("cpu");
  const avgMem = findMean("memory");
  const statePanel = panels.find((p) => p.id.includes("state"));
  const webStateSeries =
    statePanel?.series.find((s) => s.label.startsWith("Web")) ?? statePanel?.series[0] ?? null;
  const uptimePct = webStateSeries?.mean != null ? Math.round(webStateSeries.mean * 1000) / 10 : null;

  const parts: string[] = [];
  if (uptimePct != null) {
    parts.push(
      uptimePct >= 99.5
        ? `website selalu dapat diakses (${uptimePct}%)`
        : `tingkat keterbukaan website tercatat ${uptimePct}%`,
    );
  } else if (serviceCard?.web_online === true) {
    parts.push("halaman website saat ini dapat dibuka normal");
  } else if (serviceCard?.web_online === false) {
    parts.push("halaman website saat ini sedang tidak dapat dibuka");
  }

  if (avgLatencyMs != null) {
    const speedWord =
      avgLatencyMs < 500 ? "cepat" : avgLatencyMs <= 1500 ? "cukup baik" : "cenderung lambat";
    parts.push(`kecepatan buka rata-rata ${formatLaypersonLatency(avgLatencyMs)} (${speedWord})`);
  }

  if (avgCpu != null || avgMem != null) {
    const cpuNote = avgCpu != null ? `prosesor rata-rata ${Math.round(avgCpu)}%` : null;
    const memNote = avgMem != null ? `memori (RAM) rata-rata ${Math.round(avgMem)}%` : null;
    parts.push(
      `beban Mesin Virtual (VM) tercatat ${[cpuNote, memNote].filter(Boolean).join(" dan ")}`,
    );
  }

  const sentence =
    parts.length > 0
      ? `Selama rentang ${rangeLabel} terakhir, ${parts.join(", ")}.`
      : `Menampilkan rekaman performa layanan selama rentang ${rangeLabel} terakhir.`;

  if (serviceCard?.load_level === "down" || (uptimePct != null && uptimePct < 95)) {
    return {
      tone: "danger",
      title: "Kesimpulan: Layanan Mengalami Gangguan",
      summary: sentence,
    };
  }
  if (
    serviceCard?.load_level === "full" ||
    serviceCard?.load_level === "busy" ||
    (maxCpu != null && maxCpu >= 85) ||
    (avgLatencyMs != null && avgLatencyMs > 1500)
  ) {
    return {
      tone: "warning",
      title: "Kesimpulan: Layanan Aktif dengan Beban Mulai Padat",
      summary: sentence,
    };
  }
  return {
    tone: "info",
    title: "Kesimpulan: Performa Layanan Sehat & Stabil",
    summary: sentence,
  };
}

export interface CapacitySummary {
  level: "normal" | "warning" | "danger" | "unknown";
  label: string;
  detail: string;
  peakPercent: number | null;
}

/** Merangkum angka CPU, RAM, dan penyimpanan menjadi satu status bahasa sehari-hari untuk pengguna awam. */
export function summarizeDeviceCapacity(
  cpu?: number | null,
  memory?: number | null,
  storage?: number | null,
): CapacitySummary {
  const vals = [cpu, memory, storage].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  if (vals.length === 0) {
    return {
      level: "unknown",
      label: "Kapasitas Menunggu Data",
      detail: "Menunggu data pemakaian server",
      peakPercent: null,
    };
  }
  const peak = Math.round(Math.max(...vals));
  if (peak >= 90) {
    return {
      level: "danger",
      label: "Kapasitas Mesin Virtual (VM) Hampir Penuh",
      detail: "Salah satu komponen Mesin Virtual (VM) melampaui 90% dan perlu ditangani",
      peakPercent: peak,
    };
  }
  if (peak >= 75) {
    return {
      level: "warning",
      label: "Kapasitas Mesin Virtual (VM) Mulai Padat",
      detail: "Beban kerja Mesin Virtual (VM) mulai ramai (75–89%)",
      peakPercent: peak,
    };
  }
  return {
    level: "normal",
    label: "Kapasitas Mesin Virtual (VM) Lega",
    detail: "Prosesor, memori, dan ruang simpan masih longgar (<75%)",
    peakPercent: peak,
  };
}

export interface UptimeContext {
  badgeLabel: "Stabil" | "Sempat Terganggu" | "Perlu Evaluasi";
  tone: "success" | "warning" | "danger";
  downtimeText: string;
}

/** Menerjemahkan persentase uptime laporan menjadi estimasi durasi gangguan nyata bagi pembaca non-IT. */
export function formatLaypersonUptimeContext(
  uptimePercent: number | null | undefined,
  period: "24h" | "7d" | "30d" | "90d" | "custom",
  customDays?: number,
): UptimeContext | null {
  if (uptimePercent == null || !Number.isFinite(uptimePercent)) return null;
  const periodSeconds =
    period === "24h"
      ? 86_400
      : period === "7d"
        ? 7 * 86_400
        : period === "30d"
          ? 30 * 86_400
          : period === "90d"
            ? 90 * 86_400
            : Math.max(1, customDays ?? 30) * 86_400;

  const downSeconds = Math.max(
    0,
    Math.round(((100 - Math.min(100, Math.max(0, uptimePercent))) / 100) * periodSeconds),
  );

  let downtimeText: string;
  if (downSeconds < 60) {
    downtimeText = "hampir tanpa putus";
  } else if (downSeconds < 3600) {
    downtimeText = `setara ~${Math.round(downSeconds / 60)} mnt putus`;
  } else {
    const hrs = Math.floor(downSeconds / 3600);
    const remMins = Math.round((downSeconds % 3600) / 60);
    downtimeText = remMins >= 5 ? `setara ~${hrs}j ${remMins}m putus` : `setara ~${hrs} jam putus`;
  }

  if (uptimePercent >= 99) {
    return {badgeLabel: "Stabil", tone: "success", downtimeText};
  }
  if (uptimePercent >= 95) {
    return {badgeLabel: "Sempat Terganggu", tone: "warning", downtimeText};
  }
  return {badgeLabel: "Perlu Evaluasi", tone: "danger", downtimeText};
}
