"use client";

import React, { useMemo, useState } from "react";
import { Copy, Check } from "lucide-react";
import { KindredMarket, OddsPoint, PREDICT_PROGRAM_ID } from "@/data/markets";
import {
  formatCompactUsd,
  formatSignedPct,
  formatWholeUsd,
  safeNumber,
  safeProb,
} from "@/lib/format";
import {
  dynamicLiquidity,
  normalInvCdf,
  normalPdf,
  quoteBuyOutcome,
} from "@/lib/pm-amm";
import { Op1BoxTag, Op1CursorNode, Op1LedMeter } from "./Op1Primitives";
import { COINGECKO_ATTRIBUTION_URL } from "@/lib/solana-config";

interface ArenaChartsProps {
  market: KindredMarket;
}

type TimeframeKey = "15m" | "1h" | "live" | "all";
type AnalyticsTabKey = "depth" | "trades" | "feed" | "rules";

const LADDER_ORDER_SIZES = [100, 500, 2500, 10000, 25000] as const;

const DECAY_W = 360;
const DECAY_H = 112;
const DECAY_PL = 8;
const DECAY_PR = 8;
const DECAY_PT = 12;
const DECAY_PB = 18;
const DECAY_INNER_W = DECAY_W - DECAY_PL - DECAY_PR;
const DECAY_INNER_H = DECAY_H - DECAY_PT - DECAY_PB;

const STATIC_DECAY_SAMPLES = Array.from({ length: 32 }, (_, i) => {
  const frac = i / 31;
  const val = Math.sqrt(Math.max(0.015, 1 - frac));
  return {
    frac,
    x: DECAY_PL + frac * DECAY_INNER_W,
    y: DECAY_PT + (1 - val) * DECAY_INNER_H,
  };
});

const PEAK_PDF = normalPdf(0);
const STATIC_GAUSSIAN_BARS = Array.from({ length: 21 }, (_, i) => {
  const z = -2.5 + i * 0.25;
  return { z, density: normalPdf(z) / PEAK_PDF };
});

export function buildSmoothSvgPath(
  pts: { x: number; y: number }[],
  minY: number,
  maxY: number
): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} L${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`;
  }

  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);

    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

export function ArenaCharts({ market }: ArenaChartsProps) {
  const [timeframe, setTimeframe] = useState<TimeframeKey>("all");
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTabKey>("depth");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copiedProgram, setCopiedProgram] = useState<boolean>(false);

  const safeYes = safeProb(market.yesProb, 0.5);
  const safeInitialL = Math.max(0, safeNumber(market.initialL, 0));
  const safeFeeBps = safeNumber(market.feeBps, 35);

  const activeL = dynamicLiquidity(
    safeInitialL,
    market.remainingSec,
    market.totalDurationSec
  );

  const progressRatio = Math.min(
    0.98,
    Math.max(
      0.02,
      1 -
        safeNumber(market.remainingSec, 0) /
          Math.max(1, safeNumber(market.totalDurationSec, 1))
    )
  );

  // Sync final chart point with live yesProb and slice by timeframe
  const displayedPoints = useMemo<OddsPoint[]>(() => {
    const clean = market.history
      .filter((pt) => Number.isFinite(pt.yesProb))
      .map((pt, idx, arr) =>
        idx === arr.length - 1
          ? { ...pt, yesProb: safeYes }
          : { ...pt, yesProb: safeProb(pt.yesProb, safeYes) }
      );
    if (clean.length === 0) return [];
    if (clean.length <= 2) return clean;
    if (timeframe === "15m") return clean.slice(-Math.min(4, clean.length));
    if (timeframe === "1h") return clean.slice(-Math.min(6, clean.length));
    if (timeframe === "live") return clean.slice(-Math.min(7, clean.length));
    return clean;
  }, [market.history, safeYes, timeframe]);

  const activePoint =
    hoverIdx !== null && displayedPoints[hoverIdx]
      ? displayedPoints[hoverIdx]
      : displayedPoints[displayedPoints.length - 1];

  const openProb = displayedPoints[0]?.yesProb ?? safeYes;
  const activeProb = activePoint?.yesProb ?? safeYes;
  const deltaCents = (activeProb - openProb) * 100;

  // Main 224px chart geometry (0..1000 x 0..192 plot coordinates; labels sit outside in crisp HTML)
  const chartW = 1000;
  const chartH = 192;
  const padTop = 12;
  const padBottom = 12;
  const plotH = chartH - padTop - padBottom;

  const coords = useMemo(
    () =>
      displayedPoints.map((pt, idx) => ({
        xPct: (idx / Math.max(1, displayedPoints.length - 1)) * 100,
        yPct: ((padTop + (1 - pt.yesProb) * plotH) / chartH) * 100,
        x: (idx / Math.max(1, displayedPoints.length - 1)) * chartW,
        y: padTop + (1 - pt.yesProb) * plotH,
        point: pt,
      })),
    [displayedPoints, plotH]
  );

  const linePath = useMemo(
    () => buildSmoothSvgPath(coords, padTop, padTop + plotH),
    [coords, plotH]
  );
  const noCoords = useMemo(
    () =>
      coords.map((c) => ({
        x: c.x,
        y: padTop + c.point.yesProb * plotH,
      })),
    [coords, plotH]
  );
  const noLinePath = useMemo(
    () => buildSmoothSvgPath(noCoords, padTop, padTop + plotH),
    [noCoords, plotH]
  );
  const areaPath = useMemo(() => {
    if (coords.length === 0) return "";
    const first = coords[0];
    const last = coords[coords.length - 1];
    const bottomY = padTop + plotH;
    return `${linePath} L${last.x.toFixed(1)},${bottomY.toFixed(1)} L${first.x.toFixed(1)},${bottomY.toFixed(1)} Z`;
  }, [coords, linePath, plotH]);

  const activeCoord =
    hoverIdx !== null && coords[hoverIdx]
      ? coords[hoverIdx]
      : coords[coords.length - 1];

  const handleChartPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (coords.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const nearest = Math.round(relX * (coords.length - 1));
    setHoverIdx(nearest);
  };

  const handleChartKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (coords.length <= 1) return;
    const lastIdx = coords.length - 1;
    const current = hoverIdx ?? lastIdx;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setHoverIdx(Math.max(0, current - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setHoverIdx(Math.min(lastIdx, current + 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHoverIdx(lastIdx);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setHoverIdx(null);
    }
  };

  // Live pm-AMM Gaussian Execution Ladder via quoteBuyOutcome (skipped on non-depth tabs)
  const executionLadder = useMemo(() => {
    if (analyticsTab !== "depth") return [];
    return LADDER_ORDER_SIZES.map((size) => {
      const yesQuote = quoteBuyOutcome({
        side: "YES",
        usdcIn: size,
        currentYesProb: safeYes,
        activeL,
        feeBps: safeFeeBps,
      });
      const noQuote = quoteBuyOutcome({
        side: "NO",
        usdcIn: size,
        currentYesProb: safeYes,
        activeL,
        feeBps: safeFeeBps,
      });
      return { size, yesQuote, noQuote };
    });
  }, [analyticsTab, safeYes, activeL, safeFeeBps]);

  const xAxisLabels = useMemo(() => {
    if (coords.length <= 6) {
      return coords.map((c, idx) => ({ idx, label: c.point.t }));
    }
    const maxLabels = 6;
    const picked: { idx: number; label: string }[] = [];
    for (let i = 0; i < maxLabels; i++) {
      const idx = Math.round((i / (maxLabels - 1)) * (coords.length - 1));
      if (picked[picked.length - 1]?.idx !== idx) {
        picked.push({ idx, label: coords[idx].point.t });
      }
    }
    return picked;
  }, [coords]);

  // Dynamic L(t) decay curve + Gaussian depth profile (reuses static precomputed samples)
  const decayVisual = useMemo(() => {
    if (analyticsTab !== "depth") return null;

    const elapsedPts = STATIC_DECAY_SAMPLES.filter((s) => s.frac <= progressRatio);
    const remainingPts = STATIC_DECAY_SAMPLES.filter((s) => s.frac >= progressRatio);
    const curX = DECAY_PL + progressRatio * DECAY_INNER_W;
    const curY =
      DECAY_PT + (1 - Math.sqrt(Math.max(0.015, 1 - progressRatio))) * DECAY_INNER_H;

    const toLine = (pts: { x: number; y: number }[]) =>
      pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    const elapsedPath = toLine([...elapsedPts, { x: curX, y: curY }]);
    const remainingPath = toLine([{ x: curX, y: curY }, ...remainingPts]);

    const currentZ = normalInvCdf(safeYes);
    const gaussianBars = STATIC_GAUSSIAN_BARS.map((bar) => ({
      ...bar,
      isActive: Math.abs(bar.z - currentZ) < 0.14,
    }));

    return {
      w: DECAY_W,
      h: DECAY_H,
      pL: DECAY_PL,
      pR: DECAY_PR,
      pT: DECAY_PT,
      pB: DECAY_PB,
      curX,
      curY,
      elapsedPath,
      remainingPath,
      gaussianBars,
    };
  }, [analyticsTab, progressRatio, safeYes]);

  const handleCopyProgram = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(PREDICT_PROGRAM_ID).catch(() => {});
    }
    setCopiedProgram(true);
    setTimeout(() => setCopiedProgram(false), 2000);
  };

  const tooltipAlignRight = activeCoord ? activeCoord.x > chartW * 0.68 : false;
  const activeDepthRatio =
    safeInitialL > 0 ? Math.min(1, Math.max(0, activeL / safeInitialL)) : 0;
  const isPositiveDelta = deltaCents >= 0;

  return (
    <div className="space-y-4">
      {/* MAIN PROBABILITY CHART CENTERPIECE */}
      <section
        aria-label="Probability chart"
        className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
      >
        <div className="px-5 pt-4 pb-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
            <div className="flex items-baseline gap-2 min-w-32">
              <span className="op1-numeral font-light text-3xl sm:text-4xl text-[#4ade80]">
                {(activeProb * 100).toFixed(1)}
                <span className="text-lg font-light text-[#4ade80] ml-0.5">¢</span>
              </span>
              <span className="text-[13px] text-[var(--ink-muted)]">Yes</span>
            </div>

            <span
              className={`font-mono-num text-[13px] font-medium min-w-32 ${
                isPositiveDelta
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
              }`}
            >
              {isPositiveDelta ? "+" : ""}
              {deltaCents.toFixed(1)}¢ since open
            </span>

            <span className="font-mono-num text-[13px] text-[var(--no-text)] min-w-16">
              No {((1 - activeProb) * 100).toFixed(1)}¢
            </span>

            <Op1BoxTag tone="emerald" dot className="self-center">
              pm-AMM
            </Op1BoxTag>
          </div>

          <div
            role="tablist"
            aria-label="Chart timeframe"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--op1-screen)] border border-[var(--op1-border)]"
          >
            {(
              [
                { id: "15m", label: "15m" },
                { id: "1h", label: "1h" },
                { id: "live", label: "Live" },
                { id: "all", label: "All" },
              ] as const
            ).map((tf) => (
              <button
                key={tf.id}
                type="button"
                role="tab"
                aria-selected={timeframe === tf.id}
                onClick={() => {
                  setTimeframe(tf.id);
                  setHoverIdx(null);
                }}
                className={`h-9 sm:h-7 px-2.5 rounded-md text-[13px] font-mono-num font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  timeframe === tf.id
                    ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-2xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* 224px Tall Interactive OP-1 OLED Oscilloscope Probability Viewport */}
        <div
          className="px-4 py-3.5 select-none"
          onPointerLeave={() => setHoverIdx(null)}
        >
          <div className="op1-screen rounded-xl px-3.5 py-3">
          <div className="h-56 flex flex-col">
            {coords.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center rounded-lg border border-[var(--op1-border)] bg-[var(--op1-screen)] text-center px-4">
                <div className="text-sm font-medium text-[var(--ink-primary)]">
                  Price history unavailable
                </div>
                <div className="text-[13px] text-[var(--ink-muted)] mt-1">
                  Live spot odds are active at {(safeYes * 100).toFixed(1)}¢ Yes while historical ticks sync.
                </div>
              </div>
            ) : (
            <>
            <div className="flex-1 flex items-stretch gap-3 min-h-0">
              {/* Left Vertical OP-1 Probability LED Gauge */}
              <Op1LedMeter
                level={activeProb}
                segments={12}
                tone={isPositiveDelta ? "emerald" : "coral"}
                orientation="vertical"
                labelTop="Max"
                labelBottom="Min"
                className="hidden sm:inline-flex self-stretch py-0.5 shrink-0"
                ariaLabel={`Yes probability meter at ${(activeProb * 100).toFixed(1)} percent`}
              />

              {/* Interactive Plot Surface */}
              <div
                tabIndex={0}
                role="slider"
                aria-label="Inspect probability history"
                aria-valuemin={0}
                aria-valuemax={Math.max(0, coords.length - 1)}
                aria-valuenow={hoverIdx ?? Math.max(0, coords.length - 1)}
                aria-valuetext={
                  activeCoord
                    ? `${activeCoord.point.t}: Yes ${(activeCoord.point.yesProb * 100).toFixed(1)} cents`
                    : undefined
                }
                onKeyDown={handleChartKeyDown}
                onBlur={() => setHoverIdx(null)}
                className="relative flex-1 min-w-0 cursor-crosshair touch-pan-y rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                onPointerDown={handleChartPointer}
                onPointerMove={handleChartPointer}
              >
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-visible"
                  role="img"
                  aria-label={`Live Yes probability chart currently at ${(safeYes * 100).toFixed(1)} cents`}
                >
                  <defs>
                    <linearGradient id="kindredProbArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#4ade80" stopOpacity="0.14" />
                      <stop offset="100%" stopColor="#4ade80" stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {/* Crisp OLED Horizontal Grid: 75¢, 50¢, 25¢ */}
                  {[0.75, 0.5, 0.25].map((level) => {
                    const y = padTop + (1 - level) * plotH;
                    const isMid = level === 0.5;
                    return (
                      <line
                        key={level}
                        x1={0}
                        y1={y}
                        x2={chartW}
                        y2={y}
                        stroke={isMid ? "#2e3748" : "#1b2230"}
                        strokeDasharray={isMid ? "4 4" : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}

                  {/* Complementary 1.5px Coral-Red Inverse No Oscilloscope Trace */}
                  {noLinePath && (
                    <path
                      d={noLinePath}
                      fill="none"
                      stroke="#fb7185"
                      strokeOpacity="0.48"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  {/* Subtle Phosphor Wash + Crisp 1.5px Phosphor-Emerald Yes Trace */}
                  {areaPath && <path d={areaPath} fill="url(#kindredProbArea)" />}
                  {linePath && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke="#4ade80"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  {/* Vertical + Horizontal Hover Crosshair */}
                  {hoverIdx !== null && activeCoord && (
                    <g>
                      <line
                        x1={activeCoord.x}
                        y1={padTop}
                        x2={activeCoord.x}
                        y2={padTop + plotH}
                        stroke="rgba(244,247,250,0.28)"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                      <line
                        x1={0}
                        y1={activeCoord.y}
                        x2={chartW}
                        y2={activeCoord.y}
                        stroke="rgba(74,222,128,0.2)"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )}
                </svg>

                {/* Crisp Unstretched OP-1 Ringed Circular Cursor Nodes */}
                {coords.map((c, idx) => {
                  const isLast = idx === coords.length - 1;
                  const isHovered = hoverIdx === idx;
                  const hasEvent = Boolean(c.point.event);
                  if (!isLast && !isHovered && !hasEvent) return null;

                  return (
                    <span
                      key={`${c.point.t}-${idx}`}
                      aria-hidden="true"
                      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full flex items-center justify-center bg-[#07090d] ${
                        isHovered
                          ? "w-3.5 h-3.5 border-[1.5px] border-[#f4f7fa]"
                          : isLast
                            ? "w-3.5 h-3.5 border-[1.5px] border-[#4ade80]"
                            : "w-2.5 h-2.5 border border-[#60a5fa]"
                      }`}
                      style={{
                        left: `${c.xPct}%`,
                        top: `${c.yPct}%`,
                      }}
                    >
                      {(isHovered || isLast) && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isHovered ? "bg-[#f4f7fa]" : "bg-[#4ade80]"
                          }`}
                        />
                      )}
                    </span>
                  );
                })}

                {/* Floating OLED Hover Tooltip */}
                {hoverIdx !== null && activeCoord && (
                  <div
                    className="pointer-events-none absolute top-2 max-w-56 rounded-lg op1-screen shadow-md px-3 py-2 text-xs space-y-1 transition-opacity duration-150 z-10"
                    style={{
                      left: tooltipAlignRight
                        ? undefined
                        : `min(calc(${activeCoord.xPct}% + 12px), calc(100% - 176px))`,
                      right: tooltipAlignRight
                        ? `min(calc(${100 - activeCoord.xPct}% + 12px), calc(100% - 176px))`
                        : undefined,
                    }}
                  >
                    <div className="font-mono-num text-[var(--ink-muted)] truncate">
                      {activeCoord.point.t}
                    </div>
                    <div className="flex items-center gap-3 font-mono-num whitespace-nowrap">
                      <span className="text-[var(--yes-text)] font-medium">
                        Yes {(activeCoord.point.yesProb * 100).toFixed(1)}¢
                      </span>
                      <span className="text-[var(--no-text)] font-medium">
                        No {((1 - activeCoord.point.yesProb) * 100).toFixed(1)}¢
                      </span>
                    </div>
                    {activeCoord.point.event && (
                      <div className="text-[var(--ink-primary)] pt-1 border-t border-[var(--op1-border)] line-clamp-2 break-words">
                        {activeCoord.point.event}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Crisp Right-Aligned Y-Axis Labels (75¢, 50¢, 25¢) */}
              <div className="relative w-8 shrink-0 font-mono-num text-xs text-[var(--ink-muted)] text-right">
                {[0.75, 0.5, 0.25].map((level) => {
                  const topPct =
                    ((padTop + (1 - level) * plotH) / chartH) * 100;
                  return (
                    <span
                      key={level}
                      className="absolute right-0 -translate-y-1/2"
                      style={{ top: `${topPct}%` }}
                    >
                      {Math.round(level * 100)}¢
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Crisp Bottom X-Axis Labels (capped to <=6 ticks so long series never collide) */}
            <div className="pt-2 sm:pl-9 pr-11 flex items-center justify-between gap-2 font-mono-num text-xs text-[var(--ink-muted)]">
              {xAxisLabels.map((item) => (
                <span
                  key={`${item.label}-${item.idx}`}
                  className={`truncate ${
                    hoverIdx === item.idx
                      ? "text-[var(--ink-primary)] font-medium"
                      : ""
                  }`}
                >
                  {item.label}
                </span>
              ))}
            </div>
            </>
            )}
          </div>
          </div>
        </div>
      </section>

      {/* BOTTOM TABBED ANALYTICS CARD */}
      <section
        aria-label="Market analytics"
        className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="Analytics sections"
          className="px-5 border-b border-[var(--border-hairline)] flex items-center gap-6 overflow-x-auto scroll-strip"
        >
          {(
            [
              { id: "depth", label: "pm-AMM depth" },
              {
                id: "trades",
                label: "Recent trades",
                count: market.recentFills.length,
              },
              { id: "feed", label: "Live feed" },
              { id: "rules", label: "Rules & contract" },
            ] as const
          ).map((item) => {
            const isActive = analyticsTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setAnalyticsTab(item.id)}
                className={`py-3 text-sm font-medium border-b-2 whitespace-nowrap inline-flex items-center gap-2 transition-colors duration-150 rounded-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  isActive
                    ? "border-[var(--ink-primary)] text-[var(--ink-primary)]"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                }`}
              >
                <span>{item.label}</span>
                {"count" in item && (
                  <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Stable minimum height across all 4 tabs & async /api/sports/summary loads */}
        <div className="min-h-72">
        {/* TAB 1: pm-AMM DEPTH */}
        {analyticsTab === "depth" && decayVisual && (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
            {/* Left 55% (~7/12): Real Gaussian Slippage & Execution Ladder */}
            <div className="lg:col-span-7 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-[var(--ink-primary)]">
                  Execution ladder
                </h2>
                <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
                  Gaussian pm-AMM · {(market.feeBps / 100).toFixed(2)}% fee
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[13px] font-mono-num border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[var(--ink-muted)] font-sans">
                      <th className="py-2 text-left font-normal">Order size</th>
                      <th className="py-2 text-right font-normal">
                        Yes avg (impact)
                      </th>
                      <th className="py-2 text-right font-normal">
                        No avg (impact)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {executionLadder.map(({ size, yesQuote, noQuote }) => (
                      <tr
                        key={size}
                        className="hover:bg-[var(--bg-elevated)] transition-colors duration-150"
                      >
                        <td className="py-2.5 text-left text-[var(--ink-primary)] font-medium">
                          {formatWholeUsd(size)}
                        </td>
                        <td className="py-2.5 text-right">
                          <span className="text-[var(--yes-text)] font-medium">
                            {(yesQuote.avgPrice * 100).toFixed(2)}¢
                          </span>
                          <span className="text-[var(--ink-muted)] ml-2">
                            (+{yesQuote.priceImpactPct.toFixed(2)}%)
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <span className="text-[var(--no-text)] font-medium">
                            {(noQuote.avgPrice * 100).toFixed(2)}¢
                          </span>
                          <span className="text-[var(--ink-muted)] ml-2">
                            (+{noQuote.priceImpactPct.toFixed(2)}%)
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right 45% (~5/12): Dynamic L(t) Decay & Gaussian Depth */}
            <div className="lg:col-span-5 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-sm font-medium text-[var(--ink-primary)] truncate">
                      Dynamic depth L(t)
                    </h2>
                    <Op1BoxTag tone="cobalt">L(t) Decay</Op1BoxTag>
                  </div>
                  <span className="font-mono-num text-[13px] text-[#60a5fa] font-medium whitespace-nowrap">
                    {formatCompactUsd(activeL)} / {formatCompactUsd(safeInitialL)}
                  </span>
                </div>

                {/* Recessed OP-1 OLED L(t) = L_0 * sqrt((T-t)/(T-t_0)) Decay Viewport */}
                <div className="op1-screen rounded-xl p-3 flex items-stretch gap-3">
                  <Op1LedMeter
                    level={activeDepthRatio}
                    segments={10}
                    tone="cobalt"
                    orientation="vertical"
                    className="self-stretch shrink-0"
                    ariaLabel={`Remaining dynamic depth ${Math.round(activeDepthRatio * 100)} percent`}
                  />
                  <svg
                    viewBox={`0 0 ${decayVisual.w} ${decayVisual.h}`}
                    className="w-full h-28 overflow-visible min-w-0 flex-1"
                    role="img"
                    aria-label="Dynamic liquidity decay curve L(t)"
                  >
                    <line
                      x1={decayVisual.pL}
                      y1={decayVisual.h - decayVisual.pB}
                      x2={decayVisual.w - decayVisual.pR}
                      y2={decayVisual.h - decayVisual.pB}
                      stroke="#1b2230"
                    />
                    <path
                      d={decayVisual.elapsedPath}
                      fill="none"
                      stroke="#6c8cff"
                      strokeOpacity="0.45"
                      strokeWidth="1.5"
                      strokeDasharray="3 3"
                      strokeLinecap="round"
                    />
                    <path
                      d={decayVisual.remainingPath}
                      fill="none"
                      stroke="#4ade80"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    <line
                      x1={decayVisual.curX}
                      y1={decayVisual.pT}
                      x2={decayVisual.curX}
                      y2={decayVisual.h - decayVisual.pB}
                      stroke="rgba(96, 165, 250, 0.35)"
                      strokeDasharray="3 3"
                    />
                    <Op1CursorNode
                      cx={decayVisual.curX}
                      cy={decayVisual.curY}
                      tone="cobalt"
                      radius={4.8}
                    />
                    <text
                      x={decayVisual.pL}
                      y={decayVisual.h - 2}
                      fill="#8b97a8"
                      fontSize="11"
                      className="font-mono-num"
                    >
                      Open L₀
                    </text>
                    <text
                      x={decayVisual.w - decayVisual.pR}
                      y={decayVisual.h - 2}
                      textAnchor="end"
                      fill="#8b97a8"
                      fontSize="11"
                      className="font-mono-num"
                    >
                      Expiry T
                    </text>
                  </svg>
                </div>

                {/* Compact OP-1 Gaussian Depth Distribution Strip */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px] text-[var(--ink-muted)]">
                    <span>Gaussian concentration φ(z)</span>
                    <span className="font-mono-num">Peak at 50¢</span>
                  </div>
                  <div className="op1-screen rounded-lg px-2.5 py-2">
                    <div className="h-9 flex items-end gap-1" aria-hidden="true">
                      {decayVisual.gaussianBars.map((bar, idx) => (
                        <div
                          key={idx}
                          className="flex-1 rounded-xs"
                          style={{
                            height: `${Math.max(14, bar.density * 100)}%`,
                            backgroundColor: bar.isActive
                              ? "#f4f7fa"
                              : idx < 10
                                ? "#4ade80"
                                : "#60a5fa",
                            opacity: bar.isActive ? 0.98 : 0.32 + bar.density * 0.56,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-3 grid grid-cols-2 gap-3 text-[13px]">
                <div className="min-w-0">
                  <div className="text-[var(--ink-muted)]">Remaining depth</div>
                  <div className="flex items-baseline gap-1.5 mt-1 truncate">
                    <span className="op1-numeral font-light text-xl text-[#60a5fa]">
                      {formatCompactUsd(activeL)}
                    </span>
                    <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                      ({safeInitialL > 0 ? Math.min(100, Math.round((activeL / safeInitialL) * 100)) : 0}%)
                    </span>
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[var(--ink-muted)]">LP fee rate</div>
                  <div className="flex items-baseline gap-1.5 mt-1 truncate">
                    <span className="op1-numeral font-light text-xl text-[#f4f7fa]">
                      {(safeFeeBps / 100).toFixed(2)}%
                    </span>
                    <span className="font-mono-num text-xs text-[var(--ink-muted)]">
                      uniform LVR
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: RECENT TRADES */}
        {analyticsTab === "trades" && (
          <div className="p-5 overflow-x-auto">
            {market.recentFills.length === 0 ? (
              <div className="py-8 text-center space-y-1">
                <div className="text-sm font-medium text-[var(--ink-primary)]">
                  No fills recorded yet
                </div>
                <p className="text-xs text-[var(--ink-muted)]">
                  Trades executed against this pm-AMM pool appear here in real time.
                </p>
              </div>
            ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--ink-muted)]">
                  <th className="py-2 text-left font-normal">Time</th>
                  <th className="py-2 text-left font-normal">Side</th>
                  <th className="py-2 text-right font-normal">Price</th>
                  <th className="py-2 text-right font-normal">Size</th>
                  <th className="py-2 text-right font-normal">Trader</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono-num">
                {market.recentFills.map((fill) => (
                  <tr
                    key={fill.id}
                    className="hover:bg-[var(--bg-elevated)] transition-colors duration-150"
                  >
                    <td className="py-2.5 text-left text-[var(--ink-muted)] whitespace-nowrap">
                      {fill.timeAgo}
                    </td>
                    <td className="py-2.5 text-left font-sans whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          fill.side === "YES"
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }`}
                      >
                        {fill.side === "YES" ? "Yes" : "No"}
                      </span>
                    </td>
                    <td className="py-2.5 text-right text-[var(--ink-primary)] whitespace-nowrap">
                      {safeNumber(fill.priceCents, 50).toFixed(1)}¢
                    </td>
                    <td
                      title={`$${Math.round(safeNumber(fill.usdc, 0)).toLocaleString("en-US")} USDC`}
                      className="py-2.5 text-right text-[var(--ink-primary)] font-medium whitespace-nowrap"
                    >
                      {safeNumber(fill.usdc, 0) >= 1_000_000
                        ? formatCompactUsd(fill.usdc)
                        : formatWholeUsd(fill.usdc)}
                    </td>
                    <td
                      title={fill.wallet}
                      className="py-2.5 pl-3 text-right text-[var(--ink-secondary)] max-w-36 truncate"
                    >
                      {fill.wallet}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
          </div>
        )}

        {/* TAB 3: LIVE FEED */}
        {analyticsTab === "feed" && (
          <div className="p-5">
            {market.liveFeed.kind === "sports" && (
              <FeedEventList
                items={market.liveFeed.playByPlay.map((item) => ({
                  stamp: item.clock,
                  text: item.text,
                  deltaSide: item.deltaSide,
                }))}
                stampMinWidthClass="min-w-14"
                emptyTitle="No play-by-play events yet"
                emptyBody="Live scoring plays and possession updates stream here once the match begins."
              />
            )}

            {market.liveFeed.kind === "poker" && (
              <FeedEventList
                items={market.liveFeed.tableUpdates.map((item) => ({
                  stamp: item.hand,
                  text: item.text,
                  deltaSide: item.deltaSide,
                }))}
                stampMinWidthClass="min-w-16"
                emptyTitle="No table hand updates yet"
                emptyBody="Feature-table chip swings and key pots will appear here as hands conclude."
              />
            )}

            {market.liveFeed.kind === "esports" && (
              <FeedEventList
                items={market.liveFeed.events.map((ev) => ({
                  stamp: ev.clock,
                  text: ev.text,
                  deltaSide: ev.deltaSide,
                }))}
                stampMinWidthClass="min-w-14"
                emptyTitle="No map objectives logged yet"
                emptyBody="Turrets, dragons, and gold swings will stream here during live play."
              />
            )}

            {market.liveFeed.kind === "tokens" && (
              <div className="divide-y divide-[var(--border-hairline)] text-xs">
                <div className="py-3 first:pt-0 flex items-center justify-between gap-4">
                  <span
                    title={`${market.liveFeed.assetA.name} (${market.liveFeed.assetA.symbol}) spot return`}
                    className="text-[var(--ink-secondary)] min-w-0 truncate"
                  >
                    {market.liveFeed.assetA.name} ({market.liveFeed.assetA.symbol}) spot return
                  </span>
                  <span
                    className={`font-mono-num font-medium shrink-0 whitespace-nowrap ${
                      safeNumber(market.liveFeed.assetA.changePct) >= 0
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--no-text)]"
                    }`}
                  >
                    {formatSignedPct(market.liveFeed.assetA.changePct, 2)}
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span
                    title={`${market.liveFeed.assetB.name} (${market.liveFeed.assetB.symbol}) spot return`}
                    className="text-[var(--ink-secondary)] min-w-0 truncate"
                  >
                    {market.liveFeed.assetB.name} ({market.liveFeed.assetB.symbol}) spot return
                  </span>
                  <span
                    className={`font-mono-num font-medium shrink-0 whitespace-nowrap ${
                      safeNumber(market.liveFeed.assetB.changePct) >= 0
                        ? "text-[var(--yes-text)]"
                        : "text-[var(--no-text)]"
                    }`}
                  >
                    {formatSignedPct(market.liveFeed.assetB.changePct, 2)}
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-secondary)] min-w-0 truncate">
                    Live return spread &amp; realized volatility
                  </span>
                  <span className="font-mono-num text-[var(--ink-primary)] shrink-0 whitespace-nowrap">
                    {formatSignedPct(
                      safeNumber(market.liveFeed.assetA.changePct) -
                        safeNumber(market.liveFeed.assetB.changePct),
                      2
                    )}{" "}
                    · σ {Math.round(safeNumber(market.liveFeed.realizedVolPct))}%
                  </span>
                </div>
                <div className="py-3 last:pb-0 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-muted)] shrink-0">
                    Venue &amp; oracle feed
                  </span>
                  <span
                    title={`${market.liveFeed.dexVenue} · Data by CoinGecko API`}
                    className="text-[var(--ink-secondary)] min-w-0 truncate text-right"
                  >
                    {market.liveFeed.dexVenue || "Solana DEX"} · Data by CoinGecko API
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: RULES & CONTRACT */}
        {analyticsTab === "rules" && (
          <div className="p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--ink-muted)]">
                Settlement rule
              </div>
              <p className="text-sm text-[var(--ink-secondary)] leading-relaxed break-words">
                {market.resolutionRule?.trim() ||
                  "Resolution criteria pending oracle confirmation prior to settlement."}
              </p>
            </div>

            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2.5 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">
                  <span translate="no">PREDICT</span> pm-AMM program ID
                </span>
                <div className="inline-flex items-center gap-2">
                  <span translate="no" className="font-mono-num text-[var(--ink-primary)] break-all">
                    {PREDICT_PROGRAM_ID}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyProgram}
                    aria-label="Copy program ID"
                    className="btn-crisp h-9 w-9 sm:h-7 sm:w-7 inline-flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                  >
                    {copiedProgram ? (
                      <Check className="w-4 h-4 text-[var(--yes-text)]" strokeWidth={1.5} aria-hidden="true" />
                    ) : (
                      <Copy className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Market account PDA</span>
                <span translate="no" className="font-mono-num text-[var(--ink-secondary)]">
                  {market.isOnchain && market.onchainMarketPda
                    ? market.onchainMarketPda
                    : "Paper · Ref (not deployed on-chain)"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">AMM invariant</span>
                <span className="font-mono-num text-[var(--ink-secondary)]">
                  L(t) = L₀√((T − t)/(T − t₀))
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Price &amp; volatility data</span>
                <a
                  href={COINGECKO_ATTRIBUTION_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] underline-offset-4 hover:underline"
                >
                  Data by CoinGecko API
                </a>
              </div>
            </div>
          </div>
        )}
        </div>
      </section>
    </div>
  );
}

function FeedEventList({
  items,
  stampMinWidthClass,
  emptyTitle,
  emptyBody,
}: {
  items: { stamp: string; text: string; deltaSide: "YES" | "NO" | "NEUTRAL" }[];
  stampMinWidthClass: string;
  emptyTitle: string;
  emptyBody: string;
}) {
  if (items.length === 0) {
    return (
      <div className="py-8 text-center space-y-1">
        <div className="text-sm font-medium text-[var(--ink-primary)]">{emptyTitle}</div>
        <p className="text-xs text-[var(--ink-muted)]">{emptyBody}</p>
      </div>
    );
  }
  return (
    <div className="divide-y divide-[var(--border-hairline)]">
      {items.map((item, idx) => (
        <div
          key={idx}
          className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4 text-xs"
        >
          <div className="flex items-baseline gap-4 min-w-0 flex-1">
            <span
              className={`font-mono-num text-[var(--ink-muted)] ${stampMinWidthClass} shrink-0`}
            >
              {item.stamp}
            </span>
            <span className="text-[var(--ink-secondary)] min-w-0 break-words leading-relaxed">
              {item.text.replace(/\.$/, "")}
            </span>
          </div>
          {item.deltaSide !== "NEUTRAL" && (
            <span
              className={`font-mono-num text-xs font-medium shrink-0 ${
                item.deltaSide === "YES" ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
              }`}
            >
              {item.deltaSide === "YES" ? "+Yes" : "+No"}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
