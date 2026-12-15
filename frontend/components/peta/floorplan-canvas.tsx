"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import {MapElementsSvg} from "@/components/peta/map-elements-svg";
import {buttonClasses} from "@/components/ui";
import {cn} from "@/lib/cn";
import {
  findContainingRackElement,
  findContainingRoomElement,
  healthLabel,
  markerLabel,
  type CrossLocationLink,
  type FloorMarker,
  type HealthStatus,
  type IntraFloorEdge,
  type LocationHealthSummary,
} from "@/lib/location-map";
import type {Device, Location, MapElement, MapElementPreset} from "@/lib/types";

export const DEVICE_KIND_SHORT_TITLE: Record<Device["kind"], string> = {
  hypervisor: "Server Fisik",
  linux_server: "VM Linux",
  windows_server: "VM Windows",
  router: "Router",
  switch: "Switch",
  access_point: "Access Point",
  hub: "Hub",
  cctv: "CCTV",
  website: "Website",
  other: "PC / Client",
};

/**
 * Kanvas denah lantai 2D berbasis vektor SVG dengan rasio terkunci (16:10),
 * mode Lihat Peta vs Jaringan LAN (peta redup + kabel merah titik-ke-titik),
 * label jenis & nama perangkat di setiap ikon, serta drag-and-drop lintas ruangan.
 */
export function FloorplanCanvas({
  elements,
  locations,
  floorLocation,
  presetsById,
  devices,
  markers,
  intraEdges,
  crossLinksByMarker,
  locationHealthById,
  selectedDeviceId,
  highlightedDeviceIds,
  placingCount,
  addingDevice = false,
  isAdmin,
  showConnections,
  compact = false,
  zoom: controlledZoom,
  hideToolbar = false,
  fullscreen = false,
  onZoomChange,
  onToggleConnections,
  onPlace,
  onAddDeviceAt,
  onMoveDevice,
  onRequestMoveDeviceRoom,
  onSelectDevice,
  onSelectMarker,
  onJumpToCrossLink,
}: {
  elements: MapElement[];
  locations: Location[];
  floorLocation?: Location;
  presetsById?: Map<number, MapElementPreset>;
  devices: Device[];
  markers: FloorMarker[];
  intraEdges: IntraFloorEdge[];
  crossLinksByMarker: Map<string, CrossLocationLink[]>;
  locationHealthById?: Map<number, LocationHealthSummary>;
  selectedDeviceId: number | null;
  highlightedDeviceIds?: Set<number>;
  placingCount: number;
  addingDevice?: boolean;
  isAdmin: boolean;
  showConnections: boolean;
  compact?: boolean;
  zoom?: number;
  hideToolbar?: boolean;
  fullscreen?: boolean;
  onZoomChange?: (nextZoom: number) => void;
  onToggleConnections?: () => void;
  onPlace?: (x: number, y: number) => void;
  onAddDeviceAt?: (x: number, y: number, roomLocationId: number | null) => void;
  onMoveDevice?: (deviceId: number, x: number, y: number, targetRackLabel?: string) => void;
  onRequestMoveDeviceRoom?: (
    device: Device,
    targetRoom: Location,
    x: number,
    y: number,
    suggestedRackLabel: string,
  ) => void;
  onSelectDevice: (device: Device) => void;
  onSelectMarker: (markerKey: string) => void;
  onJumpToCrossLink: (link: CrossLocationLink) => void;
}) {
  const [internalZoom, setInternalZoom] = useState(1);
  const [stageSize, setStageSize] = useState({width: 0, height: 0});
  const [draggingDeviceId, setDraggingDeviceId] = useState<number | null>(null);
  const [dragOverRoomLocationId, setDragOverRoomLocationId] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const zoom = controlledZoom ?? internalZoom;

  function updateZoom(nextZoom: number) {
    const clamped = Math.max(0.8, Math.min(2.2, Number(nextZoom.toFixed(2))));
    if (onZoomChange) onZoomChange(clamped);
    else setInternalZoom(clamped);
  }

  const crossCount = useMemo(() => {
    let total = 0;
    for (const list of crossLinksByMarker.values()) total += list.length;
    return total;
  }, [crossLinksByMarker]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setStageSize({width: rect.width, height: rect.height});
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    const frame = window.requestAnimationFrame(update);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [elements, zoom, compact, fullscreen]);

  const edgeGeometry = useMemo(() => {
    const pairBuckets = new Map<string, IntraFloorEdge[]>();
    for (const edge of intraEdges) {
      const pairKey = [edge.sourceMarkerKey, edge.targetMarkerKey].sort().join("|");
      pairBuckets.set(pairKey, [...(pairBuckets.get(pairKey) ?? []), edge]);
    }
    return intraEdges.map((edge) => {
      const pairKey = [edge.sourceMarkerKey, edge.targetMarkerKey].sort().join("|");
      const group = pairBuckets.get(pairKey) ?? [edge];
      const index = group.indexOf(edge);
      return {edge, index, count: group.length};
    });
  }, [intraEdges]);

  function canvasPosition(
    event: React.MouseEvent<HTMLDivElement> | React.DragEvent<HTMLDivElement>,
  ) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100)),
    };
  }

  return (
    <div
      className={
        fullscreen
          ? "h-full flex flex-col gap-2 p-3 max-[620px]:p-2"
          : cn("grid gap-2", compact ? "p-2" : "p-3 max-[620px]:p-2")
      }
    >
      {!hideToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            {onToggleConnections && (
              <button
                type="button"
                aria-pressed={showConnections}
                onClick={onToggleConnections}
                className={cn(
                  "inline-flex items-center gap-[6px] h-[30px] px-2.5 rounded-[5px] border text-[12px] font-bold cursor-pointer transition-colors",
                  showConnections
                    ? "bg-red-50 text-red-700 border-red-500"
                    : "bg-white text-ink-600 border-line hover:bg-[#f4f7fa]",
                )}
              >
                <span
                  className={cn(
                    "size-[7px] rounded-full",
                    showConnections ? "bg-red-600" : "bg-ink-500",
                  )}
                  aria-hidden="true"
                />
                Jaringan
              </button>
            )}
            {showConnections && (
              <span className="inline-flex items-center gap-2.5 text-[11px] font-semibold text-ink-600">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3.5 h-[2px] bg-[#dc2626] rounded" />
                  LAN
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3.5 h-[3.5px] bg-[#f59e0b] rounded" />
                  Fiber Optik
                </span>
              </span>
            )}
            <span className="text-ink-500 text-[11px]">
              {intraEdges.length} kabel intra-lantai · {crossCount} koneksi lintas lantai/gedung
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div
              className="flex items-center border border-line rounded-[5px] overflow-hidden bg-white"
              aria-label="Kontrol zoom denah"
            >
              <button
                type="button"
                className="w-7 h-[28px] border-0 bg-white cursor-pointer text-[16px] hover:bg-blue-50"
                onClick={() => updateZoom(zoom - 0.2)}
                aria-label="Perkecil denah"
                title="Perkecil denah"
              >
                −
              </button>
              <span className="min-w-11 text-center text-[11px] font-semibold" aria-live="polite">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="w-7 h-[28px] border-0 bg-white cursor-pointer text-[16px] hover:bg-blue-50"
                onClick={() => updateZoom(zoom + 0.2)}
                aria-label="Perbesar denah"
                title="Perbesar denah"
              >
                +
              </button>
            </div>
            {zoom !== 1 && (
              <button
                type="button"
                className={buttonClasses({size: "sm"})}
                onClick={() => updateZoom(1)}
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={cn(
          "overflow-auto border border-line-strong rounded-[6px] transition-colors duration-200",
          showConnections ? "bg-[#e3e7eb]" : "bg-[#edf1f3]",
          fullscreen
            ? "flex-1 min-h-0"
            : compact
              ? "max-h-[440px]"
              : "min-h-[440px] max-h-[calc(100dvh-250px)]",
        )}
      >
        <div
          ref={stageRef}
          className={cn(
            "relative aspect-[16/10] select-none",
            (placingCount > 0 || addingDevice) &&
              "cursor-crosshair shadow-[inset_0_0_0_3px_rgba(24,116,188,0.28)]",
          )}
          style={{width: `${zoom * 100}%`}}
          onClick={(event) => {
            if (placingCount > 0 && onPlace) {
              const position = canvasPosition(event);
              onPlace(position.x, position.y);
              return;
            }
            if (addingDevice && onAddDeviceAt) {
              const position = canvasPosition(event);
              const roomEl = findContainingRoomElement(position.x, position.y, elements);
              onAddDeviceAt(position.x, position.y, roomEl?.location_id ?? floorLocation?.id ?? null);
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();
            if (!isAdmin || draggingDeviceId == null) return;
            const pos = canvasPosition(event);
            const roomEl = findContainingRoomElement(pos.x, pos.y, elements);
            const draggingDevice = devices.find((item) => item.id === draggingDeviceId);
            if (
              roomEl?.location_id != null &&
              draggingDevice &&
              roomEl.location_id !== draggingDevice.room_id
            ) {
              setDragOverRoomLocationId(roomEl.location_id);
            } else {
              setDragOverRoomLocationId(null);
            }
          }}
          onDragLeave={() => setDragOverRoomLocationId(null)}
          onDrop={(event) => {
            event.preventDefault();
            const id = Number(event.dataTransfer.getData("text/device-id")) || draggingDeviceId;
            setDraggingDeviceId(null);
            setDragOverRoomLocationId(null);
            if (!id || !isAdmin) return;
            const position = canvasPosition(event);
            const device = devices.find((item) => item.id === id);
            const roomEl = findContainingRoomElement(position.x, position.y, elements);
            const rackEl = findContainingRackElement(position.x, position.y, elements);
            const targetLoc =
              roomEl?.location_id != null
                ? locations.find((item) => item.id === roomEl.location_id)
                : floorLocation;
            if (
              device &&
              targetLoc &&
              targetLoc.id !== device.room_id &&
              onRequestMoveDeviceRoom
            ) {
              onRequestMoveDeviceRoom(
                device,
                targetLoc,
                position.x,
                position.y,
                rackEl?.label ?? "",
              );
              return;
            }
            if (onMoveDevice) {
              onMoveDevice(id, position.x, position.y, rackEl?.label);
            }
          }}
        >
          {/* Mode Jaringan LAN meredupkan peta ruangan agar fokus pada garis kabel merah */}
          <div
            className={cn(
              "absolute inset-0 pointer-events-none transition-all duration-200",
              showConnections && "opacity-35 grayscale-[45%]",
            )}
          >
            <MapElementsSvg
              elements={elements}
              highlightedRoomLocationId={dragOverRoomLocationId}
              locationHealthById={locationHealthById}
              presetsById={presetsById}
            />
          </div>

          {showConnections && stageSize.width > 0 && stageSize.height > 0 && (
            <svg
              width={stageSize.width}
              height={stageSize.height}
              viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-[1] overflow-visible"
            >
              {edgeGeometry.map(({edge, index, count}) => {
                const x1 = (edge.x1 / 100) * stageSize.width;
                const y1 = (edge.y1 / 100) * stageSize.height;
                const x2 = (edge.x2 / 100) * stageSize.width;
                const y2 = (edge.y2 / 100) * stageSize.height;
                const dx = x2 - x1;
                const dy = y2 - y1;
                const dist = Math.hypot(dx, dy) || 1;
                // Geser sedikit hanya bila terdapat lebih dari 1 kabel paralel antar titik yang sama
                const offset = count > 1 ? (index - (count - 1) / 2) * 10 : 0;
                const nx = -(dy / dist) * offset;
                const ny = (dx / dist) * offset;
                const lx = (x1 + x2) / 2 + nx;
                const ly = (y1 + y2) / 2 + ny;

                const isHighlighted =
                  selectedDeviceId != null &&
                  (edge.sourceDeviceId === selectedDeviceId ||
                    edge.targetDeviceId === selectedDeviceId);
                const portLabel = [edge.sourcePort, edge.targetPort].filter(Boolean).join(" ↔ ");
                const isFiber = edge.media === "fiber";
                const strokeColor = isFiber ? "#f59e0b" : "#dc2626";

                return (
                  <g key={edge.id}>
                    <line
                      x1={x1 + nx}
                      y1={y1 + ny}
                      x2={x2 + nx}
                      y2={y2 + ny}
                      stroke={strokeColor}
                      strokeWidth={isFiber ? (isHighlighted ? 5.2 : 3.8) : isHighlighted ? 3.8 : 2.4}
                      strokeDasharray={!edge.active ? "6 4" : undefined}
                      strokeOpacity={isHighlighted ? 1 : 0.88}
                      strokeLinecap="round"
                    />
                    <circle cx={x1 + nx} cy={y1 + ny} r={3} fill={strokeColor} />
                    <circle cx={x2 + nx} cy={y2 + ny} r={3} fill={strokeColor} />
                    {portLabel && (
                      <text
                        x={lx}
                        y={ly - 6}
                        className={cn(
                          "text-[10px] font-extrabold [text-anchor:middle] [paint-order:stroke] stroke-white stroke-[4px]",
                          isFiber ? "fill-[#92400e]" : "fill-[#991b1b]",
                        )}
                      >
                        {portLabel}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          )}

          {markers.map((marker) => {
            const selected = marker.devices.some((device) => device.id === selectedDeviceId);
            const highlighted =
              highlightedDeviceIds != null &&
              marker.devices.some((device) => highlightedDeviceIds.has(device.id));
            const crossLinks = crossLinksByMarker.get(marker.key) ?? [];
            const visibleCrossLinks = crossLinks.slice(0, compact ? 1 : 2);
            const extraCrossCount = crossLinks.length - visibleCrossLinks.length;
            const primaryDevice = marker.devices[0];
            const kindTitle =
              marker.devices.length > 1
                ? `${marker.devices.length} Perangkat`
                : (DEVICE_KIND_SHORT_TITLE[primaryDevice.kind] ?? primaryDevice.kind);
            const hasIspUplink = marker.devices.some((device) => device.uplink_type === "isp");

            return (
              <div
                key={marker.key}
                className={cn("absolute z-[2] hover:z-[8]", (selected || highlighted) && "z-[6]")}
                style={{left: `${marker.x}%`, top: `${marker.y}%`}}
              >
                <button
                  type="button"
                  draggable={isAdmin && marker.devices.length === 1 && !addingDevice}
                  className={cn(
                    "-translate-x-1/2 -translate-y-1/2 grid justify-items-center gap-0.5 text-ink-900 bg-surface/95 border-2 rounded-lg shadow-[0_2px_8px_rgba(15,23,42,0.1)] cursor-pointer transition-[border-color,box-shadow] duration-150",
                    compact
                      ? "min-w-[82px] max-w-[122px] px-2 py-1"
                      : "min-w-[100px] max-w-[152px] max-[620px]:min-w-[76px] max-[620px]:max-w-[108px] px-2.5 py-1.5 max-[620px]:p-1",
                    marker.status === "healthy"
                      ? "border-success"
                      : marker.status === "warning"
                        ? "border-[#c37816]"
                        : marker.status === "critical"
                          ? "border-danger shadow-[0_0_0_3px_rgba(192,40,29,0.14)]"
                          : "border-ink-500",
                    (selected || highlighted) && "ring-2 ring-blue-600 ring-offset-2",
                  )}
                  onDragStart={(event) => {
                    setDraggingDeviceId(primaryDevice.id);
                    event.dataTransfer.setData("text/device-id", String(primaryDevice.id));
                  }}
                  onDragEnd={() => {
                    setDraggingDeviceId(null);
                    setDragOverRoomLocationId(null);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (addingDevice) return;
                    if (marker.devices.length === 1) onSelectDevice(primaryDevice);
                    else onSelectMarker(marker.key);
                  }}
                  aria-label={`${kindTitle}: ${markerLabel(marker)}, ${healthLabel(marker.status)}`}
                >
                  <span className="text-[9px] font-bold uppercase tracking-[0.04em] text-ink-500 leading-none">
                    {kindTitle}
                  </span>
                  <DeviceGlyph kind={primaryDevice.kind} />
                  <span
                    className={cn(
                      "overflow-hidden font-semibold text-ellipsis whitespace-nowrap leading-tight",
                      compact
                        ? "max-w-[106px] text-[10px]"
                        : "max-w-[132px] max-[620px]:max-w-[94px] text-[11px]",
                    )}
                  >
                    {markerLabel(marker)}
                  </span>
                  {marker.devices.length > 1 && (
                    <b className="absolute -right-[7px] -top-2 grid place-items-center min-w-[22px] h-[22px] px-[5px] text-white bg-navy-800 border-2 border-white rounded-[12px] text-[10px] font-bold">
                      {marker.devices.length}
                    </b>
                  )}
                  {hasIspUplink && showConnections && (
                    <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 px-1.5 py-[1px] rounded-full bg-red-600 text-white text-[9px] font-extrabold tracking-wide whitespace-nowrap shadow-xs">
                      ISP ↑
                    </span>
                  )}
                </button>

                {showConnections && visibleCrossLinks.length > 0 && (
                  <div className="absolute left-0 top-[42px] -translate-x-1/2 flex flex-col items-center gap-[3px] w-max max-w-[190px]">
                    {visibleCrossLinks.map((link) => {
                      const arrow =
                        link.direction === "up"
                          ? "↑"
                          : link.direction === "down"
                            ? "↓"
                            : link.direction === "building"
                              ? "→"
                              : "↗";
                      return (
                        <button
                          key={link.edgeId}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onJumpToCrossLink(link);
                          }}
                          title={`Buka ${link.remoteDevice.name} (${link.sourcePort || "port"} → ${link.targetPort || "port"})`}
                          className="inline-flex items-center gap-1 px-[7px] py-[2px] rounded-full border bg-red-50 text-red-800 border-red-300 text-[10px] font-bold shadow-sm cursor-pointer whitespace-nowrap hover:bg-red-100"
                        >
                          <span aria-hidden="true">{arrow}</span>
                          <span className="max-w-[140px] truncate">{link.targetLabel}</span>
                        </button>
                      );
                    })}
                    {extraCrossCount > 0 && (
                      <span className="px-[6px] py-[1px] rounded-full bg-white/95 border border-red-200 text-[9px] font-bold text-red-700">
                        +{extraCrossCount} kabel lain
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Ikon kode singkat jenis perangkat pada marker denah dan daftar penempatan. */
export function DeviceGlyph({kind}: {kind: Device["kind"]}) {
  return (
    <span
      className="grid place-items-center min-w-[31px] h-[24px] px-[5px] text-white bg-navy-800 rounded-[4px] text-[8px] font-black tracking-[0.03em]"
      aria-hidden="true"
    >
      {kind === "hypervisor"
        ? "HOST"
        : kind === "cctv"
          ? "CAM"
          : kind === "access_point"
            ? "AP"
            : kind === "switch"
              ? "SW"
              : kind === "router"
                ? "RT"
                : kind === "hub"
                  ? "HB"
                  : kind === "linux_server"
                    ? "SRV"
                    : kind === "windows_server"
                      ? "WIN"
                      : "DEV"}
    </span>
  );
}
