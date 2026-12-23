import type {ReactNode} from "react";
import {Icon} from "@/components/icons";
import {cn} from "@/lib/cn";

export type ButtonVariant = "default" | "primary" | "danger";
export type ButtonSize = "md" | "sm";

const motionInteractive = "t-press";

const buttonBaseClasses = cn(
  "h-9 max-[640px]:min-h-11 inline-flex items-center justify-center gap-2 px-4 border border-line-strong rounded-lg text-[14px] font-medium text-ink-900 bg-surface no-underline cursor-pointer hover:bg-surface-subtle hover:border-[#b3becb] disabled:opacity-55 disabled:cursor-not-allowed",
  motionInteractive,
);

const buttonVariantClasses: Record<ButtonVariant, string> = {
  default: "",
  primary:
    "text-white bg-blue-700 border-blue-700 hover:text-white hover:bg-[#0e4f84] hover:border-[#0e4f84]",
  danger: "text-danger border-[#e1aaa5] hover:bg-danger-bg hover:border-[#d78179]",
};

const buttonSizeClasses: Record<ButtonSize, string> = {
  md: "",
  sm: "h-8 max-[640px]:min-h-10 max-[640px]:h-auto max-[640px]:py-2 px-3 text-[13px]",
};

/** Mengembalikan daftar class Tailwind untuk tombol standar Monitora. */
export function buttonClasses(
  options?: {variant?: ButtonVariant; size?: ButtonSize},
  className?: string,
) {
  const variant = options?.variant ?? "default";
  const size = options?.size ?? "md";
  return cn(buttonBaseClasses, buttonVariantClasses[variant], buttonSizeClasses[size], className);
}

/** Mengembalikan class Tailwind untuk tombol ikon kotak 36px. */
export function iconButtonClasses(className?: string) {
  return cn(
    "size-9 max-[640px]:size-10 inline-grid place-items-center p-0 text-ink-600 bg-transparent border border-transparent rounded-lg cursor-pointer hover:text-ink-900 hover:bg-surface-subtle hover:border-line t-press t-press-icon disabled:opacity-55 disabled:cursor-not-allowed",
    className,
  );
}

export const eyebrowClasses =
  "m-0 mb-1 text-blue-700 font-medium text-[12px] leading-4 tracking-[0.01em]";

export const mutedClasses = "text-ink-500 text-[13px] leading-5";

export const panelClasses = "bg-surface border border-line rounded-card shadow-card overflow-hidden";

export const panelHeaderClasses =
  "min-h-14 flex flex-wrap items-center justify-between gap-4 px-5 py-4 max-[640px]:px-4 max-[640px]:py-3.5 max-[640px]:gap-2.5 border-b border-line";

export const panelTitleClasses = "m-0 text-[16px] font-semibold leading-5 tracking-[-0.01em]";

export const panelSubtitleClasses = "mt-1 mb-0 text-ink-500 text-[12px] leading-4";

export const panelLinkClasses =
  "text-blue-700 font-medium text-[13px] no-underline hover:underline hover:underline-offset-4";

export const panelBodyClasses = "p-5 max-[640px]:p-4";

const noticeToneClasses = {
  info: "bg-[#f2f8fd] border-[#c4dff2] border-l-blue-600 text-[#123f5c]",
  danger: "bg-danger-bg border-[#efbdb8] border-l-danger text-[#762018]",
  warning: "bg-warning-bg border-[#ead09a] border-l-warning text-[#673805]",
};

/** Komponen kotak pemberitahuan (info, peringatan, bahaya) dengan aksen garis kiri. */
export function Notice({
  tone = "info",
  mark = "i",
  title,
  description,
  action,
  role,
  compact = false,
  className,
}: {
  tone?: "info" | "warning" | "danger";
  mark?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  role?: "status" | "alert";
  compact?: boolean;
  className?: string;
}) {
  const iconName = mark === "!" || tone !== "info" ? "alerts" : "info";
  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-3 px-4 py-3 mb-5 border border-l-[3px] rounded-lg t-notice-in",
        compact && "mb-0 px-3 py-2",
        noticeToneClasses[tone],
        className,
      )}
      role={role}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        <Icon name={iconName} />
      </span>
      <div className="min-w-0 flex-1">
        <strong className="block font-semibold text-[14px] leading-5">{title}</strong>
        {description != null && <p className="mt-0.5 mb-0 text-[13px] leading-5">{description}</p>}
      </div>
      {action != null && (
        <div className="shrink-0 max-[640px]:w-full max-[640px]:pt-1">{action}</div>
      )}
    </div>
  );
}

/** Backdrop gelap di belakang panel drawer. */
export function DrawerScrim({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-tactile="none"
      className="fixed inset-0 z-[70] bg-[rgba(8,36,61,0.38)] border-0 t-scrim-in"
      aria-label={label}
      onClick={onClick}
    />
  );
}

/** Mengembalikan class panel drawer samping kanan (standar 520px atau lebar 740px). */
export function drawerClasses(options?: {wide?: boolean}, className?: string) {
  return cn(
    "fixed z-[80] inset-y-0 right-0 h-dvh flex flex-col bg-surface border-l border-line shadow-[-12px_0_32px_rgba(15,23,42,0.12)] t-drawer-in",
    options?.wide ? "w-[min(740px,100%)]" : "w-[min(520px,100%)]",
    className,
  );
}

/** Mengembalikan class backdrop modal dengan animasi masuk halus. */
export function modalBackdropClasses(className?: string) {
  return cn(
    "fixed inset-0 z-[120] grid place-items-center p-4 bg-[rgba(8,36,61,0.45)] t-scrim-in",
    className,
  );
}

/** Mengembalikan class permukaan dialog modal dengan animasi skala & fade GPU-only. */
export function modalSurfaceClasses(className?: string) {
  return cn("t-modal-in", className);
}

/** Ikon salin-ke-clipboard dengan transisi cross-scale halus ke tanda centang. */
export function CopyFeedbackIcon({
  copied,
  className,
}: {
  copied: boolean;
  className?: string;
}) {
  return (
    <span
      className="t-copy-stack"
      data-copied={copied ? "true" : "false"}
      aria-hidden="true"
    >
      <Icon name="copy" className={cn("t-copy-icon", className)} />
      <Icon name="check" className={cn("t-copy-check", className)} />
    </span>
  );
}

export function drawerHeaderClasses(wizard = false, className?: string) {
  return cn(
    "shrink-0 flex justify-between border-b border-line",
    wizard
      ? "items-center gap-5 px-6 py-4 max-[620px]:px-4 max-[620px]:py-4"
      : "items-start gap-5 px-6 py-5 max-[620px]:px-4 max-[620px]:py-4",
    className,
  );
}

export function drawerTitleClasses(wizard = false, className?: string) {
  return cn(
    "m-0 font-semibold",
    wizard ? "text-[18px] tracking-[-0.015em]" : "text-[20px] tracking-[-0.015em]",
    className,
  );
}

export function drawerSubtitleClasses(wizard = false, className?: string) {
  return cn(
    "mb-0",
    wizard
      ? "mt-0.5 text-ink-500 text-[13px]"
      : "mt-1 text-ink-600 text-[13px]",
    className,
  );
}

export function drawerBodyClasses(wizard = false, className?: string) {
  return cn(
    "flex-1 overflow-y-auto overflow-x-hidden",
    wizard
      ? "px-6 py-5 max-[620px]:px-4 max-[620px]:py-4"
      : "p-6 max-[620px]:px-4 max-[620px]:py-4",
    className,
  );
}

export const drawerFooterClasses =
  "shrink-0 flex items-center justify-between gap-3 px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-[620px]:px-4 max-[620px]:flex-wrap bg-surface border-t border-line";

export const drawerFooterGroupClasses = "flex items-center gap-2";

export const formGridClasses =
  "grid grid-cols-2 max-[620px]:grid-cols-1 gap-4 items-start";

export const fieldClasses = "flex flex-col gap-1.5 min-w-0";

export const fieldFullClasses = "col-span-full max-[620px]:col-auto";

export const fieldLabelClasses = "text-ink-700 text-[13px] font-medium leading-4";

const formControlBase =
  "w-full text-ink-900 bg-surface border border-line-strong rounded-lg text-[14px] transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-[#9aa7b5] focus-visible:outline-none focus-visible:border-blue-700 focus-visible:shadow-[0_0_0_3px_rgba(18,97,160,0.12)]";

export const inputClasses = `${formControlBase} h-9 max-[640px]:min-h-11 max-[640px]:text-[16px] px-3 leading-5`;

export const fileInputClasses = `${formControlBase} h-auto min-h-9 max-[640px]:min-h-11 max-[640px]:text-[16px] px-3 py-2`;

export const textareaClasses = `${formControlBase} min-h-20 max-[640px]:text-[16px] px-3 py-2 resize-y`;

export const fieldHintClasses = "m-0 text-ink-500 text-[12px] leading-4";

export const formErrorClasses =
  "mb-4 px-3 py-2.5 text-[#852219] bg-danger-bg border-l-[3px] border-l-danger rounded-md text-[13px]";

export const formActionsClasses =
  "flex justify-end gap-2 mt-6 pt-4 border-t border-line";

export const tableWrapClasses = "w-full overflow-x-auto";

export const dataTableClasses = "w-full border-collapse bg-surface";

export const thClasses =
  "px-4 py-3 text-ink-500 bg-surface-subtle border-b border-line text-left text-[12px] font-medium leading-4 tracking-[0.01em] whitespace-nowrap";

export const tdClasses = "px-4 py-3 border-b border-line align-middle text-[14px]";

export const tableRowClasses =
  "transition-colors duration-150 hover:bg-[#f8fafc] [&:last-child>td]:border-b-0";

export const tablePrimaryClasses = "block font-medium text-ink-900";

export const tableSecondaryClasses = "block mt-0.5 text-ink-500 text-[12px] leading-4";

export const tableActionsClasses = "flex gap-1 justify-end";

export const tabBarClasses = "flex items-center gap-5 max-[640px]:gap-4 border-b border-line mb-4 overflow-x-auto -mx-1 px-1";

/** Mengembalikan class Tailwind untuk item tab garis bawah yang tenang. */
export function tabItemClasses(active: boolean, className?: string) {
  return cn(
    "relative shrink-0 pb-2.5 max-[640px]:py-2.5 text-[14px] font-medium whitespace-nowrap cursor-pointer border-0 bg-transparent t-press after:content-[''] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue-700 after:rounded-full after:origin-center after:transition-transform after:duration-200 after:ease-[var(--ease-tactile)]",
    active
      ? "text-blue-700 after:scale-x-100"
      : "text-ink-500 hover:text-ink-900 after:scale-x-0",
    className,
  );
}

export const segmentedTrackClasses =
  "inline-flex flex-wrap items-center p-0.5 bg-surface-subtle border border-line rounded-lg gap-0.5";

/** Mengembalikan class Tailwind untuk opsi di dalam segmented control. */
export function segmentedItemClasses(active: boolean, className?: string) {
  return cn(
    "h-7 max-[640px]:min-h-9 max-[640px]:px-3 px-2.5 rounded-md text-[12px] font-medium border-0 cursor-pointer t-press transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-tactile)]",
    active
      ? "bg-surface text-ink-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
      : "bg-transparent text-ink-600 hover:text-ink-900",
    className,
  );
}

/** Mengembalikan class Tailwind untuk tombol status auto-refresh live yang tidak mencolok. */
export function liveToggleClasses(active: boolean, className?: string) {
  return cn(
    "h-9 inline-flex items-center gap-2 px-3 rounded-lg text-[13px] font-medium border cursor-pointer t-press transition-[color,background-color,border-color] duration-150 ease-[var(--ease-tactile)]",
    active
      ? "bg-surface text-ink-900 border-line-strong hover:bg-surface-subtle"
      : "bg-surface-subtle text-ink-500 border-line hover:text-ink-700",
    className,
  );
}

export const definitionListClasses =
  "m-0 grid [&>div]:grid [&>div]:grid-cols-[minmax(140px,0.45fr)_1fr] max-[620px]:[&>div]:grid-cols-1 max-[620px]:[&>div]:gap-1 [&>div]:gap-4 [&>div]:py-3 [&>div]:border-b [&>div]:border-line [&>div:last-child]:border-0 [&_dt]:text-ink-600 [&_dt]:text-[13px] [&_dd]:m-0 [&_dd]:font-medium [&_dd]:tabular-nums";

/** Garis pembatas section beserta judul, keterangan singkat, dan badge jumlah item. */
export function SectionDividerHeader({
  title,
  description,
  countLabel,
  icon = "devices",
  actions,
  className,
}: {
  title: string;
  description?: string;
  countLabel?: string;
  icon?: "devices" | "globe" | "telemetry" | "topology";
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 pb-2.5 mb-4 border-b border-line",
        className,
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className="size-7 rounded-md bg-surface-subtle border border-line text-ink-600 inline-grid place-items-center shrink-0"
        >
          <Icon name={icon} className="size-4" />
        </span>
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
          <h2 className="m-0 text-[15px] font-semibold leading-5 text-ink-900 truncate">
            {title}
          </h2>
          {description && (
            <span className="text-[12px] leading-4 text-ink-500 max-[640px]:hidden truncate">
              {description}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2.5 shrink-0">
        {actions}
        {countLabel && (
          <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-line text-[12px] font-medium leading-4 text-ink-600 tabular-nums whitespace-nowrap shrink-0">
            {countLabel}
          </span>
        )}
      </div>
    </div>
  );
}
