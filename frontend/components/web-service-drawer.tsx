"use client";

import {FormEvent, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {
  DrawerScrim,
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
import {hypervisorPlatformLabel} from "@/lib/hypervisor-groups";
import type {Device, DeviceInput, HypervisorHost} from "@/lib/types";

type WebRuntimeKind = "linux_server" | "windows_server" | "website";

export interface WebServiceDrawerProps {
  device: Device | null;
  physicalHosts?: Device[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

function defaultTarget(address: string, kind: WebRuntimeKind): string {
  const clean = address.trim();
  if (!clean) return "";
  if (kind === "linux_server") return clean.includes(":") ? clean : `${clean}:9100`;
  if (kind === "windows_server") return clean.includes(":") ? clean : `${clean}:9182`;
  return clean;
}

function initialRuntimeKind(device: Device | null): WebRuntimeKind {
  if (!device) return "linux_server";
  if (device.kind === "windows_server" || device.kind === "website") return device.kind;
  return "linux_server";
}

/**
 * Drawer ringkas satu halaman khusus untuk mendaftarkan atau mengubah layanan Website / VM.
 */
export function WebServiceDrawer({
  device,
  physicalHosts = [],
  onClose,
  onSaved,
}: WebServiceDrawerProps) {
  const [kind, setKind] = useState<WebRuntimeKind>(() => initialRuntimeKind(device));
  const [webName, setWebName] = useState(device ? device.web_name || device.name : "");
  const [vmName, setVmName] = useState(device ? device.name : "");
  const [webUrl, setWebUrl] = useState(
    device
      ? device.web_url || (device.kind === "website" ? device.prometheus_target : "")
      : "",
  );
  const [parentDeviceId, setParentDeviceId] = useState<number | null>(
    device?.parent_device_id ?? (device ? null : (physicalHosts[0]?.id ?? null)),
  );
  const [hypervisorHost, setHypervisorHost] = useState<HypervisorHost>(() => {
    if (device?.hypervisor_host !== undefined) return device.hypervisor_host;
    return physicalHosts[0]?.hypervisor_host ?? "esxi";
  });
  const [address, setAddress] = useState(device?.address ?? "");
  const [target, setTarget] = useState(device?.prometheus_target ?? "");
  const [notes, setNotes] = useState(device?.notes ?? "");
  const [isActive, setIsActive] = useState(device?.is_active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  function handleKindChange(nextKind: WebRuntimeKind) {
    const prevDefault = defaultTarget(address, kind);
    setKind(nextKind);
    if (nextKind !== "website" && (!target || target === prevDefault)) {
      setTarget(defaultTarget(address, nextKind));
    }
  }

  function handleAddressChange(nextAddress: string) {
    const prevDefault = defaultTarget(address, kind);
    setAddress(nextAddress);
    if (!target || target === prevDefault) {
      setTarget(defaultTarget(nextAddress, kind));
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const cleanWebName = webName.trim();
    if (cleanWebName.length < 2) {
      setError("Nama website wajib diisi minimal 2 karakter.");
      return;
    }

    const isExternal = kind === "website";
    const cleanUrl = webUrl.trim();
    if (isExternal && !cleanUrl) {
      setError("URL website wajib diisi untuk mode cek HTTP saja.");
      return;
    }
    if (!isExternal && address.trim().length < 2) {
      setError("Alamat IP VM wajib diisi.");
      return;
    }

    const resolvedName = (vmName.trim() || cleanWebName).slice(0, 160);
    const resolvedTarget = isExternal
      ? cleanUrl
      : (target.trim() || defaultTarget(address, kind)).trim();

    const payload: DeviceInput = {
      name: resolvedName,
      kind,
      address: isExternal ? cleanUrl : address.trim(),
      location: device?.location ?? "",
      prometheus_job:
        kind === "linux_server" ? "node" : kind === "windows_server" ? "windows" : "blackbox",
      prometheus_target: resolvedTarget,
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
      web_url: cleanUrl,
      hypervisor_host: isExternal ? "" : hypervisorHost,
      parent_device_id: isExternal ? null : parentDeviceId,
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
      await api(`/devices/${stored.id}/discover`, {method: "POST"}).catch(() => null);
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
              Satu aplikasi web per VM, atau cek ketersediaan URL eksternal.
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
                  Nama yang ditampilkan kepada seluruh pengguna di halaman Website & Telemetri.
                </small>
              </div>

              <div className={fieldClasses}>
                <label htmlFor="ws-kind" className={fieldLabelClasses}>
                  Tipe Hosting / OS VM
                </label>
                <select
                  id="ws-kind"
                  className={inputClasses}
                  value={kind}
                  onChange={(e) => handleKindChange(e.target.value as WebRuntimeKind)}
                >
                  <option value="linux_server">VM Linux (Node Exporter)</option>
                  <option value="windows_server">VM Windows (Windows Exporter)</option>
                  <option value="website">Website Eksternal (Cek HTTP saja)</option>
                </select>
              </div>

              {kind !== "website" && (
                <div className={fieldClasses}>
                  <label htmlFor="ws-hypervisor" className={fieldLabelClasses}>
                    Server Induk
                  </label>
                  <select
                    id="ws-hypervisor"
                    className={inputClasses}
                    value={
                      parentDeviceId != null
                        ? `host:${parentDeviceId}`
                        : hypervisorHost || "none"
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith("host:")) {
                        const hostId = Number(val.slice(5));
                        const host = physicalHosts.find((h) => h.id === hostId);
                        setParentDeviceId(hostId);
                        setHypervisorHost(host?.hypervisor_host ?? "");
                      } else if (val === "esxi" || val === "proxmox") {
                        setParentDeviceId(null);
                        setHypervisorHost(val);
                      } else {
                        setParentDeviceId(null);
                        setHypervisorHost("");
                      }
                    }}
                  >
                    {physicalHosts.length > 0 && (
                      <optgroup label="Server Fisik Terdaftar (/perangkat)">
                        {physicalHosts.map((host) => (
                          <option key={host.id} value={`host:${host.id}`}>
                            {host.name} ({hypervisorPlatformLabel(host.hypervisor_host)})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Klasifikasi Umum / Mandiri">
                      {physicalHosts.length === 0 && (
                        <>
                          <option value="esxi">Server ESXi</option>
                          <option value="proxmox">Server Proxmox</option>
                        </>
                      )}
                      <option value="none">Fisik Mandiri / Lainnya</option>
                    </optgroup>
                  </select>
                  <small className={fieldHintClasses}>
                    {physicalHosts.length > 0
                      ? "Pilih server fisik tempat VM ini berjalan. Tambah server fisik baru di menu Perangkat."
                      : "Tambahkan server fisik ESXi/Proxmox di menu Perangkat agar dapat dipantau menyeluruh."}
                  </small>
                </div>
              )}

              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="ws-web-url" className={fieldLabelClasses}>
                  {kind === "website" ? "URL Website" : "URL Website (opsional)"}
                </label>
                <input
                  id="ws-web-url"
                  className={inputClasses}
                  required={kind === "website"}
                  value={webUrl}
                  onChange={(e) => setWebUrl(e.target.value)}
                  placeholder="https://simpeg.kantor.go.id"
                />
                <small className={fieldHintClasses}>
                  {kind === "website"
                    ? "Monitora memeriksa status HTTP 2xx dan waktu respon URL ini."
                    : "Jika diisi, status online & waktu respon HTTP web ikut dipantau otomatis."}
                </small>
              </div>

              {kind !== "website" && (
                <>
                  <div className={fieldClasses}>
                    <label htmlFor="ws-ip" className={fieldLabelClasses}>
                      Alamat IP VM
                    </label>
                    <input
                      id="ws-ip"
                      className={inputClasses}
                      required
                      value={address}
                      onChange={(e) => handleAddressChange(e.target.value)}
                      placeholder="10.10.1.12"
                    />
                  </div>
                  <div className={fieldClasses}>
                    <label htmlFor="ws-target" className={fieldLabelClasses}>
                      Target Exporter
                    </label>
                    <input
                      id="ws-target"
                      className={inputClasses}
                      required
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                      placeholder={kind === "linux_server" ? "10.10.1.12:9100" : "10.10.1.12:9182"}
                    />
                    <small className={fieldHintClasses}>
                      {kind === "linux_server"
                        ? "Otomatis port :9100 untuk Node Exporter."
                        : "Otomatis port :9182 untuk Windows Exporter."}
                    </small>
                  </div>
                  <div className={cn(fieldClasses, fieldFullClasses)}>
                    <label htmlFor="ws-vm-name" className={fieldLabelClasses}>
                      Nama Teknis VM (opsional)
                    </label>
                    <input
                      id="ws-vm-name"
                      className={inputClasses}
                      value={vmName}
                      onChange={(e) => setVmName(e.target.value)}
                      placeholder="Contoh: vm-simpeg-01 (default sama dengan Nama Website)"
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
                  Masukkan layanan website ini ke pemeriksaan kapasitas dan respon berkala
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
              disabled={saving}
            >
              {saving ? "Menyimpan…" : device ? "Simpan perubahan" : "Simpan Website"}
            </button>
          </div>
        </footer>
      </section>
    </>
  );
}
