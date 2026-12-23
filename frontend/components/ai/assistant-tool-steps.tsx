"use client";

import {useState} from "react";
import {Icon} from "@/components/icons";
import {cn} from "@/lib/cn";
import type {AiToolStep} from "@/lib/types";

/**
 * Menampilkan ringkasan langkah tool yang dijalankan Agent AI secara ringkas dan dapat dibuka.
 */
export function AssistantToolSteps({steps}: {steps: AiToolStep[]}) {
  const [open, setOpen] = useState(false);

  if (!steps || steps.length === 0) return null;

  const hasFailed = steps.some((s) => s.status === "failed");
  const hasProposed = steps.some((s) => s.status === "proposed");

  return (
    <div className="rounded-xl border border-line bg-surface-subtle/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left bg-transparent border-0 cursor-pointer hover:bg-surface-subtle transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0 text-[11.5px] font-medium text-ink-700">
          <span
            className={cn(
              "size-2 rounded-full shrink-0",
              hasFailed
                ? "bg-danger"
                : hasProposed
                  ? "bg-warning"
                  : "bg-success",
            )}
            aria-hidden="true"
          />
          <span className="truncate">
            {steps.length} langkah agent · {steps[0]?.label}
            {steps.length > 1 ? ` (+${steps.length - 1})` : ""}
          </span>
        </div>
        <span className="text-[11px] text-ink-500 shrink-0">
          {open ? "Tutup" : "Detail"}
        </span>
      </button>

      {open && (
        <ul className="m-0 px-3 pb-2.5 pt-1 border-t border-line/70 list-none space-y-1.5">
          {steps.map((step, idx) => (
            <li key={`${step.tool_name}-${idx}`} className="flex items-start gap-2 text-[11.5px]">
              <span
                className={cn(
                  "mt-0.5 size-4 rounded-full grid place-items-center shrink-0",
                  step.status === "failed"
                    ? "bg-danger-bg text-danger"
                    : step.status === "proposed"
                      ? "bg-warning-bg text-warning"
                      : "bg-success-bg text-success",
                )}
                aria-hidden="true"
              >
                <Icon
                  name={step.status === "failed" ? "close" : step.status === "proposed" ? "edit" : "check"}
                  className="w-2.5 h-2.5"
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-ink-800">{step.label}</div>
                {step.summary && (
                  <div className="text-ink-500 leading-snug">{step.summary}</div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
