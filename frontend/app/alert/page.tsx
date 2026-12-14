"use client";

import Link from "next/link";
import {useCallback, useEffect, useState} from "react";
import {AppShell, PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {EmptyState, StatusBadge} from "@/components/status";
import {
  Notice,
  buttonClasses,
  dataTableClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import type {AlertItem} from "@/lib/types";

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      setAlerts(await api<AlertItem[]>("/monitoring/alerts"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  const critical = alerts.filter((item) => item.severity === "critical").length;

  return (
    <AppShell>
      <PageHeader
        eyebrow="Tindak lanjut"
        title="Alert"
        description="Kondisi yang melewati ambang batas dan membutuhkan pemeriksaan petugas"
        actions={
          <button
            className={buttonClasses()}
            onClick={() => void load(true)}
            disabled={refreshing}
          >
            <Icon name="refresh" />
            {refreshing ? "Memperbarui…" : "Perbarui"}
          </button>
        }
      />

      {critical > 0 && (
        <Notice
          tone="danger"
          mark="!"
          role="alert"
          title={`${critical} alert kritis aktif`}
          description="Dahulukan pemeriksaan layanan yang tidak tersedia dan kapasitas disk yang menipis"
        />
      )}

      <section className={panelClasses} aria-labelledby="alert-list-title">
        <div className={panelHeaderClasses}>
          <div>
            <h2 id="alert-list-title" className={panelTitleClasses}>
              Daftar alert aktif
            </h2>
            <p className={panelSubtitleClasses}>Aturan dievaluasi Prometheus setiap 15 detik</p>
          </div>
        </div>
        {loading ? (
          <div
            className="min-h-32 flex items-center justify-center gap-3 p-6 text-ink-600 text-left"
            aria-live="polite"
          >
            Memuat alert…
          </div>
        ) : alerts.length === 0 ? (
          <EmptyState
            title="Tidak ada alert aktif"
            description="Semua target berada dalam kondisi yang ditetapkan"
          />
        ) : (
          <div className={tableWrapClasses}>
            <table className={dataTableClasses}>
              <thead>
                <tr>
                  <th scope="col" className={thClasses}>
                    Alert
                  </th>
                  <th scope="col" className={thClasses}>
                    Target
                  </th>
                  <th scope="col" className={thClasses}>
                    Ringkasan
                  </th>
                  <th scope="col" className={thClasses}>
                    Prioritas
                  </th>
                  <th scope="col" className={thClasses}>
                    Aktif sejak
                  </th>
                  <th scope="col" className={thClasses}>
                    <span className="sr-only">Tindakan</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert, index) => (
                  <tr key={`${alert.name}-${alert.instance}-${index}`} className={tableRowClasses}>
                    <td className={tdClasses}>
                      <span className={tablePrimaryClasses}>{alert.name}</span>
                      <span className={tableSecondaryClasses}>
                        {alert.state === "pending" ? "Menunggu durasi aturan" : "Sedang aktif"}
                      </span>
                    </td>
                    <td className={tdClasses}>
                      <code className="font-mono text-[13px] tabular-nums text-ink-900">
                        {alert.instance}
                      </code>
                    </td>
                    <td className={tdClasses}>
                      {alert.summary || "Tidak ada keterangan tambahan"}
                    </td>
                    <td className={tdClasses}>
                      <StatusBadge status={alert.severity} />
                    </td>
                    <td className={tdClasses}>
                      <span className="tabular-nums text-[13px] text-ink-700">
                        {alert.active_since
                          ? new Intl.DateTimeFormat("id-ID", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(alert.active_since))
                          : "—"}
                      </span>
                    </td>
                    <td className={tdClasses}>
                      <div className="flex justify-end">
                        {alert.device_id && (
                          <Link
                            className={buttonClasses({size: "sm"})}
                            href={`/peta?device=${alert.device_id}`}
                          >
                            Temukan
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AppShell>
  );
}
