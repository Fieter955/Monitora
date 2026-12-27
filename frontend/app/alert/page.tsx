"use client";

import Link from "next/link";
import {useRouter, useSearchParams} from "next/navigation";
import {Suspense, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {AlertGuideModal} from "@/components/alerts/alert-guide-modal";
import {AlertValidationModal} from "@/components/alerts/alert-validation-modal";
import {AutoTriageBanner} from "@/components/alerts/auto-triage-banner";
import {IncidentHistoryPanel} from "@/components/alerts/incident-history-panel";
import {PlaybookCatalog} from "@/components/alerts/playbook-catalog";
import {PostmortemModal} from "@/components/alerts/postmortem-modal";
import {PageHeader} from "@/components/app-shell";
import {Icon} from "@/components/icons";
import {InfoTip} from "@/components/info-tip";
import {EmptyState, StatusBadge} from "@/components/status";
import {
  CopyFeedbackIcon,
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
  tableWrapClasses,
  tdClasses,
  thClasses,
} from "@/components/ui";
import {ApiError, api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant, useMonitoraDataRefresh, useSimpleViewMode} from "@/lib/events";
import {
  VIEWER_RELEVANT_ALERT_CODES,
  buildWhatsAppIssueText,
  getLaypersonAlertGuide,
} from "@/lib/layperson-ui";
import type {
  AlertItem,
  AlertProblemType,
  AlertValidationItem,
  AutoTriageSnapshot,
  Device,
  DeviceHealth,
  RootCauseCategory,
  User,
} from "@/lib/types";

type AlertPageTab = "active" | "playbooks" | "validations" | "history";

function AlertsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawDeviceParam = searchParams.get("device");
  const focusedDeviceId =
    rawDeviceParam && /^\d+$/.test(rawDeviceParam) ? Number(rawDeviceParam) : null;

  const [activeTab, setActiveTab] = useState<AlertPageTab>("active");
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [playbooks, setPlaybooks] = useState<AlertProblemType[]>([]);
  const [validations, setValidations] = useState<AlertValidationItem[]>([]);
  const [triage, setTriage] = useState<AutoTriageSnapshot | null>(null);
  const [refreshingTriage, setRefreshingTriage] = useState(false);
  const [historyRefreshSeq, setHistoryRefreshSeq] = useState(0);
  const [postmortemTarget, setPostmortemTarget] = useState<{
    incidentId: number;
    title: string;
    locationPath?: string;
    rootCauseCategory?: RootCauseCategory | string;
    resolutionNotes?: string;
  } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [focusedContext, setFocusedContext] = useState<{
    deviceId: number;
    device: Device | null;
    health: DeviceHealth | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [guideAlert, setGuideAlert] = useState<AlertItem | null>(null);
  const [validateAlertTarget, setValidateAlertTarget] = useState<AlertItem | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [copiedAlertKey, setCopiedAlertKey] = useState<string | null>(null);
  const [simpleView] = useSimpleViewMode();
  const firstFocusedRowRef = useRef<HTMLTableRowElement | null>(null);
  const firstFocusedCardRef = useRef<HTMLElement | null>(null);

  async function handleCopyAlertInfo(alertKey: string, alert: AlertItem) {
    const targetTitle = alert.web_name || alert.device_name || alert.instance || "Layanan Kantor";
    const summaryText = buildWhatsAppIssueText({
      serviceName: targetTitle,
      issueTitle: alert.name,
      severity: alert.severity,
      detail: alert.summary,
      activeSince: alert.active_since,
    });
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedAlertKey(alertKey);
      window.setTimeout(
        () => setCopiedAlertKey((prev) => (prev === alertKey ? null : prev)),
        1800,
      );
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  }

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
      const [alertData, playbookData, validationData, triageData] = await Promise.all([
        api<AlertItem[]>("/monitoring/alerts"),
        api<AlertProblemType[]>(
          adminMode ? "/alerts/playbooks?include_inactive=true" : "/alerts/playbooks",
        ).catch(() => []),
        adminMode
          ? api<AlertValidationItem[]>("/monitoring/alerts/validations").catch(() => [])
          : Promise.resolve([]),
        adminMode
          ? api<AutoTriageSnapshot>("/ai/triage/active").catch(() => null)
          : Promise.resolve(null),
      ]);
      setAlerts(alertData);
      setPlaybooks(playbookData);
      setValidations(validationData);
      setTriage(triageData);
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

  useMonitoraDataRefresh(() => {
    void load(true);
    setHistoryRefreshSeq((prev) => prev + 1);
  });

  const handleRefreshTriage = useCallback(async () => {
    setRefreshingTriage(true);
    try {
      const fresh = await api<AutoTriageSnapshot>("/ai/triage/refresh", {method: "POST"});
      setTriage(fresh);
      setHistoryRefreshSeq((prev) => prev + 1);
    } finally {
      setRefreshingTriage(false);
    }
  }, []);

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

  const isAdmin = user?.role === "admin";
  const isTechView = isAdmin && !simpleView;

  const visibleAlerts = useMemo(() => {
    if (isTechView) return alerts;
    return alerts
      .filter((item) => {
        if (!item.alert_code) return true;
        return (
          VIEWER_RELEVANT_ALERT_CODES.has(item.alert_code) ||
          item.device_kind === "website" ||
          item.device_kind === "linux_server" ||
          item.device_kind === "windows_server" ||
          Boolean(item.web_name)
        );
      })
      .map((item) => {
        if (!isAdmin) return item;
        const guide = getLaypersonAlertGuide(item.alert_code, item.name);
        return {
          ...item,
          name: guide.plainTitle,
          instance: item.web_name || item.device_name || "Layanan Website",
        };
      });
  }, [alerts, isAdmin, isTechView]);

  const orderedAlerts = useMemo(() => {
    if (focusedDeviceId == null) return visibleAlerts;
    const matching: AlertItem[] = [];
    const others: AlertItem[] = [];
    for (const item of visibleAlerts) {
      if (item.device_id === focusedDeviceId) matching.push(item);
      else others.push(item);
    }
    return [...matching, ...others];
  }, [visibleAlerts, focusedDeviceId]);

  const hasFocusedAlert = useMemo(
    () =>
      focusedDeviceId != null &&
      orderedAlerts.some((item) => item.device_id === focusedDeviceId),
    [focusedDeviceId, orderedAlerts],
  );

  useEffect(() => {
    if (!loading && activeTab === "active" && hasFocusedAlert) {
      const targetEl = window.matchMedia("(max-width: 760px)").matches
        ? firstFocusedCardRef.current
        : firstFocusedRowRef.current;
      targetEl?.scrollIntoView({behavior: "smooth", block: "center"});
    }
  }, [loading, activeTab, hasFocusedAlert]);

  const visiblePlaybooks = useMemo(
    () =>
      isTechView
        ? playbooks
        : playbooks.filter((item) => VIEWER_RELEVANT_ALERT_CODES.has(item.alert_code)),
    [isTechView, playbooks],
  );
  const critical = visibleAlerts.filter((item) => item.severity === "critical").length;
  const effectiveTab: AlertPageTab =
    !isTechView && (activeTab === "validations" || activeTab === "history")
      ? "active"
      : activeTab;
  const focusedLabel = focusedDevice
    ? focusedDevice.web_name || focusedDevice.name
    : focusedDeviceId != null
      ? `Layanan #${focusedDeviceId}`
      : "";
  const isFocusedCritical = focusedHealth?.status === "critical";

  return (
    <>
      <PageHeader
        eyebrow="Tindak lanjut"
        title="Gangguan & Peringatan"
        description="Daftar layanan atau perangkat yang melewati batas normal beserta panduan langkah penanganannya"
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
          title={`${critical} gangguan kritis perlu segera ditangani`}
          description="Dahulukan pemeriksaan layanan yang tidak tersedia dan kapasitas disk yang menipis"
        />
      )}

      <div className={tabBarClasses} role="tablist" aria-label="Tampilan halaman alert">
        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === "active"}
          className={tabItemClasses(effectiveTab === "active")}
          onClick={() => setActiveTab("active")}
        >
          Gangguan Aktif
          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
            {visibleAlerts.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === "playbooks"}
          className={tabItemClasses(effectiveTab === "playbooks")}
          onClick={() => setActiveTab("playbooks")}
        >
          {isTechView ? "Panduan & Opsi Penyelesaian" : "Kamus Arti Peringatan"}
          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
            {visiblePlaybooks.length}
          </span>
        </button>

        {isTechView && (
          <span className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "validations"}
              className={tabItemClasses(effectiveTab === "validations")}
              onClick={() => setActiveTab("validations")}
            >
              Ditandai Wajar
              <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-surface-subtle border border-line text-[11px] font-semibold text-ink-700 tabular-nums">
                {validations.length}
              </span>
            </button>
            <InfoTip
              label="Ditandai Wajar"
              content="Berisi peringatan yang sudah diperiksa manusia dan dinyatakan normal atau disengaja agar tidak memenuhi daftar gangguan aktif."
              className="mb-2.5"
            />
          </span>
        )}

        {isTechView && (
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "history"}
            className={tabItemClasses(effectiveTab === "history")}
            onClick={() => setActiveTab("history")}
          >
            Riwayat Gangguan
          </button>
        )}
      </div>

      {effectiveTab === "active" && (
        <>
          {isTechView && triage && triage.incidents.length > 0 && (
            <AutoTriageBanner
              snapshot={triage}
              refreshing={refreshingTriage}
              onRefresh={() => void handleRefreshTriage()}
              onOpenPostmortem={(card) =>
                setPostmortemTarget({
                  incidentId: card.incident_id,
                  title: card.title,
                  locationPath: card.location_path,
                  rootCauseCategory: card.root_cause_category,
                  resolutionNotes: card.resolution_notes,
                })
              }
            />
          )}
          {focusedDeviceId != null && !loading && !hasFocusedAlert && (
            <section
              className={cn(
                "mb-5 p-4 rounded-card border-2 shadow-card grid gap-3",
                isFocusedCritical
                  ? "border-[#efbdb8] bg-danger-bg/45"
                  : "border-[#ead09a] bg-warning-bg/55",
              )}
              aria-label="Diagnosis layanan terpilih"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p
                    className={cn(
                      "m-0 text-[12px] font-semibold uppercase tracking-wide",
                      isFocusedCritical ? "text-danger" : "text-warning",
                    )}
                  >
                    {isFocusedCritical ? "Masalah Terdeteksi" : "Perhatian Awal"} · {focusedLabel}
                  </p>
                  <h2 className="mt-1 mb-0 text-[15px] font-semibold text-ink-900">
                    {focusedHealth?.reason ||
                      (isFocusedCritical
                        ? "Layanan mengalami gangguan pada pemeriksaan terbaru"
                        : "Layanan ini sedang mulai padat atau memerlukan perhatian awal")}
                  </h2>
                  <p className="mt-1 mb-0 text-[13px] text-ink-700">
                    {isFocusedCritical
                      ? "Gangguan baru saja terdeteksi dan sedang diverifikasi otomatis oleh sistem pemantau."
                      : "Kondisi ini belum melewati ambang alarm gangguan kritis sehingga tidak tercantum pada tabel alarm aktif di bawah."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={buttonClasses({size: "sm"})}
                    onClick={async () => {
                      const text = buildWhatsAppIssueText({
                        serviceName: focusedLabel,
                        issueTitle: isFocusedCritical
                          ? "Masalah Terdeteksi"
                          : "Perhatian Awal Kapasitas Layanan",
                        severity: isFocusedCritical ? "critical" : "warning",
                        detail:
                          focusedHealth?.reason ||
                          "Layanan perlu diperhatikan berdasarkan pemeriksaan terbaru.",
                        webUrl: focusedDevice?.web_url,
                      });
                      try {
                        await navigator.clipboard.writeText(text);
                        setCopiedAlertKey("focused-device");
                        window.setTimeout(
                          () =>
                            setCopiedAlertKey((prev) =>
                              prev === "focused-device" ? null : prev,
                            ),
                          1800,
                        );
                      } catch {
                        // Abaikan jika clipboard tidak tersedia
                      }
                    }}
                  >
                    <CopyFeedbackIcon
                      copied={copiedAlertKey === "focused-device"}
                      className="w-3.5 h-3.5"
                    />
                    {copiedAlertKey === "focused-device" ? "Tersalin" : "Salin ke WA Tim IT"}
                  </button>
                  <Link
                    className={buttonClasses({size: "sm", variant: "primary"})}
                    href={`/website?device=${focusedDeviceId}`}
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
            <div className={panelHeaderClasses}>
              <div>
                <h2 id="alert-list-title" className={panelTitleClasses}>
                  Daftar gangguan &amp; peringatan aktif
                </h2>
                <p className={panelSubtitleClasses}>
                  Diperiksa otomatis setiap 15 detik
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isTechView && orderedAlerts.length >= 2 && (
                  <button
                    type="button"
                    className={buttonClasses({size: "sm", variant: "primary"})}
                    onClick={() =>
                      openMonitoraAssistant({
                        newSession: true,
                        context: {page: "/alert"},
                        prompt:
                          "Analisis akar masalah (RCA) dari seluruh alert aktif saat ini. Kelompokkan mana yang merupakan akar masalah utama dan mana yang merupakan dampak hilir, lengkap dengan lokasi ruangan dan urutan perbaikan.",
                      })
                    }
                  >
                    <Icon name="sparkles" className="w-3.5 h-3.5" />
                    Analisis Akar Masalah (AI)
                  </button>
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
                Memuat daftar gangguan…
              </div>
            ) : orderedAlerts.length === 0 ? (
              <EmptyState
                title={
                  focusedDeviceId != null && !hasFocusedAlert
                    ? "Tidak ada alarm gangguan kritis lainnya"
                    : "Tidak ada gangguan aktif"
                }
                description={
                  focusedDeviceId != null && !hasFocusedAlert
                    ? "Selain kondisi layanan yang disorot di atas, seluruh layanan lain berjalan normal"
                    : "Seluruh layanan dan perangkat yang dipantau berada dalam kondisi normal"
                }
              />
            ) : (
              <>
                <div className={cn(tableWrapClasses, "max-[760px]:hidden")}>
                  <table className={dataTableClasses}>
                    <thead>
                      <tr>
                        <th scope="col" className={thClasses}>
                          Jenis Gangguan
                        </th>
                        <th scope="col" className={thClasses}>
                          Layanan / Perangkat
                        </th>
                        <th scope="col" className={thClasses}>
                          Keterangan
                        </th>
                        <th scope="col" className={thClasses}>
                          Prioritas
                        </th>
                        <th scope="col" className={thClasses}>
                          Mulai Terjadi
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

                        return (
                          <tr
                            key={`${alert.name}-${alert.instance}-${index}`}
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
                              </div>
                            </td>
                            <td className={tdClasses}>
                              {targetTitle ? (
                                <div>
                                  <span className={tablePrimaryClasses}>{targetTitle}</span>
                                  {isTechView && alert.instance && alert.instance !== targetTitle && (
                                    <code className="block font-mono text-[12px] tabular-nums text-ink-500 mt-0.5">
                                      {alert.instance}
                                    </code>
                                  )}
                                </div>
                              ) : isTechView ? (
                                <code className="font-mono text-[13px] tabular-nums text-ink-900">
                                  {alert.instance}
                                </code>
                              ) : (
                                <span className={tablePrimaryClasses}>Layanan Kantor</span>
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
                              <div className="flex justify-end gap-1.5 flex-wrap items-center">
                                {isTechView && (
                                  <button
                                    type="button"
                                    className={buttonClasses(
                                      {size: "sm"},
                                      "border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                                    )}
                                    onClick={() =>
                                      openMonitoraAssistant({
                                        newSession: true,
                                        context: {
                                          page: "/alert",
                                          device_id: alert.device_id,
                                          device_name: targetTitle ?? alert.instance,
                                          alert_code: alert.alert_code,
                                          alert_name: alert.name,
                                          alert_summary: alert.summary,
                                        },
                                        prompt: `Diagnosa alert "${alert.name}" (kode: ${alert.alert_code || "-"}) pada "${targetTitle ?? alert.instance}". Jalankan analisis RCA topologi dan uji koneksi live (live probe), lalu berikan langkah perbaikan paling tepat.`,
                                      })
                                    }
                                  >
                                    <Icon name="sparkles" className="w-3.5 h-3.5" />
                                    Diagnosa AI
                                  </button>
                                )}
                                {isTechView && alert.requires_human_validation && (
                                  <button
                                    type="button"
                                    className={buttonClasses({size: "sm", variant: "primary"})}
                                    onClick={() => setValidateAlertTarget(alert)}
                                  >
                                    Tandai Wajar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={buttonClasses({size: "sm"})}
                                  onClick={() => setGuideAlert(alert)}
                                >
                                  {isTechView ? "Panduan" : "Apa Artinya?"}
                                </button>
                                {!isTechView ? (
                                  <>
                                    <button
                                      type="button"
                                      className={buttonClasses({size: "sm"})}
                                      title="Salin ringkasan gangguan untuk diteruskan ke WhatsApp tim IT"
                                      onClick={() =>
                                        void handleCopyAlertInfo(
                                          `${alert.name}-${alert.instance}-${index}`,
                                          alert,
                                        )
                                      }
                                    >
                                      <CopyFeedbackIcon
                                        copied={
                                          copiedAlertKey ===
                                          `${alert.name}-${alert.instance}-${index}`
                                        }
                                        className="w-3.5 h-3.5"
                                      />
                                      {copiedAlertKey ===
                                      `${alert.name}-${alert.instance}-${index}`
                                        ? "Tersalin"
                                        : "Salin ke WA Tim IT"}
                                    </button>
                                    {alert.device_id && (
                                      <Link
                                        className={buttonClasses({size: "sm"})}
                                        href={`/website?device=${alert.device_id}`}
                                      >
                                        Lihat Grafik
                                      </Link>
                                    )}
                                  </>
                                ) : (
                                  <details className="relative">
                                    <summary
                                      className={cn(
                                        buttonClasses({size: "sm"}),
                                        "list-none cursor-pointer select-none",
                                      )}
                                    >
                                      Lainnya ▾
                                    </summary>
                                    <div className="absolute right-0 top-full mt-1 z-30 min-w-[170px] p-1.5 rounded-lg border border-line bg-surface shadow-lg grid gap-1">
                                      <button
                                        type="button"
                                        className="w-full px-2.5 py-1.5 rounded-md text-left text-[12.5px] font-medium text-ink-800 bg-transparent border-0 hover:bg-surface-subtle inline-flex items-center gap-2 cursor-pointer"
                                        onClick={() =>
                                          void handleCopyAlertInfo(
                                            `${alert.name}-${alert.instance}-${index}`,
                                            alert,
                                          )
                                        }
                                      >
                                        <CopyFeedbackIcon
                                          copied={
                                            copiedAlertKey ===
                                            `${alert.name}-${alert.instance}-${index}`
                                          }
                                          className="w-3.5 h-3.5"
                                        />
                                        {copiedAlertKey ===
                                        `${alert.name}-${alert.instance}-${index}`
                                          ? "Tersalin"
                                          : "Salin Info ke WA"}
                                      </button>
                                      {alert.device_id &&
                                        (isService ? (
                                          <Link
                                            className="w-full px-2.5 py-1.5 rounded-md text-left text-[12.5px] font-medium text-ink-800 no-underline hover:bg-surface-subtle"
                                            href={`/website?device=${alert.device_id}`}
                                          >
                                            Lihat Grafik
                                          </Link>
                                        ) : (
                                          <Link
                                            className="w-full px-2.5 py-1.5 rounded-md text-left text-[12.5px] font-medium text-ink-800 no-underline hover:bg-surface-subtle"
                                            href={`/peta?device=${alert.device_id}`}
                                          >
                                            Lihat di Denah
                                          </Link>
                                        ))}
                                    </div>
                                  </details>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="hidden max-[760px]:grid divide-y divide-line">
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

                    return (
                      <article
                        key={`mobile-${alert.name}-${alert.instance}-${index}`}
                        ref={isFirstFocused ? firstFocusedCardRef : undefined}
                        className={cn(
                          "p-4 grid gap-2.5",
                          isFocused &&
                            (alert.severity === "critical"
                              ? "bg-danger-bg/65 border-l-4 border-l-danger"
                              : "bg-warning-bg/75 border-l-4 border-l-[#c37816]"),
                        )}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                            <strong className="font-semibold text-[14px] leading-5 text-ink-900 break-words">
                              {alert.name}
                            </strong>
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
                          </div>
                          <StatusBadge status={alert.severity} />
                        </div>

                        <div className="min-w-0 text-[13px]">
                          <span className="block text-[11.5px] font-medium text-ink-500">
                            Layanan / Perangkat
                          </span>
                          {targetTitle ? (
                            <div>
                              <span className="font-medium text-ink-900 break-words">
                                {targetTitle}
                              </span>
                              {isTechView && alert.instance && alert.instance !== targetTitle && (
                                <code className="block font-mono text-[12px] tabular-nums text-ink-500 break-all">
                                  {alert.instance}
                                </code>
                              )}
                            </div>
                          ) : isTechView ? (
                            <code className="font-mono text-[12.5px] tabular-nums text-ink-900 break-all">
                              {alert.instance}
                            </code>
                          ) : (
                            <span className="font-medium text-ink-900">Layanan Kantor</span>
                          )}
                        </div>

                        <p className="m-0 text-[13px] leading-5 text-ink-700 break-words">
                          {alert.summary || "Tidak ada keterangan tambahan"}
                        </p>

                        <div className="text-[12px] text-ink-500 tabular-nums">
                          Mulai terjadi:{" "}
                          <span className="text-ink-700 font-medium">
                            {alert.active_since
                              ? new Intl.DateTimeFormat("id-ID", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                }).format(new Date(alert.active_since))
                              : "—"}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-2 border-t border-line/70">
                          {isTechView && (
                            <button
                              type="button"
                              className={buttonClasses(
                                {size: "sm"},
                                "border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
                              )}
                              onClick={() =>
                                openMonitoraAssistant({
                                  newSession: true,
                                  context: {
                                    page: "/alert",
                                    device_id: alert.device_id,
                                    device_name: targetTitle ?? alert.instance,
                                    alert_code: alert.alert_code,
                                    alert_name: alert.name,
                                    alert_summary: alert.summary,
                                  },
                                  prompt: `Diagnosa alert "${alert.name}" (kode: ${alert.alert_code || "-"}) pada "${targetTitle ?? alert.instance}". Jalankan analisis RCA topologi dan uji koneksi live (live probe), lalu berikan langkah perbaikan paling tepat.`,
                                })
                              }
                            >
                              <Icon name="sparkles" className="w-3.5 h-3.5" />
                              Diagnosa AI
                            </button>
                          )}
                          {isTechView && alert.requires_human_validation && (
                            <button
                              type="button"
                              className={buttonClasses({size: "sm", variant: "primary"})}
                              onClick={() => setValidateAlertTarget(alert)}
                            >
                              Tandai Wajar
                            </button>
                          )}
                          <button
                            type="button"
                            className={buttonClasses({size: "sm"})}
                            title="Salin ringkasan gangguan untuk diteruskan ke WhatsApp tim IT"
                            onClick={() =>
                              void handleCopyAlertInfo(
                                `mobile-${alert.name}-${alert.instance}-${index}`,
                                alert,
                              )
                            }
                          >
                            <CopyFeedbackIcon
                              copied={
                                copiedAlertKey ===
                                `mobile-${alert.name}-${alert.instance}-${index}`
                              }
                              className="w-3.5 h-3.5"
                            />
                            {copiedAlertKey ===
                            `mobile-${alert.name}-${alert.instance}-${index}`
                              ? "Tersalin"
                              : isTechView
                                ? "Salin Info"
                                : "Salin ke WA Tim IT"}
                          </button>
                          <button
                            type="button"
                            className={buttonClasses({size: "sm"})}
                            onClick={() => setGuideAlert(alert)}
                          >
                            {isTechView ? "Panduan" : "Apa Artinya?"}
                          </button>
                          {alert.device_id &&
                            (isService || !isTechView ? (
                              <Link
                                className={buttonClasses({size: "sm"})}
                                href={`/website?device=${alert.device_id}`}
                              >
                                Lihat Grafik
                              </Link>
                            ) : (
                              <Link
                                className={buttonClasses({size: "sm"})}
                                href={`/peta?device=${alert.device_id}`}
                              >
                                Lihat di Denah
                              </Link>
                            ))}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {effectiveTab === "playbooks" && (
        <PlaybookCatalog
          playbooks={visiblePlaybooks}
          loading={loading}
          isAdmin={isTechView}
          onChanged={() => void refreshPlaybooks()}
        />
      )}

      {effectiveTab === "validations" && isTechView && (
        <section className={panelClasses} aria-labelledby="validation-list-title">
          <div className={panelHeaderClasses}>
            <div>
                <h2 id="validation-list-title" className={panelTitleClasses}>
                  Daftar peringatan yang ditandai wajar
                </h2>
                <p className={panelSubtitleClasses}>
                  Peringatan di bawah ini disembunyikan dari daftar aktif karena kondisinya memang disengaja atau sudah dikonfirmasi wajar
                </p>
            </div>
          </div>

          {validationError && (
            <div className="px-5 pt-4">
              <Notice tone="danger" mark="!" title="Gagal memproses" description={validationError} />
            </div>
          )}

          {validations.length === 0 ? (
            <EmptyState
              title="Belum ada peringatan yang ditandai wajar"
              description="Gunakan tombol Tandai Wajar pada peringatan yang sudah diperiksa dan memang normal"
            />
          ) : (
            <>
              <div className={cn(tableWrapClasses, "max-[760px]:hidden")}>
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
                        Catatan Validasi
                      </th>
                      <th scope="col" className={thClasses}>
                        Divalidasi Oleh
                      </th>
                      <th scope="col" className={thClasses}>
                        <span className="sr-only">Aksi</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {validations.map((item) => (
                      <tr key={item.id} className={tableRowClasses}>
                        <td className={tdClasses}>
                          <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[12px] text-ink-800">
                            {item.alert_code}
                          </code>
                        </td>
                        <td className={tdClasses}>
                          <span className={tablePrimaryClasses}>
                            {item.device_name || item.instance || "—"}
                          </span>
                          {item.match_summary && (
                            <span className="block text-[12px] text-ink-500 mt-0.5">
                              {item.match_summary}
                            </span>
                          )}
                        </td>
                        <td className={tdClasses}>{item.reason || "—"}</td>
                        <td className={tdClasses}>
                          <span className="text-[13px] text-ink-700">
                            {item.validated_by_username || "Admin"}
                          </span>
                          <span className="block text-[12px] text-ink-500 tabular-nums">
                            {new Intl.DateTimeFormat("id-ID", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(item.validated_at))}
                          </span>
                        </td>
                        <td className={tdClasses}>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              className={buttonClasses({size: "sm"})}
                              disabled={revokingId === item.id}
                              onClick={async () => {
                                setRevokingId(item.id);
                                setValidationError(null);
                                try {
                                  await api(`/monitoring/alerts/validations/${item.id}`, {
                                    method: "DELETE",
                                  });
                                  await load(true);
                                } catch (err) {
                                  setValidationError(
                                    err instanceof ApiError
                                      ? err.message
                                      : "Gagal mencabut status validasi.",
                                  );
                                } finally {
                                  setRevokingId(null);
                                }
                              }}
                            >
                              {revokingId === item.id ? "Memproses…" : "Pantau Lagi"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="hidden max-[760px]:grid divide-y divide-line">
                {validations.map((item) => (
                  <article key={`mobile-val-${item.id}`} className="p-4 grid gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[12px] text-ink-800 break-all">
                        {item.alert_code}
                      </code>
                      <span className="text-[12px] text-ink-500 tabular-nums">
                        {new Intl.DateTimeFormat("id-ID", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(item.validated_at))}
                      </span>
                    </div>

                    <div className="min-w-0 text-[13px]">
                      <strong className="block font-semibold text-ink-900 break-words">
                        {item.device_name || item.instance || "—"}
                      </strong>
                      {item.match_summary && (
                        <span className="block text-[12px] text-ink-500 mt-0.5 break-words">
                          {item.match_summary}
                        </span>
                      )}
                    </div>

                    <div className="text-[12.5px] text-ink-700 break-words">
                      <span className="font-medium text-ink-500">Catatan: </span>
                      {item.reason || "—"}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line/70">
                      <span className="text-[12px] text-ink-600">
                        Oleh: <strong className="text-ink-900">{item.validated_by_username || "Admin"}</strong>
                      </span>
                      <button
                        type="button"
                        className={buttonClasses({size: "sm"})}
                        disabled={revokingId === item.id}
                        onClick={async () => {
                          setRevokingId(item.id);
                          setValidationError(null);
                          try {
                            await api(`/monitoring/alerts/validations/${item.id}`, {
                              method: "DELETE",
                            });
                            await load(true);
                          } catch (err) {
                            setValidationError(
                              err instanceof ApiError
                                ? err.message
                                : "Gagal mencabut status validasi.",
                            );
                          } finally {
                            setRevokingId(null);
                          }
                        }}
                      >
                        {revokingId === item.id ? "Memproses…" : "Pantau Lagi"}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {effectiveTab === "history" && isTechView && (
        <IncidentHistoryPanel
          refreshSignal={historyRefreshSeq}
          onEditPostmortem={(item) =>
            setPostmortemTarget({
              incidentId: item.id,
              title: item.title,
              locationPath: item.location_path,
              rootCauseCategory: item.root_cause_category,
              resolutionNotes: item.resolution_notes,
            })
          }
        />
      )}

      <AlertGuideModal
        alert={guideAlert}
        playbooks={playbooks}
        isAdmin={isTechView}
        onClose={() => setGuideAlert(null)}
        onManagePlaybooks={() => setActiveTab("playbooks")}
      />

      <AlertValidationModal
        alert={validateAlertTarget}
        onClose={() => setValidateAlertTarget(null)}
        onValidated={() => void load(true)}
      />

      <PostmortemModal
        key={postmortemTarget?.incidentId ?? "closed"}
        target={postmortemTarget}
        onClose={() => setPostmortemTarget(null)}
        onSaved={() => {
          setHistoryRefreshSeq((prev) => prev + 1);
          void load(true);
        }}
      />
    </>
  );
}

export default function AlertsPage() {
  return (
    <Suspense
      fallback={<div className="p-8 text-ink-600">Memuat daftar gangguan…</div>}
    >
      <AlertsContent />
    </Suspense>
  );
}
