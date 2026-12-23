"use client";

import {useEffect, useRef} from "react";
import type {AiActionKind, AiPageContext, AiTargetCategory} from "@/lib/types";

export const MONITORA_DATA_MUTATED_EVENT = "monitora:data-mutated";
export const MONITORA_OPEN_ASSISTANT_EVENT = "monitora:open-assistant";

export interface MonitoraDataMutatedDetail {
  entity: AiTargetCategory;
  operation: AiActionKind;
  deviceId?: number | null;
}

export interface OpenMonitoraAssistantDetail {
  prompt?: string;
  newSession?: boolean;
  context?: AiPageContext;
}

/**
 * Mengirim sinyal global ke seluruh halaman aktif agar menyegarkan data inventori/telemetri/panduan
 * setelah perubahan CRUD atau Playbook disetujui melalui Asisten AI.
 */
export function dispatchMonitoraDataMutated(detail: MonitoraDataMutatedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<MonitoraDataMutatedDetail>(MONITORA_DATA_MUTATED_EVENT, {detail}));
}

/**
 * Hook untuk menjalankan callback penyegaran data setiap kali terjadi mutasi CRUD dari Asisten AI.
 */
export function useMonitoraDataRefresh(onRefresh: () => void): void {
  const callbackRef = useRef(onRefresh);

  useEffect(() => {
    callbackRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const handler = () => {
      callbackRef.current();
    };
    window.addEventListener(MONITORA_DATA_MUTATED_EVENT, handler);
    return () => {
      window.removeEventListener(MONITORA_DATA_MUTATED_EVENT, handler);
    };
  }, []);
}

/**
 * Membuka drawer Asisten AI secara global dengan konteks halaman/perangkat dan prompt opsional.
 */
export function openMonitoraAssistant(detail: OpenMonitoraAssistantDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenMonitoraAssistantDetail>(MONITORA_OPEN_ASSISTANT_EVENT, {detail}),
  );
}

/**
 * Hook untuk mendengarkan permintaan pembukaan drawer Asisten AI dari tombol 1-klik lintas halaman.
 */
export function useMonitoraAssistantTrigger(
  onTrigger: (detail: OpenMonitoraAssistantDetail) => void,
): void {
  const callbackRef = useRef(onTrigger);

  useEffect(() => {
    callbackRef.current = onTrigger;
  }, [onTrigger]);

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<OpenMonitoraAssistantDetail>;
      callbackRef.current(custom.detail ?? {});
    };
    window.addEventListener(MONITORA_OPEN_ASSISTANT_EVENT, handler);
    return () => {
      window.removeEventListener(MONITORA_OPEN_ASSISTANT_EVENT, handler);
    };
  }, []);
}
