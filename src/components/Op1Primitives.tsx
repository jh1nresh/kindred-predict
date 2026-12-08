import type { ReactNode } from "react";

export type Op1Tone = "cobalt" | "emerald" | "chalk" | "coral" | "amber" | "violet";

export interface Op1ToneSpec {
  stroke: string;
  soft: string;
  dim: string;
  textClass: string;
}

export const OP1_TONE_COLORS: Record<Op1Tone, Op1ToneSpec> = {
  cobalt: {
    stroke: "#60a5fa",
    soft: "#6c8cff",
    dim: "#1e3a5f",
    textClass: "text-[#60a5fa]",
  },
  emerald: {
    stroke: "#4ade80",
    soft: "#22c55e",
    dim: "#153624",
    textClass: "text-[#4ade80]",
  },
  chalk: {
    stroke: "#f4f7fa",
    soft: "#c7d1dc",
    dim: "#2a3242",
    textClass: "text-[#f4f7fa]",
  },
  coral: {
    stroke: "#fb7185",
    soft: "#f43f5e",
    dim: "#3d1a26",
    textClass: "text-[#fb7185]",
  },
  amber: {
    stroke: "#fbbf24",
    soft: "#f59e0b",
    dim: "#3a2d14",
    textClass: "text-[#fbbf24]",
  },
  violet: {
    stroke: "#c4b5fd",
    soft: "#a78bfa",
    dim: "#2e2a4a",
    textClass: "text-[#c4b5fd]",
  },
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function fmtCompactUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

/* -------------------------------------------------------------------------- */
/*  Op1BoxTag — 1px rectangular OLED hardware tag (inspired by [SIDEBAND]/[FX])*/
/* -------------------------------------------------------------------------- */

export interface Op1BoxTagProps {
  children: ReactNode;
  tone?: Op1Tone;
  dot?: boolean;
  className?: string;
}

export function Op1BoxTag({
  children,
  tone = "cobalt",
  dot = false,
  className = "",
}: Op1BoxTagProps) {
  const spec = OP1_TONE_COLORS[tone];
  return (
    <span
      className={`op1-box-tag text-xs ${spec.textClass} ${className}`.trim()}
      style={{ borderColor: spec.stroke }}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: spec.stroke }}
        />
      ) : null}
      <span>{children}</span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1CursorNode — Ringed circular oscilloscope cursor node (pure SVG)       */
/* -------------------------------------------------------------------------- */

export interface Op1CursorNodeProps {
  cx: number;
  cy: number;
  tone?: Op1Tone;
  radius?: number;
}

export function Op1CursorNode({
  cx,
  cy,
  tone = "emerald",
  radius = 5,
}: Op1CursorNodeProps) {
  const spec = OP1_TONE_COLORS[tone];
  const innerR = Math.max(1.6, radius * 0.36);
  return (
    <g aria-hidden="true">
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill="#07090d"
        stroke={spec.stroke}
        strokeWidth={1.6}
      />
      <circle cx={cx} cy={cy} r={innerR} fill={spec.stroke} />
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1LedMeter — Segmented vertical or horizontal OLED LED column/strip      */
/* -------------------------------------------------------------------------- */

export type Op1LedMeterTone = Op1Tone | "spectrum" | "split";

export interface Op1LedMeterProps {
  /** Normalized level in [0, 1] */
  level: number;
  /** Number of discrete LED bars (default 12) */
  segments?: number;
  /** Single encoder tone, "spectrum" (cobalt->emerald->chalk->coral), or "split" (cobalt top / coral bottom) */
  tone?: Op1LedMeterTone;
  /** Bar layout orientation (default "vertical") */
  orientation?: "vertical" | "horizontal";
  /** Optional top (vertical) or left (horizontal) label, e.g. "Max" */
  labelTop?: string;
  /** Optional bottom (vertical) or right (horizontal) label, e.g. "Min" */
  labelBottom?: string;
  className?: string;
  ariaLabel?: string;
}

function resolveSegmentColor(
  ratioFromStart: number,
  tone: Op1LedMeterTone
): string {
  if (tone === "spectrum") {
    if (ratioFromStart >= 0.78) return OP1_TONE_COLORS.coral.stroke;
    if (ratioFromStart >= 0.56) return OP1_TONE_COLORS.chalk.stroke;
    if (ratioFromStart >= 0.25) return OP1_TONE_COLORS.emerald.stroke;
    return OP1_TONE_COLORS.cobalt.stroke;
  }
  if (tone === "split") {
    return ratioFromStart >= 0.65
      ? OP1_TONE_COLORS.cobalt.soft
      : OP1_TONE_COLORS.coral.stroke;
  }
  return OP1_TONE_COLORS[tone].stroke;
}

export function Op1LedMeter({
  level,
  segments = 12,
  tone = "emerald",
  orientation = "vertical",
  labelTop,
  labelBottom,
  className = "",
  ariaLabel,
}: Op1LedMeterProps) {
  const safeLevel = clamp01(level);
  const count = Math.max(4, Math.min(32, Math.round(segments)));
  const litCount = Math.round(safeLevel * count);

  if (orientation === "horizontal") {
    const barW = 6;
    const gap = 3;
    const totalW = count * barW + (count - 1) * gap;
    const h = 10;

    return (
      <div
        className={`flex items-center gap-2 ${className}`.trim()}
        role="img"
        aria-label={ariaLabel ?? `Level ${Math.round(safeLevel * 100)}%`}
      >
        {labelTop ? (
          <span className="font-mono-num shrink-0 text-xs text-[#6c8cff]">
            {labelTop}
          </span>
        ) : null}
        <svg
          viewBox={`0 0 ${totalW} ${h}`}
          className="h-2.5 w-full overflow-visible"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {Array.from({ length: count }, (_, idx) => {
            const x = idx * (barW + gap);
            const isLit = idx < litCount;
            const ratio = count > 1 ? idx / (count - 1) : 1;
            const fill = isLit ? resolveSegmentColor(ratio, tone) : "#1b2230";
            return (
              <rect
                key={idx}
                x={x}
                y={1}
                width={barW}
                height={h - 2}
                rx={0.75}
                fill={fill}
              />
            );
          })}
        </svg>
        {labelBottom ? (
          <span className="font-mono-num shrink-0 text-xs text-[var(--ink-muted)]">
            {labelBottom}
          </span>
        ) : null}
      </div>
    );
  }

  const barH = 2.5;
  const gap = 2.5;
  const totalH = count * barH + (count - 1) * gap;
  const showScaleTick = Boolean(labelTop || labelBottom);
  const viewW = showScaleTick ? 20 : 14;
  const midIdx = Math.floor((count - 1) / 2);

  return (
    <div
      className={`inline-flex flex-col items-center gap-1 ${className}`.trim()}
      role="img"
      aria-label={ariaLabel ?? `Level ${Math.round(safeLevel * 100)}%`}
    >
      {labelTop ? (
        <span className="font-mono-num text-xs leading-none text-[#6c8cff]">
          {labelTop}
        </span>
      ) : null}
      <svg
        viewBox={`0 0 ${viewW} ${totalH}`}
        className="h-full w-4 overflow-visible"
        aria-hidden="true"
      >
        {Array.from({ length: count }, (_, idxFromBottom) => {
          const idxFromTop = count - 1 - idxFromBottom;
          const y = idxFromTop * (barH + gap);
          const isLit = idxFromBottom < litCount;
          const ratio = count > 1 ? idxFromBottom / (count - 1) : 1;
          const fill = isLit ? resolveSegmentColor(ratio, tone) : "#1b2230";
          const isMajor =
            showScaleTick &&
            (idxFromBottom === 0 ||
              idxFromBottom === count - 1 ||
              idxFromBottom === midIdx);
          const barX = isMajor ? 1 : showScaleTick ? 6 : 1;
          const barWidth = isMajor ? viewW - 2 : showScaleTick ? viewW - 7 : viewW - 2;
          return (
            <rect
              key={idxFromBottom}
              x={barX}
              y={y}
              width={barWidth}
              height={barH}
              rx={0.5}
              fill={fill}
            />
          );
        })}
      </svg>
      {labelBottom ? (
        <span className="font-mono-num text-xs leading-none text-[#6c8cff]">
          {labelBottom}
        </span>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1RotaryDial — OP-1 encoder arc + needle + tall light geometric numeral  */
/* -------------------------------------------------------------------------- */

export interface Op1RotaryDialProps {
  /** Normalized encoder rotation in [0, 1] */
  value01: number;
  /** Primary tall ultra-light readout (e.g. "02", "8.4%", "$1.2M") */
  displayValue: string;
  /** Primary metric label */
  label: string;
  /** Optional supporting sublabel */
  sublabel?: string;
  /** OP-1 encoder color */
  tone?: Op1Tone;
  /** Optional 1..4 channel index rendered subtly behind the arc */
  index?: number;
  /** Compact density for tight strips */
  compact?: boolean;
  className?: string;
}

function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  angleDeg: number
): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function Op1RotaryDial({
  value01,
  displayValue,
  label,
  sublabel,
  tone = "cobalt",
  index,
  compact = false,
  className = "",
}: Op1RotaryDialProps) {
  const spec = OP1_TONE_COLORS[tone];
  const safeVal = clamp01(value01);

  const cx = 44;
  const cy = 38;
  const r = 27;
  const startDeg = -90;
  const endDeg = 90;
  const needleDeg = startDeg + safeVal * (endDeg - startDeg);
  const needleStart = polarToCartesian(cx, cy, 16, needleDeg);
  const needleTip = polarToCartesian(cx, cy, r + 3.5, needleDeg);
  const trackPath = describeArc(cx, cy, r, startDeg, endDeg);
  const innerHubPath = describeArc(cx, cy, 14, startDeg, endDeg);
  const activeEndDeg = Math.max(startDeg + 4, needleDeg);
  const activePath = describeArc(cx, cy, r, startDeg, activeEndDeg);
  const redZonePath = describeArc(cx, cy, r - 4, 52, 86);
  const redDot = polarToCartesian(cx, cy, r - 7, 70);

  return (
    <div
      className={`flex flex-col ${compact ? "gap-1.5" : "gap-2"} ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-[var(--ink-secondary)]">
          {label}
        </span>
        <svg
          viewBox="0 0 88 46"
          className={compact ? "h-8 w-14 shrink-0" : "h-10 w-18 shrink-0"}
          aria-hidden="true"
        >
          <path
            d={innerHubPath}
            fill="none"
            stroke="#1b2230"
            strokeWidth={1}
            strokeLinecap="round"
          />
          {typeof index === "number" ? (
            <text
              x={cx}
              y={cy - 1}
              textAnchor="middle"
              fill="#64748b"
              fontSize="12"
              fontWeight="500"
              fontFamily="var(--font-space-grotesk), system-ui, sans-serif"
            >
              {index}
            </text>
          ) : null}
          <path
            d={trackPath}
            fill="none"
            stroke="#2a3242"
            strokeWidth={1.5}
            strokeLinecap="round"
          />
          <path
            d={redZonePath}
            fill="none"
            stroke="#f43f5e"
            strokeOpacity={0.55}
            strokeWidth={1.3}
            strokeLinecap="round"
          />
          <circle cx={redDot.x} cy={redDot.y} r={1.6} fill="#fb7185" />
          <path
            d={activePath}
            fill="none"
            stroke={spec.stroke}
            strokeWidth={1.75}
            strokeLinecap="round"
          />
          <line
            x1={needleStart.x}
            y1={needleStart.y}
            x2={needleTip.x}
            y2={needleTip.y}
            stroke="#f4f7fa"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
          <circle cx={needleStart.x} cy={needleStart.y} r={2} fill="#f4f7fa" />
        </svg>
      </div>

      <div
        className={`op1-numeral font-light ${
          compact ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl"
        } ${spec.textClass}`}
      >
        {displayValue}
      </div>

      {sublabel ? (
        <span className="font-mono-num truncate text-xs text-[var(--ink-muted)]">
          {sublabel}
        </span>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1WaterfallSurface — 3D isometric layered pm-AMM L(t) decay waterfall    */
/* -------------------------------------------------------------------------- */

export interface Op1WaterfallSurfaceProps {
  /** Initial pool liquidity L_0 */
  initialL: number;
  /** Active liquidity L(t) */
  activeL: number;
  /** Normalized remaining liquidity decay fraction sqrt((T-t)/(T-t_0)) in [0, 1] */
  decayFrac: number;
  /** Pool swap fee in basis points (e.g. 200) */
  feeBps: number;
  /** Count of live pm-AMM pools */
  poolCount: number;
  className?: string;
}

const WATERFALL_LAYER_COLORS = [
  "#6c8cff",
  "#60a5fa",
  "#22c55e",
  "#34d399",
  "#4ade80",
  "#cbd5e1",
  "#f4f7fa",
  "#fb7185",
  "#f43f5e",
] as const;

export function Op1WaterfallSurface({
  initialL,
  activeL,
  decayFrac,
  feeBps,
  poolCount,
  className = "",
}: Op1WaterfallSurfaceProps) {
  const safeDecay = clamp01(decayFrac);
  const safeFeeBps = Number.isFinite(feeBps) && feeBps >= 0 ? feeBps : 200;
  const safePools = Number.isFinite(poolCount) && poolCount >= 0 ? Math.round(poolCount) : 0;

  const layers = WATERFALL_LAYER_COLORS.length;
  const samples = 22;

  // Isometric projection helper: u in [0,1] along time-to-expiry, layerIdx in [0,8] across depth
  const buildCurvePoints = (layerIdx: number, baselineOnly = false): string => {
    const pts: string[] = [];
    const layerRatio = layerIdx / (layers - 1);
    // Shift each successive slice diagonally up-right in isometric space
    const offsetX = 112 + layerIdx * 17;
    const offsetY = 178 - layerIdx * 7.2;
    const spanX = 186;
    const spanY = 44;

    for (let s = 0; s <= samples; s += 1) {
      const u = s / samples; // 0 = near t0 (high L), 1 = near T (decayed L)
      // Base isometric coordinate on the grid floor
      const baseX = offsetX + u * spanX * 0.72;
      const baseY = offsetY + u * spanY * 0.62 - (1 - u) * 20;

      if (baselineOnly) {
        const floorRipple =
          s === 6 ? 14 : s === 7 ? 7 : s === 8 ? 3 : 0;
        pts.push(`${baseX.toFixed(1)},${(baseY - floorRipple).toFixed(1)}`);
        continue;
      }

      // pm-AMM square-root liquidity decay L(t) = L_0 * sqrt((T-t)/(T-t_0))
      const remaining = Math.max(0.015, 1 - u * 0.94);
      const decayAmp = Math.sqrt(remaining) * (0.48 + safeDecay * 0.52);
      // Subtle deterministic harmonic ridge per slice so 3D topography reads crisply
      const ridge =
        Math.sin(u * Math.PI * 2.4 + layerRatio * 1.9) * 4.5 * remaining +
        Math.cos(u * Math.PI * 4.2 - layerRatio * 2.2) * 2.2 * remaining;
      const height = Math.max(2, decayAmp * 92 + ridge);

      pts.push(`${baseX.toFixed(1)},${(baseY - height).toFixed(1)}`);
    }
    return pts.join(" ");
  };

  // Isometric base grid lines
  const gridLeftStart = { x: 96, y: 164 };
  const gridFront = { x: 242, y: 204 };
  const gridRight = { x: 394, y: 146 };
  const gridBack = { x: 248, y: 108 };

  const ledCount = 18;
  const litLeds = Math.max(2, Math.round(safeDecay * ledCount));

  return (
    <div className={`op1-screen rounded-xl p-3 sm:p-4 ${className}`.trim()}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Op1BoxTag tone="cobalt" dot>
            pm-AMM L(t)
          </Op1BoxTag>
          <span className="font-mono-num text-xs text-[var(--ink-muted)]">
            L(t) = L₀·√((T−t)/(T−t₀))
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono-num text-xs">
          <span className="text-[#4ade80]">
            {Math.round(safeDecay * 100)}% Active
          </span>
          <span className="text-[var(--ink-secondary)]">
            {(safeFeeBps / 100).toFixed(2)}% Fee
          </span>
          <span className="text-[var(--ink-muted)]">
            {safePools} {safePools === 1 ? "pool" : "pools"}
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 460 220"
        className="h-44 w-full sm:h-52"
        role="img"
        aria-label={`pm-AMM liquidity decay surface at ${Math.round(safeDecay * 100)}% active liquidity across ${safePools} pools`}
      >
        {/* Left vertical MAX / MIN LED meter (OP-1 Image 1 signature) */}
        <text
          x={22}
          y={28}
          fill="#6c8cff"
          fontSize="10"
          fontFamily="var(--font-inter), system-ui, sans-serif"
          fontWeight="500"
        >
          Max
        </text>
        {Array.from({ length: ledCount }, (_, idxFromBottom) => {
          const idxFromTop = ledCount - 1 - idxFromBottom;
          const y = 34 + idxFromTop * 8;
          const isLit = idxFromBottom < litLeds;
          const isMajor =
            idxFromBottom === 0 ||
            idxFromBottom === ledCount - 1 ||
            idxFromBottom === Math.floor(ledCount / 2);
          return (
            <rect
              key={idxFromBottom}
              x={isMajor ? 56 : 62}
              y={y}
              width={isMajor ? 16 : 10}
              height={3}
              rx={0.5}
              fill={isLit ? "#22c55e" : "#1b2230"}
            />
          );
        })}
        <text
          x={24}
          y={178}
          fill="#6c8cff"
          fontSize="10"
          fontFamily="var(--font-inter), system-ui, sans-serif"
          fontWeight="500"
        >
          Min
        </text>

        {/* Y2K OLED registration crosshairs */}
        <g stroke="#38bdf8" strokeOpacity={0.35} strokeWidth={1}>
          <line x1={8} y1={12} x2={16} y2={12} />
          <line x1={12} y1={8} x2={12} y2={16} />
          <line x1={424} y1={12} x2={432} y2={12} />
          <line x1={428} y1={8} x2={428} y2={16} />
        </g>

        {/* Isometric wireframe floor grid */}
        <polygon
          points={`${gridLeftStart.x},${gridLeftStart.y} ${gridFront.x},${gridFront.y} ${gridRight.x},${gridRight.y} ${gridBack.x},${gridBack.y}`}
          fill="none"
          stroke="#1b2230"
          strokeWidth={1.2}
        />
        {Array.from({ length: 7 }, (_, i) => {
          const t = (i + 1) / 8;
          const x1 = gridLeftStart.x + (gridFront.x - gridLeftStart.x) * t;
          const y1 = gridLeftStart.y + (gridFront.y - gridLeftStart.y) * t;
          const x2 = gridBack.x + (gridRight.x - gridBack.x) * t;
          const y2 = gridBack.y + (gridRight.y - gridBack.y) * t;
          return (
            <line
              key={`grid-u-${i}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#1b2230"
              strokeWidth={1}
            />
          );
        })}
        {Array.from({ length: 6 }, (_, i) => {
          const t = (i + 1) / 7;
          const x1 = gridFront.x + (gridRight.x - gridFront.x) * t;
          const y1 = gridFront.y + (gridRight.y - gridFront.y) * t;
          return (
            <line
              key={`tick-r-${i}`}
              x1={x1}
              y1={y1}
              x2={x1 + 7}
              y2={y1 + 3}
              stroke="#2e3748"
              strokeWidth={1.1}
            />
          );
        })}

        {/* Far-right vertical reference boundary */}
        <line
          x1={410}
          y1={28}
          x2={410}
          y2={132}
          stroke="#fb7185"
          strokeOpacity={0.45}
          strokeWidth={1.2}
        />

        {/* Leftmost dashed reference floor trace */}
        <polyline
          points={buildCurvePoints(0, true)}
          fill="none"
          stroke="#6c8cff"
          strokeOpacity={0.75}
          strokeWidth={1.3}
          strokeDasharray="3.5 3"
        />

        {/* 9 layered pm-AMM decay curves: cobalt -> emerald -> chalk -> coral */}
        {WATERFALL_LAYER_COLORS.map((stroke, idx) => (
          <polyline
            key={stroke + idx}
            points={buildCurvePoints(idx)}
            fill="none"
            stroke={stroke}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {/* Chalk-white isometric anchor pins (front & right corners, Image 1 detail) */}
        <g>
          <line
            x1={gridFront.x}
            y1={gridFront.y}
            x2={gridFront.x + 18}
            y2={gridFront.y + 6}
            stroke="#f4f7fa"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
          <circle cx={gridFront.x} cy={gridFront.y} r={3} fill="#f4f7fa" />
          <line
            x1={gridRight.x + 10}
            y1={gridRight.y + 4}
            x2={gridRight.x + 28}
            y2={gridRight.y + 10}
            stroke="#f4f7fa"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
          <circle cx={gridRight.x + 10} cy={gridRight.y + 4} r={3} fill="#f4f7fa" />
        </g>

        {/* Bottom-left live liquidity readout inside OLED frame */}
        <text
          x={14}
          y={208}
          fill="#8b97a8"
          fontSize="10"
          fontFamily="var(--font-inter), system-ui, sans-serif"
        >
          L₀ {fmtCompactUsd(initialL)} · L(t) {fmtCompactUsd(activeL)}
        </text>
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1YieldSchematic — 1.5px vector OLED USDC -> jlUSDC/kUSDC -> pm-AMM flow */
/* -------------------------------------------------------------------------- */

export interface Op1YieldSchematicProps {
  /** Idle liquidity reserve share in [0, 100] */
  idlePct: number;
  /** Active pm-AMM liquidity share in [0, 100] */
  activePct: number;
  /** Primary yield venue (Jupiter Lend jlUSDC) live APY %, or null */
  primaryApyPct: number | null;
  /** Secondary yield venue (Kamino kUSDC) live APY %, or null */
  secondaryApyPct: number | null;
  primaryLabel?: string;
  secondaryLabel?: string;
  className?: string;
}

const MATRIX_DOT_COLORS = [
  "#60a5fa",
  "#4ade80",
  "#f4f7fa",
  "#fb7185",
  "#4ade80",
  "#6c8cff",
  "#4ade80",
  "#f4f7fa",
  "#fb7185",
  "#4ade80",
  "#60a5fa",
  "#4ade80",
] as const;

export function Op1YieldSchematic({
  idlePct,
  activePct,
  primaryApyPct,
  secondaryApyPct,
  primaryLabel = "jlUSDC",
  secondaryLabel = "kUSDC",
  className = "",
}: Op1YieldSchematicProps) {
  const safeIdle = Number.isFinite(idlePct) ? Math.min(100, Math.max(0, Math.round(idlePct))) : 70;
  const safeActive = Number.isFinite(activePct)
    ? Math.min(100, Math.max(0, Math.round(activePct)))
    : Math.max(0, 100 - safeIdle);
  const primaryText =
    primaryApyPct !== null && Number.isFinite(primaryApyPct)
      ? `${primaryApyPct.toFixed(2)}%`
      : "—";
  const secondaryText =
    secondaryApyPct !== null && Number.isFinite(secondaryApyPct)
      ? `${secondaryApyPct.toFixed(2)}%`
      : "—";

  const meterSegments = 10;
  const meterLit = Math.max(2, Math.round((safeIdle / 100) * meterSegments));

  return (
    <div className={`op1-screen rounded-xl p-3 sm:p-4 ${className}`.trim()}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Op1BoxTag tone="emerald">Yield Path</Op1BoxTag>
          <span className="font-mono-num text-xs text-[var(--ink-muted)]">
            {safeIdle}% Reserve · {safeActive}% Sleeve
          </span>
        </div>
        <Op1BoxTag tone="coral">kLP Core</Op1BoxTag>
      </div>

      <svg
        viewBox="0 0 460 184"
        className="h-44 w-full sm:h-48"
        role="img"
        aria-label={`kLP yield routing schematic: USDC splits into ${safeIdle}% reserve (${primaryLabel} ${primaryText}, ${secondaryLabel} ${secondaryText}) and ${safeActive}% active pm-AMM sleeve`}
      >
        {/* Node 1: USDC Input Port (Cobalt double ring + colored chamber dots) */}
        <g>
          <circle
            cx={44}
            cy={86}
            r={23}
            fill="#07090d"
            stroke="#60a5fa"
            strokeWidth={1.6}
          />
          <circle
            cx={44}
            cy={86}
            r={17}
            fill="none"
            stroke="#1e3a5f"
            strokeWidth={1.2}
          />
          <circle cx={38} cy={80} r={2.3} fill="#4ade80" />
          <circle cx={50} cy={80} r={2.3} fill="#f4f7fa" />
          <circle cx={38} cy={92} r={2.3} fill="#fb7185" />
          <circle cx={50} cy={92} r={2.3} fill="#60a5fa" />
          <text
            x={44}
            y={124}
            textAnchor="middle"
            fill="#f4f7fa"
            fontSize="11"
            fontWeight="500"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            USDC
          </text>
          <text
            x={44}
            y={138}
            textAnchor="middle"
            fill="#8b97a8"
            fontSize="10"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            Deposit
          </text>
        </g>

        {/* Dashed flow conduit: USDC -> Yield Chambers */}
        <path
          d="M 69 86 C 92 86, 98 54, 124 54"
          fill="none"
          stroke="#60a5fa"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
        <path
          d="M 69 86 C 92 86, 98 118, 124 118"
          fill="none"
          stroke="#6c8cff"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
        <polygon points="124,54 118,50.5 118,57.5" fill="#60a5fa" />
        <polygon points="124,118 118,114.5 118,121.5" fill="#6c8cff" />

        {/* Node 2A: Primary Venue Chamber (jlUSDC — Emerald ring) */}
        <g>
          <circle
            cx={154}
            cy={54}
            r={24}
            fill="#07090d"
            stroke="#4ade80"
            strokeWidth={1.6}
          />
          <circle
            cx={154}
            cy={54}
            r={19}
            fill="none"
            stroke="#f4f7fa"
            strokeOpacity={0.35}
            strokeWidth={1.1}
          />
          <text
            x={154}
            y={51}
            textAnchor="middle"
            fill="#4ade80"
            fontSize="11"
            fontWeight="500"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            {primaryText}
          </text>
          <text
            x={154}
            y={64}
            textAnchor="middle"
            fill="#c7d1dc"
            fontSize="9.5"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            {primaryLabel}
          </text>
        </g>

        {/* Bridge between primary & secondary reserve chambers */}
        <line
          x1={154}
          y1={79}
          x2={154}
          y2={93}
          stroke="#4ade80"
          strokeWidth={1.5}
        />

        {/* Node 2B: Secondary Venue Chamber (kUSDC — Cobalt/Chalk ring) */}
        <g>
          <circle
            cx={154}
            cy={118}
            r={24}
            fill="#07090d"
            stroke="#60a5fa"
            strokeWidth={1.6}
          />
          <text
            x={154}
            y={115}
            textAnchor="middle"
            fill="#f4f7fa"
            fontSize="11"
            fontWeight="500"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            {secondaryText}
          </text>
          <text
            x={154}
            y={128}
            textAnchor="middle"
            fill="#c7d1dc"
            fontSize="9.5"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            {secondaryLabel}
          </text>
        </g>

        {/* Conduits into pm-AMM Core */}
        <line
          x1={179}
          y1={54}
          x2={214}
          y2={74}
          stroke="#4ade80"
          strokeWidth={1.5}
        />
        <line
          x1={179}
          y1={118}
          x2={214}
          y2={98}
          stroke="#60a5fa"
          strokeWidth={1.5}
        />

        {/* Node 3: pm-AMM Sleeve Chamber (Image 2 circular LED matrix chamber) */}
        <g>
          <circle
            cx={256}
            cy={86}
            r={42}
            fill="#07090d"
            stroke="#8b97a8"
            strokeWidth={1.6}
          />
          <circle
            cx={256}
            cy={86}
            r={36}
            fill="none"
            stroke="#1b2230"
            strokeWidth={1.1}
          />
          {/* 4x3 OP-1 vertical LED bar matrix inside core */}
          {MATRIX_DOT_COLORS.map((color, idx) => {
            const col = idx % 4;
            const row = Math.floor(idx / 4);
            const x = 235 + col * 13;
            const y = 66 + row * 14 + (col % 2 === 1 ? 3 : 0);
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width={3}
                height={9}
                rx={0.6}
                fill={color}
              />
            );
          })}
          <text
            x={256}
            y={142}
            textAnchor="middle"
            fill="#f4f7fa"
            fontSize="11"
            fontWeight="500"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            pm-AMM ({safeActive}%)
          </text>
        </g>

        {/* Coral-red resonance coil + striped yield output node (Image 2 right chamber) */}
        <path
          d="M 298 70 L 314 70 L 314 48 C 314 43, 326 43, 326 48 L 326 70 C 326 75, 338 75, 338 70 L 338 48 C 338 43, 350 43, 350 48 L 350 56 L 376 56"
          fill="none"
          stroke="#fb7185"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1={298}
          y1={102}
          x2={338}
          y2={102}
          stroke="#8b97a8"
          strokeWidth={1.5}
        />

        {/* Output Node: Yield + Fees */}
        <g>
          <circle
            cx={362}
            cy={102}
            r={22}
            fill="#07090d"
            stroke="#fb7185"
            strokeWidth={1.6}
          />
          {[-10, -5, 0, 5, 10].map((dy, i) => {
            const halfW = Math.sqrt(Math.max(0, 18 * 18 - dy * dy));
            return (
              <line
                key={dy}
                x1={362 - halfW}
                y1={102 + dy}
                x2={362 + halfW}
                y2={102 + dy}
                stroke={i < 2 ? "#6c8cff" : "#fb7185"}
                strokeWidth={1.6}
              />
            );
          })}
          <text
            x={362}
            y={142}
            textAnchor="middle"
            fill="#fb7185"
            fontSize="11"
            fontWeight="500"
            fontFamily="var(--font-inter), system-ui, sans-serif"
          >
            Yield + Fees
          </text>
        </g>

        {/* Right vertical split LED column (cobalt-soft top -> coral bottom, Image 2 detail) */}
        {Array.from({ length: meterSegments }, (_, idxFromBottom) => {
          const idxFromTop = meterSegments - 1 - idxFromBottom;
          const y = 36 + idxFromTop * 10;
          const isLit = idxFromBottom < meterLit;
          const fill = !isLit
            ? "#1b2230"
            : idxFromBottom >= Math.floor(meterSegments * 0.65)
              ? "#6c8cff"
              : "#fb7185";
          return (
            <rect
              key={idxFromBottom}
              x={418}
              y={y}
              width={18}
              height={3}
              rx={0.5}
              fill={fill}
            />
          );
        })}

        {/* Bottom phosphor-emerald calibration baseline (Image 2 signature) */}
        <line
          x1={16}
          y1={168}
          x2={444}
          y2={168}
          stroke="#22c55e"
          strokeWidth={1.6}
        />
        {[34, 42, 118, 124, 156, 224, 230, 314, 320, 386, 412].map((tx, i) => (
          <line
            key={tx}
            x1={tx}
            y1={168}
            x2={tx}
            y2={i % 2 === 0 ? 161 : 164}
            stroke="#4ade80"
            strokeWidth={1.4}
          />
        ))}
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Op1TapeReelClock — Compact dual-reel OLED tape transport timer            */
/* -------------------------------------------------------------------------- */

export interface Op1TapeReelClockProps {
  /** Formatted countdown string (e.g. "04:12", "14:58") */
  countdown: string;
  /** Urgent state (< 60s remaining) switches indicator & countdown to coral-red */
  urgent?: boolean;
  /** Optional short transport label (e.g. "5m Sprint", "15m Tape") */
  label?: string;
  /** Optional elapsed progress in [0, 1] for deterministic reel angle & tape cursor */
  progress01?: number;
  /** Compact inline variant for strip cards & header bars */
  compact?: boolean;
  className?: string;
}

export function Op1TapeReelClock({
  countdown,
  urgent = false,
  label,
  progress01 = 0.5,
  compact = false,
  className = "",
}: Op1TapeReelClockProps) {
  const safeProgress = clamp01(progress01);
  const accent = urgent ? "#fb7185" : "#4ade80";
  const reelStroke = urgent ? "#fb7185" : "#f4f7fa";
  const angleOffset = safeProgress * 120;

  const renderSpokes = (cx: number, cy: number, rInner: number, rOuter: number) =>
    [0, 120, 240].map((deg) => {
      const a = polarToCartesian(cx, cy, rInner, deg + angleOffset);
      const b = polarToCartesian(cx, cy, rOuter, deg + angleOffset);
      return (
        <line
          key={deg}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={reelStroke}
          strokeWidth={1.25}
          strokeLinecap="round"
        />
      );
    });

  if (compact) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-md border border-[var(--op1-border)] bg-[var(--op1-screen)] px-2 py-1 ${className}`.trim()}
      >
        <svg
          viewBox="0 0 64 26"
          className="h-5 w-12 shrink-0"
          aria-hidden="true"
        >
          {/* Left & right compact tape reels */}
          <circle cx={15} cy={12} r={9} fill="none" stroke={reelStroke} strokeWidth={1.3} />
          <circle cx={15} cy={12} r={2.8} fill="none" stroke={reelStroke} strokeWidth={1.2} />
          {renderSpokes(15, 12, 4, 7.5)}

          <circle cx={49} cy={12} r={9} fill="none" stroke={reelStroke} strokeWidth={1.3} />
          <circle cx={49} cy={12} r={2.8} fill="none" stroke={reelStroke} strokeWidth={1.2} />
          {renderSpokes(49, 12, 4, 7.5)}

          {/* Tape bridge + live indicator dot */}
          <line x1={15} y1={22} x2={49} y2={22} stroke="#2e3748" strokeWidth={1.2} />
          <line
            x1={15}
            y1={22}
            x2={15 + 34 * safeProgress}
            y2={22}
            stroke={accent}
            strokeWidth={1.6}
          />
          <circle cx={15 + 34 * safeProgress} cy={22} r={1.8} fill={accent} />
        </svg>

        <div className="flex items-center gap-1.5">
          {label ? (
            <span className="text-xs text-[var(--ink-muted)]">{label}</span>
          ) : null}
          <span
            className={`op1-numeral font-light text-sm ${
              urgent ? "text-[#fb7185]" : "text-[#f4f7fa]"
            }`}
          >
            {countdown}
          </span>
        </div>
      </div>
    );
  }

  const cursorX = 24 + 132 * safeProgress;

  return (
    <div
      className={`op1-screen inline-flex flex-col gap-2 rounded-xl px-3 py-2.5 ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-3">
        {label ? <Op1BoxTag tone={urgent ? "coral" : "chalk"}>{label}</Op1BoxTag> : <span />}
        <span
          className={`op1-numeral font-light text-xl sm:text-2xl ${
            urgent ? "text-[#fb7185]" : "text-[#f4f7fa]"
          }`}
        >
          {countdown}
        </span>
      </div>

      <svg
        viewBox="0 0 180 72"
        className="h-16 w-44"
        role="img"
        aria-label={`${label ? `${label} ` : ""}countdown ${countdown}`}
      >
        {/* Left reel */}
        <circle cx={46} cy={28} r={22} fill="none" stroke={reelStroke} strokeWidth={1.5} />
        <circle cx={46} cy={28} r={6.5} fill="none" stroke={reelStroke} strokeWidth={1.4} />
        <circle cx={46} cy={28} r={2} fill={reelStroke} />
        {renderSpokes(46, 28, 10, 18.5)}

        {/* Right reel */}
        <circle cx={134} cy={28} r={22} fill="none" stroke={reelStroke} strokeWidth={1.5} />
        <circle cx={134} cy={28} r={6.5} fill="none" stroke={reelStroke} strokeWidth={1.4} />
        <circle cx={134} cy={28} r={2} fill={reelStroke} />
        {renderSpokes(134, 28, 10, 18.5)}

        {/* Center loop glyph */}
        <rect
          x={80}
          y={22}
          width={20}
          height={10}
          rx={5}
          fill="none"
          stroke={accent}
          strokeWidth={1.3}
        />
        <polygon points="88,19 88,25 83,22" fill={accent} />

        {/* Tape path & head rollers */}
        <polyline
          points="32,48 56,56 90,54 124,56 148,48"
          fill="none"
          stroke="#475569"
          strokeWidth={1.2}
        />
        <circle cx={56} cy={56} r={3.5} fill="#07090d" stroke="#f4f7fa" strokeWidth={1.2} />
        <rect x={86} y={50} width={8} height={8} fill="#07090d" stroke="#f4f7fa" strokeWidth={1.2} />
        <circle cx={124} cy={56} r={3.5} fill="#07090d" stroke="#f4f7fa" strokeWidth={1.2} />

        {/* Multi-color OP-1 tape timeline strip */}
        <line x1={24} y1={66} x2={68} y2={66} stroke="#fb7185" strokeWidth={1.6} />
        <line x1={68} y1={66} x2={116} y2={66} stroke="#60a5fa" strokeWidth={1.6} />
        <line x1={116} y1={66} x2={156} y2={66} stroke="#4ade80" strokeWidth={1.6} />
        <circle cx={cursorX} cy={66} r={2.6} fill={accent} />
      </svg>
    </div>
  );
}
