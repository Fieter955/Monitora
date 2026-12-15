"use client";

import {segmentedItemClasses, segmentedTrackClasses} from "@/components/ui";
import {cn} from "@/lib/cn";
import {
  computeLocationHealth,
  findAncestorByKind,
  orderLocations,
  type HealthStatus,
} from "@/lib/location-map";
import type {Device, Location} from "@/lib/types";

const statusDotClasses: Record<HealthStatus, string> = {
  healthy: "bg-success",
  warning: "bg-[#c37816]",
  critical: "bg-danger",
  unknown: "bg-ink-500",
};

/**
 * Bilah navigasi ringkas satu baris untuk berpindah antara Site Plan, Gedung, dan Lantai.
 */
export function LocationSwitcher({
  locations,
  devices,
  statusById,
  selectedLocation,
  className,
  onSelectLocation,
}: {
  locations: Location[];
  devices: Device[];
  statusById: Map<number, HealthStatus>;
  selectedLocation: number | null;
  className?: string;
  onSelectLocation: (id: number) => void;
}) {
  const ordered = orderLocations(locations);
  const sites = ordered.filter((item) => item.kind === "site");
  const rootSite = findAncestorByKind(selectedLocation, "site", locations) ?? sites[0];
  const buildings = ordered.filter((item) => item.kind === "building");
  const activeBuilding = findAncestorByKind(selectedLocation, "building", locations);
  const floors = activeBuilding
    ? ordered.filter((item) => item.kind === "floor" && item.parent_id === activeBuilding.id)
    : [];
  const activeFloor = findAncestorByKind(selectedLocation, "floor", locations);

  if (locations.length === 0) return null;

  function openBuilding(building: Location) {
    const buildingFloors = ordered.filter(
      (item) => item.kind === "floor" && item.parent_id === building.id,
    );
    onSelectLocation(buildingFloors[0]?.id ?? building.id);
  }

  return (
    <div
      className={cn("flex flex-wrap items-center gap-2 min-w-0", className)}
      aria-label="Navigasi cepat gedung dan lantai"
    >
      {rootSite && (
        <button
          key={rootSite.id}
          type="button"
          onClick={() => onSelectLocation(rootSite.id)}
          title={(() => {
            const health = computeLocationHealth(rootSite.id, locations, devices, statusById);
            return health.problemCount > 0 ? `${health.problemCount} gangguan terdeteksi` : undefined;
          })()}
          className={cn(
            "inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-[13px] font-medium cursor-pointer transition-colors duration-150 shrink-0",
            selectedLocation === rootSite.id
              ? "bg-navy-950 text-white border-navy-950"
              : "bg-surface text-ink-700 border-line-strong hover:bg-surface-subtle hover:text-ink-900",
          )}
        >
          <span
            className={cn(
              "size-2 rounded-full shrink-0",
              statusDotClasses[computeLocationHealth(rootSite.id, locations, devices, statusById).status],
            )}
            aria-hidden="true"
          />
          <span>Peta Kompleks</span>
        </button>
      )}

      {buildings.length > 0 && (
        <select
          aria-label="Pilih gedung"
          value={activeBuilding?.id ?? ""}
          onChange={(event) => {
            const buildingId = Number(event.target.value);
            const target = buildings.find((item) => item.id === buildingId);
            if (target) openBuilding(target);
          }}
          className="h-9 max-w-[340px] max-[620px]:max-w-full truncate px-3 rounded-lg border border-line-strong bg-surface text-ink-900 text-[13px] font-medium cursor-pointer transition-colors duration-150 hover:border-[#9aa7b5]"
        >
          {!activeBuilding && <option value="">Pilih gedung…</option>}
          {buildings.map((building) => {
            const health = computeLocationHealth(building.id, locations, devices, statusById);
            const subtypeTag =
              building.subtype === "mess"
                ? " · Mess"
                : building.subtype === "guard_post"
                  ? " · Pos Satpam"
                  : "";
            return (
              <option key={building.id} value={building.id}>
                {building.name}
                {subtypeTag}
                {health.problemCount > 0 ? ` (${health.problemCount} gangguan)` : ""}
              </option>
            );
          })}
        </select>
      )}

      {activeBuilding && floors.length > 0 && (
        <div
          className={cn(segmentedTrackClasses, "h-9 p-1 min-w-0")}
          role="group"
          aria-label={`Lantai di ${activeBuilding.name}`}
        >
          {floors.map((floor) => {
            const health = computeLocationHealth(floor.id, locations, devices, statusById);
            const isActive = activeFloor?.id === floor.id;
            return (
              <button
                key={floor.id}
                type="button"
                onClick={() => onSelectLocation(floor.id)}
                title={
                  health.problemCount > 0 ? `${health.problemCount} gangguan di ${floor.name}` : undefined
                }
                className={segmentedItemClasses(isActive, "inline-flex items-center gap-1.5")}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full shrink-0",
                    statusDotClasses[health.status],
                  )}
                  aria-hidden="true"
                />
                <span>{floor.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
