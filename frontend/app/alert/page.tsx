"use client";

import Link from "next/link";
import {useRouter, useSearchParams} from "next/navigation";
import {Suspense, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {PlaybookCatalog} from "@/components/alerts/playbook-catalog";
import {ResolutionHistory} from "@/components/alerts/resolution-history";
import {ResolveAlertModal} from "@/components/alerts/resolve-alert-modal";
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
  tabBarClasses,
  tabItemClasses,
  tablePrimaryClasses,
  tableRowClasses,
  tableSecondaryClasses,
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {
  AlertItem,
  AlertProblemType,
  AlertResolutionRecord,
  Device,
  DeviceHealth,
  User,
} from "@/lib/types";

type AlertPageTab = "active" | "history" | "playbooks";

function AlertsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawDeviceParam = searchParams.get("device");
  const focusedDeviceId =
    rawDeviceParam && /^\d+$/.test(rawDeviceParam) ? Number(rawDeviceParam) : null;

  const [activeTab, setActiveTab] = useState<AlertPageTab>("active");
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [playbooks, setPlaybooks] = useState<AlertProblemType[]>([]);
  const [resolutions, setResolutions] = useState<AlertResolutionRecord[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [focusedContext, setFocusedContext] = useState<{
    deviceId: number;
    device: Device | null;
    health: DeviceHealth | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hideHandled, setHideHandled] = useState(false);
  const [resolvingAlert, setResolvingAlert] = useState<AlertItem | null>(null);
  const [resolveBanner, setResolveBanner] = useState<string | null>(null);
  const firstFocusedRowRef = useRef<HTMLTableRowElement | null>(null);

  const focusedDevice =
    focusedDeviceId != null && focusedContext?.deviceId === focusedDeviceId
      ? focusedContext.device
      : null;
  const focusedHealth =
    focusedDeviceId != null && focusedContext?.deviceId === focusedDeviceId
      ? focusedContext.health
      : null;

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const meData = await api<User>("/auth/me").catch(() => null);
      if (meData) setUser(meData);
      const adminMode = meData?.role === "admin";
      const [alertData, playbookData, resolutionData] = await Promise.all([
        api<AlertItem[]>("/monitoring/alerts"),
        api<AlertProblemType[]>(
          adminMode ? "/alerts/playbooks?include_inactive=true" : "/alerts/playbooks",
        ).catch(() => []),
        api<AlertResolutionRecord[]>("/alerts/resolutions").catch(() => []),
      ]);
      setAlerts(alertData);
      setPlaybooks(playbookData);
      setResolutions(resolutionData);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const refreshPlaybooks = useCallback(async () => {
    const adminMode = user?.role === "admin";
    const playbookData = await api<AlertProblemType[]>(
      adminMode ? "/alerts/playbooks?include_inactive=true" : "/alerts/playbooks",
    ).catch(() => []);
    setPlaybooks(playbookData);
  }, [user?.role]);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (focusedDeviceId == null) return;
    let cancelled = false;
    void Promise.all([
      api<Device>(`/devices/${focusedDeviceId}`).catch(() => null),
      api<DeviceHealth>(`/devices/${focusedDeviceId}/health`).catch(() => null),
    ]).then(([devData, healthData]) => {
      if (cancelled) return;
      setFocusedContext({
        deviceId: focusedDeviceId,
        device: devData,
        health: healthData,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [focusedDeviceId]);

  const orderedAlerts = useMemo(() => {
    const base = hideHandled ? alerts.filter((item) => !item.latest_resolution) : alerts;
    if (focusedDeviceId == null) return base;
    const matching: AlertItem[] = [];
    const others: AlertItem[] = [];
    for (const item of base) {
      if (item.device_id === focusedDeviceId) matching.push(item);
      else others.push(item);
    }
    return [...matching, ...others];
  }, [alerts, focusedDeviceId, hideHandled]);

  const hasFocusedAlert = useMemo(
    () =>
      focusedDeviceId != null &&
      alerts.some((item) => item.device_id === focusedDeviceId),
    [focusedDeviceId, alerts],
  );

  useEffect(() => {
    if (!loading && activeTab === "active" && hasFocusedAlert && firstFocusedRowRef.current) {
      firstFocusedRowRef.current.scrollIntoView({behavior: "smooth", block: "center"});
    }
  }, [loading, activeTab, hasFocusedAlert]);

  const isAdmin = user?.role === "admin";
  const critical = alerts.filter((item) => item.severity === "critical").length;
  const handledCount = alerts.filter((item) => Boolean(item.latest_resolution)).length;
  const focusedLabel = focusedDevice
    ? focusedDevice.web_name || focusedDevice.name
    : focusedDeviceId != null
      ? `Layanan #${focusedDeviceId}`
      : "";

  function handleResolved(record: AlertResolutionRecord) {
    setResolvingAlert(null);
    setResolveBanner(
      `Tindakan penyelesaian untuk "${record.alert_name}" telah disimpan ke riwayat.`,
    );
    void load(true);
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Tindak lanjut"
        title="Alert"
        description="Pantau gangguan aktif, selesaikan dengan opsi tindakan terstandar, dan kelola panduan penanganan"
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

      {resolveBanner && (
        <Notice
          tone="info"
          title="Penyelesaian alert tercatat"
          description={resolveBanner}
          action={
            <button
              type="button"
              className={buttonClasses({size: "sm"})}
              onClick={() => setResolveBanner(null)}
            >
              Tutup
            </button>
          }
        />
      )}

      <div className={tabBarClasses} role="tablist" aria-label="Kategori halaman alert">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "active"}
          className={tabItemClasses(activeTab === "active")}
          onClick={() => setActiveTab("active")}
        >
          Alert Aktif
          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
            {alerts.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          className={tabItemClasses(activeTab === "history")}
          onClick={() => setActiveTab("history")}
        >
          Riwayat Penyelesaian
          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
            {resolutions.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "playbooks"}
          className={tabItemClasses(activeTab === "playbooks")}
          onClick={() => setActiveTab("playbooks")}
        >
          Panduan &amp; Opsi Penyelesaian
          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
            {playbooks.length}
          </span>
        </button>
      </div>

      {activeTab === "active" && (
        <>
          {focusedDeviceId != null && !loading && !hasFocusedAlert && (
            <section
              className="mb-5 p-4 rounded-card border-2 border-[#efbdb8] bg-danger-bg/45 shadow-card grid gap-3"
              aria-label="Diagnosis layanan terpilih"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="m-0 text-[12px] font-semibold uppercase tracking-wide text-danger">
                    Masalah Terdeteksi · {focusedLabel}
                  </p>
                  <h2 className="mt-1 mb-0 text-[15px] font-semibold text-ink-900">
                    {focusedHealth?.reason ||
                      "Layanan mengalami gangguan atau beban tinggi pada pemeriksaan terbaru"}
                  </h2>
                  <p className="mt-1 mb-0 text-[13px] text-ink-700">
                    Belum ada rule alert Prometheus yang berstatus firing untuk layanan ini (masih
                    dalam durasi evaluasi atau gangguan baru terjadi).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    className={buttonClasses({size: "sm", variant: "primary"})}
                    href={`/telemetri?tab=services&device=${focusedDeviceId}`}
                  >
                    Lihat Grafik
                  </Link>
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={() => router.replace("/alert", {scroll: false})}
                  >
                    Tutup Sorotan
                  </button>
                </div>
              </div>

              {focusedHealth && focusedHealth.issues.length > 0 && (
                <ul className="m-0 pl-5 grid gap-1 text-[13px] text-ink-800">
                  {focusedHealth.issues.map((issue, idx) => (
                    <li key={`${issue.code}-${idx}`}>
                      <strong>{issue.title}:</strong> {issue.detail}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className={panelClasses} aria-labelledby="alert-list-title">
            <div className={`${panelHeaderClasses} flex-wrap`}>
              <div>
                <h2 id="alert-list-title" className={panelTitleClasses}>
                  Daftar alert aktif
                </h2>
                <p className={panelSubtitleClasses}>
                  Aturan dievaluasi Prometheus setiap 15 detik
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {handledCount > 0 && (
                  <label className="inline-flex items-center gap-2 text-[13px] text-ink-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hideHandled}
                      onChange={(e) => setHideHandled(e.target.checked)}
                      className="size-4 accent-blue-700"
                    />
                    Sembunyikan yang sudah ditindaklanjuti ({handledCount})
                  </label>
                )}
                {focusedDeviceId != null && (
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={() => router.replace("/alert", {scroll: false})}
                  >
                    Reset sorotan ({focusedLabel})
                  </button>
                )}
              </div>
            </div>

            {loading ? (
              <div
                className="min-h-32 flex items-center justify-center gap-3 p-6 text-ink-600 text-left"
                aria-live="polite"
              >
                Memuat alert…
              </div>
            ) : orderedAlerts.length === 0 ? (
              <EmptyState
                title={
                  hideHandled && alerts.length > 0
                    ? "Semua alert aktif sudah ditindaklanjuti"
                    : "Tidak ada alert aktif"
                }
                description={
                  hideHandled && alerts.length > 0
                    ? "Nonaktifkan filter di kanan atas untuk melihat alert yang masih menunggu pemulihan Prometheus"
                    : "Semua target berada dalam kondisi yang ditetapkan"
                }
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
                    {orderedAlerts.map((alert, index) => {
                      const isFocused =
                        focusedDeviceId != null && alert.device_id === focusedDeviceId;
                      const isFirstFocused =
                        isFocused &&
                        orderedAlerts.findIndex((item) => item.device_id === focusedDeviceId) ===
                          index;
                      const targetTitle = alert.web_name || alert.device_name;
                      const isService =
                        alert.device_kind === "website" ||
                        alert.device_kind === "linux_server" ||
                        alert.device_kind === "windows_server" ||
                        Boolean(alert.web_name);
                      const resolution = alert.latest_resolution;

                      return (
                        <tr
                          key={`${alert.fingerprint || alert.name}-${alert.instance}-${index}`}
                          ref={isFirstFocused ? firstFocusedRowRef : undefined}
                          className={cn(
                            tableRowClasses,
                            isFocused &&
                              (alert.severity === "critical"
                                ? "bg-danger-bg/65 hover:bg-danger-bg/80 border-l-4 border-l-danger"
                                : "bg-warning-bg/75 hover:bg-warning-bg/90 border-l-4 border-l-[#c37816]"),
                          )}
                        >
                          <td className={tdClasses}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={tablePrimaryClasses}>{alert.name}</span>
                              {isFocused && (
                                <span
                                  className={cn(
                                    "px-1.5 py-0.5 rounded text-[11px] font-semibold leading-none",
                                    alert.severity === "critical"
                                      ? "bg-danger text-white"
                                      : "bg-[#c37816] text-white",
                                  )}
                                >
                                  Dipilih
                                </span>
                              )}
                              {resolution && (
                                <span className="px-2 py-0.5 rounded-full bg-[#e6f6ee] border border-[#b5e2ca] text-[#11643c] text-[11px] font-semibold leading-none">
                                  Ditindaklanjuti
                                </span>
                              )}
                            </div>
                            <span className={tableSecondaryClasses}>
                              {alert.state === "pending" ? "Menunggu durasi aturan" : "Sedang aktif"}
                              {resolution
                                ? ` · Oleh ${resolution.resolved_by_name} (${new Intl.DateTimeFormat(
                                    "id-ID",
                                    {timeStyle: "short", dateStyle: "short"},
                                  ).format(new Date(resolution.resolved_at))})`
                                : ""}
                            </span>
                          </td>
                          <td className={tdClasses}>
                            {targetTitle ? (
                              <div>
                                <span className={tablePrimaryClasses}>{targetTitle}</span>
                                {alert.instance && alert.instance !== targetTitle && (
                                  <code className="block font-mono text-[12px] tabular-nums text-ink-500 mt-0.5">
                                    {alert.instance}
                                  </code>
                                )}
                              </div>
                            ) : (
                              <code className="font-mono text-[13px] tabular-nums text-ink-900">
                                {alert.instance}
                              </code>
                            )}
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
                            <div className="flex justify-end gap-2 flex-wrap">
                              {alert.device_id &&
                                (isService || !isAdmin ? (
                                  <Link
                                    className={buttonClasses({size: "sm"})}
                                    href={`/telemetri?tab=services&device=${alert.device_id}`}
                                  >
                                    Lihat Grafik
                                  </Link>
                                ) : (
                                  <Link
                                    className={buttonClasses({size: "sm"})}
                                    href={`/peta?device=${alert.device_id}`}
                                  >
                                    Temukan
                                  </Link>
                                ))}
                              {isAdmin && (
                                <button
                                  type="button"
                                  className={buttonClasses({
                                    size: "sm",
                                    variant: resolution ? "default" : "primary",
                                  })}
                                  onClick={() => setResolvingAlert(alert)}
                                >
                                  {resolution ? "Tindak Lanjut" : "Selesaikan"}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {activeTab === "history" && (
        <ResolutionHistory resolutions={resolutions} loading={loading} />
      )}

      {activeTab === "playbooks" && (
        <PlaybookCatalog
          playbooks={playbooks}
          loading={loading}
          isAdmin={isAdmin}
          onChanged={() => void refreshPlaybooks()}
        />
      )}

      <ResolveAlertModal
        alert={resolvingAlert}
        playbooks={playbooks}
        onClose={() => setResolvingAlert(null)}
        onResolved={handleResolved}
      />
    </AppShell>
  );
}

export default function AlertsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <div className="p-8 text-ink-600">Memuat halaman alert…</div>
        </AppShell>
      }
    >
      <AlertsContent />
    </Suspense>
  );
}
