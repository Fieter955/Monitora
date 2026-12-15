"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import {MapElementsSvg} from "@/components/peta/map-elements-svg";
import {EmptyState, StatusBadge} from "@/components/status";
import {cn} from "@/lib/cn";
import {
  computeLocationHealth,
  computeSiteBackboneEdges,
  orderLocations,
  type HealthStatus,
  type LocationHealthSummary,
} from "@/lib/location-map";
import type {Device, Location, MapElement, MapElementPreset, TopologyEdge} from "@/lib/types";

const statusDotClasses: Record<HealthStatus, string> = {
  healthy: "bg-success",
  warning: "bg-[#c37816]",
  critical: "bg-danger",
  unknown: "bg-ink-500",
};

/**
 * Tampilan level Site: denah kompleks 2D berbasis vektor antar-gedung.
 * - Hover list lantai muncul otomatis hanya bila gedung memiliki > 1 lantai.
 * - Gedung dengan <= 1 lantai langsung masuk saat diklik tanpa daftar hover.
 * - Mode Jaringan LAN meredupkan peta dan menyorot garis kabel LAN merah titik-ke-titik.
 */
export function SitePlanView({
  site,
  elements,
  buildings,
  locations,
  devices,
  edges,
  statusById,
  isAdmin,
  showConnections = false,
  presetsById,
  onSelectLocation,
}: {
  site: Location;
  elements: MapElement[];
  buildings: Location[];
  locations: Location[];
  devices: Device[];
  edges: TopologyEdge[];
  statusById: Map<number, HealthStatus>;
  isAdmin: boolean;
  showConnections?: boolean;
  presetsById?: Map<number, MapElementPreset>;
  onSelectLocation: (id: number) => void;
}) {
  const [stageSize, setStageSize] = useState({width: 0, height: 0});
  const [hoveredBuildingId, setHoveredBuildingId] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const ordered = useMemo(() => orderLocations(locations), [locations]);

  const backboneEdges = useMemo(
    () => computeSiteBackboneEdges(site.id, locations, devices, edges, statusById),
    [site.id, locations, devices, edges, statusById],
  );

  const locationHealthById = useMemo(() => {
    const map = new Map<number, LocationHealthSummary>();
    for (const building of buildings) {
      map.set(building.id, computeLocationHealth(building.id, locations, devices, statusById));
    }
    for (const loc of locations) {
      if (loc.kind === "floor" && loc.subtype === "rooftop") {
        map.set(loc.id, computeLocationHealth(loc.id, locations, devices, statusById));
      }
    }
    return map;
  }, [buildings, locations, devices, statusById]);

  const buildingCenterById = useMemo(() => {
    const map = new Map<number, {x: number; y: number}>();
    for (const el of elements) {
      if (
        (el.kind === "building" || el.kind === "mess" || el.kind === "guard_post") &&
        el.location_id != null
      ) {
        map.set(el.location_id, {
          x: el.x + el.width / 2,
          y: el.y + el.height / 2,
        });
      }
    }
    for (const building of buildings) {
      if (!map.has(building.id) && building.map_x != null && building.map_y != null) {
        map.set(building.id, {x: building.map_x, y: building.map_y});
      }
    }
    return map;
  }, [elements, buildings]);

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
  }, [elements]);

  function openBuilding(building: Location) {
    const floors = ordered.filter(
      (item) => item.kind === "floor" && item.parent_id === building.id,
    );
    onSelectLocation(floors[0]?.id ?? building.id);
  }

  if (buildings.length === 0 && elements.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          title="Belum ada gedung di peta"
          description={
            isAdmin
              ? "Klik tombol pensil lalu seret komponen Gedung, Jalan, Parkir, atau Taman ke kanvas."
              : "Admin belum menyusun tata letak gedung pada peta kompleks."
          }
        />
      </div>
    );
  }

  const buildingElements = elements.filter(
    (el) =>
      (el.kind === "building" || el.kind === "mess" || el.kind === "guard_post") &&
      el.location_id != null,
  );

  return (
    <div className="p-3 max-[620px]:p-2 grid gap-3">
      <p className="m-0 text-[12px] text-ink-500">
        {buildings.length} gedung · {backboneEdges.length} kelompok jalur antar-gedung · arahkan kursor ke gedung/mess untuk info &amp; pilih lantai, klik untuk masuk
      </p>

      <div
        className={cn(
          "overflow-auto border border-line-strong rounded-[6px] transition-colors duration-200",
          showConnections ? "bg-[#e3e7eb]" : "bg-[#edf1f3]",
        )}
      >
        <div ref={stageRef} className="relative w-full aspect-[16/10] select-none">
          <div
            className={cn(
              "absolute inset-0 transition-all duration-200",
              showConnections && "opacity-35 grayscale-[45%]",
            )}
          >
            <MapElementsSvg
              elements={elements}
              locationHealthById={locationHealthById}
              presetsById={presetsById}
              onElementClick={(el) => {
                if (el.kind === "rooftop" && el.location_id != null) {
                  onSelectLocation(el.location_id);
                  return;
                }
                if (
                  (el.kind === "building" || el.kind === "mess" || el.kind === "guard_post") &&
                  el.location_id != null
                ) {
                  const target = buildings.find((item) => item.id === el.location_id);
                  if (target) openBuilding(target);
                }
              }}
            />
          </div>

          {showConnections && stageSize.width > 0 && stageSize.height > 0 && backboneEdges.length > 0 && (
            <svg
              width={stageSize.width}
              height={stageSize.height}
              viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-[1]"
            >
              {backboneEdges.map((edge) => {
                const posA = buildingCenterById.get(edge.buildingAId);
                const posB = buildingCenterById.get(edge.buildingBId);
                if (!posA || !posB) return null;
                const x1 = (posA.x / 100) * stageSize.width;
                const y1 = (posA.y / 100) * stageSize.height;
                const x2 = (posB.x / 100) * stageSize.width;
                const y2 = (posB.y / 100) * stageSize.height;
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                const mediaLabel = edge.hasFiber ? "Fiber/LAN" : "LAN";
                const label =
                  edge.maxUtilization != null
                    ? `${edge.links.length} jalur ${mediaLabel} · ${edge.maxUtilization}%`
                    : `${edge.links.length} jalur ${mediaLabel} antar-gedung`;
                const strokeColor = edge.hasFiber ? "#f59e0b" : "#dc2626";

                return (
                  <g key={edge.key}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={strokeColor}
                      strokeWidth={edge.hasFiber ? 5 : 3.5}
                      strokeDasharray={edge.activeCount === 0 ? "6 5" : undefined}
                      strokeLinecap="round"
                    />
                    <circle cx={x1} cy={y1} r={4} fill={strokeColor} />
                    <circle cx={x2} cy={y2} r={4} fill={strokeColor} />
                    <text
                      x={mx}
                      y={my - 8}
                      className={cn(
                        "text-[11px] font-extrabold [text-anchor:middle] [paint-order:stroke] stroke-white stroke-[5px]",
                        edge.hasFiber ? "fill-[#92400e]" : "fill-[#991b1b]",
                      )}
                    >
                      {label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}

          {buildingElements.map((el) => {
            const building = buildings.find((item) => item.id === el.location_id);
            if (!building) return null;
            const health =
              locationHealthById.get(building.id) ??
              computeLocationHealth(building.id, locations, devices, statusById);
            const floors = ordered.filter(
              (item) => item.kind === "floor" && item.parent_id === building.id,
            );
            const isMultiFloor = floors.length > 1;
            const isHovered = hoveredBuildingId === building.id;
            const showBelow = el.y < 24;
            const alignClass =
              el.x < 12
                ? "left-0"
                : el.x + el.width > 88
                  ? "right-0"
                  : "left-1/2 -translate-x-1/2";

            return (
              <div
                key={el.id}
                onMouseEnter={() => setHoveredBuildingId(building.id)}
                onMouseLeave={() => {
                  setHoveredBuildingId((curr) => (curr === building.id ? null : curr));
                }}
                onClick={() => openBuilding(building)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openBuilding(building);
                  }
                }}
                aria-label={`${building.name}, ${floors.length} lantai, ${health.total} perangkat${health.problemCount > 0 ? `, ${health.problemCount} gangguan` : ""}`}
                style={{
                  left: `${el.x}%`,
                  top: `${el.y}%`,
                  width: `${el.width}%`,
                  height: `${el.height}%`,
                }}
                className={cn(
                  "absolute cursor-pointer",
                  isHovered ? "z-[25]" : "z-[3]",
                )}
              >
                {health.problemCount > 0 && !isHovered && (
                  <span
                    className="absolute -top-1.5 -right-1.5 bg-danger text-white text-[10.5px] font-bold min-w-5 h-5 px-1.5 rounded-full grid place-items-center shadow-sm pointer-events-none tabular-nums"
                    aria-hidden="true"
                  >
                    {health.problemCount}
                  </span>
                )}

                {isHovered && (
                  <div
                    className={cn(
                      "absolute w-[215px] z-[30]",
                      showBelow ? "top-full pt-1.5" : "bottom-full pb-1.5",
                      alignClass,
                    )}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="bg-white/[0.98] border border-line-strong rounded-[8px] shadow-[0_12px_28px_rgba(8,36,61,0.22)] p-2.5 grid gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openBuilding(building)}
                          className="text-left bg-transparent border-0 p-0 cursor-pointer hover:text-blue-700 min-w-0 flex-1"
                        >
                          <strong className="block text-[13.5px] font-extrabold leading-[1.2] truncate">
                            {building.name}
                          </strong>
                          <small className="block text-[11px] text-ink-500 mt-[2px]">
                            {floors.length > 0 ? `${floors.length} lantai · ` : ""}
                            {health.total} perangkat
                            {health.problemCount > 0 ? ` · ${health.problemCount} gangguan` : ""}
                          </small>
                        </button>
                        <StatusBadge
                          status={health.status === "healthy" ? "online" : health.status}
                          label=""
                        />
                      </div>

                      {isMultiFloor && (
                        <div
                          className="pt-1.5 border-t border-line grid gap-1"
                          role="menu"
                          aria-label={`Daftar lantai ${building.name}`}
                        >
                          <span className="px-1 text-[10px] font-bold uppercase tracking-wider text-ink-500">
                            Pilih Lantai
                          </span>
                          {floors.map((floor) => {
                            const floorHealth = computeLocationHealth(
                              floor.id,
                              locations,
                              devices,
                              statusById,
                            );
                            return (
                              <button
                                key={floor.id}
                                type="button"
                                role="menuitem"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectLocation(floor.id);
                                }}
                                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 bg-[#f6f8fa] hover:bg-blue-50 border border-line rounded-[5px] text-[11.5px] font-bold text-ink-900 cursor-pointer text-left"
                              >
                                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                  <span
                                    className={cn(
                                      "size-[7px] rounded-full shrink-0",
                                      statusDotClasses[floorHealth.status],
                                    )}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{floor.name}</span>
                                </span>
                                <span className="text-[10.5px] text-ink-500 font-medium shrink-0">
                                  {floorHealth.total} unit
                                  {floorHealth.problemCount > 0 && (
                                    <span className="text-danger font-bold ml-1">
                                      ({floorHealth.problemCount})
                                    </span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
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
