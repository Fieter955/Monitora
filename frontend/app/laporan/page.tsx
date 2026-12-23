"use client";

import {useEffect, useState} from "react";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {
  Notice,
  buttonClasses,
  definitionListClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import type {User} from "@/lib/types";

export default function ReportsPage() {
  const [user, setUser] = useState<User | null>(null);
  const today = new Intl.DateTimeFormat("id-ID", {dateStyle: "long"}).format(new Date());

  useEffect(() => {
    let cancelled = false;
    api<User>("/auth/me")
      .then((me) => {
        if (!cancelled) setUser(me);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);

  const isAdmin = user?.role === "admin";

  return (
    <>
      <PageHeader
        eyebrow="Dokumentasi"
        title="Laporan"
        description="Unduh data operasional untuk dokumentasi, evaluasi, dan bahan presentasi"
      />

      <Notice
        role="status"
        title="Laporan memakai kondisi terbaru"
        description={`Prometheus akan dihubungi saat berkas dibuat · Tanggal hari ini: ${today}`}
      />

      <section
        className="grid grid-cols-[48px_minmax(0,1fr)_auto] max-[620px]:grid-cols-[40px_1fr] items-center gap-4 p-5 max-[620px]:p-4 bg-surface border border-line rounded-card shadow-card"
        aria-labelledby="status-report-title"
      >
        <span
          className="size-12 max-[620px]:size-10 grid place-items-center text-blue-700 bg-blue-50 border border-[#c4dff2] rounded-lg"
          aria-hidden="true"
        >
          <Icon name="reports" />
        </span>
        <div>
          <h2 id="status-report-title" className="m-0 text-[16px] font-semibold text-ink-900">
            Status Infrastruktur
          </h2>
          <p className="mt-1 mb-0 text-ink-600 text-[13px] leading-5">
            Inventaris, status target, CPU, memori, disk, lokasi, dan kondisi pemantauan dalam
            format CSV
          </p>
        </div>
        <a
          className={cn(buttonClasses({variant: "primary"}), "max-[620px]:col-span-full")}
          href="/api/v1/reports/status.csv"
        >
          <Icon name="download" />
          Unduh CSV
        </a>
      </section>

      {isAdmin && (
        <section
          className="mt-4 grid grid-cols-[48px_minmax(0,1fr)_auto] max-[780px]:grid-cols-[40px_1fr] items-center gap-4 p-5 max-[620px]:p-4 bg-surface border border-blue-600/25 rounded-card shadow-card"
          aria-labelledby="ai-shift-report-title"
        >
          <span
            className="size-12 max-[780px]:size-10 grid place-items-center text-white bg-gradient-to-br from-navy-900 to-blue-700 rounded-lg shadow-xs"
            aria-hidden="true"
          >
            <Icon name="sparkles" className="w-5 h-5" />
          </span>
          <div>
            <h2 id="ai-shift-report-title" className="m-0 text-[16px] font-semibold text-ink-900">
              Ringkasan Piket &amp; Eksekutif (AI)
            </h2>
            <p className="mt-1 mb-0 text-ink-600 text-[13px] leading-5">
              Susun laporan singkat siap salin ke WhatsApp/Telegram berisi status ISP, akar masalah
              RCA, performa website/disk, validasi alert, dan rekap stok cadangan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-[780px]:col-span-full">
            <button
              type="button"
              className={cn(buttonClasses({variant: "primary"}), "max-[620px]:w-full")}
              onClick={() =>
                openMonitoraAssistant({
                  newSession: true,
                  context: {page: "/laporan"},
                  prompt:
                    "Buatkan Laporan Piket Harian (24 jam terakhir) yang ringkas dan siap langsung disalin ke WhatsApp/Telegram pimpinan BTP, lengkap dengan status ISP, klaster akar masalah (RCA), performa website/disk >= 75%, alert tervalidasi, stok cadangan, dan prioritas tindak lanjut.",
                })
              }
            >
              <Icon name="sparkles" className="w-4 h-4" />
              Laporan Harian (24 Jam)
            </button>
            <button
              type="button"
              className={cn(buttonClasses({variant: "default"}), "max-[620px]:w-full")}
              onClick={() =>
                openMonitoraAssistant({
                  newSession: true,
                  context: {page: "/laporan"},
                  prompt:
                    "Buatkan Ringkasan Eksekutif Mingguan (7 hari terakhir) yang ringkas dan siap disalin ke WhatsApp/Telegram pimpinan BTP, mencakup kesehatan infrastruktur, performa website, risiko kapasitas disk >= 75%, akar masalah aktif, dan kesiapan stok cadangan.",
                })
              }
            >
              Laporan Mingguan (7 Hari)
            </button>
          </div>
        </section>
      )}

      <section className={cn(panelClasses, "mt-5")} aria-labelledby="report-notes-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="report-notes-title" className={panelTitleClasses}>
              Cara menggunakan laporan
            </h2>
            <p className={panelSubtitleClasses}>Catatan untuk dokumentasi berkala</p>
          </div>
        </div>
        <div className={panelBodyClasses}>
          <dl className={definitionListClasses}>
            <div>
              <dt>Format</dt>
              <dd>CSV UTF-8, dapat dibuka di Excel atau LibreOffice</dd>
            </div>
            <div>
              <dt>Waktu data</dt>
              <dd>Kondisi saat tombol unduh dipilih</dd>
            </div>
            <div>
              <dt>Data historis</dt>
              <dd>
                Pengguna dapat membuka menu Telemetri untuk melihat rentang waktu dan grafik teknis
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
