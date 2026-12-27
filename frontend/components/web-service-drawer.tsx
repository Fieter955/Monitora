"use client";

import Link from "next/link";
import {FormEvent, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  DrawerScrim,
  Notice,
  buttonClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerFooterClasses,
  drawerFooterGroupClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  fieldClasses,
  fieldFullClasses,
  fieldHintClasses,
  fieldLabelClasses,
  formErrorClasses,
  formGridClasses,
  iconButtonClasses,
  inputClasses,
  textareaClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {Device, DeviceInput, HypervisorHost, WebProbeResponse} from "@/lib/types";

type WebHostingMode = "vm" | "external";
type WebRuntimeKind = "linux_server" | "windows_server";

export interface WebServiceDrawerProps {
  device: Device | null;
  physicalHosts?: Device[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

function initialHostingMode(device: Device | null): WebHostingMode {
  if (device?.kind === "website") return "external";
  return "vm";
}

function initialRuntimeKind(device: Device | null): WebRuntimeKind {
  if (device?.kind === "windows_server") return "windows_server";
  return "linux_server";
}

/**
 * Drawer satu halaman untuk mendaftarkan atau mengubah layanan Website
 * baik berbasis VM kantor (pemantauan 2 lapis: OS Exporter + HTTP/SSL)
 * maupun website eksternal/cPanel (khusus HTTP/HTTPS & SSL).
 */
export function WebServiceDrawer({
  device,
  physicalHosts = [],
  onClose,
  onSaved,
}: WebServiceDrawerProps) {
  const [hostingMode, setHostingMode] = useState<WebHostingMode>(() => initialHostingMode(device));
  const [kind, setKind] = useState<WebRuntimeKind>(() => initialRuntimeKind(device));
  const [webName, setWebName] = useState(device ? device.web_name || device.name : "");
  const [webUrl, setWebUrl] = useState(device?.web_url ?? "");
  const [parentDeviceId, setParentDeviceId] = useState<number | null>(
    device?.parent_device_id ?? (device ? null : (physicalHosts[0]?.id ?? null)),
  );
  const [hypervisorHost, setHypervisorHost] = useState<HypervisorHost>(() => {
    if (device?.hypervisor_host !== undefined) return device.hypervisor_host;
    return physicalHosts[0]?.hypervisor_host ?? "esxi";
  });
  const [address, setAddress] = useState(device?.address ?? "");
  const [notes, setNotes] = useState(device?.notes ?? "");
  const [isActive, setIsActive] = useState(device?.is_active ?? true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<WebProbeResponse | null>(null);
  const [probeError, setProbeError] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleTestUrl() {
    const cleanUrl = webUrl.trim();
    if (!cleanUrl) {
      setProbeError("Isi URL website (http:// atau https://) terlebih dahulu.");
      setProbeResult(null);
      return;
    }
    setProbing(true);
    setProbeError("");
    setProbeResult(null);
    try {
      const res = await api<WebProbeResponse>("/devices/probe-web", {
        method: "POST",
        body: JSON.stringify({web_url: cleanUrl}),
      });
      setProbeResult(res);
    } catch (reason) {
      setProbeError(reason instanceof ApiError ? reason.message : "Gagal menguji URL website.");
    } finally {
      setProbing(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const cleanWebName = webName.trim();
    const cleanWebUrl = webUrl.trim();

    if (cleanWebName.length < 2) {
      setError("Nama website wajib diisi minimal 2 karakter.");
      return;
    }

    if (hostingMode === "external") {
      if (!cleanWebUrl) {
        setError("URL website (http:// atau https://) wajib diisi untuk website eksternal.");
        return;
      }
    } else {
      if (parentDeviceId == null) {
        setError(
          "Pilih Server Fisik induk yang terdaftar di menu Perangkat, atau pilih mode Website Eksternal.",
        );
        return;
      }
      if (address.trim().length < 2) {
        setError("Alamat IP VM wajib diisi.");
        return;
      }
    }

    const resolvedName = cleanWebName.slice(0, 160);
    const resolvedKind = hostingMode === "external" ? "website" : kind;
    const resolvedJob =
      hostingMode === "external" ? "blackbox" : kind === "linux_server" ? "node" : "windows";

    const payload: Omit<DeviceInput, "prometheus_target"> & {prometheus_target?: string} = {
      name: resolvedName,
      kind: resolvedKind,
      address: hostingMode === "external" ? address.trim() : address.trim(),
      location: device?.location ?? "",
      prometheus_job: resolvedJob,
      prometheus_target:
        hostingMode === "external" ? cleanWebUrl : address.trim() || "not-monitored",
      notes: notes.trim(),
      is_active: isActive,
      room_id: device?.room_id ?? null,
      credential_profile_id: null,
      stream_url: "",
      floorplan_x: device?.floorplan_x ?? null,
      floorplan_y: device?.floorplan_y ?? null,
      asset_tag: device?.asset_tag ?? null,
      physical_group: device?.physical_group ?? "",
      physical_position: device?.physical_position ?? "",
      network_role: device?.network_role ?? "endpoint",
      isp_name: "",
      wan_if_name: "",
      wan_if_index: null,
      web_name: cleanWebName,
      web_url: cleanWebUrl,
      hypervisor_host: hostingMode === "external" ? "" : hypervisorHost,
      parent_device_id: hostingMode === "external" ? null : parentDeviceId,
      port_count: device?.port_count ?? null,
      uplink_type: device?.uplink_type ?? "",
      uplink_device_id: device?.uplink_device_id ?? null,
      uplink_port_number: device?.uplink_port_number ?? null,
    };

    setSaving(true);
    setError("");
    try {
      const stored = device
        ? await api<Device>(`/devices/${device.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await api<Device>("/devices", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      if (hostingMode === "vm") {
        await api(`/devices/${stored.id}/discover`, {method: "POST"}).catch(() => null);
      }
      await onSaved(`Layanan website "${stored.web_name || stored.name}" berhasil disimpan.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Website tidak dapat disimpan");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup formulir website" onClick={onClose} />
      <section
        className={drawerClasses({wide: true})}
        role="dialog"
        aria-modal="true"
        aria-labelledby="web-drawer-title"
      >
        <header className={drawerHeaderClasses(true)}>
          <div>
            <h2 id="web-drawer-title" className={drawerTitleClasses(true)}>
              {device ? "Edit Layanan Website" : "Tambah Layanan Website"}
            </h2>
            <p className={drawerSubtitleClasses(true)}>
              Pantau 2 lapis (Mesin Virtual (VM) + HTTP/SSL) agar bisa membedakan mesin virtual (VM) mati vs aplikasi web
              mati, atau pantau URL website eksternal saja.
            </p>
          </div>
          <button
            className={iconButtonClasses()}
            type="button"
            aria-label="Tutup"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className={drawerBodyClasses(true)}>
          <form id="web-service-form" onSubmit={handleSubmit} className="grid gap-4">
            {error && (
              <div className={formErrorClasses} role="alert">
                {error}
              </div>
            )}

            <div className={fieldClasses}>
              <span className={fieldLabelClasses}>Mode Hosting Layanan</span>
              <div className="grid grid-cols-2 max-[620px]:grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={() => setHostingMode("vm")}
                  className={cn(
                    "p-3 rounded-lg border text-left cursor-pointer transition-colors",
                    hostingMode === "vm"
                      ? "border-blue-600 bg-blue-50/70"
                      : "border-line-strong bg-surface hover:bg-surface-subtle",
                  )}
                >
                  <strong className="block text-[13.5px] font-semibold text-ink-900">
                    Pantau Lengkap Server VM + Website
                  </strong>
                  <small className="block mt-0.5 text-[12px] text-ink-600">
                    Pantau CPU, RAM &amp; Penyimpanan server sekaligus alamat web (wajib sudah terpasang agen Node/Windows Exporter di server)
                  </small>
                </button>
                <button
                  type="button"
                  onClick={() => setHostingMode("external")}
                  className={cn(
                    "p-3 rounded-lg border text-left cursor-pointer transition-colors",
                    hostingMode === "external"
                      ? "border-blue-600 bg-blue-50/70"
                      : "border-line-strong bg-surface hover:bg-surface-subtle",
                  )}
                >
                  <strong className="block text-[13.5px] font-semibold text-ink-900">
                    Pantau Alamat Website Saja (Paling Mudah)
                  </strong>
                  <small className="block mt-0.5 text-[12px] text-ink-600">
                    Cukup masukkan alamat http:// atau https:// (tanpa perlu pasang program agen apa pun di server)
                  </small>
                </button>
              </div>
            </div>

            <div className={formGridClasses}>
              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="ws-web-name" className={fieldLabelClasses}>
                  Nama Website
                </label>
                <input
                  id="ws-web-name"
                  className={inputClasses}
                  required
                  value={webName}
                  onChange={(e) => setWebName(e.target.value)}
                  placeholder="Contoh: SIMPEG / Portal Balai"
                />
                <small className={fieldHintClasses}>
                  Nama yang ditampilkan kepada seluruh pengguna di halaman Ringkasan &amp; Website.
                </small>
              </div>

              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="ws-web-url" className={fieldLabelClasses}>
                  URL Website {hostingMode === "external" ? "(Wajib)" : "(Sangat Direkomendasikan)"}
                </label>
                <div className="flex gap-2 max-[620px]:flex-col">
                  <input
                    id="ws-web-url"
                    type="url"
                    className={cn(inputClasses, "flex-1")}
                    required={hostingMode === "external"}
                    value={webUrl}
                    onChange={(e) => {
                      setWebUrl(e.target.value);
                      setProbeResult(null);
                      setProbeError("");
                    }}
                    placeholder="https://portal.balaiteknikpantai.go.id"
                  />
                  <button
                    type="button"
                    className={buttonClasses({variant: "default"})}
                    onClick={() => void handleTestUrl()}
                    disabled={probing}
                  >
                    <Icon name="globe" className="w-4 h-4" />
                    {probing ? "Menguji…" : "Tes Akses & SSL"}
                  </button>
                </div>
                <small className={fieldHintClasses}>
                  {hostingMode === "vm"
                    ? "Isi URL ini agar Monitora dapat membedakan apakah aplikasi web yang mati (HTTP 502/500) atau mesin virtual (VM)-nya yang mati."
                    : "Monitora akan memeriksa kode HTTP, latensi respon (ms), dan sisa masa berlaku sertifikat SSL."}
                </small>
                {probeError && (
                  <p className="mt-1 mb-0 text-[12px] font-medium text-danger" role="alert">
                    {probeError}
                  </p>
                )}
                {probeResult && (
                  <div
                    className={cn(
                      "mt-1.5 px-3 py-2 rounded-lg border text-[12.5px] leading-5",
                      probeResult.reachable
                        ? "bg-success-bg border-success/30 text-success"
                        : "bg-danger-bg border-danger/30 text-danger",
                    )}
                    role="status"
                  >
                    <strong>{probeResult.reachable ? "Berhasil:" : "Gagal:"}</strong>{" "}
                    {probeResult.reason}
                    {probeResult.latency_ms != null && ` · ${probeResult.latency_ms} ms`}
                  </div>
                )}
              </div>

              {hostingMode === "vm" && (
                <>
                  <div className={fieldClasses}>
                    <label htmlFor="ws-kind" className={fieldLabelClasses}>
                      Sistem Operasi Mesin Virtual (VM)
                    </label>
                    <select
                      id="ws-kind"
                      className={inputClasses}
                      value={kind}
                      onChange={(e) => setKind(e.target.value as WebRuntimeKind)}
                    >
                      <option value="linux_server">Mesin Virtual (VM) Linux (Node Exporter)</option>
                      <option value="windows_server">Mesin Virtual (VM) Windows (Windows Exporter)</option>
                    </select>
                  </div>

                  <div className={fieldClasses}>
                    <label htmlFor="ws-hypervisor" className={fieldLabelClasses}>
                      Server Fisik Induk (Wajib)
                    </label>
                    <select
                      id="ws-hypervisor"
                      className={inputClasses}
                      required
                      value={parentDeviceId != null ? String(parentDeviceId) : ""}
                      onChange={(e) => {
                        const hostId = e.target.value ? Number(e.target.value) : null;
                        const host = physicalHosts.find((h) => h.id === hostId);
                        setParentDeviceId(hostId);
                        setHypervisorHost(host?.hypervisor_host ?? "");
                      }}
                    >
                      <option value="">Pilih Server Fisik terdaftar…</option>
                      {physicalHosts.map((host) => (
                        <option key={host.id} value={host.id}>
                          {host.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {physicalHosts.length === 0 && (
                    <div className={fieldFullClasses}>
                      <Notice
                        tone="warning"
                        mark="!"
                        title="Belum ada Server Fisik terdaftar"
                        description="Daftarkan Server Fisik di menu Perangkat terlebih dahulu, atau alihkan ke mode Website Eksternal / Hosting Luar."
                        action={
                          <Link
                            className={buttonClasses({variant: "primary", size: "sm"})}
                            href="/perangkat"
                          >
                            Buka Menu Perangkat
                          </Link>
                        }
                      />
                    </div>
                  )}

                  <div className={cn(fieldClasses, fieldFullClasses)}>
                    <label htmlFor="ws-ip" className={fieldLabelClasses}>
                      Alamat IP Mesin Virtual (VM)
                    </label>
                    <input
                      id="ws-ip"
                      className={inputClasses}
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="10.10.1.12"
                    />
                  </div>
                </>
              )}

              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="ws-notes" className={fieldLabelClasses}>
                  Catatan (opsional)
                </label>
                <textarea
                  id="ws-notes"
                  className={textareaClasses}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Penanggung jawab aplikasi atau keterangan layanan"
                />
              </div>
            </div>

            <div className="flex items-start gap-3 px-4 py-3 bg-surface-subtle border border-line rounded-lg">
              <input
                id="ws-active"
                type="checkbox"
                className="size-4 mt-0.5 shrink-0 accent-blue-700"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <div className="grid gap-0.5">
                <label
                  htmlFor="ws-active"
                  className="text-ink-900 text-[14px] font-medium cursor-pointer"
                >
                  Aktifkan pemantauan
                </label>
                <small className="text-ink-500 text-[12px] leading-4">
                  Masukkan layanan website ini ke pemeriksaan otomatis berkala
                </small>
              </div>
            </div>
          </form>
        </div>

        <footer className={drawerFooterClasses}>
          <button className={buttonClasses()} type="button" onClick={onClose}>
            Batal
          </button>
          <div className={drawerFooterGroupClasses}>
            <button
              className={buttonClasses({variant: "primary"})}
              type="submit"
              form="web-service-form"
              disabled={saving || (hostingMode === "vm" && physicalHosts.length === 0)}
            >
              {saving ? "Menyimpan…" : device ? "Simpan perubahan" : "Simpan Website"}
            </button>
          </div>
        </footer>
      </section>
    </>
  );
}
