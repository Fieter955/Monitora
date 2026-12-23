"use client";

import {useMemo, useState} from "react";
import {UPlotChart} from "@/components/charts/uplot-chart";
import {Icon} from "@/components/icons";
import {EmptyState, MetricBar} from "@/components/status";
import {
  Notice,
  buttonClasses,
  iconButtonClasses,
  liveToggleClasses,
  panelBodyClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
  segmentedItemClasses,
  segmentedTrackClasses,
} from "@/components/ui";
import {cn} from "@/lib/cn";
import {openMonitoraAssistant} from "@/lib/events";
import {
  FULL_WIDTH_PANELS,
  LOAD_BADGE_MAP,
  RANGE_OPTIONS,
  formatGb,
} from "@/lib/telemetry-ui";
import type {TelemetryRangeKey} from "@/lib/types";
import {useLiveTelemetry} from "@/lib/use-live-telemetry";

interface ServiceDetailViewProps {
  deviceId: number;
  fallbackTitle?: string;
  isAdmin: boolean;
  onClose: () => void;
}

export function ServiceDetailView({
  deviceId,
  fallbackTitle,
  isAdmin,
  onClose,
}: ServiceDetailViewProps) {
  const [rangeKey, setRangeKey] = useState<TelemetryRangeKey>("6h");
  const [liveEnabled, setLiveEnabled] = useState(true);

  const endpoint = useMemo(() => {
    const params = new URLSearchParams({
      category: "services",
      range_key: rangeKey,
      device_id: String(deviceId),
    });
    return `/monitoring/telemetry?${params.toString()}`;
  }, [deviceId, rangeKey]);

  const {data, loading, refreshing, error, refreshNow} = useLiveTelemetry({
    endpoint,
    rangeKey,
    liveEnabled,
    enabled: true,
  });

  const serviceCard = useMemo(
    () => (data?.services ?? []).find((card) => card.device_id === deviceId) ?? null,
    [data?.services, deviceId],
  );

  return (
    <section aria-label={`Detail grafik ${serviceCard?.service_name || fallbackTitle || "layanan"}`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className={buttonClasses({variant: "default"})}
            onClick={onClose}
          >
            <Icon name="arrow-left" />
            Kembali
          </button>
          <h2 className="m-0 text-[18px] font-semibold text-ink-900">
            {serviceCard?.service_name || fallbackTitle || "Detail Grafik Website"}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              className={buttonClasses(
                {size: "sm"},
                "border-blue-600/30 text-blue-700 bg-blue-50/70 hover:bg-blue-50",
              )}
              onClick={() => {
                const label = serviceCard?.service_name || fallbackTitle || `Website #${deviceId}`;
                openMonitoraAssistant({
                  newSession: true,
                  context: {
                    page: "/website",
                    device_id: deviceId,
                    device_name: label,
                  },
                  prompt: `Diagnosa layanan website "${label}". Jalankan uji koneksi live (ping, exporter, HTTP/SSL) serta analisis grafik CPU, RAM, dan latensinya dalam ${rangeKey} terakhir.`,
                });
              }}
            >
              <Icon name="sparkles" className="w-3.5 h-3.5" />
              Diagnosa AI
            </button>
          )}
          <div className={cn(segmentedTrackClasses, "max-w-full flex-nowrap overflow-x-auto")} role="group" aria-label="Rentang waktu">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRangeKey(opt.key)}
                className={segmentedItemClasses(rangeKey === opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={liveToggleClasses(liveEnabled)}
            onClick={() => setLiveEnabled((prev) => !prev)}
            aria-pressed={liveEnabled}
            title={liveEnabled ? "Jeda pembaruan otomatis" : "Aktifkan pembaruan otomatis"}
          >
            <span
              className={cn(
                "size-2 rounded-full shrink-0",
                liveEnabled ? "bg-success" : "bg-ink-500/50",
              )}
              aria-hidden="true"
            />
            <span>{liveEnabled ? "Live · 15 dtk" : "Live dijeda"}</span>
          </button>

          <button
            type="button"
            className={iconButtonClasses("border border-line-strong bg-surface")}
            onClick={refreshNow}
            disabled={refreshing}
            aria-label="Perbarui grafik sekarang"
            title="Perbarui grafik"
          >
            <Icon name="refresh" className={refreshing ? "animate-spin" : undefined} />
          </button>

          {data && (
            <span className="text-[12px] leading-4 text-ink-500 font-mono tabular-nums whitespace-nowrap">
              {data.step_seconds} dtk ·{" "}
              {new Intl.DateTimeFormat("id-ID", {timeStyle: "medium"}).format(
                new Date(data.checked_at),
              )}
            </span>
          )}
        </div>
      </div>

      {error && (
        <Notice tone="danger" mark="!" role="alert" title="Gagal memuat telemetri" description={error} />
      )}
      {data && !data.available && (
        <Notice
          tone="warning"
          mark="!"
          role="status"
          title="Prometheus belum dapat dihubungi"
          description={data.message ?? "Periksa layanan Prometheus pada server monitoring"}
        />
      )}

      {serviceCard && (
        <section
          className="mb-5 px-5 max-[640px]:px-4 py-3.5 bg-surface border border-line rounded-card shadow-card grid gap-3"
          aria-label="Ringkasan layanan terpilih"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h3 className="m-0 text-[15px] font-semibold text-ink-900 truncate">
                {serviceCard.service_name}
              </h3>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-md text-[12px] font-medium leading-4",
                  LOAD_BADGE_MAP[serviceCard.load_level].classes,
                )}
              >
                {LOAD_BADGE_MAP[serviceCard.load_level].label}
              </span>
              <span className="text-[12px] text-ink-500 truncate">
                {serviceCard.status_summary}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {serviceCard.os_kind !== "website" && (
                <span
                  className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded border text-[11.5px] font-medium",
                    serviceCard.vm_online === true
                      ? "bg-success-bg/70 text-success border-success/25"
                      : serviceCard.vm_online === false
                        ? "bg-danger-bg text-danger border-danger/30"
                        : "bg-surface-subtle text-ink-600 border-line",
                  )}
                >
                  VM: {serviceCard.vm_online === true ? "Aktif" : serviceCard.vm_online === false ? "Mati" : "—"}
                </span>
              )}
              {(serviceCard.web_url || serviceCard.web_online !== null || serviceCard.os_kind === "website") && (
                <span
                  className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded border text-[11.5px] font-medium tabular-nums",
                    serviceCard.web_online === true
                      ? "bg-success-bg/70 text-success border-success/25"
                      : serviceCard.web_online === false
                        ? "bg-danger-bg text-danger border-danger/30"
                        : "bg-surface-subtle text-ink-600 border-line",
                  )}
                >
                  Web:{" "}
                  {serviceCard.web_online === true
                    ? `${serviceCard.web_http_status ? `HTTP ${serviceCard.web_http_status}` : "OK"}${
                        serviceCard.web_latency_ms != null ? ` · ${serviceCard.web_latency_ms} ms` : ""
                      }`
                    : serviceCard.web_online === false
                      ? serviceCard.web_http_status
                        ? `Gagal (${serviceCard.web_http_status})`
                        : "Mati"
                      : "Menunggu"}
                </span>
              )}
              {serviceCard.ssl_expiry_days != null && (
                <span
                  className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded border text-[11.5px] font-medium tabular-nums",
                    serviceCard.ssl_expiry_days <= 0
                      ? "bg-danger-bg text-danger border-danger/30"
                      : serviceCard.ssl_expiry_days < 14
                        ? "bg-warning-bg text-warning border-warning/30"
                        : "bg-surface-subtle text-ink-600 border-line",
                  )}
                >
                  SSL:{" "}
                  {serviceCard.ssl_expiry_days <= 0
                    ? "Kedaluwarsa"
                    : `${Math.floor(serviceCard.ssl_expiry_days)} hari`}
                </span>
              )}
            </div>
          </div>

          {serviceCard.os_kind !== "website" && (
            <div className="grid grid-cols-3 max-[760px]:grid-cols-1 gap-4">
              <MetricBar compact label="CPU" value={serviceCard.cpu_percent} />
              <MetricBar compact label="Memori" value={serviceCard.memory_percent} />
              <MetricBar
                compact
                label={
                  serviceCard.storage_total_gb != null
                    ? `Penyimpanan (${formatGb(serviceCard.storage_used_gb)}/${formatGb(serviceCard.storage_total_gb)} GB)`
                    : "Penyimpanan"
                }
                value={serviceCard.storage_used_percent}
              />
            </div>
          )}

          {isAdmin && serviceCard.partitions.length > 0 && (
            <details className="pt-2 border-t border-line">
              <summary className="text-[12px] font-medium text-ink-600 cursor-pointer hover:text-ink-900">
                Rincian partisi ({serviceCard.partitions.length})
              </summary>
              <div className="mt-2.5 grid grid-cols-3 max-[980px]:grid-cols-2 max-[620px]:grid-cols-1 gap-3">
                {serviceCard.partitions.map((bar) => (
                  <MetricBar compact key={bar.label} label={bar.mount_or_volume} value={bar.used_percent} />
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      {loading && !data ? (
        <section className={panelClasses}>
          <div className="p-8 text-center text-ink-600">Menyiapkan grafik telemetri…</div>
        </section>
      ) : (
        <div className="grid grid-cols-2 max-[980px]:grid-cols-1 gap-5">
          {data?.panels.map((panel) => (
            <section
              key={panel.id}
              className={cn(panelClasses, FULL_WIDTH_PANELS.has(panel.id) && "col-span-full")}
            >
              <div className={panelHeaderClasses}>
                <div>
                  <h3 className={panelTitleClasses}>{panel.title}</h3>
                  <p className={panelSubtitleClasses}>{panel.subtitle}</p>
                </div>
              </div>
              <div className={panelBodyClasses}>
                <UPlotChart panel={panel} height={240} syncKey={`website-${deviceId}`} />
              </div>
            </section>
          ))}

          {data && data.available && data.panels.length === 0 && (
            <section className={cn(panelClasses, "col-span-full")}>
              <EmptyState
                title="Belum ada grafik untuk layanan ini"
                description="Pastikan layanan website aktif dan telah mengirim sampel metrik pada rentang waktu terpilih"
              />
            </section>
          )}
        </div>
      )}
    </section>
  );
}
