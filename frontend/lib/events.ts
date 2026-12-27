"use client";

import {useCallback, useEffect, useRef, useSyncExternalStore} from "react";
import type {AiActionKind, AiPageContext, AiTargetCategory} from "@/lib/types";

export const MONITORA_DATA_MUTATED_EVENT = "monitora:data-mutated";
export const MONITORA_OPEN_ASSISTANT_EVENT = "monitora:open-assistant";
export const SIMPLE_VIEW_STORAGE_KEY = "monitora:simple-view";
export const MONITORA_SIMPLE_VIEW_EVENT = "monitora:simple-view-changed";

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

function subscribeSimpleView(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SIMPLE_VIEW_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener(MONITORA_SIMPLE_VIEW_EVENT, onStoreChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(MONITORA_SIMPLE_VIEW_EVENT, onStoreChange);
    window.removeEventListener("storage", handleStorage);
  };
}

function getSimpleViewSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SIMPLE_VIEW_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Hook sinkron lintas-komponen untuk mengaktifkan/menonaktifkan Tampilan Ringkas
 * (mode layar rapat / operator non-teknis) pada akun Administrator.
 */
export function useSimpleViewMode(): [boolean, (next: boolean) => void] {
  const simpleView = useSyncExternalStore(
    subscribeSimpleView,
    getSimpleViewSnapshot,
    () => false,
  );

  const setSimpleView = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(SIMPLE_VIEW_STORAGE_KEY, String(next));
    } catch {
      // Abaikan jika penyimpanan lokal tidak tersedia
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<boolean>(MONITORA_SIMPLE_VIEW_EVENT, {detail: next}),
      );
    }
  }, []);

  return [simpleView, setSimpleView];
}
