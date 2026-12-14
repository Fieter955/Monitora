"use client";

import {AppShell, PageHeader} from "@/components/app-shell";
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
import {cn} from "@/lib/cn";

export default function ReportsPage() {
  const today = new Intl.DateTimeFormat("id-ID", {dateStyle: "long"}).format(new Date());
  return (
    <AppShell>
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
        className="grid grid-cols-[48px_minmax(0,1fr)_auto] max-[620px]:grid-cols-[40px_1fr] items-center gap-4 p-5 bg-surface border border-line rounded-card shadow-card"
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
    </AppShell>
  );
}
