"use client";

import Link from "next/link";
import {notFound} from "next/navigation";
import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {AppShell, PageHeader} from "@/components/app-shell";
import {DeviceHealthDrawer} from "@/components/device-health-drawer";
import {Icon} from "@/components/icons";
import {EmptyState} from "@/components/status";
import {
  DrawerScrim,
  Notice,
  buttonClasses,
  drawerBodyClasses,
  drawerClasses,
  drawerHeaderClasses,
  drawerSubtitleClasses,
  drawerTitleClasses,
  fieldClasses,
  fieldFullClasses,
  fieldLabelClasses,
  formActionsClasses,
  formErrorClasses,
  formGridClasses,
  iconButtonClasses,
  inputClasses,
  panelClasses,
  panelHeaderClasses,
  panelSubtitleClasses,
  panelTitleClasses,
} from "@/components/ui";
import {api, formatPercent} from "@/lib/api";
import {cn} from "@/lib/cn";
import {
  classifyTopologyEdgeScope,
  getDeviceHierarchy,
  layoutNodesByLocation,
  type HealthStatus,
} from "@/lib/location-map";
import type {Device, Location, NetworkPort, Topology, TopologyNode, User} from "@/lib/types";

type Point = {x: number; y: number};
type LayoutMode = "role" | "location";

const statusDotClasses: Record<HealthStatus, string> = {
  healthy: "bg-success",
  warning: "bg-[#c37816]",
  critical: "bg-danger",
  unknown: "bg-ink-500",
};

// Fitur halaman /topologi dinonaktifkan sementara di frontend (lihat GEMINI.md).
const TOPOLOGY_PAGE_ENABLED = false;

export default function TopologyPage() {
  if (!TOPOLOGY_PAGE_ENABLED) {
    notFound();
  }
  return <TopologyPageContent />;
}

function TopologyPageContent() {
  const [topology, setTopology] = useState<Topology | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("role");
  const [positions, setPositions] = useState<Record<number, Point>>({});
  const [zoom, setZoom] = useState(1);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousZoomRef = useRef(1);

  const load = useCallback(async () => {
    const query = new URLSearchParams(window.location.search);
    const requested = Number(query.get("device"));
    const requestedScope = query.get("scope") === "neighbors" ? "neighbors" : "path";
    const [topologyData, deviceData, locationData, me] = await Promise.all([
      api<Topology>(
        requested ? `/topology?focus_device_id=${requested}&scope=${requestedScope}` : "/topology",
      ),
      api<Device[]>("/devices"),
      api<Location[]>("/locations"),
      api<User>("/auth/me"),
    ]);
    setTopology(topologyData);
    setDevices(deviceData);
    setLocations(locationData);
    setUser(me);
    setPositions((current) =>
      Object.keys(current).length ? current : layoutNodes(topologyData.nodes),
    );
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  const deviceById = useMemo(
    () => new Map(devices.map((device) => [device.id, device])),
    [devices],
  );

  const groupedLayout = useMemo(
    () => layoutNodesByLocation(topology?.nodes ?? [], locations),
    [topology, locations],
  );

  const stageWidth = layoutMode === "location" ? groupedLayout.width : 1000;
  const stageHeight = layoutMode === "location" ? groupedLayout.height : 620;

  const fitToScreen = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const fitted = Math.min((rect.width - 24) / stageWidth, (rect.height - 24) / stageHeight);
    setZoom(Math.max(0.55, Math.min(1.6, fitted)));
    viewport.scrollTo({left: 0, top: 0, behavior: "smooth"});
  }, [stageWidth, stageHeight]);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    setZoom(previousZoomRef.current);
  }, []);

  function enterFullscreen() {
    previousZoomRef.current = zoom;
    setIsFullscreen(true);
  }

  useEffect(() => {
    if (!isFullscreen) return;
    document.body.classList.add("overflow-hidden");
    const fitTimer = window.setTimeout(fitToScreen, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") exitFullscreen();
    };
    const onResize = () => fitToScreen();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(fitTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      document.body.classList.remove("overflow-hidden");
    };
  }, [exitFullscreen, fitToScreen, isFullscreen]);

  function switchLayoutMode(nextMode: LayoutMode) {
    setLayoutMode(nextMode);
    if (nextMode === "location") {
      setPositions(groupedLayout.positions);
    } else {
      setPositions(layoutNodes(topology?.nodes ?? []));
    }
    setZoom(1);
  }

  async function sync() {
    setSyncing(true);
    setMessage("");
    try {
      await api<Topology>("/network/sync", {method: "POST"});
      await load();
      setMessage("Discovery port dan jalur koneksi selesai diperbarui.");
    } catch {
      setMessage("LibreNMS belum siap atau sebagian perangkat tidak dapat dijangkau.");
    } finally {
      setSyncing(false);
    }
  }

  function moveNode(id: number, x: number, y: number) {
    setPositions((current) => ({
      ...current,
      [id]: {
        x: Math.max(20, Math.min(stageWidth - 150, x)),
        y: Math.max(20, Math.min(stageHeight - 95, y)),
      },
    }));
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Pandangan logis"
        title="Jalur Koneksi"
        description="Lihat perangkat terhubung ke mana, melalui port apa, atau kelompokkan berdasarkan gedung dan lantai."
        actions={
          <>
            <button
              className={buttonClasses()}
              onClick={() => {
                setPositions(
                  layoutMode === "location"
                    ? groupedLayout.positions
                    : layoutNodes(topology?.nodes ?? []),
                );
                setZoom(1);
              }}
            >
              <Icon name="refresh" />
              Rapikan
            </button>
            {user?.role === "admin" && (
              <button
                className={buttonClasses({variant: "primary"})}
                disabled={syncing}
                onClick={() => void sync()}
              >
                <Icon name="topology" />
                {syncing ? "Menyinkronkan…" : "Temukan koneksi"}
              </button>
            )}
          </>
        }
      />
      {message && (
        <Notice
          tone={message.includes("belum") ? "warning" : "info"}
          role="status"
          title="Status sinkronisasi"
          description={message}
        />
      )}
      {topology?.focus_device_id && (
        <Notice
          tone={topology.path_complete === false ? "warning" : "info"}
          role="status"
          title={topology.path_complete ? "Jalur dari gateway" : "Jalur belum lengkap"}
          description={
            topology.path_complete
              ? "Hanya jalur menuju perangkat terpilih yang ditampilkan."
              : "Gateway atau koneksi belum tercatat lengkap; tetangga yang diketahui ditampilkan tanpa menebak penyebab."
          }
          action={
            <Link className={buttonClasses({size: "sm"})} href="/topologi">
              Tampilkan semua
            </Link>
          }
        />
      )}
      <div className="grid grid-cols-[minmax(600px,1fr)_310px] max-[1050px]:grid-cols-1 gap-4 items-start">
        <section
          className={cn(
            panelClasses,
            isFullscreen
              ? "topology-panel-fullscreen fixed inset-3 z-[100] h-[calc(100dvh-24px)] min-h-0 grid grid-rows-[auto_minmax(0,1fr)_auto] rounded-[10px] shadow-[0_24px_80px_rgba(3,19,31,0.34)] max-[620px]:inset-0 max-[620px]:h-dvh max-[620px]:m-0 max-[620px]:rounded-none"
              : "min-h-[680px] max-[620px]:-mx-3 max-[620px]:rounded-none",
          )}
          aria-label="Topologi aktif"
        >
          <div
            className={cn(
              panelHeaderClasses,
              isFullscreen && "max-[620px]:items-start max-[620px]:flex-col",
            )}
          >
            <div>
              <h2 className={panelTitleClasses}>Topologi aktif</h2>
              <p className={panelSubtitleClasses}>
                {topology?.nodes.length ?? 0} perangkat · {topology?.edges.length ?? 0} koneksi
              </p>
            </div>
            <div
              className={cn(
                "flex items-center justify-end gap-2 flex-wrap",
                isFullscreen && "max-[620px]:w-full max-[620px]:justify-start",
              )}
            >
              <div
                className="inline-flex border border-line rounded-[5px] overflow-hidden bg-white"
                role="group"
                aria-label="Mode tata letak topologi"
              >
                <button
                  type="button"
                  onClick={() => switchLayoutMode("role")}
                  aria-pressed={layoutMode === "role"}
                  className={cn(
                    "px-[9px] py-[5px] border-0 text-[12px] font-bold cursor-pointer",
                    layoutMode === "role"
                      ? "bg-blue-700 text-white"
                      : "bg-white text-ink-700 hover:bg-blue-50",
                  )}
                >
                  Peran Jaringan
                </button>
                <button
                  type="button"
                  onClick={() => switchLayoutMode("location")}
                  aria-pressed={layoutMode === "location"}
                  className={cn(
                    "px-[9px] py-[5px] border-0 border-l border-line text-[12px] font-bold cursor-pointer",
                    layoutMode === "location"
                      ? "bg-blue-700 text-white"
                      : "bg-white text-ink-700 hover:bg-blue-50",
                  )}
                >
                  Gedung &amp; Lantai
                </button>
              </div>
              <div
                className="flex items-center border border-line rounded-[5px] overflow-hidden"
                aria-label="Kontrol zoom"
              >
                <button
                  className="w-8 h-[30px] border-0 bg-white cursor-pointer text-[18px] hover:bg-blue-50"
                  onClick={() => setZoom((value) => Math.max(0.55, value - 0.15))}
                  aria-label="Perkecil"
                  title="Perkecil"
                >
                  −
                </button>
                <span className="min-w-12 text-center text-[10px]" aria-live="polite">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  className="w-8 h-[30px] border-0 bg-white cursor-pointer text-[18px] hover:bg-blue-50"
                  onClick={() => setZoom((value) => Math.min(1.6, value + 0.15))}
                  aria-label="Perbesar"
                  title="Perbesar"
                >
                  +
                </button>
              </div>
              <button
                className={buttonClasses({size: "sm"})}
                onClick={fitToScreen}
                title="Sesuaikan seluruh topologi ke area tampilan"
              >
                <Icon name="fit" />
                Pas ke layar
              </button>
              {isFullscreen ? (
                <button
                  className={buttonClasses({variant: "primary", size: "sm"})}
                  onClick={exitFullscreen}
                  aria-pressed="true"
                  title="Keluar dari layar penuh (Esc)"
                >
                  <Icon name="minimize" />
                  Keluar layar penuh
                </button>
              ) : (
                <button
                  className={buttonClasses({size: "sm"})}
                  onClick={enterFullscreen}
                  aria-pressed="false"
                  title="Buka topologi memenuhi layar"
                >
                  <Icon name="maximize" />
                  Layar penuh
                </button>
              )}
            </div>
          </div>
          {!topology || topology.nodes.length === 0 ? (
            <EmptyState
              title="Topologi belum tersedia"
              description="Daftarkan managed switch/router/AP lalu jalankan Temukan koneksi."
            />
          ) : (
            <div
              className={cn(
                "overflow-auto bg-[#f7f9fa] [background-image:radial-gradient(#cbd6dd_1px,transparent_1px)] [background-size:20px_20px]",
                isFullscreen ? "h-auto min-h-0" : "h-[580px] max-[620px]:h-[520px]",
              )}
              ref={viewportRef}
            >
              <div
                className="relative origin-top-left"
                style={{width: stageWidth, height: stageHeight, transform: `scale(${zoom})`}}
              >
                {layoutMode === "location" &&
                  groupedLayout.buildings.map((building) => (
                    <div
                      key={building.id}
                      style={{
                        left: building.x,
                        top: building.y,
                        width: building.width,
                        height: building.height,
                      }}
                      className="absolute pointer-events-none bg-white/75 border-2 border-line-strong rounded-[10px]"
                    >
                      <div className="flex items-center justify-between gap-2 px-4 py-[10px] border-b border-line">
                        <span className="flex items-center gap-2 text-[13px] font-extrabold text-navy-950">
                          <span
                            className={cn(
                              "size-[9px] rounded-full",
                              statusDotClasses[building.status],
                            )}
                            aria-hidden="true"
                          />
                          {building.name}
                        </span>
                      </div>
                      {building.floors.map((floor) => (
                        <div
                          key={floor.id}
                          style={{
                            left: floor.x - building.x,
                            top: floor.y - building.y,
                            width: floor.width,
                            height: floor.height,
                          }}
                          className="absolute bg-blue-50/45 border border-dashed border-[#a6c4d8] rounded-[8px]"
                        >
                          <div className="flex items-center justify-between px-3 py-[6px] text-[11px] font-bold text-ink-700">
                            <span className="flex items-center gap-[6px]">
                              <span
                                className={cn(
                                  "size-[7px] rounded-full",
                                  statusDotClasses[floor.status],
                                )}
                                aria-hidden="true"
                              />
                              {floor.name}
                            </span>
                            <span className="text-[10px] font-normal text-ink-500">
                              {floor.deviceCount} perangkat
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}

                <svg
                  viewBox={`0 0 ${stageWidth} ${stageHeight}`}
                  aria-hidden="true"
                  className="absolute inset-0 size-full overflow-visible pointer-events-none"
                >
                  <defs>
                    <marker
                      id="arrow"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" />
                    </marker>
                  </defs>
                  {topology.edges.map((edge) => {
                    const source = positions[edge.source_device_id];
                    const target = edge.target_device_id ? positions[edge.target_device_id] : null;
                    if (!source || !target) return null;
                    const scope = classifyTopologyEdgeScope(edge, deviceById, locations);
                    const strokeClass =
                      scope === "inter_building"
                        ? "stroke-navy-900 stroke-[3.1]"
                        : scope === "inter_floor"
                          ? "stroke-blue-600 stroke-[2.5]"
                          : "stroke-[#6b8799] stroke-[2.2]";
                    return (
                      <g key={edge.id}>
                        <line
                          className={cn(
                            strokeClass,
                            (!edge.active || edge.origin === "manual") && "[stroke-dasharray:5_5]",
                            !edge.active && "opacity-45",
                          )}
                          x1={source.x + 65}
                          y1={source.y + 37}
                          x2={target.x + 65}
                          y2={target.y + 37}
                          markerEnd="url(#arrow)"
                        />
                        <text
                          className="fill-ink-600 text-[10px] [text-anchor:middle] [paint-order:stroke] stroke-[#f7f9fa] stroke-[4px]"
                          x={(source.x + target.x) / 2 + 65}
                          y={(source.y + target.y) / 2 + 27}
                        >
                          {edge.source_port}
                          {edge.target_port ? ` → ${edge.target_port}` : ""}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                {topology.nodes.map((node) => {
                  const position = positions[node.id] ?? {x: 30, y: 30};
                  const hier = getDeviceHierarchy(node.room_id, locations);
                  const subtitle = hier.room?.name || node.location || node.address;
                  return (
                    <button
                      key={node.id}
                      draggable
                      className={cn(
                        "absolute w-[130px] h-[74px] grid grid-cols-[40px_1fr_9px] items-center gap-[7px] p-[9px] text-ink-900 bg-white border-2 rounded-[8px] shadow-card text-left cursor-grab active:cursor-grabbing",
                        node.status === "critical"
                          ? "border-danger"
                          : node.status === "warning"
                            ? "border-[#c37816]"
                            : node.status === "healthy"
                              ? "border-success"
                              : "border-line-strong",
                        topology.focus_device_id === node.id &&
                          "outline-solid outline-[4px] outline-[rgba(24,116,188,0.26)] outline-offset-[3px]",
                      )}
                      style={{left: position.x, top: position.y}}
                      onDragEnd={(event) => {
                        const rect = event.currentTarget.parentElement!.getBoundingClientRect();
                        moveNode(
                          node.id,
                          (event.clientX - rect.left) / zoom - 65,
                          (event.clientY - rect.top) / zoom - 37,
                        );
                      }}
                      onKeyDown={(event) => {
                        const step = event.shiftKey ? 25 : 8;
                        if (
                          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
                        ) {
                          event.preventDefault();
                        }
                        if (event.key === "ArrowLeft")
                          moveNode(node.id, position.x - step, position.y);
                        if (event.key === "ArrowRight")
                          moveNode(node.id, position.x + step, position.y);
                        if (event.key === "ArrowUp")
                          moveNode(node.id, position.x, position.y - step);
                        if (event.key === "ArrowDown")
                          moveNode(node.id, position.x, position.y + step);
                      }}
                      onClick={() => setSelectedDevice(deviceById.get(node.id) ?? null)}
                    >
                      <span
                        className="size-[38px] grid place-items-center text-white bg-navy-800 rounded-[6px] text-[9px] font-black"
                        aria-hidden="true"
                      >
                        {nodeAbbreviation(node)}
                      </span>
                      <span className="min-w-0">
                        <strong className="block overflow-hidden text-ellipsis whitespace-nowrap font-bold text-[11px]">
                          {node.name}
                        </strong>
                        <small className="block overflow-hidden text-ellipsis whitespace-nowrap text-ink-500 text-[9px]">
                          {subtitle}
                        </small>
                      </span>
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          node.status === "healthy"
                            ? "bg-success"
                            : node.status === "warning"
                              ? "bg-[#c37816]"
                              : node.status === "critical"
                                ? "bg-danger"
                                : "bg-ink-500",
                        )}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div
            className={cn(
              "flex flex-wrap items-center gap-4 px-4 py-[10px] text-ink-600 border-t border-line text-[11px] [&>span]:flex [&>span]:items-center [&>span]:gap-[6px]",
              isFullscreen ? "bg-white" : "bg-[#fafbfc]",
            )}
          >
            <span>
              <i className="w-[22px] h-[2px] bg-[#6b8799]" />
              Intra-lantai (LLDP)
            </span>
            <span>
              <i className="w-[22px] h-[2.5px] bg-blue-600" />
              Antar-lantai
            </span>
            <span>
              <i className="w-[22px] h-[3px] bg-navy-900" />
              Backbone antar-gedung
            </span>
            <span>
              <i className="w-[22px] h-[2px] border-t-2 border-dashed border-[#6b8799] bg-transparent" />
              Manual / nonaktif
            </span>
            <span>Seret node atau gunakan tombol panah</span>
          </div>
        </section>
        <aside className={cn(panelClasses, "min-h-[680px] max-[1050px]:min-h-0")}>
          <div className={panelHeaderClasses}>
            <div>
              <h2 className={panelTitleClasses}>Koneksi</h2>
              <p className={panelSubtitleClasses}>Port dan pemakaian terkini</p>
            </div>
            {user?.role === "admin" && (
              <button
                className={buttonClasses({size: "sm"})}
                onClick={() => setManualOpen(true)}
              >
                <Icon name="plus" />
                Manual
              </button>
            )}
          </div>
          {!topology?.edges.length ? (
            <EmptyState
              title="Belum ada koneksi"
              description="Aktifkan LLDP/CDP atau tambahkan jalur manual."
            />
          ) : (
            <div className="grid">
              {topology.edges.map((edge) => (
                <button
                  key={edge.id}
                  className="relative grid gap-[2px] py-[14px] pr-[50px] pl-[14px] text-inherit bg-white border-0 border-b border-line text-left cursor-pointer hover:bg-blue-50"
                  onClick={() => setSelectedDevice(deviceById.get(edge.source_device_id) ?? null)}
                >
                  <span className="w-max px-[5px] py-[2px] text-blue-700 bg-blue-50 text-[8px] font-black rounded-[3px]">
                    {edge.origin.toUpperCase()}
                  </span>
                  <strong className="text-[11px] font-bold">
                    {deviceById.get(edge.source_device_id)?.name ?? "Perangkat"} →{" "}
                    {edge.target_device_id
                      ? deviceById.get(edge.target_device_id)?.name
                      : edge.target_name || "Perangkat luar"}
                  </strong>
                  <small className="text-ink-500 text-[10px]">
                    {edge.source_port || "Port tidak diketahui"}
                    {edge.target_port ? ` ke ${edge.target_port}` : ""}
                  </small>
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-extrabold">
                    {formatPercent(edge.utilization_percent)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
      <DeviceHealthDrawer device={selectedDevice} onClose={() => setSelectedDevice(null)} />
      {manualOpen && (
        <ManualLinkDrawer
          devices={devices}
          onClose={() => setManualOpen(false)}
          onSaved={async () => {
            setManualOpen(false);
            setMessage("Koneksi manual berhasil ditambahkan.");
            await load();
          }}
        />
      )}
    </AppShell>
  );
}

function ManualLinkDrawer({
  devices,
  onClose,
  onSaved,
}: {
  devices: Device[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [local, setLocal] = useState("");
  const [remote, setRemote] = useState("");
  const [ports, setPorts] = useState<Record<number, NetworkPort[]>>({});
  const [localPort, setLocalPort] = useState("");
  const [remotePort, setRemotePort] = useState("");
  const [error, setError] = useState("");

  async function selectDevice(value: string, side: "local" | "remote") {
    if (side === "local") setLocal(value);
    else setRemote(value);
    const id = Number(value);
    if (id && !ports[id]) {
      const result = await api<{ports: NetworkPort[]}>(`/devices/${id}/discovery`);
      setPorts((current) => ({...current, [id]: result.ports}));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api<Topology>("/topology/links/manual", {
        method: "POST",
        body: JSON.stringify({
          local_device_id: Number(local),
          local_port_id: localPort ? Number(localPort) : null,
          remote_device_id: Number(remote),
          remote_port_id: remotePort ? Number(remotePort) : null,
        }),
      });
      await onSaved();
    } catch {
      setError("Koneksi manual tidak dapat disimpan. Pastikan dua perangkat berbeda.");
    }
  }

  return (
    <>
      <DrawerScrim label="Tutup" onClick={onClose} />
      <section
        className={drawerClasses()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-link-title"
      >
        <header className={drawerHeaderClasses()}>
          <div>
            <h2 id="manual-link-title" className={drawerTitleClasses()}>
              Tambah koneksi manual
            </h2>
            <p className={drawerSubtitleClasses()}>
              Gunakan untuk perangkat yang tidak mendukung LLDP/CDP.
            </p>
          </div>
          <button className={iconButtonClasses()} onClick={onClose} aria-label="Tutup">
            <Icon name="close" />
          </button>
        </header>
        <div className={drawerBodyClasses()}>
          <form onSubmit={submit}>
            {error && <div className={formErrorClasses}>{error}</div>}
            <div className={formGridClasses}>
              <DeviceSelect
                label="Perangkat asal"
                value={local}
                devices={devices}
                onChange={(value) => void selectDevice(value, "local")}
              />
              <PortSelect
                label="Port asal"
                value={localPort}
                ports={ports[Number(local)] ?? []}
                onChange={setLocalPort}
              />
              <DeviceSelect
                label="Perangkat tujuan"
                value={remote}
                devices={devices}
                onChange={(value) => void selectDevice(value, "remote")}
              />
              <PortSelect
                label="Port tujuan"
                value={remotePort}
                ports={ports[Number(remote)] ?? []}
                onChange={setRemotePort}
              />
            </div>
            <div className={formActionsClasses}>
              <button type="button" className={buttonClasses()} onClick={onClose}>
                Batal
              </button>
              <button
                className={buttonClasses({variant: "primary"})}
                type="submit"
                disabled={!local || !remote}
              >
                Simpan koneksi
              </button>
            </div>
          </form>
        </div>
      </section>
    </>
  );
}

function DeviceSelect({
  label,
  value,
  devices,
  onChange,
}: {
  label: string;
  value: string;
  devices: Device[];
  onChange: (value: string) => void;
}) {
  return (
    <div className={cn(fieldClasses, fieldFullClasses)}>
      <label className={fieldLabelClasses}>{label}</label>
      <select
        className={inputClasses}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Pilih perangkat</option>
        {devices.map((device) => (
          <option value={device.id} key={device.id}>
            {device.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function PortSelect({
  label,
  value,
  ports,
  onChange,
}: {
  label: string;
  value: string;
  ports: NetworkPort[];
  onChange: (value: string) => void;
}) {
  return (
    <div className={cn(fieldClasses, fieldFullClasses)}>
      <label className={fieldLabelClasses}>{label}</label>
      <select
        className={inputClasses}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Tanpa port khusus</option>
        {ports.map((port) => (
          <option value={port.id} key={port.id}>
            {port.name} · {port.oper_status}
          </option>
        ))}
      </select>
    </div>
  );
}

function layoutNodes(nodes: TopologyNode[]) {
  const groups = [
    nodes.filter((n) => n.network_role === "gateway"),
    nodes.filter((n) => n.network_role === "distribution"),
    nodes.filter((n) => n.network_role === "access"),
    nodes.filter((n) => n.network_role === "endpoint"),
  ].filter((group) => group.length);
  const positions: Record<number, Point> = {};
  groups.forEach((group, row) =>
    group.forEach((node, index) => {
      positions[node.id] = {
        x: 70 + index * (780 / Math.max(1, group.length - 1)),
        y: 45 + row * (500 / Math.max(1, groups.length - 1)),
      };
    }),
  );
  return positions;
}

function nodeAbbreviation(node: TopologyNode) {
  return node.kind === "access_point"
    ? "AP"
    : node.kind === "switch"
      ? "SW"
      : node.kind === "router"
        ? "RT"
        : node.kind === "cctv"
          ? "CAM"
          : node.kind === "hub"
            ? "HB"
            : node.kind === "linux_server"
              ? "SRV"
              : "PC";
}
