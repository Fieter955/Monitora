"use client";

import {type ReactNode, useEffect, useId, useRef, useState} from "react";
import {cn} from "@/lib/cn";

interface InfoTipProps {
  label?: string;
  content: ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
}

/**
 * Tombol bantuan bulat (?) kecil untuk menjelaskan istilah penting dalam bahasa awam
 * saat diklik atau diarahkan kursor, aman diletakkan di dalam kartu maupun header tabel.
 */
export function InfoTip({label, content, align = "center", className}: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={rootRef}
      className={cn("relative inline-flex items-center align-middle", className)}
      onMouseEnter={() => {
        if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
          setOpen(true);
        }
      }}
      onMouseLeave={() => {
        if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-label={label ? `Penjelasan ${label}` : "Penjelasan istilah"}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
        }}
        className="relative size-5 inline-grid place-items-center rounded-full border border-line-strong bg-surface-subtle text-ink-600 text-[11px] font-bold leading-none hover:text-blue-700 hover:border-blue-600/40 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 cursor-pointer shrink-0 align-middle p-0 before:content-[''] before:absolute before:-inset-2"
      >
        ?
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute top-full mt-1.5 z-50 w-[260px] max-w-[calc(100vw-2rem)] p-2.5 rounded-lg border border-line-strong bg-surface text-ink-800 text-[12.5px] font-normal leading-relaxed shadow-lg text-left normal-case tracking-normal whitespace-normal",
            alignClass,
          )}
        >
          {content}
        </span>
      )}
    </span>
  );
}
