"use client";

import React, { useMemo, useState } from "react";
import { Copy, Check } from "lucide-react";
import { KindredMarket, OddsPoint, PREDICT_PROGRAM_ID } from "@/data/markets";
import {
  dynamicLiquidity,
  normalInvCdf,
  normalPdf,
  quoteBuyOutcome,
} from "@/lib/pm-amm";

interface ArenaChartsProps {
  market: KindredMarket;
}

type TimeframeKey = "15m" | "1h" | "live" | "all";
type AnalyticsTabKey = "depth" | "trades" | "feed" | "rules";

const LADDER_ORDER_SIZES = [100, 500, 2500, 10000, 25000] as const;

function formatCompactUsd(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(0)}`;
}

function formatWholeUsd(amount: number): string {
  return `$${Math.round(amount).toLocaleString("en-US")}`;
}

function buildSmoothSvgPath(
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

  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );

  const progressRatio = Math.min(
    0.98,
    Math.max(0.02, 1 - market.remainingSec / Math.max(1, market.totalDurationSec))
  );

  // Sync final chart point with live yesProb and slice by timeframe
  const displayedPoints = useMemo<OddsPoint[]>(() => {
    const base = market.history.map((pt, idx) =>
      idx === market.history.length - 1 ? { ...pt, yesProb: market.yesProb } : pt
    );
    if (base.length <= 2) return base;
    if (timeframe === "15m") return base.slice(-Math.min(4, base.length));
    if (timeframe === "1h") return base.slice(-Math.min(6, base.length));
    if (timeframe === "live") return base.slice(-Math.min(7, base.length));
    return base;
  }, [market.history, market.yesProb, timeframe]);

  const activePoint =
    hoverIdx !== null && displayedPoints[hoverIdx]
      ? displayedPoints[hoverIdx]
      : displayedPoints[displayedPoints.length - 1];

  const openProb = displayedPoints[0]?.yesProb ?? market.yesProb;
  const activeProb = activePoint?.yesProb ?? market.yesProb;
  const deltaCents = (activeProb - openProb) * 100;

  // Main 300px chart geometry (0..1000 x 0..300 plot coordinates; labels sit outside in crisp HTML)
  const chartW = 1000;
  const chartH = 264;
  const padTop = 14;
  const padBottom = 14;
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

  const handleChartMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (coords.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const nearest = Math.round(relX * (coords.length - 1));
    setHoverIdx(nearest);
  };

  // Live pm-AMM Gaussian Execution Ladder via quoteBuyOutcome
  const executionLadder = useMemo(() => {
    return LADDER_ORDER_SIZES.map((size) => {
      const yesQuote = quoteBuyOutcome({
        side: "YES",
        usdcIn: size,
        currentYesProb: market.yesProb,
        activeL,
        feeBps: market.feeBps,
      });
      const noQuote = quoteBuyOutcome({
        side: "NO",
        usdcIn: size,
        currentYesProb: market.yesProb,
        activeL,
        feeBps: market.feeBps,
      });
      return { size, yesQuote, noQuote };
    });
  }, [market.yesProb, activeL, market.feeBps]);

  // Dynamic L(t) decay curve + Gaussian depth profile
  const decayVisual = useMemo(() => {
    const w = 360;
    const h = 112;
    const pL = 8;
    const pR = 8;
    const pT = 12;
    const pB = 18;
    const innerW = w - pL - pR;
    const innerH = h - pT - pB;

    const samples = Array.from({ length: 32 }, (_, i) => {
      const frac = i / 31;
      const val = Math.sqrt(Math.max(0.015, 1 - frac));
      return {
        frac,
        x: pL + frac * innerW,
        y: pT + (1 - val) * innerH,
      };
    });

    const elapsedPts = samples.filter((s) => s.frac <= progressRatio);
    const remainingPts = samples.filter((s) => s.frac >= progressRatio);
    const curX = pL + progressRatio * innerW;
    const curY =
      pT + (1 - Math.sqrt(Math.max(0.015, 1 - progressRatio))) * innerH;

    const toLine = (pts: { x: number; y: number }[]) =>
      pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    const elapsedPath = toLine([...elapsedPts, { x: curX, y: curY }]);
    const remainingPath = toLine([{ x: curX, y: curY }, ...remainingPts]);

    const currentZ = normalInvCdf(market.yesProb);
    const gaussianBars = Array.from({ length: 21 }, (_, i) => {
      const z = -2.5 + i * 0.25;
      const density = normalPdf(z) / normalPdf(0);
      const isActive = Math.abs(z - currentZ) < 0.14;
      return { z, density, isActive };
    });

    return {
      w,
      h,
      pL,
      pR,
      pT,
      pB,
      curX,
      curY,
      elapsedPath,
      remainingPath,
      gaussianBars,
    };
  }, [progressRatio, market.yesProb]);

  const handleCopyProgram = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(PREDICT_PROGRAM_ID).catch(() => {});
    }
    setCopiedProgram(true);
    setTimeout(() => setCopiedProgram(false), 2000);
  };

  const tooltipAlignRight = activeCoord ? activeCoord.x > chartW * 0.68 : false;

  return (
    <div className="space-y-4">
      {/* MAIN PROBABILITY CHART CENTERPIECE */}
      <section
        aria-label="Probability chart"
        className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden"
      >
        <div className="px-5 pt-4 pb-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <div className="flex items-baseline gap-2">
              <span className="font-mono tabular-nums text-[28px] leading-none font-medium text-[var(--yes-text)]">
                {(activeProb * 100).toFixed(1)}¢
              </span>
              <span className="text-xs text-[var(--ink-muted)]">Yes</span>
            </div>

            <span
              className={`font-mono tabular-nums text-xs font-medium ${
                deltaCents >= 0
                  ? "text-[var(--yes-text)]"
                  : "text-[var(--no-text)]"
              }`}
            >
              {deltaCents >= 0 ? "+" : ""}
              {deltaCents.toFixed(1)}¢ since open
            </span>

            <span className="font-mono tabular-nums text-xs text-[var(--ink-secondary)]">
              No {((1 - activeProb) * 100).toFixed(1)}¢
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Chart timeframe"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-void)] border border-[var(--border-hairline)]"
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
                className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors duration-150 ${
                  timeframe === tf.id
                    ? "bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* 300px Tall Interactive SVG Probability Chart */}
        <div
          className="px-5 pt-4 pb-4 select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <div className="h-[300px] flex flex-col">
            <div className="flex-1 flex items-stretch gap-3 min-h-0">
              {/* Interactive Plot Surface */}
              <div
                className="relative flex-1 min-w-0 cursor-crosshair"
                onMouseMove={handleChartMouseMove}
              >
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-visible"
                  role="img"
                  aria-label={`Live Yes probability chart currently at ${(market.yesProb * 100).toFixed(1)} cents`}
                >
                  <defs>
                    <linearGradient id="kindredProbArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2eb88a" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#2eb88a" stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {/* Muted Horizontal Grid: 75¢, 50¢, 25¢ */}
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
                        stroke={
                          isMid
                            ? "rgba(232, 238, 248, 0.12)"
                            : "rgba(232, 238, 248, 0.06)"
                        }
                        strokeDasharray={isMid ? "4 4" : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}

                  {/* Gradient Area Fade + Smooth Emerald Line */}
                  {areaPath && <path d={areaPath} fill="url(#kindredProbArea)" />}
                  {linePath && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke="#2eb88a"
                      strokeWidth="2"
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
                        stroke="rgba(232, 238, 248, 0.22)"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                      <line
                        x1={0}
                        y1={activeCoord.y}
                        x2={chartW}
                        y2={activeCoord.y}
                        stroke="rgba(232, 238, 248, 0.10)"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )}
                </svg>

                {/* Crisp Unstretched Circular Marker Dots */}
                {coords.map((c, idx) => {
                  const isLast = idx === coords.length - 1;
                  const isHovered = hoverIdx === idx;
                  const hasEvent = Boolean(c.point.event);
                  if (!isLast && !isHovered && !hasEvent) return null;

                  return (
                    <span
                      key={`${c.point.t}-${idx}`}
                      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${
                        isHovered
                          ? "w-2.5 h-2.5 bg-[var(--yes-text)] ring-2 ring-[var(--bg-surface)]"
                          : isLast
                            ? "w-2 h-2 bg-[var(--yes-text)] ring-2 ring-[var(--bg-surface)]"
                            : "w-2 h-2 bg-[var(--bg-surface)] border border-[var(--yes)]"
                      }`}
                      style={{
                        left: `${c.xPct}%`,
                        top: `${c.yPct}%`,
                      }}
                    />
                  );
                })}

                {/* Floating Hover Tooltip */}
                {hoverIdx !== null && activeCoord && (
                  <div
                    className="pointer-events-none absolute top-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] px-3 py-2 text-xs space-y-1 transition-opacity duration-150 z-10"
                    style={{
                      left: tooltipAlignRight
                        ? undefined
                        : `min(calc(${activeCoord.xPct}% + 12px), calc(100% - 176px))`,
                      right: tooltipAlignRight
                        ? `min(calc(${100 - activeCoord.xPct}% + 12px), calc(100% - 176px))`
                        : undefined,
                    }}
                  >
                    <div className="font-mono tabular-nums text-[var(--ink-muted)]">
                      {activeCoord.point.t}
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="text-[var(--yes-text)] font-medium">
                        Yes {(activeCoord.point.yesProb * 100).toFixed(1)}¢
                      </span>
                      <span className="text-[var(--no-text)] font-medium">
                        No {((1 - activeCoord.point.yesProb) * 100).toFixed(1)}¢
                      </span>
                    </div>
                    {activeCoord.point.event && (
                      <div className="text-[var(--ink-primary)] pt-1 border-t border-[var(--border-hairline)]">
                        {activeCoord.point.event}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Crisp Right-Aligned Y-Axis Labels (75¢, 50¢, 25¢) */}
              <div className="relative w-8 shrink-0 font-mono tabular-nums text-xs text-[var(--ink-muted)] text-right">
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

            {/* Crisp Bottom X-Axis Labels */}
            <div className="pt-2 pr-11 flex items-center justify-between font-mono tabular-nums text-xs text-[var(--ink-muted)]">
              {coords.map((c, idx) => (
                <span
                  key={`${c.point.t}-${idx}`}
                  className={
                    hoverIdx === idx
                      ? "text-[var(--ink-primary)] font-medium"
                      : undefined
                  }
                >
                  {c.point.t}
                </span>
              ))}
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
          className="px-5 border-b border-[var(--border-hairline)] flex items-center gap-6 overflow-x-auto"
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
                className={`py-3 text-sm border-b-2 whitespace-nowrap inline-flex items-center gap-2 transition-colors duration-150 ${
                  isActive
                    ? "border-[var(--ink-primary)] text-[var(--ink-primary)] font-medium"
                    : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] font-normal"
                }`}
              >
                <span>{item.label}</span>
                {"count" in item && (
                  <span className="font-mono tabular-nums text-xs text-[var(--ink-muted)]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: pm-AMM DEPTH */}
        {analyticsTab === "depth" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
            {/* Left 55% (~7/12): Real Gaussian Slippage & Execution Ladder */}
            <div className="lg:col-span-7 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-[var(--ink-primary)]">
                  Execution ladder
                </h2>
                <span className="font-mono tabular-nums text-xs text-[var(--ink-muted)]">
                  Gaussian pm-AMM · {(market.feeBps / 100).toFixed(2)}% fee
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono tabular-nums border-collapse">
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
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-[var(--ink-primary)]">
                    Dynamic depth L(t)
                  </h2>
                  <span className="font-mono tabular-nums text-xs text-[var(--kindred-lamb)] font-medium">
                    {formatCompactUsd(activeL)} / {formatCompactUsd(market.initialL)}
                  </span>
                </div>

                {/* L(t) = L_0 * sqrt((T-t)/(T-t_0)) Decay SVG */}
                <svg
                  viewBox={`0 0 ${decayVisual.w} ${decayVisual.h}`}
                  className="w-full h-28 overflow-visible"
                  role="img"
                  aria-label="Dynamic liquidity decay curve L(t)"
                >
                  <line
                    x1={decayVisual.pL}
                    y1={decayVisual.h - decayVisual.pB}
                    x2={decayVisual.w - decayVisual.pR}
                    y2={decayVisual.h - decayVisual.pB}
                    stroke="rgba(232, 238, 248, 0.08)"
                  />
                  <path
                    d={decayVisual.elapsedPath}
                    fill="none"
                    stroke="#8b7cf6"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <path
                    d={decayVisual.remainingPath}
                    fill="none"
                    stroke="#7ee8df"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <line
                    x1={decayVisual.curX}
                    y1={decayVisual.pT}
                    x2={decayVisual.curX}
                    y2={decayVisual.h - decayVisual.pB}
                    stroke="rgba(126, 232, 223, 0.35)"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={decayVisual.curX}
                    cy={decayVisual.curY}
                    r="4"
                    fill="#7ee8df"
                    stroke="#11141d"
                    strokeWidth="1.5"
                  />
                  <text
                    x={decayVisual.pL}
                    y={decayVisual.h - 2}
                    fill="#687185"
                    fontSize="10"
                    className="font-mono"
                  >
                    Open L₀
                  </text>
                  <text
                    x={decayVisual.w - decayVisual.pR}
                    y={decayVisual.h - 2}
                    textAnchor="end"
                    fill="#687185"
                    fontSize="10"
                    className="font-mono"
                  >
                    Expiry T
                  </text>
                </svg>

                {/* Compact Gaussian Depth Distribution Strip */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                    <span>Gaussian concentration φ(z)</span>
                    <span className="font-mono tabular-nums">Peak at 50¢</span>
                  </div>
                  <div className="h-10 flex items-end gap-1">
                    {decayVisual.gaussianBars.map((bar, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-xs"
                        style={{
                          height: `${Math.max(14, bar.density * 100)}%`,
                          backgroundColor: bar.isActive
                            ? "#eef1f7"
                            : idx < 10
                              ? "#7ee8df"
                              : "#8b7cf6",
                          opacity: bar.isActive ? 0.95 : 0.25 + bar.density * 0.45,
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-3 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[var(--ink-muted)]">Remaining depth</div>
                  <div className="font-mono tabular-nums text-sm font-medium text-[var(--kindred-lamb)] mt-0.5">
                    {formatCompactUsd(activeL)}{" "}
                    <span className="text-xs text-[var(--ink-muted)] font-normal">
                      ({Math.round((activeL / Math.max(1, market.initialL)) * 100)}%)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[var(--ink-muted)]">LP fee rate</div>
                  <div className="font-mono tabular-nums text-sm font-medium text-[var(--ink-primary)] mt-0.5">
                    {(market.feeBps / 100).toFixed(2)}%{" "}
                    <span className="text-xs text-[var(--ink-muted)] font-normal">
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
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono tabular-nums">
                {market.recentFills.map((fill) => (
                  <tr
                    key={fill.id}
                    className="hover:bg-[var(--bg-elevated)] transition-colors duration-150"
                  >
                    <td className="py-2.5 text-left text-[var(--ink-muted)]">
                      {fill.timeAgo}
                    </td>
                    <td className="py-2.5 text-left font-sans">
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
                    <td className="py-2.5 text-right text-[var(--ink-primary)]">
                      {fill.priceCents.toFixed(1)}¢
                    </td>
                    <td className="py-2.5 text-right text-[var(--ink-primary)] font-medium">
                      {formatWholeUsd(fill.usdc)}
                    </td>
                    <td className="py-2.5 text-right text-[var(--ink-secondary)]">
                      {fill.wallet}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: LIVE FEED */}
        {analyticsTab === "feed" && (
          <div className="p-5">
            {market.liveFeed.kind === "sports" && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {market.liveFeed.playByPlay.map((item, idx) => (
                  <div
                    key={idx}
                    className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-baseline gap-4 min-w-0">
                      <span className="font-mono tabular-nums text-[var(--ink-muted)] w-12 shrink-0">
                        {item.clock}
                      </span>
                      <span className="text-[var(--ink-secondary)]">
                        {item.text.replace(/\.$/, "")}
                      </span>
                    </div>
                    {item.deltaSide !== "NEUTRAL" && (
                      <span
                        className={`font-mono text-xs font-medium shrink-0 ${
                          item.deltaSide === "YES"
                            ? "text-[var(--yes-text)]"
                            : "text-[var(--no-text)]"
                        }`}
                      >
                        {item.deltaSide === "YES" ? "+Yes" : "+No"}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {market.liveFeed.kind === "poker" && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {market.liveFeed.tableUpdates.map((item, idx) => (
                  <div
                    key={idx}
                    className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-baseline gap-4 min-w-0">
                      <span className="font-mono tabular-nums text-[var(--ink-muted)] w-16 shrink-0">
                        {item.hand}
                      </span>
                      <span className="text-[var(--ink-secondary)]">
                        {item.text.replace(/\.$/, "")}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-xs font-medium shrink-0 ${
                        item.deltaSide === "YES"
                          ? "text-[var(--yes-text)]"
                          : "text-[var(--no-text)]"
                      }`}
                    >
                      {item.deltaSide === "YES" ? "+Yes" : "+No"}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {market.liveFeed.kind === "esports" && (
              <div className="divide-y divide-[var(--border-hairline)]">
                {market.liveFeed.events.map((ev, idx) => (
                  <div
                    key={idx}
                    className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-baseline gap-4 min-w-0">
                      <span className="font-mono tabular-nums text-[var(--ink-muted)] w-12 shrink-0">
                        {ev.clock}
                      </span>
                      <span className="text-[var(--ink-secondary)]">
                        {ev.text.replace(/\.$/, "")}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-xs font-medium shrink-0 ${
                        ev.deltaSide === "YES"
                          ? "text-[var(--yes-text)]"
                          : "text-[var(--no-text)]"
                      }`}
                    >
                      {ev.deltaSide === "YES" ? "+Yes" : "+No"}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {market.liveFeed.kind === "tokens" && (
              <div className="divide-y divide-[var(--border-hairline)] text-xs">
                <div className="py-3 first:pt-0 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-secondary)]">
                    {market.liveFeed.assetA.name} ({market.liveFeed.assetA.symbol}) spot return
                  </span>
                  <span className="font-mono tabular-nums font-medium text-[var(--yes-text)]">
                    {market.liveFeed.assetA.changePct >= 0 ? "+" : ""}
                    {market.liveFeed.assetA.changePct.toFixed(2)}%
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-secondary)]">
                    {market.liveFeed.assetB.name} ({market.liveFeed.assetB.symbol}) spot return
                  </span>
                  <span className="font-mono tabular-nums font-medium text-[var(--no-text)]">
                    {market.liveFeed.assetB.changePct >= 0 ? "+" : ""}
                    {market.liveFeed.assetB.changePct.toFixed(2)}%
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-secondary)]">
                    Live return spread &amp; realized volatility
                  </span>
                  <span className="font-mono tabular-nums text-[var(--ink-primary)]">
                    {market.liveFeed.assetA.changePct - market.liveFeed.assetB.changePct >= 0
                      ? "+"
                      : ""}
                    {(
                      market.liveFeed.assetA.changePct -
                      market.liveFeed.assetB.changePct
                    ).toFixed(2)}
                    % · σ {market.liveFeed.realizedVolPct}%
                  </span>
                </div>
                <div className="py-3 last:pb-0 flex items-center justify-between gap-4">
                  <span className="text-[var(--ink-muted)]">
                    Venue &amp; oracle feed
                  </span>
                  <span className="text-[var(--ink-secondary)]">
                    {market.liveFeed.dexVenue} · Data by CoinGecko API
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
              <p className="text-sm text-[var(--ink-secondary)] leading-relaxed">
                {market.resolutionRule}
              </p>
            </div>

            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">
                  PREDICT pm-AMM program ID
                </span>
                <div className="inline-flex items-center gap-2">
                  <span className="font-mono text-[var(--ink-primary)] break-all">
                    {PREDICT_PROGRAM_ID}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyProgram}
                    aria-label="Copy program ID"
                    className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)] transition-colors duration-150"
                  >
                    {copiedProgram ? (
                      <Check className="w-4 h-4 text-[var(--yes-text)]" strokeWidth={1.5} />
                    ) : (
                      <Copy className="w-4 h-4" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Market account PDA</span>
                <span className="font-mono text-[var(--ink-secondary)]">
                  {market.programPda}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">AMM invariant</span>
                <span className="font-mono text-[var(--ink-secondary)]">
                  L(t) = L₀√((T − t)/(T − t₀))
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-muted)]">Price &amp; volatility data</span>
                <span className="text-[var(--ink-secondary)]">
                  Data by CoinGecko API
                </span>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
