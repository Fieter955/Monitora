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
 * Bilah navigasi 2 layer:
 * - Layer 1 (Peta Kompleks): menampilkan label Peta Kompleks aktif.
 * - Layer 2 (Dalam Gedung): breadcrumb "← Peta Kompleks › Nama Gedung" + tab lantai.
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
  const activeBuilding = findAncestorByKind(selectedLocation, "building", locations);
  const floors = activeBuilding
    ? ordered.filter((item) => item.kind === "floor" && item.parent_id === activeBuilding.id)
    : [];
  const activeFloor = findAncestorByKind(selectedLocation, "floor", locations);

  if (locations.length === 0) return null;

  const siteHealth = rootSite
    ? computeLocationHealth(rootSite.id, locations, devices, statusById)
    : null;
  const buildingHealth = activeBuilding
    ? computeLocationHealth(activeBuilding.id, locations, devices, statusById)
    : null;
  const subtypeTag =
    activeBuilding?.subtype === "mess"
      ? "Mess"
      : activeBuilding?.subtype === "guard_post"
        ? "Pos Satpam"
        : null;

  return (
    <div
      className={cn("flex flex-wrap items-center gap-2 min-w-0", className)}
      aria-label="Navigasi layer peta"
    >
      {activeBuilding ? (
        <>
          {rootSite && (
            <button
              type="button"
              onClick={() => onSelectLocation(rootSite.id)}
              title={
                siteHealth && siteHealth.problemCount > 0
                  ? `${siteHealth.problemCount} gangguan terdeteksi di kompleks`
                  : "Kembali ke Peta Kompleks"
              }
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink-700 text-[13px] font-medium cursor-pointer transition-colors duration-150 shrink-0 hover:bg-surface-subtle hover:text-ink-900"
            >
              <span aria-hidden="true">←</span>
              <span>Peta Kompleks</span>
            </button>
          )}

          <span className="text-ink-400 text-[13px] select-none" aria-hidden="true">
            ›
          </span>

          <div
            className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-line bg-surface-subtle text-ink-900 text-[13px] font-semibold min-w-0"
            title={
              buildingHealth && buildingHealth.problemCount > 0
                ? `${buildingHealth.problemCount} gangguan di ${activeBuilding.name}`
                : undefined
            }
          >
            {buildingHealth && (
              <span
                className={cn("size-2 rounded-full shrink-0", statusDotClasses[buildingHealth.status])}
                aria-hidden="true"
              />
            )}
            <span className="truncate max-w-[240px] max-[620px]:max-w-[160px]">
              {activeBuilding.name}
            </span>
            {subtypeTag && (
              <span className="text-[11px] font-medium text-ink-500 shrink-0">
                · {subtypeTag}
              </span>
            )}
          </div>

          {floors.length > 0 && (
            <div
              className={cn(segmentedTrackClasses, "min-h-9 h-auto p-1 min-w-0 max-w-full flex-nowrap overflow-x-auto")}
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
        </>
      ) : (
        rootSite && (
          <div
            className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-navy-950 bg-navy-950 text-white text-[13px] font-medium shrink-0"
            title={
              siteHealth && siteHealth.problemCount > 0
                ? `${siteHealth.problemCount} gangguan terdeteksi`
                : undefined
            }
          >
            {siteHealth && (
              <span
                className={cn("size-2 rounded-full shrink-0", statusDotClasses[siteHealth.status])}
                aria-hidden="true"
              />
            )}
            <span>Peta Kompleks</span>
          </div>
        )
      )}
    </div>
  );
}
