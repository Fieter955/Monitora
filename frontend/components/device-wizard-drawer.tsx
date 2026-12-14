"use client";

import {FormEvent, useEffect, useState} from "react";
import {Icon} from "@/components/icons";
import {EmptyState, StatusBadge} from "@/components/status";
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
import type {
  CredentialSecret,
  Device,
  DeviceInput,
  DeviceKind,
  DiscoveryResult,
  Location,
  NetworkPort,
  PortExpectation,
} from "@/lib/types";

export const kindLabels: Record<DeviceKind, string> = {
  linux_server: "Server Fisik (Linux)",
  windows_server: "Server Fisik (Windows)",
  router: "Router",
  switch: "Switch",
  access_point: "Access point",
  cctv: "CCTV",
  hub: "Hub",
  website: "Website",
  other: "Komputer / client",
};

const initialInput: DeviceInput = {
  name: "",
  kind: "switch",
  address: "",
  location: "",
  prometheus_job: "snmp",
  prometheus_target: "",
  notes: "",
  is_active: true,
  room_id: null,
  credential_profile_id: null,
  stream_url: "",
  floorplan_x: null,
  floorplan_y: null,
  asset_tag: null,
  physical_group: "",
  physical_position: "",
  network_role: "endpoint",
  isp_name: "",
  wan_if_name: "",
  wan_if_index: null,
  web_name: "",
  web_url: "",
  hypervisor_host: "",
};

const wizardSteps = [
  {id: 1, label: "Identitas", subtitle: "Identitas dan lokasi"},
  {id: 2, label: "Akses", subtitle: "Akses monitoring"},
  {id: 3, label: "Port", subtitle: "Konfirmasi fungsi port"},
] as const;

export interface DeviceWizardDrawerProps {
  device: Device | null;
  locations: Location[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

const wizardStackClasses = "grid gap-5";
const wizardSectionClasses = "grid gap-[14px] [&+&]:pt-5 [&+&]:border-t [&+&]:border-line";
const wizardSubsectionClasses =
  "grid gap-3 px-4 py-[14px] bg-[#f8fafc] border border-line rounded-[6px]";

/**
 * Drawer wizard tiga tahap untuk menambah atau mengubah konfigurasi perangkat dan fungsi port.
 */
export function DeviceWizardDrawer({
  device,
  locations,
  onClose,
  onSaved,
}: DeviceWizardDrawerProps) {
  const [form, setForm] = useState<DeviceInput>(
    device
      ? {
          name: device.name,
          kind: device.kind,
          address: device.address,
          location: device.location,
          prometheus_job: device.prometheus_job,
          prometheus_target: device.prometheus_target,
          notes: device.notes,
          is_active: device.is_active,
          room_id: device.room_id,
          credential_profile_id: device.credential_profile_id,
          stream_url: device.stream_url,
          floorplan_x: device.floorplan_x,
          floorplan_y: device.floorplan_y,
          asset_tag: device.asset_tag,
          physical_group: device.physical_group,
          physical_position: device.physical_position,
          network_role: device.network_role,
          isp_name: device.isp_name,
          wan_if_name: device.wan_if_name,
          wan_if_index: device.wan_if_index,
          web_name: device.web_name ?? "",
          web_url: device.web_url ?? "",
          hypervisor_host: device.hypervisor_host ?? "",
        }
      : initialInput,
  );
  const [credential, setCredential] = useState<CredentialSecret>({
    name: device ? `Akses ${device.name}` : "",
    kind: "snmp_v2c",
    community: "",
  });
  const [step, setStep] = useState(1);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState("");
  const [savedDevice, setSavedDevice] = useState<Device | null>(device);
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [portModes, setPortModes] = useState<Record<number, PortExpectation>>({});

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  function setField<K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) {
    setForm((current) => ({...current, [key]: value}));
  }

  function changeAddress(nextAddress: string) {
    setForm((current) => ({
      ...current,
      address: nextAddress,
      prometheus_target: syncTargetOnAddressChange(
        current.address,
        nextAddress,
        current.prometheus_target,
        current.kind,
        current.prometheus_job,
      ),
    }));
  }

  function changeKind(kind: DeviceKind) {
    const prometheus_job =
      kind === "linux_server"
        ? "node"
        : kind === "windows_server"
          ? "windows"
          : kind === "website"
            ? "blackbox"
            : kind === "switch"
              ? "snmp"
              : ["router", "access_point", "other"].includes(kind)
                ? "icmp"
                : kind === "cctv"
                  ? "cctv"
                  : "none";
    setForm((current) => {
      const currentTarget = current.prometheus_target.trim();
      const prevDefault = defaultMonitoringTarget(
        current.address,
        current.kind,
        current.prometheus_job,
      );
      const shouldSync =
        !currentTarget || currentTarget === current.address.trim() || currentTarget === prevDefault;
      return {
        ...current,
        kind,
        prometheus_job,
        credential_profile_id: prometheus_job === "icmp" ? null : current.credential_profile_id,
        prometheus_target: shouldSync
          ? defaultMonitoringTarget(current.address, kind, prometheus_job)
          : current.prometheus_target,
      };
    });
    setCredential((current) => ({
      ...current,
      kind: kind === "cctv" ? "onvif_rtsp" : "snmp_v2c",
    }));
  }

  function secret(): CredentialSecret | undefined {
    if (form.kind === "cctv") {
      return credential.username || credential.password
        ? {...credential, name: credential.name || `Akses ${form.name}`}
        : undefined;
    }
    if (!["router", "switch", "access_point"].includes(form.kind) || form.prometheus_job !== "snmp") {
      return undefined;
    }
    if (credential.kind === "snmp_v2c" && !credential.community) return undefined;
    return {...credential, name: credential.name || `Akses ${form.name}`};
  }

  function goToAccess() {
    if (!form.name.trim() || !form.address.trim()) {
      setError("Nama dan alamat perangkat wajib diisi.");
      return;
    }
    setError("");
    setStep(2);
  }

  function goToStep(targetStep: number) {
    if (targetStep === 1) {
      setError("");
      setStep(1);
      return;
    }
    if (targetStep === 2) {
      goToAccess();
      return;
    }
    if (targetStep === 3 && discovery) {
      setError("");
      setStep(3);
    }
  }

  async function testConnection() {
    setError("");
    setTestResult("Menguji koneksi…");
    const resolvedTarget =
      form.prometheus_target.trim() ||
      defaultMonitoringTarget(form.address, form.kind, form.prometheus_job);
    try {
      const result = await api<{message: string}>("/devices/test-connection", {
        method: "POST",
        body: JSON.stringify({
          address: form.address,
          kind: form.kind,
          prometheus_job: form.prometheus_job,
          prometheus_target: resolvedTarget,
          stream_url: form.stream_url,
          credential: secret(),
        }),
      });
      setTestResult(result.message);
    } catch (reason) {
      setTestResult("");
      setError(reason instanceof ApiError ? reason.message : "Koneksi tidak dapat diuji");
    }
  }

  async function saveAndDiscover() {
    setError("");
    setSaving(true);
    const resolvedTarget =
      form.prometheus_target.trim() ||
      defaultMonitoringTarget(form.address, form.kind, form.prometheus_job);
    try {
      const payload = {
        ...form,
        credential_profile_id: form.prometheus_job === "icmp" ? null : form.credential_profile_id,
        prometheus_target: resolvedTarget,
        credential: secret(),
      };
      const stored = device
        ? await api<Device>(`/devices/${device.id}`, {method: "PATCH", body: JSON.stringify(payload)})
        : await api<Device>("/devices", {method: "POST", body: JSON.stringify(payload)});
      setSavedDevice(stored);
      const result = await api<DiscoveryResult>(`/devices/${stored.id}/discover`, {method: "POST"});
      if (
        form.prometheus_job === "icmp" ||
        ["linux_server", "windows_server", "website"].includes(form.kind)
      ) {
        await onSaved(`${stored.web_name || stored.name} tersimpan dan monitoring telah diaktifkan.`);
        return;
      }
      setDiscovery(result);
      setPortModes(Object.fromEntries(result.ports.map((port) => [port.id, port.expectation])));
      setStep(3);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Perangkat tidak dapat disimpan");
    } finally {
      setSaving(false);
    }
  }

  async function finish() {
    if (!savedDevice) return;
    setSaving(true);
    setError("");
    try {
      if (form.network_role === "gateway" && form.prometheus_job === "snmp") {
        await api(`/devices/${savedDevice.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            isp_name: form.isp_name,
            wan_if_name: form.wan_if_name,
            wan_if_index: form.wan_if_index,
          }),
        });
      }
      if (discovery?.ports.length) {
        await api(`/devices/${savedDevice.id}/port-expectations`, {
          method: "PUT",
          body: JSON.stringify({
            ports: discovery.ports.map((port) => ({
              port_id: port.id,
              mode: portModes[port.id] ?? "spare",
              expected_device_id: null,
              label: port.alias || port.name,
            })),
          }),
        });
      }
      await onSaved(`${savedDevice.name} tersimpan. Selanjutnya tempatkan melalui Peta Lokasi.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Aturan port tidak dapat disimpan");
    } finally {
      setSaving(false);
    }
  }

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (step === 1) {
      goToAccess();
      return;
    }
    if (step === 3) {
      void finish();
      return;
    }
    void saveAndDiscover();
  }

  const currentMeta = wizardSteps[step - 1];
  const headerSubtitle = device ? `${device.name} · ${device.address}` : currentMeta.subtitle;

  return (
    <>
      <DrawerScrim label="Tutup formulir" onClick={onClose} />
      <section
        className={drawerClasses({wide: true})}
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-form-title"
      >
        <header className={drawerHeaderClasses(true)}>
          <div>
            <h2 id="device-form-title" className={drawerTitleClasses(true)}>
              {device ? "Edit perangkat" : "Tambah perangkat"}
            </h2>
            <p className={drawerSubtitleClasses(true)}>{headerSubtitle}</p>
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

        <ol
          className="shrink-0 grid grid-cols-3 m-0 px-6 max-[620px]:px-4 list-none bg-[#fafbfc] border-b border-line"
          aria-label="Tahap konfigurasi"
        >
          {wizardSteps.map((item) => {
            const isCurrent = step === item.id;
            const isCompleted = step > item.id;
            const isDisabled = item.id === 3 && discovery === null;
            return (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  className={cn(
                    "w-full inline-flex items-center justify-center gap-2 max-[620px]:gap-[6px] py-[11px] px-2 max-[620px]:py-[10px] max-[620px]:px-1 bg-transparent border-0 border-b-2 -mb-px text-[13px] max-[620px]:text-[12px] font-[650] cursor-pointer hover:enabled:text-ink-900 disabled:opacity-55 disabled:cursor-not-allowed",
                    isCurrent
                      ? "text-blue-700 border-b-blue-700"
                      : isCompleted
                        ? "text-ink-900 border-b-transparent"
                        : "text-ink-500 border-b-transparent",
                  )}
                  aria-current={isCurrent ? "step" : undefined}
                  disabled={isDisabled}
                  onClick={() => goToStep(item.id)}
                >
                  <span
                    className={cn(
                      "size-5 shrink-0 grid place-items-center rounded-full text-[11px] font-extrabold",
                      isCurrent
                        ? "text-white bg-blue-700"
                        : isCompleted
                          ? "text-blue-700 bg-blue-100"
                          : "text-ink-600 bg-[#e9eef2]",
                    )}
                  >
                    {item.id}
                  </span>
                  <span>{item.label}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className={drawerBodyClasses(true)}>
          <form id="device-wizard-form" onSubmit={handleFormSubmit}>
            {error && (
              <div className={formErrorClasses} role="alert">
                {error}
              </div>
            )}
            {step === 1 && (
              <IdentityStep
                form={form}
                locations={locations}
                setField={setField}
                changeAddress={changeAddress}
                changeKind={changeKind}
              />
            )}
            {step === 2 && (
              <AccessStep
                form={form}
                credential={credential}
                setField={setField}
                setCredential={setCredential}
                testResult={testResult}
              />
            )}
            {step === 3 && (
              <PortConfirmation
                discovery={discovery}
                portModes={portModes}
                setPortModes={setPortModes}
                gateway={form.network_role === "gateway"}
                ispName={form.isp_name}
                wanIfIndex={form.wan_if_index}
                setIspName={(value) => setField("isp_name", value)}
                setWan={(port) => {
                  setField("wan_if_index", port.if_index);
                  setField("wan_if_name", port.name);
                }}
                clearWan={() => {
                  setField("wan_if_index", null);
                  setField("wan_if_name", "");
                }}
              />
            )}
          </form>
        </div>

        <footer className={drawerFooterClasses}>
          <button
            className={buttonClasses()}
            type="button"
            onClick={
              step === 1
                ? onClose
                : () => {
                    setError("");
                    setStep(step - 1);
                  }
            }
          >
            {step === 1 ? "Batal" : "Kembali"}
          </button>

          <div className={drawerFooterGroupClasses}>
            {step === 1 && (
              <button
                className={buttonClasses({variant: "primary"})}
                type="button"
                onClick={goToAccess}
              >
                Lanjut ke akses
              </button>
            )}
            {step === 2 && (
              <>
                <button
                  className={buttonClasses()}
                  type="button"
                  onClick={() => void testConnection()}
                >
                  Uji koneksi
                </button>
                <button
                  className={buttonClasses({variant: "primary"})}
                  type="submit"
                  form="device-wizard-form"
                  disabled={saving}
                >
                  {saving
                    ? "Menyimpan…"
                    : form.prometheus_job === "icmp"
                      ? "Simpan & aktifkan ICMP"
                      : ["linux_server", "windows_server", "website"].includes(form.kind)
                        ? "Simpan layanan"
                        : "Simpan & temukan port"}
                </button>
              </>
            )}
            {step === 3 && (
              <button
                className={buttonClasses({variant: "primary"})}
                type="button"
                onClick={() => void finish()}
                disabled={saving}
              >
                {saving ? "Menyimpan…" : "Simpan aturan port"}
              </button>
            )}
          </div>
        </footer>
      </section>
    </>
  );
}

function SectionHead({
  id,
  title,
  description,
}: {
  id: string;
  title: string;
  description: string;
}) {
  return (
    <div>
      <h3 id={id} className="m-0 text-ink-900 text-[14px] font-[750]">
        {title}
      </h3>
      <p className="mt-[2px] mb-0 text-ink-500 text-[12px]">{description}</p>
    </div>
  );
}

function IdentityStep({
  form,
  locations,
  setField,
  changeAddress,
  changeKind,
}: {
  form: DeviceInput;
  locations: Location[];
  setField: <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => void;
  changeAddress: (value: string) => void;
  changeKind: (kind: DeviceKind) => void;
}) {
  return (
    <div className={wizardStackClasses}>
      <section className={wizardSectionClasses} aria-labelledby="identity-section-title">
        <SectionHead
          id="identity-section-title"
          title="Identitas & jaringan"
          description="Informasi utama perangkat dan alamat jaringan yang dipantau."
        />
        <div className={formGridClasses}>
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <label htmlFor="name" className={fieldLabelClasses}>
              Nama perangkat
            </label>
            <input
              id="name"
              className={inputClasses}
              required
              value={form.name}
              onChange={(event) => setField("name", event.target.value)}
            />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="kind" className={fieldLabelClasses}>
              Jenis
            </label>
            <select
              id="kind"
              className={inputClasses}
              value={form.kind}
              onChange={(event) => changeKind(event.target.value as DeviceKind)}
            >
              {Object.entries(kindLabels)
                .filter(([value]) => value !== "website")
                .map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
            </select>
          </div>
          <div className={fieldClasses}>
            <label htmlFor="network-role" className={fieldLabelClasses}>
              Peran jaringan
            </label>
            <select
              id="network-role"
              className={inputClasses}
              value={form.network_role}
              onChange={(event) =>
                setField("network_role", event.target.value as DeviceInput["network_role"])
              }
            >
              <option value="gateway">Gateway ISP</option>
              <option value="distribution">Distribusi pusat</option>
              <option value="access">Akses/cabang</option>
              <option value="endpoint">Perangkat akhir</option>
            </select>
          </div>
          <div className={fieldClasses}>
            <label htmlFor="address" className={fieldLabelClasses}>
              IP atau hostname
            </label>
            <input
              id="address"
              className={inputClasses}
              required
              value={form.address}
              onChange={(event) => changeAddress(event.target.value)}
            />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="asset-tag" className={fieldLabelClasses}>
              Label aset
            </label>
            <input
              id="asset-tag"
              className={inputClasses}
              value={form.asset_tag ?? ""}
              onChange={(event) => setField("asset_tag", event.target.value || null)}
              placeholder="SW-RS-01"
            />
          </div>
        </div>
      </section>

      <section className={wizardSectionClasses} aria-labelledby="physical-section-title">
        <SectionHead
          id="physical-section-title"
          title="Lokasi fisik & catatan"
          description="Memudahkan tim teknisi menemukan perangkat saat terjadi gangguan."
        />
        <div className={formGridClasses}>
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <label htmlFor="room" className={fieldLabelClasses}>
              Ruang
            </label>
            <select
              id="room"
              className={inputClasses}
              value={form.room_id ?? ""}
              onChange={(event) =>
                setField("room_id", event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">Belum dipetakan</option>
              {locations
                .filter((item) => item.kind === "room")
                .map((item) => (
                  <option value={item.id} key={item.id}>
                    {locationPath(item, locations)}
                  </option>
                ))}
            </select>
          </div>
          <div className={fieldClasses}>
            <label htmlFor="physical-group" className={fieldLabelClasses}>
              Rak atau patokan
            </label>
            <input
              id="physical-group"
              className={inputClasses}
              value={form.physical_group}
              onChange={(event) => setField("physical_group", event.target.value)}
              placeholder="Rack 01 / Koridor timur"
            />
          </div>
          <div className={fieldClasses}>
            <label htmlFor="physical-position" className={fieldLabelClasses}>
              Posisi fisik
            </label>
            <input
              id="physical-position"
              className={inputClasses}
              value={form.physical_position}
              onChange={(event) => setField("physical_position", event.target.value)}
              placeholder="U12 / plafon dekat pintu"
            />
          </div>
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <label htmlFor="location-label" className={fieldLabelClasses}>
              Keterangan posisi lama
            </label>
            <input
              id="location-label"
              className={inputClasses}
              value={form.location}
              onChange={(event) => setField("location", event.target.value)}
              placeholder="Opsional untuk kompatibilitas data lama"
            />
          </div>
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <label htmlFor="notes" className={fieldLabelClasses}>
              Catatan
            </label>
            <textarea
              id="notes"
              className={textareaClasses}
              value={form.notes}
              onChange={(event) => setField("notes", event.target.value)}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function AccessStep({
  form,
  credential,
  setField,
  setCredential,
  testResult,
}: {
  form: DeviceInput;
  credential: CredentialSecret;
  setField: <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => void;
  setCredential: React.Dispatch<React.SetStateAction<CredentialSecret>>;
  testResult: string;
}) {
  const network = ["router", "switch", "access_point"].includes(form.kind);
  const autoTarget = defaultMonitoringTarget(form.address, form.kind, form.prometheus_job);
  const activeTarget = form.prometheus_target.trim() || autoTarget;
  const hasCustomTarget = Boolean(autoTarget) && activeTarget !== autoTarget;
  const [showCustomTarget, setShowCustomTarget] = useState(hasCustomTarget);

  return (
    <div className={wizardStackClasses}>
      <section className={wizardSectionClasses} aria-labelledby="monitoring-section-title">
        <SectionHead
          id="monitoring-section-title"
          title="Pengaturan monitoring"
          description="Target diturunkan otomatis dari IP perangkat dan dapat disesuaikan bila perlu."
        />
        <div className={formGridClasses}>
          <div className={cn(fieldClasses, fieldFullClasses)}>
            <div className="flex flex-wrap items-center justify-between gap-2 px-[14px] py-[10px] bg-[#f8fafc] border border-line rounded-[6px]">
              <div className="min-w-0 grid gap-[2px]">
                <span className="text-ink-500 text-[12px]">
                  {hasCustomTarget ? "Target monitoring kustom" : "Target monitoring otomatis"}
                </span>
                <code className="text-ink-900 text-[13px] font-semibold break-all">
                  {activeTarget || "—"}
                </code>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {hasCustomTarget && (
                  <button
                    type="button"
                    className="py-0 px-0 text-blue-700 bg-transparent border-0 text-[12px] font-semibold cursor-pointer hover:underline hover:underline-offset-[3px]"
                    onClick={() => {
                      setField("prometheus_target", autoTarget);
                      setShowCustomTarget(false);
                    }}
                  >
                    Gunakan {autoTarget}
                  </button>
                )}
                <button
                  type="button"
                  className="py-0 px-0 text-ink-700 bg-transparent border-0 text-[12px] font-semibold cursor-pointer hover:text-blue-700 hover:underline hover:underline-offset-[3px]"
                  onClick={() => setShowCustomTarget((current) => !current)}
                >
                  {showCustomTarget ? "Tutup ubah target" : "Ubah target"}
                </button>
              </div>
            </div>
          </div>

          {showCustomTarget && (
            <div className={cn(fieldClasses, fieldFullClasses)}>
              <label htmlFor="target" className={fieldLabelClasses}>
                Target monitoring
              </label>
              <input
                id="target"
                className={inputClasses}
                required
                value={form.prometheus_target}
                onChange={(event) => setField("prometheus_target", event.target.value)}
              />
              <small className={fieldHintClasses}>
                {form.kind === "linux_server"
                  ? "Contoh: 10.0.0.1:9100 atau node-exporter:9100"
                  : form.kind === "windows_server"
                    ? "Contoh: 10.0.0.2:9182"
                    : "Biasanya sama dengan IP perangkat."}
              </small>
            </div>
          )}

          {network ? (
            <div className={cn(fieldClasses, fieldFullClasses)}>
              <label htmlFor="job" className={fieldLabelClasses}>
                Metode monitoring
              </label>
              <select
                id="job"
                className={inputClasses}
                value={form.prometheus_job}
                onChange={(event) => {
                  const job = event.target.value;
                  setField("prometheus_job", job);
                  if (job === "icmp") setField("credential_profile_id", null);
                }}
              >
                <option value="icmp">ICMP saja (tanpa SNMP)</option>
                <option value="snmp">SNMP dan discovery port</option>
              </select>
            </div>
          ) : (
            showCustomTarget && (
              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="job" className={fieldLabelClasses}>
                  Job
                </label>
                <input
                  id="job"
                  className={inputClasses}
                  required
                  value={form.prometheus_job}
                  onChange={(event) => setField("prometheus_job", event.target.value)}
                />
              </div>
            )
          )}
        </div>

        <div className="flex items-start gap-[10px] px-[14px] py-3 bg-[#f8fafc] border border-line rounded-[6px]">
          <input
            id="active"
            type="checkbox"
            className="size-[18px] mt-[2px] shrink-0 accent-blue-700"
            checked={form.is_active}
            onChange={(event) => setField("is_active", event.target.checked)}
          />
          <div className="grid gap-[2px]">
            <label
              htmlFor="active"
              className="text-ink-900 text-[13.5px] font-[650] cursor-pointer"
            >
              Aktifkan monitoring
            </label>
            <small className="text-ink-500 text-[12px] leading-[1.4]">
              Perangkat dimasukkan ke jadwal pemeriksaan dan pelaporan status otomatis.
            </small>
          </div>
        </div>

        {network && form.prometheus_job === "icmp" && (
          <Notice
            compact
            title="Monitoring tanpa SNMP"
            description="Monitora akan memeriksa online/offline dan latensi melalui ICMP. Port, klien Wi-Fi, dan metrik internal tidak tersedia."
          />
        )}
      </section>

      {form.kind === "cctv" && (
        <section className={wizardSectionClasses} aria-labelledby="cctv-section-title">
          <SectionHead
            id="cctv-section-title"
            title="Akses kamera CCTV"
            description="Digunakan untuk verifikasi stream RTSP dan status kamera."
          />
          <div className={wizardSubsectionClasses}>
            <div className={formGridClasses}>
              <div className={cn(fieldClasses, fieldFullClasses)}>
                <label htmlFor="stream" className={fieldLabelClasses}>
                  URL stream RTSP
                </label>
                <input
                  id="stream"
                  className={inputClasses}
                  required
                  value={form.stream_url}
                  onChange={(event) => setField("stream_url", event.target.value)}
                  placeholder="rtsp://alamat:554/path"
                />
              </div>
              <SecretField
                id="camera-user"
                label="Username kamera"
                value={credential.username}
                onChange={(value) => setCredential((current) => ({...current, username: value}))}
              />
              <SecretField
                id="camera-password"
                label="Password kamera"
                password
                value={credential.password}
                onChange={(value) => setCredential((current) => ({...current, password: value}))}
              />
            </div>
          </div>
        </section>
      )}

      {network && form.prometheus_job === "snmp" && (
        <section className={wizardSectionClasses} aria-labelledby="snmp-section-title">
          <SectionHead
            id="snmp-section-title"
            title="Kredensial SNMP"
            description="Isi hanya jika ingin memperbarui community atau kredensial akses yang tersimpan."
          />
          <div className={wizardSubsectionClasses}>
            <div className={formGridClasses}>
              <div className={fieldClasses}>
                <label htmlFor="snmp-kind" className={fieldLabelClasses}>
                  Versi SNMP
                </label>
                <select
                  id="snmp-kind"
                  className={inputClasses}
                  value={credential.kind}
                  onChange={(event) =>
                    setCredential((current) => ({
                      ...current,
                      kind: event.target.value as CredentialSecret["kind"],
                    }))
                  }
                >
                  <option value="snmp_v2c">SNMP v2c</option>
                  <option value="snmp_v3">SNMP v3</option>
                </select>
              </div>
              {credential.kind === "snmp_v2c" ? (
                <SecretField
                  id="community"
                  label="Community read-only"
                  password
                  value={credential.community}
                  onChange={(value) =>
                    setCredential((current) => ({...current, community: value}))
                  }
                />
              ) : (
                <>
                  <SecretField
                    id="snmp-user"
                    label="Username SNMPv3"
                    value={credential.username}
                    onChange={(value) =>
                      setCredential((current) => ({...current, username: value}))
                    }
                  />
                  <SecretField
                    id="snmp-pass"
                    label="Auth password"
                    password
                    value={credential.password}
                    onChange={(value) =>
                      setCredential((current) => ({...current, password: value}))
                    }
                  />
                  <SecretField
                    id="privacy-pass"
                    label="Privacy password"
                    password
                    value={credential.privacy_password}
                    onChange={(value) =>
                      setCredential((current) => ({...current, privacy_password: value}))
                    }
                  />
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {testResult && <Notice compact title="Hasil pemeriksaan" description={testResult} />}
    </div>
  );
}

function SecretField({
  id,
  label,
  value,
  onChange,
  password = false,
}: {
  id: string;
  label: string;
  value?: string;
  onChange: (value: string) => void;
  password?: boolean;
}) {
  return (
    <div className={fieldClasses}>
      <label htmlFor={id} className={fieldLabelClasses}>
        {label}
      </label>
      <input
        id={id}
        className={inputClasses}
        type={password ? "password" : "text"}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function PortConfirmation({
  discovery,
  portModes,
  setPortModes,
  gateway,
  ispName,
  wanIfIndex,
  setIspName,
  setWan,
  clearWan,
}: {
  discovery: DiscoveryResult | null;
  portModes: Record<number, PortExpectation>;
  setPortModes: React.Dispatch<React.SetStateAction<Record<number, PortExpectation>>>;
  gateway: boolean;
  ispName: string;
  wanIfIndex: number | null;
  setIspName: (value: string) => void;
  setWan: (port: NetworkPort) => void;
  clearWan: () => void;
}) {
  if (!discovery) {
    return (
      <EmptyState
        title="Menunggu discovery"
        description="Sistem sedang memeriksa kemampuan perangkat."
      />
    );
  }

  const activeCount = discovery.ports.filter((port) => port.oper_status === "up").length;
  const downCount = discovery.ports.length - activeCount;

  function markActiveAsRequired() {
    if (!discovery) return;
    setPortModes((current) => {
      const next = {...current};
      for (const port of discovery.ports) {
        if (port.oper_status === "up") next[port.id] = "required";
      }
      return next;
    });
  }

  return (
    <div className={wizardStackClasses}>
      <Notice
        compact
        tone={discovery.state === "unavailable" ? "warning" : "info"}
        title={discovery.state === "ready" ? "Discovery selesai" : "Discovery sebagian"}
        description={discovery.message}
      />

      {gateway && (
        <section className={wizardSubsectionClasses} aria-labelledby="gateway-isp-title">
          <SectionHead
            id="gateway-isp-title"
            title="Koneksi ISP (Gateway)"
            description="Menandai interface WAN utama agar status konektivitas internet terbaca akurat."
          />
          <div className={formGridClasses}>
            <div className={fieldClasses}>
              <label htmlFor="isp-name" className={fieldLabelClasses}>
                Nama ISP
              </label>
              <input
                id="isp-name"
                className={inputClasses}
                value={ispName}
                onChange={(event) => setIspName(event.target.value)}
                placeholder="Contoh: Telkom"
              />
            </div>
            <div className={fieldClasses}>
              <label htmlFor="wan-interface" className={fieldLabelClasses}>
                Interface penerima ISP
              </label>
              <select
                id="wan-interface"
                className={inputClasses}
                value={wanIfIndex ?? ""}
                onChange={(event) => {
                  if (!event.target.value) {
                    clearWan();
                    return;
                  }
                  const port = discovery.ports.find(
                    (item) => item.if_index === Number(event.target.value),
                  );
                  if (port) setWan(port);
                }}
              >
                <option value="">Pilih interface WAN</option>
                {discovery.ports
                  .filter((port) => port.if_index != null)
                  .map((port) => {
                    const distinct = distinctPortDescription(port);
                    return (
                      <option value={port.if_index ?? ""} key={port.id}>
                        {port.name}
                        {distinct ? ` — ${distinct}` : ""}
                      </option>
                    );
                  })}
              </select>
              <small className={fieldHintClasses}>
                Pilih port MikroTik yang menerima koneksi ISP, misalnya ether1 atau pppoe-out1.
              </small>
            </div>
          </div>
        </section>
      )}

      {discovery.ports.length === 0 ? (
        <EmptyState
          title="Tidak ada port untuk dikonfirmasi"
          description="Simpan perangkat dan audit kembali setelah mesin monitoring tersedia."
        />
      ) : (
        <section className="grid gap-[10px]" aria-labelledby="port-list-heading">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <div className="flex items-baseline gap-2 flex-wrap">
              <h3 id="port-list-heading" className="m-0 text-ink-900 text-[14px] font-[750]">
                Daftar port
              </h3>
              <span className="text-ink-500 text-[12px] tabular-nums">
                {discovery.ports.length} port · {activeCount} aktif · {downCount} kosong/down
              </span>
            </div>
            {activeCount > 0 && (
              <button
                type="button"
                className="py-[2px] px-0 text-blue-700 bg-transparent border-0 text-[12px] font-bold cursor-pointer hover:underline hover:underline-offset-[3px]"
                onClick={markActiveAsRequired}
              >
                Tandai aktif sebagai wajib
              </button>
            )}
          </div>

          <div className="border border-line rounded-[6px] bg-white overflow-hidden">
            <div
              className="grid grid-cols-[minmax(0,1fr)_124px_156px] max-[620px]:hidden gap-3 items-center px-[14px] py-[9px] text-ink-600 bg-[#f2f5f7] border-b border-line-strong text-[11px] font-[750] tracking-[0.04em] uppercase"
              aria-hidden="true"
            >
              <span>Interface</span>
              <span>Status link</span>
              <span>Fungsi port</span>
            </div>
            <div className="grid">
              {discovery.ports.map((port) => (
                <PortConfigRow
                  key={port.id}
                  port={port}
                  isWan={gateway && port.if_index != null && wanIfIndex === port.if_index}
                  mode={portModes[port.id] ?? "spare"}
                  onChange={(mode) =>
                    setPortModes((current) => ({...current, [port.id]: mode}))
                  }
                />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function PortConfigRow({
  port,
  isWan,
  mode,
  onChange,
}: {
  port: NetworkPort;
  isWan: boolean;
  mode: PortExpectation;
  onChange: (mode: PortExpectation) => void;
}) {
  const description = distinctPortDescription(port);
  const speed = formatLinkSpeed(port.speed_bps);
  const meta = [description, speed].filter(Boolean).join(" · ");

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_124px_156px] max-[620px]:grid-cols-[minmax(0,1fr)_auto] gap-3 max-[620px]:gap-x-[10px] max-[620px]:gap-y-2 items-center px-[14px] py-[10px] max-[620px]:px-3 max-[620px]:py-[11px] border-b border-line last:border-b-0 transition-colors duration-120 hover:bg-[#f8fafb]">
      <div className="min-w-0 flex flex-col gap-[2px]">
        <div className="flex items-center gap-[6px] min-w-0">
          <strong
            className="text-ink-900 text-[13.5px] font-[650] leading-[1.3] overflow-hidden text-ellipsis whitespace-nowrap"
            title={port.name}
          >
            {port.name}
          </strong>
          {isWan && (
            <span className="shrink-0 px-[6px] py-[1px] text-blue-700 bg-blue-50 border border-[#bddaf0] rounded-[3px] text-[10px] font-extrabold tracking-[0.04em] leading-[1.4]">
              WAN
            </span>
          )}
        </div>
        {meta && (
          <span
            className="text-ink-500 text-[12px] leading-[1.3] overflow-hidden text-ellipsis whitespace-nowrap tabular-nums"
            title={meta}
          >
            {meta}
          </span>
        )}
      </div>
      <div className="flex items-center justify-start min-w-0">
        <StatusBadge
          status={port.oper_status === "up" ? "online" : "unknown"}
          label={port.oper_status === "up" ? "Sedang aktif" : "Kosong/down"}
        />
      </div>
      <select
        className="w-full max-[620px]:col-span-full h-[34px] px-[10px] text-ink-900 bg-white border border-line-strong rounded-[5px] text-[13px] font-medium cursor-pointer hover:border-[#7e8f9b] focus-visible:outline-none focus-visible:border-blue-700 focus-visible:shadow-[0_0_0_3px_rgba(18,97,160,0.14)]"
        aria-label={`Fungsi ${port.name}`}
        value={mode}
        onChange={(event) => onChange(event.target.value as PortExpectation)}
      >
        <option value="required">Wajib terisi</option>
        <option value="spare">Cadangan</option>
        <option value="ignored">Diabaikan</option>
      </select>
    </div>
  );
}

function distinctPortDescription(port: NetworkPort): string {
  const normalizedName = port.name.trim().toLowerCase();
  for (const candidate of [port.alias, port.description]) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed.toLowerCase() !== normalizedName) {
      return trimmed;
    }
  }
  return "";
}

function formatLinkSpeed(speedBps: number | null): string {
  if (!speedBps || speedBps <= 0) return "";
  if (speedBps >= 1_000_000_000) {
    return `${Number((speedBps / 1_000_000_000).toFixed(1))} Gbps`;
  }
  if (speedBps >= 1_000_000) {
    return `${Math.round(speedBps / 1_000_000)} Mbps`;
  }
  if (speedBps >= 1_000) {
    return `${Math.round(speedBps / 1_000)} Kbps`;
  }
  return "";
}

function defaultMonitoringTarget(address: string, kind: DeviceKind, job?: string): string {
  const clean = address.trim();
  if (!clean) return "";
  const isLinuxExporter = kind === "linux_server" || job === "node";
  const isWindowsExporter = kind === "windows_server" || job === "windows";
  if (!isLinuxExporter && !isWindowsExporter) return clean;
  const hasPort = clean.startsWith("[") ? clean.includes("]:") : clean.includes(":");
  if (hasPort) return clean;
  return `${clean}:${isWindowsExporter ? 9182 : 9100}`;
}

function syncTargetOnAddressChange(
  prevAddress: string,
  nextAddress: string,
  currentTarget: string,
  kind: DeviceKind,
  job: string,
): string {
  const prevClean = prevAddress.trim();
  const nextClean = nextAddress.trim();
  const targetClean = currentTarget.trim();
  const prevDefault = defaultMonitoringTarget(prevClean, kind, job);
  if (!targetClean || targetClean === prevClean || targetClean === prevDefault) {
    return defaultMonitoringTarget(nextClean, kind, job);
  }
  if (prevClean && targetClean.startsWith(`${prevClean}:`)) {
    if (!nextClean) return "";
    const portSuffix = targetClean.slice(prevClean.length);
    return `${nextClean}${portSuffix}`;
  }
  return currentTarget;
}

function locationPath(location: Location, locations: Location[]): string {
  const names = [location.name];
  let parent = location.parent_id;
  while (parent) {
    const item = locations.find((entry) => entry.id === parent);
    if (!item) break;
    names.unshift(item.name);
    parent = item.parent_id;
  }
  return names.join(" / ");
}
