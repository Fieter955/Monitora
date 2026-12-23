import {Icon} from "@/components/icons";
import {cn} from "@/lib/cn";

const statusToneClasses = {
  online: "text-success bg-success-bg",
  offline: "text-danger bg-danger-bg",
  critical: "text-danger bg-danger-bg",
  warning: "text-warning bg-warning-bg",
  unknown: "text-ink-600 bg-surface-subtle",
};

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  const normalized = ["online", "firing", "critical"].includes(status)
    ? status === "online"
      ? "online"
      : "critical"
    : ["offline"].includes(status)
      ? "offline"
      : ["pending", "warning"].includes(status)
        ? "warning"
        : "unknown";
  const labels: Record<string, string> = {
    online: "Online",
    offline: "Offline",
    critical: "Kritis",
    warning: "Peringatan",
    unknown: "Belum diketahui",
  };
  return (
    <span
      className={cn(
        "w-max inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px] font-medium leading-4 whitespace-nowrap shrink-0",
        statusToneClasses[normalized],
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {label ?? labels[normalized]}
    </span>
  );
}

const metricFillClasses = {
  normal: "bg-blue-600",
  warning: "bg-[#c37816]",
  danger: "bg-danger",
};

export function MetricBar({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: number | null;
  compact?: boolean;
}) {
  const safeValue = value == null ? 0 : Math.max(0, Math.min(100, value));
  const level = safeValue >= 90 ? "danger" : safeValue >= 75 ? "warning" : "normal";
  return (
    <div className="min-w-0">
      <div className="flex justify-between gap-2 text-ink-600 text-[12px] leading-4">
        <span className="truncate">{label}</span>
        <strong className="font-medium text-ink-900 tabular-nums shrink-0">
          {value == null ? "—" : `${Math.round(value)}%`}
        </strong>
      </div>
      <div
        className={cn(
          "bg-[#e6ebf1] rounded-sm overflow-hidden",
          compact ? "h-1 mt-1" : "h-1.5 mt-1.5",
        )}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
      >
        <span
          className={cn(
            "h-full w-full block rounded-[inherit] origin-left transition-transform duration-300 ease-[var(--ease-tactile)]",
            metricFillClasses[level],
          )}
          style={{transform: `scaleX(${safeValue / 100})`}}
        />
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="min-h-32 flex items-center justify-center gap-3 p-6 text-ink-600 text-left">
      <span className="text-ink-500 shrink-0" aria-hidden="true">
        <Icon name="info" />
      </span>
      <div>
        <strong className="font-medium text-ink-900 text-[14px]">{title}</strong>
        <p className="mt-0.5 mb-0 text-[13px] leading-5">{description}</p>
      </div>
    </div>
  );
}
