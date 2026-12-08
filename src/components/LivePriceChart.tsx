"use client";

import { memo, useEffect, useId, useMemo, useRef } from "react";
import {
  formatLiveSpotPrice,
  type LiveAssetSymbol,
  type LiveAssetTick,
} from "@/lib/live-price-stream";
import {
  useLiveSpotMap,
  useLiveSpotTick,
  useLiveWsConnected,
} from "@/lib/live-price-store";
import { AssetBadge } from "./MarketAvatar";
import { Op1BoxTag } from "./Op1Primitives";

const ASSET_CHART_COLORS: Record<
  LiveAssetSymbol,
  { stroke: string; label: string }
> = {
  BTC: { stroke: "#fb923c", label: "BTC/USD" },
  ETH: { stroke: "#60a5fa", label: "ETH/USD" },
  SOL: { stroke: "#4ade80", label: "SOL/USD" },
  GOLD: { stroke: "#fbbf24", label: "GOLD/USD" },
};

const TICKER_ORDER: LiveAssetSymbol[] = ["BTC", "ETH", "SOL", "GOLD"];

function formatClockTime(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatSignedPriceDelta(symbol: LiveAssetSymbol, delta: number): string {
  const abs = Math.abs(delta);
  const digits = symbol === "SOL" ? (abs < 1 ? 3 : 2) : 2;
  return `$${abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export const LiveMiniSparkline = memo(function LiveMiniSparkline({
  symbol,
  tick: externalTick,
  width = 64,
  height = 20,
}: {
  symbol?: LiveAssetSymbol;
  tick?: LiveAssetTick;
  width?: number;
  height?: number;
}) {
  const subscribedTick = useLiveSpotTick(externalTick ? null : symbol);
  const tick = externalTick ?? subscribedTick;
  const color = tick ? ASSET_CHART_COLORS[tick.symbol].stroke : "#60a5fa";
  const points = tick?.history ?? [];

  if (points.length === 0) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="shrink-0 opacity-40"
        aria-hidden="true"
      >
        <line
          x1="2"
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke="#2e3748"
          strokeWidth="1.2"
          strokeDasharray="2 3"
        />
      </svg>
    );
  }

  let minVal = points[0].price;
  let maxVal = points[0].price;
  for (let i = 1; i < points.length; i += 1) {
    const v = points[i].price;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  const pad = Math.max((maxVal - minVal) * 0.25, points[0].price * 0.0001);
  const lo = minVal - pad;
  const hi = maxVal + pad;
  const span = Math.max(hi - lo, 1e-9);

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? width - 5
        : 3 + (idx / (points.length - 1)) * (width - 8);
    const y = height - 3 - ((p.price - lo) / span) * (height - 6);
    return { x, y };
  });

  const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const tip = coords[coords.length - 1];
  const refY =
    tick && tick.sessionOpenPrice > 0
      ? height - 3 - ((tick.sessionOpenPrice - lo) / span) * (height - 6)
      : height / 2;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <line
        x1="2"
        y1={Math.min(height - 2, Math.max(2, refY))}
        x2={width - 4}
        y2={Math.min(height - 2, Math.max(2, refY))}
        stroke="rgba(148, 163, 184, 0.26)"
        strokeWidth="0.9"
        strokeDasharray="2 2"
      />
      {coords.length >= 2 && (
        <polyline
          points={poly}
          fill="none"
          stroke={color}
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <circle cx={tip.x} cy={tip.y} r="4" fill={color} fillOpacity="0.22" />
      <circle cx={tip.x} cy={tip.y} r="2" fill={color} />
    </svg>
  );
});

export const LiveSpotInlinePill = memo(function LiveSpotInlinePill({
  symbol,
  strikeLow,
  strikeHigh,
}: {
  symbol: LiveAssetSymbol;
  strikeLow: number;
  strikeHigh: number;
}) {
  const liveTick = useLiveSpotTick(symbol);
  if (!liveTick) return null;

  const inCorridor =
    liveTick.price >= strikeLow && liveTick.price <= strikeHigh;
  const flashClass =
    liveTick.direction === "up"
      ? "tick-flash-up"
      : liveTick.direction === "down"
        ? "tick-flash-down"
        : "";

  return (
    <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--op1-screen)] border border-[var(--op1-border)] font-mono-num text-[13px]">
      <span className="text-[var(--ink-muted)]">Spot</span>
      <span
        key={`rng-spot-${liveTick.tickSeq}`}
        className={`font-semibold text-[var(--ink-primary)] ${flashClass}`}
      >
        {formatLiveSpotPrice(symbol, liveTick.price)}
      </span>
      <span
        className={
          inCorridor ? "text-[var(--yes-text)]" : "text-[var(--ink-muted)]"
        }
      >
        {inCorridor
          ? "In range"
          : liveTick.price < strikeLow
            ? "Below K₁"
            : "Above K₂"}
      </span>
      <LiveMiniSparkline tick={liveTick} width={44} height={16} />
    </div>
  );
});

export const LiveMicroTokenRow = memo(function LiveMicroTokenRow({
  marketId,
  symbolA,
  symbolB,
  fallbackChangePct,
}: {
  marketId: string;
  symbolA: string;
  symbolB: string;
  fallbackChangePct: number;
}) {
  const symA = symbolA.toUpperCase() as LiveAssetSymbol;
  const isKnown = symA === "BTC" || symA === "ETH" || symA === "SOL" || symA === "GOLD";
  const liveA = useLiveSpotTick(isKnown ? symA : null);
  const flashA =
    liveA?.direction === "up"
      ? "tick-flash-up"
      : liveA?.direction === "down"
        ? "tick-flash-down"
        : "";

  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-[13px] text-[var(--ink-secondary)] truncate font-mono-num min-w-0">
        <span className="inline-flex items-center gap-1.5">
          <span translate="no">{symbolA}</span>
          {liveA ? (
            <span
              key={`micro-${marketId}-${liveA.tickSeq}`}
              className={`font-semibold text-[var(--ink-primary)] ${flashA}`}
            >
              {formatLiveSpotPrice(symA, liveA.price)}
            </span>
          ) : (
            <span>
              {fallbackChangePct >= 0 ? "+" : ""}
              {fallbackChangePct.toFixed(1)}%
            </span>
          )}
          <span className="text-[var(--ink-muted)]">vs</span>
          <span translate="no">{symbolB}</span>
        </span>
      </p>
      {isKnown && <LiveMiniSparkline tick={liveA} width={52} height={18} />}
    </div>
  );
});

export const LiveTickerBar = memo(function LiveTickerBar({
  onSelectSymbol,
}: {
  onSelectSymbol?: (symbol: LiveAssetSymbol) => void;
}) {
  const prices = useLiveSpotMap();
  const wsConnected = useLiveWsConnected();

  return (
    <div className="op1-screen rounded-xl px-3 py-2 flex items-center gap-3 overflow-x-auto no-scrollbar">
      <div className="shrink-0 flex items-center gap-2 pr-2 border-r border-[var(--op1-border)]">
        <Op1BoxTag tone={wsConnected ? "emerald" : "cobalt"} dot>
          {wsConnected ? "Live Tape" : "Connecting"}
        </Op1BoxTag>
      </div>

      <div className="flex items-center gap-2.5 flex-1 min-w-max">
        {TICKER_ORDER.map((symbol) => {
          const tick = prices[symbol];
          const sessionDelta = tick ? tick.price - tick.sessionOpenPrice : 0;
          const flashClass = tick
            ? tick.direction === "up"
              ? "tick-flash-up"
              : tick.direction === "down"
                ? "tick-flash-down"
                : ""
            : "";

          return (
            <button
              key={symbol}
              type="button"
              onClick={() => onSelectSymbol?.(symbol)}
              title={`Filter ${symbol} live markets`}
              className="btn-crisp flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)]/80 hover:bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/40"
            >
              <AssetBadge asset={symbol} size="sm" />
              <div className="text-left leading-tight">
                <div className="flex items-center gap-1.5">
                  <span
                    translate="no"
                    className="text-[13px] font-medium text-[var(--ink-secondary)]"
                  >
                    {symbol}
                  </span>
                  <span
                    key={tick ? `${symbol}-${tick.tickSeq}` : `${symbol}-idle`}
                    className={`font-mono-num text-[13px] font-semibold text-[var(--ink-primary)] ${flashClass}`}
                  >
                    {tick ? formatLiveSpotPrice(symbol, tick.price) : "—"}
                  </span>
                </div>
                {tick && (
                  <div className="flex items-center gap-1.5 font-mono-num text-[12px]">
                    <span
                      className={
                        sessionDelta >= 0
                          ? "text-[var(--yes-text)]"
                          : "text-[var(--no-text)]"
                      }
                    >
                      {sessionDelta >= 0 ? "▲" : "▼"}{" "}
                      {formatSignedPriceDelta(symbol, sessionDelta)}
                    </span>
                    {tick.change24hPct !== null && (
                      <span className="text-[var(--ink-muted)]">
                        ({tick.change24hPct >= 0 ? "+" : ""}
                        {tick.change24hPct.toFixed(2)}%)
                      </span>
                    )}
                  </div>
                )}
              </div>
              <LiveMiniSparkline tick={tick} width={54} height={20} />
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const LivePriceChart = memo(function LivePriceChart({
  symbol,
  secondarySymbol,
  targetPrice,
  compact = false,
}: {
  symbol: LiveAssetSymbol;
  secondarySymbol?: LiveAssetSymbol;
  targetPrice?: number;
  compact?: boolean;
}) {
  const tick = useLiveSpotTick(symbol);
  const secondaryTick = useLiveSpotTick(secondarySymbol);
  const uid = useId().replace(/:/g, "");
  const gradId = `live-px-grad-${uid}`;
  const theme = ASSET_CHART_COLORS[symbol];

  const referencePrice = targetPrice ?? tick?.sessionOpenPrice ?? null;
  const referenceLabel = targetPrice ? "Price to beat" : "Session open";
  const currentPrice = tick?.price ?? null;
  const delta =
    currentPrice !== null && referencePrice !== null
      ? currentPrice - referencePrice
      : null;
  const isAboveRef = delta !== null ? delta >= 0 : true;

  const flashClass =
    tick?.direction === "up"
      ? "tick-flash-up"
      : tick?.direction === "down"
        ? "tick-flash-down"
        : "";

  const chart = useMemo(() => {
    const W = 680;
    const H = compact ? 168 : 228;
    const padLeft = 10;
    const padRight = 78;
    const padTop = 18;
    const padBottom = 26;
    const plotW = W - padLeft - padRight;
    const plotH = H - padTop - padBottom;

    const history = tick?.history ?? [];
    if (history.length === 0) {
      return {
        W,
        H,
        padLeft,
        padRight,
        padTop,
        padBottom,
        plotW,
        plotH,
        prefixLine: "",
        firstX: padLeft,
        prevPoint: null as { x: number; y: number } | null,
        tip: null as { x: number; y: number } | null,
        refY: null as number | null,
        yTicks: [] as { y: number; label: string }[],
        xTicks: [] as { x: number; label: string }[],
      };
    }

    let rawMin = history[0].price;
    let rawMax = history[0].price;
    for (let i = 1; i < history.length; i += 1) {
      const v = history[i].price;
      if (v < rawMin) rawMin = v;
      if (v > rawMax) rawMax = v;
    }

    // Only include referencePrice in Y-axis scale when within 0.15% of spot so live ticks visibly wave
    const includeRef =
      referencePrice !== null &&
      currentPrice !== null &&
      Math.abs(referencePrice - currentPrice) / currentPrice <= 0.0015;
    if (includeRef && referencePrice !== null) {
      rawMin = Math.min(rawMin, referencePrice);
      rawMax = Math.max(rawMax, referencePrice);
    }

    const minSpread = Math.max(
      (rawMax - rawMin) * 0.28,
      history[history.length - 1].price * 0.00004
    );
    const lo = rawMin - minSpread;
    const hi = rawMax + minSpread;
    const span = Math.max(hi - lo, 1e-9);

    const toY = (v: number) => padTop + plotH - ((v - lo) / span) * plotH;
    const coords = history.map((pt, i) => ({
      x:
        history.length === 1
          ? padLeft + plotW
          : padLeft + (i / (history.length - 1)) * plotW,
      y: toY(pt.price),
      ts: pt.ts,
    }));

    const prefixCoords = coords.slice(0, -1);
    const prefixLine = prefixCoords
      .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
    const first = coords[0];
    const last = coords[coords.length - 1];
    const prevPoint = coords.length >= 2 ? coords[coords.length - 2] : null;

    const yTicks = [0, 0.5, 1].map((frac) => {
      const v = hi - frac * (hi - lo);
      return { y: padTop + frac * plotH, label: formatLiveSpotPrice(symbol, v) };
    });

    const xSampleIndices =
      coords.length <= 2
        ? coords.map((_, idx) => idx)
        : [0, Math.floor((coords.length - 1) / 2), coords.length - 1];
    const xTicks = xSampleIndices.map((idx) => ({
      x: coords[idx].x,
      label: formatClockTime(coords[idx].ts),
    }));

    return {
      W,
      H,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      prefixLine,
      firstX: first.x,
      prevPoint,
      tip: { x: last.x, y: last.y },
      refY: includeRef && referencePrice !== null ? toY(referencePrice) : null,
      yTicks,
      xTicks,
    };
  }, [compact, currentPrice, referencePrice, symbol, tick]);

  // 60fps imperative SVG easing for the live tip & tracking line (zero React re-renders per frame)
  const lineRef = useRef<SVGPathElement | null>(null);
  const areaRef = useRef<SVGPathElement | null>(null);
  const trackLineRef = useRef<SVGLineElement | null>(null);
  const tipGroupRef = useRef<SVGGElement | null>(null);
  const currentTipYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!chart.tip) return;
    const targetX = chart.tip.x;
    const targetY = chart.tip.y;
    const bottomY = chart.padTop + chart.plotH;
    const startY =
      currentTipYRef.current !== null ? currentTipYRef.current : targetY;

    const applyGeometry = (y: number) => {
      const fullLine = chart.prefixLine
        ? `${chart.prefixLine} L${targetX.toFixed(1)},${y.toFixed(1)}`
        : `M${targetX.toFixed(1)},${y.toFixed(1)}`;
      if (lineRef.current) lineRef.current.setAttribute("d", fullLine);
      if (areaRef.current) {
        areaRef.current.setAttribute(
          "d",
          chart.prefixLine
            ? `${fullLine} L${targetX.toFixed(1)},${bottomY.toFixed(1)} L${chart.firstX.toFixed(1)},${bottomY.toFixed(1)} Z`
            : ""
        );
      }
      if (trackLineRef.current) {
        trackLineRef.current.setAttribute("y1", y.toFixed(1));
        trackLineRef.current.setAttribute("y2", y.toFixed(1));
      }
      if (tipGroupRef.current) {
        tipGroupRef.current.setAttribute(
          "transform",
          `translate(${targetX.toFixed(1)} ${y.toFixed(1)})`
        );
      }
    };

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || Math.abs(targetY - startY) < 0.25) {
      currentTipYRef.current = targetY;
      applyGeometry(targetY);
      return;
    }

    let rafId = 0;
    const t0 = performance.now();
    const durationMs = 220;

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      const y = startY + (targetY - startY) * eased;
      currentTipYRef.current = y;
      applyGeometry(y);
      if (p < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [chart]);

  return (
    <div className="op1-screen rounded-xl p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-5">
          {referencePrice !== null && (
            <div>
              <div className="text-[13px] text-[var(--ink-muted)]">
                {referenceLabel}
              </div>
              <div className="font-mono-num text-xl font-semibold text-[var(--ink-secondary)] mt-0.5">
                {formatLiveSpotPrice(symbol, referencePrice)}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center gap-2 text-[13px] text-[var(--ink-muted)]">
              <span>Current price</span>
              {delta !== null && (
                <span
                  key={tick ? `delta-${tick.tickSeq}` : "delta-idle"}
                  className={`font-mono-num font-medium ${
                    isAboveRef ? "text-[var(--yes-text)]" : "text-[var(--no-text)]"
                  } ${flashClass}`}
                >
                  {isAboveRef ? "▲" : "▼"} {formatSignedPriceDelta(symbol, delta)}
                </span>
              )}
            </div>
            <div
              key={tick ? `px-${tick.tickSeq}` : "px-idle"}
              className={`font-mono-num text-2xl font-semibold mt-0.5 ${flashClass}`}
              style={{ color: theme.stroke }}
            >
              {currentPrice !== null
                ? formatLiveSpotPrice(symbol, currentPrice)
                : "Connecting…"}
            </div>
          </div>

          {secondarySymbol && secondaryTick && (
            <div className="pl-4 border-l border-[var(--op1-border)]">
              <div className="text-[13px] text-[var(--ink-muted)]">
                vs <span translate="no">{secondarySymbol}</span> live
              </div>
              <div
                key={`sec-${secondaryTick.tickSeq}`}
                className={`font-mono-num text-lg font-medium text-[var(--ink-primary)] mt-0.5 ${
                  secondaryTick.direction === "up"
                    ? "tick-flash-up"
                    : secondaryTick.direction === "down"
                      ? "tick-flash-down"
                      : ""
                }`}
              >
                {formatLiveSpotPrice(secondarySymbol, secondaryTick.price)}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Op1BoxTag tone="emerald" dot>
            {theme.label} · {tick ? tick.source : "WS"}
          </Op1BoxTag>
          {tick && (
            <span className="font-mono-num text-[13px] text-[var(--ink-muted)]">
              {formatClockTime(tick.updatedAtMs)}
            </span>
          )}
        </div>
      </div>

      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${chart.W} ${chart.H}`}
          className="w-full h-auto block overflow-visible"
          role="img"
          aria-label={`${theme.label} live price chart`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={theme.stroke} stopOpacity="0.28" />
              <stop offset="100%" stopColor={theme.stroke} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {chart.yTicks.map((yt, idx) => (
            <g key={idx}>
              <line
                x1={chart.padLeft}
                y1={yt.y}
                x2={chart.padLeft + chart.plotW}
                y2={yt.y}
                stroke="#1b2230"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
              <text
                x={chart.padLeft + chart.plotW + 8}
                y={yt.y + 4}
                fill="#8b97a8"
                fontSize="11"
                fontFamily="var(--font-inter), sans-serif"
              >
                {yt.label}
              </text>
            </g>
          ))}

          {chart.refY !== null && (
            <line
              x1={chart.padLeft}
              y1={chart.refY}
              x2={chart.padLeft + chart.plotW}
              y2={chart.refY}
              stroke="rgba(148, 163, 184, 0.48)"
              strokeWidth="1"
              strokeDasharray="4 4"
            />
          )}

          <path ref={areaRef} d="" fill={`url(#${gradId})`} />
          <path
            ref={lineRef}
            d=""
            fill="none"
            stroke={theme.stroke}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {chart.tip && (
            <g>
              <line
                ref={trackLineRef}
                x1={chart.padLeft}
                y1={chart.tip.y}
                x2={chart.padLeft + chart.plotW}
                y2={chart.tip.y}
                stroke={theme.stroke}
                strokeOpacity="0.45"
                strokeWidth="1"
                strokeDasharray="5 5"
              />
              <g
                ref={tipGroupRef}
                transform={`translate(${chart.tip.x.toFixed(1)} ${chart.tip.y.toFixed(1)})`}
              >
                <circle
                  cx="0"
                  cy="0"
                  r="8"
                  fill={theme.stroke}
                  className="live-tip-halo"
                />
                <circle
                  cx="0"
                  cy="0"
                  r="3.8"
                  fill={theme.stroke}
                  stroke="#07090d"
                  strokeWidth="1.2"
                />
              </g>
            </g>
          )}

          {chart.xTicks.map((xt, idx) => (
            <text
              key={idx}
              x={xt.x}
              y={chart.H - 6}
              textAnchor={
                idx === 0
                  ? "start"
                  : idx === chart.xTicks.length - 1
                    ? "end"
                    : "middle"
              }
              fill="#8b97a8"
              fontSize="11"
              fontFamily="var(--font-inter), sans-serif"
            >
              {xt.label}
            </text>
          ))}
        </svg>

        {!tick && (
          <div className="absolute inset-0 flex items-center justify-center text-[13px] font-mono-num text-[var(--ink-muted)]">
            Subscribing to live {theme.label} feed…
          </div>
        )}
      </div>
    </div>
  );
});
