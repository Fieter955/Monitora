"use client";

import {getShapeBoxes, getShapeSvgPath, type HealthStatus, type LocationHealthSummary} from "@/lib/location-map";
import type {MapElement} from "@/lib/types";

const LOGICAL_W = 1600;
const LOGICAL_H = 1000;
const SCALE_X = LOGICAL_W / 100;
const SCALE_Y = LOGICAL_H / 100;

const roomCategoryStyles: Record<string, {fill: string; stroke: string; badge: string}> = {
  server: {fill: "#eef6fd", stroke: "#5b9bd5", badge: "#1261a0"},
  noc: {fill: "#edf8f2", stroke: "#59a882", badge: "#18794e"},
  office: {fill: "#ffffff", stroke: "#9fb0bd", badge: "#3b4a58"},
  utility: {fill: "#fff9ec", stroke: "#d49b42", badge: "#8a4b08"},
  public: {fill: "#f4f6f8", stroke: "#aebac4", badge: "#526371"},
  default: {fill: "#f9fbfc", stroke: "#9fb0bd", badge: "#3b4a58"},
};

const customCategoryStyles: Record<string, {fill: string; stroke: string; text: string}> = {
  blue: {fill: "#eff6ff", stroke: "#3b82f6", text: "#1e3a8a"},
  emerald: {fill: "#ecfdf5", stroke: "#10b981", text: "#064e3b"},
  amber: {fill: "#fffbeb", stroke: "#f59e0b", text: "#78350f"},
  rose: {fill: "#fff1f2", stroke: "#f43f5e", text: "#881337"},
  violet: {fill: "#f5f3ff", stroke: "#8b5cf6", text: "#4c1d95"},
  slate: {fill: "#f1f5f9", stroke: "#64748b", text: "#1e293b"},
  default: {fill: "#f8fafc", stroke: "#64748b", text: "#1e293b"},
};

const statusStrokeColors: Record<HealthStatus, string> = {
  healthy: "#18794e",
  warning: "#c37816",
  critical: "#b42318",
  unknown: "#8fa0ad",
};

function labelAnchorPoint(element: MapElement): {x: number; y: number} {
  const boxes = getShapeBoxes(element);
  const largest = [...boxes].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return {
    x: largest.x * SCALE_X,
    y: largest.y * SCALE_Y,
  };
}

/**
 * Layer SVG vektor untuk merender seluruh bentuk bangunan, ruangan, koridor,
 * tangga, pintu, toilet, rak, jalan, parkir, dan gerbang secara presisi.
 */
export function MapElementsSvg({
  elements,
  interactive = false,
  selectedElementId = null,
  selectedElementIds,
  highlightedRoomLocationId = null,
  locationHealthById,
  showGrid = false,
  gridSize = 2,
  onElementPointerDown,
  onElementClick,
  onElementDoubleClick,
}: {
  elements: MapElement[];
  interactive?: boolean;
  selectedElementId?: string | null;
  selectedElementIds?: string[];
  highlightedRoomLocationId?: number | null;
  locationHealthById?: Map<number, LocationHealthSummary>;
  showGrid?: boolean;
  gridSize?: number;
  onElementPointerDown?: (event: React.PointerEvent<SVGGElement>, element: MapElement) => void;
  onElementClick?: (element: MapElement, event: React.MouseEvent<SVGGElement>) => void;
  onElementDoubleClick?: (element: MapElement) => void;
}) {
  // Urutkan render agar area besar/latar berada di bawah elemen detail (sekat, dinding, tangga, pintu, rak, label)
  const orderWeight: Record<MapElement["kind"], number> = {
    green_zone: 0,
    road: 1,
    parking: 2,
    corridor: 3,
    building: 4,
    room: 5,
    custom: 6,
    toilet: 7,
    stairs: 8,
    gate: 9,
    wall: 10,
    partition: 11,
    rack: 12,
    door: 13,
    label: 14,
  };
  const selectedSet = new Set(selectedElementIds ?? (selectedElementId ? [selectedElementId] : []));
  const sorted = [...elements].sort(
    (a, b) => (orderWeight[a.kind] ?? 99) - (orderWeight[b.kind] ?? 99),
  );

  const gridStepX = Math.max(1, gridSize) * SCALE_X;
  const gridStepY = Math.max(1, gridSize) * SCALE_Y;

  return (
    <svg
      viewBox={`0 0 ${LOGICAL_W} ${LOGICAL_H}`}
      preserveAspectRatio="none"
      className="block w-full h-full select-none"
      aria-hidden={!interactive}
    >
      <defs>
        <pattern
          id="map-grid-pattern"
          width={gridStepX}
          height={gridStepY}
          patternUnits="userSpaceOnUse"
        >
          <path
            d={`M ${gridStepX} 0 L 0 0 0 ${gridStepY}`}
            fill="none"
            stroke="#dce4eb"
            strokeWidth="1"
          />
        </pattern>
        <pattern
          id="corridor-dots"
          width="18"
          height="18"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="4" cy="4" r="1.1" fill="#c3cfd8" />
        </pattern>
      </defs>

      <rect x={0} y={0} width={LOGICAL_W} height={LOGICAL_H} fill="#f4f7f9" />
      {showGrid && <rect x={0} y={0} width={LOGICAL_W} height={LOGICAL_H} fill="url(#map-grid-pattern)" />}

      {sorted.map((el) => {
        const x = el.x * SCALE_X;
        const y = el.y * SCALE_Y;
        const w = el.width * SCALE_X;
        const h = el.height * SCALE_Y;
        const cx = x + w / 2;
        const cy = y + h / 2;
        const isSelected = selectedSet.has(el.id);
        const isDropHighlighted =
          highlightedRoomLocationId != null &&
          el.kind === "room" &&
          el.location_id === highlightedRoomLocationId;
        const health =
          el.location_id != null ? locationHealthById?.get(el.location_id) : undefined;

        const cursorClass = interactive
          ? "cursor-move"
          : el.kind === "building" || el.kind === "room"
            ? "cursor-pointer"
            : "cursor-default";

        const commonProps = {
          className: cursorClass,
          onPointerDown: onElementPointerDown
            ? (event: React.PointerEvent<SVGGElement>) => onElementPointerDown(event, el)
            : undefined,
          onClick: onElementClick
            ? (event: React.MouseEvent<SVGGElement>) => {
                event.stopPropagation();
                onElementClick(el, event);
              }
            : undefined,
          onDoubleClick: onElementDoubleClick
            ? (event: React.MouseEvent<SVGGElement>) => {
                event.stopPropagation();
                onElementDoubleClick(el);
              }
            : undefined,
        };

        if (el.kind === "room") {
          const style = roomCategoryStyles[el.category] ?? roomCategoryStyles.default;
          const path = getShapeSvgPath(el, SCALE_X, SCALE_Y);
          const anchor = labelAnchorPoint(el);
          const clipId = `clip-${el.id}`;
          return (
            <g key={el.id} {...commonProps}>
              <defs>
                <clipPath id={clipId}>
                  <path d={path} />
                </clipPath>
              </defs>
              <path
                d={path}
                fill={isDropHighlighted ? "#e1f0fc" : style.fill}
                stroke={
                  isSelected
                    ? "#1261a0"
                    : isDropHighlighted
                      ? "#1874bc"
                      : health && health.problemCount > 0
                        ? statusStrokeColors[health.status]
                        : style.stroke
                }
                strokeWidth={isSelected || isDropHighlighted ? 3.5 : 2.2}
                strokeDasharray={isDropHighlighted ? "8 4" : undefined}
              />
              <g clipPath={`url(#${clipId})`}>
                <text
                  x={anchor.x + 14}
                  y={anchor.y + 26}
                  fill="#17212b"
                  fontSize={w < 220 ? "14" : "17"}
                  fontWeight="700"
                >
                  {el.label || "Ruangan"}
                </text>
                {health && health.total > 0 && (
                  <text
                    x={anchor.x + 14}
                    y={anchor.y + 46}
                    fill={health.problemCount > 0 ? "#b42318" : "#526371"}
                    fontSize="13"
                    fontWeight="600"
                  >
                    {health.total} perangkat
                    {health.problemCount > 0 ? ` · ${health.problemCount} gangguan` : ""}
                  </text>
                )}
              </g>
            </g>
          );
        }

        if (el.kind === "building") {
          const style = roomCategoryStyles[el.category] ?? roomCategoryStyles.office;
          const path = getShapeSvgPath(el, SCALE_X, SCALE_Y);
          const anchor = labelAnchorPoint(el);
          const borderColor = isSelected
            ? "#1261a0"
            : health && health.total > 0
              ? statusStrokeColors[health.status]
              : "#4b6275";
          return (
            <g key={el.id} {...commonProps}>
              <path d={path} fill="rgba(8,36,61,0.08)" transform="translate(5 6)" />
              <path
                d={path}
                fill={style.fill}
                stroke={borderColor}
                strokeWidth={isSelected ? 4 : 3}
              />
              <text
                x={anchor.x + 18}
                y={anchor.y + 32}
                fill="#0b304f"
                fontSize="20"
                fontWeight="800"
              >
                {el.label || "Gedung"}
              </text>
              {health && (
                <text
                  x={anchor.x + 18}
                  y={anchor.y + 56}
                  fill={health.problemCount > 0 ? "#b42318" : "#526371"}
                  fontSize="14"
                  fontWeight="600"
                >
                  {health.total} perangkat
                  {health.problemCount > 0 ? ` · ${health.problemCount} gangguan` : " · Normal"}
                </text>
              )}
            </g>
          );
        }

        if (el.kind === "corridor") {
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={6}
                fill="url(#corridor-dots)"
                stroke={isSelected ? "#1261a0" : "#cbd5de"}
                strokeWidth={isSelected ? 3 : 1.5}
              />
              {el.label && (
                <text
                  x={cx}
                  y={cy + 5}
                  textAnchor="middle"
                  fill="#6d7b87"
                  fontSize="14"
                  fontWeight="700"
                  letterSpacing="0.06em"
                >
                  {el.label.toUpperCase()}
                </text>
              )}
            </g>
          );
        }

        if (el.kind === "stairs") {
          const stepCount = Math.max(4, Math.min(10, Math.floor((el.rotation % 180 === 0 ? h : w) / 16)));
          return (
            <g key={el.id} {...commonProps} transform={`rotate(${el.rotation} ${cx} ${cy})`}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={4}
                fill="#f1f4f7"
                stroke={isSelected ? "#1261a0" : "#7e8f9b"}
                strokeWidth={isSelected ? 3 : 2}
              />
              {Array.from({length: stepCount}).map((_, idx) => {
                const sy = y + ((idx + 1) / (stepCount + 1)) * h;
                return (
                  <line
                    key={idx}
                    x1={x + 6}
                    y1={sy}
                    x2={x + w - 6}
                    y2={sy}
                    stroke="#6d7b87"
                    strokeWidth="2"
                  />
                );
              })}
              <line x1={cx} y1={y + h - 12} x2={cx} y2={y + 14} stroke="#1261a0" strokeWidth="2.4" />
              <polyline
                points={`${cx - 7},${y + 22} ${cx},${y + 12} ${cx + 7},${y + 22}`}
                fill="none"
                stroke="#1261a0"
                strokeWidth="2.4"
              />
              {el.label && (
                <text
                  x={cx}
                  y={y + h + 16}
                  textAnchor="middle"
                  fill="#3b4a58"
                  fontSize="12"
                  fontWeight="700"
                >
                  {el.label}
                </text>
              )}
            </g>
          );
        }

        if (el.kind === "door") {
          const r = Math.max(20, Math.min(w, h) * 0.88);
          const dx = cx - r / 2;
          const dy = cy + r / 2;
          return (
            <g key={el.id} {...commonProps} transform={`rotate(${el.rotation} ${cx} ${cy})`}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={isSelected ? "rgba(18,97,160,0.08)" : "transparent"}
                stroke={isSelected ? "#1261a0" : "transparent"}
                strokeWidth={isSelected ? 2 : 0}
              />
              <line x1={dx} y1={dy} x2={dx} y2={dy - r} stroke="#0b304f" strokeWidth="3.5" />
              <path
                d={`M ${dx} ${dy - r} A ${r} ${r} 0 0 1 ${dx + r} ${dy}`}
                fill="rgba(18,97,160,0.09)"
                stroke="#1874bc"
                strokeWidth="1.8"
                strokeDasharray="4 3"
              />
              <line x1={dx} y1={dy} x2={dx + r} y2={dy} stroke="#9fb0bd" strokeWidth="1.5" />
            </g>
          );
        }

        if (el.kind === "toilet") {
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={5}
                fill="#eff3f6"
                stroke={isSelected ? "#1261a0" : "#9aa8b4"}
                strokeWidth={isSelected ? 3 : 2}
              />
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill="#3b4a58"
                fontSize="16"
                fontWeight="800"
              >
                WC
              </text>
              <text
                x={cx}
                y={cy + 16}
                textAnchor="middle"
                fill="#6d7b87"
                fontSize="12"
                fontWeight="600"
              >
                {el.label || "Toilet"}
              </text>
            </g>
          );
        }

        if (el.kind === "rack") {
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={5}
                fill="#103656"
                stroke={isSelected ? "#f3b61f" : "#08243d"}
                strokeWidth={isSelected ? 3.5 : 2}
              />
              <line x1={x + 10} y1={y + h * 0.34} x2={x + w - 10} y2={y + h * 0.34} stroke="#4e80a8" strokeWidth="2" />
              <line x1={x + 10} y1={y + h * 0.56} x2={x + w - 10} y2={y + h * 0.56} stroke="#4e80a8" strokeWidth="2" />
              <line x1={x + 10} y1={y + h * 0.78} x2={x + w - 10} y2={y + h * 0.78} stroke="#4e80a8" strokeWidth="2" />
              <text
                x={cx}
                y={y + 18}
                textAnchor="middle"
                fill="#ffffff"
                fontSize="12"
                fontWeight="800"
              >
                {el.label || "Rack"}
              </text>
            </g>
          );
        }

        if (el.kind === "road") {
          const horizontal = w >= h;
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={6}
                fill="#dce2e8"
                stroke={isSelected ? "#1261a0" : "#b5c0ca"}
                strokeWidth={isSelected ? 3 : 1.5}
              />
              {horizontal ? (
                <line
                  x1={x + 12}
                  y1={cy}
                  x2={x + w - 12}
                  y2={cy}
                  stroke="#ffffff"
                  strokeWidth="3"
                  strokeDasharray="16 12"
                />
              ) : (
                <line
                  x1={cx}
                  y1={y + 12}
                  x2={cx}
                  y2={y + h - 12}
                  stroke="#ffffff"
                  strokeWidth="3"
                  strokeDasharray="16 12"
                />
              )}
              {el.label && (
                <text
                  x={cx}
                  y={cy - 10}
                  textAnchor="middle"
                  fill="#3b4a58"
                  fontSize="13"
                  fontWeight="700"
                >
                  {el.label}
                </text>
              )}
            </g>
          );
        }

        if (el.kind === "parking") {
          const slots = Math.max(2, Math.min(6, Math.floor(w / 50)));
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={6}
                fill="#eef2f6"
                stroke={isSelected ? "#1261a0" : "#9eb0be"}
                strokeWidth={isSelected ? 3 : 2}
              />
              {Array.from({length: slots - 1}).map((_, idx) => {
                const sx = x + ((idx + 1) / slots) * w;
                return (
                  <line
                    key={idx}
                    x1={sx}
                    y1={y + 10}
                    x2={sx}
                    y2={y + h - 10}
                    stroke="#c2cdd6"
                    strokeWidth="2"
                  />
                );
              })}
              <text
                x={cx}
                y={cy + 6}
                textAnchor="middle"
                fill="#1261a0"
                fontSize="18"
                fontWeight="900"
              >
                P · {el.label || "Parkir"}
              </text>
            </g>
          );
        }

        if (el.kind === "gate") {
          return (
            <g key={el.id} {...commonProps} transform={`rotate(${el.rotation} ${cx} ${cy})`}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={4}
                fill="#fff6e3"
                stroke={isSelected ? "#1261a0" : "#c37816"}
                strokeWidth={isSelected ? 3 : 2}
              />
              <rect x={x + 8} y={cy - 4} width={w - 16} height={8} rx={3} fill="#c37816" />
              <text
                x={cx}
                y={y + 20}
                textAnchor="middle"
                fill="#8a4b08"
                fontSize="12"
                fontWeight="800"
              >
                {el.label || "Gerbang"}
              </text>
            </g>
          );
        }

        if (el.kind === "green_zone") {
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={10}
                fill="#e9f5ec"
                stroke={isSelected ? "#1261a0" : "#87c49a"}
                strokeWidth={isSelected ? 3 : 1.8}
              />
              <text
                x={cx}
                y={cy + 5}
                textAnchor="middle"
                fill="#18794e"
                fontSize="14"
                fontWeight="700"
              >
                {el.label || "Area Terbuka"}
              </text>
            </g>
          );
        }

        if (el.kind === "partition") {
          const horizontal = w >= h;
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={Math.max(8, w)}
                height={Math.max(8, h)}
                rx={2}
                fill="#f3e5ce"
                stroke={isSelected ? "#1261a0" : "#b8894a"}
                strokeWidth={isSelected ? 2.8 : 1.5}
              />
              {horizontal ? (
                <line
                  x1={x + 4}
                  y1={cy}
                  x2={x + Math.max(8, w) - 4}
                  y2={cy}
                  stroke="#9a6b2f"
                  strokeWidth="1.8"
                  strokeDasharray="6 4"
                />
              ) : (
                <line
                  x1={cx}
                  y1={y + 4}
                  x2={cx}
                  y2={y + Math.max(8, h) - 4}
                  stroke="#9a6b2f"
                  strokeWidth="1.8"
                  strokeDasharray="6 4"
                />
              )}
            </g>
          );
        }

        if (el.kind === "wall") {
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={Math.max(10, w)}
                height={Math.max(10, h)}
                rx={1.5}
                fill="#334155"
                stroke={isSelected ? "#1874bc" : "#1e293b"}
                strokeWidth={isSelected ? 2.8 : 1.2}
              />
            </g>
          );
        }

        if (el.kind === "custom") {
          const style = customCategoryStyles[el.category] ?? customCategoryStyles.default;
          return (
            <g key={el.id} {...commonProps}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={6}
                fill={style.fill}
                stroke={isSelected ? "#1261a0" : style.stroke}
                strokeWidth={isSelected ? 3.2 : 2}
              />
              <text
                x={cx}
                y={cy + 5}
                textAnchor="middle"
                fill={style.text}
                fontSize={w < 160 ? "13" : "15"}
                fontWeight="700"
              >
                {el.label || "Elemen Baru"}
              </text>
            </g>
          );
        }

        // Default: label teks
        return (
          <g key={el.id} {...commonProps}>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={4}
              fill={isSelected ? "rgba(24,116,188,0.08)" : "rgba(255,255,255,0.75)"}
              stroke={isSelected ? "#1261a0" : "#d8e0e6"}
              strokeDasharray={isSelected ? undefined : "4 3"}
              strokeWidth={isSelected ? 2.5 : 1.2}
            />
            <text
              x={cx}
              y={cy + 5}
              textAnchor="middle"
              fill="#17212b"
              fontSize="16"
              fontWeight="700"
            >
              {el.label || "Label"}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
