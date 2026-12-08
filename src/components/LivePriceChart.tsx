"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  COINBASE_WS_URL,
  KRAKEN_WS_URL,
  appendLiveTick,
  formatLiveSpotPrice,
  parseCoinbaseTickerMessage,
  parseKrakenTickerMessage,
  type LiveAssetSymbol,
  type LiveAssetTick,
  type LiveSpotPriceMap,
} from "@/lib/live-price-stream";
import { AssetBadge } from "./MarketAvatar";
import { Op1BoxTag } from "./Op1Primitives";

const ASSET_CHART_COLORS: Record<
  LiveAssetSymbol,
  { stroke: string; fillTop: string; label: string }
> = {
  BTC: { stroke: "#fb923c", fillTop: "rgba(251, 146, 60, 0.24)", label: "BTC/USD" },
  ETH: { stroke: "#60a5fa", fillTop: "rgba(96, 165, 250, 0.24)", label: "ETH/USD" },
  SOL: { stroke: "#4ade80", fillTop: "rgba(74, 222, 128, 0.24)", label: "SOL/USD" },
  GOLD: { stroke: "#fbbf24", fillTop: "rgba(251, 191, 36, 0.22)", label: "GOLD/USD" },
};

const TICKER_ORDER: LiveAssetSymbol[] = ["BTC", "ETH", "SOL", "GOLD"];

export function useLiveSpotPrices(): {
  prices: LiveSpotPriceMap;
  wsConnected: boolean;
} {
  const [prices, setPrices] = useState<LiveSpotPriceMap>({});
  const [cbConnected, setCbConnected] = useState(false);
  const [krConnected, setKrConnected] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof WebSocket === "undefined") {
      return;
    }

    let disposed = false;
    let cbSocket: WebSocket | null = null;
    let krSocket: WebSocket | null = null;
    let cbRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let krRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let cbAttempt = 0;
    let krAttempt = 0;

    const connectCoinbase = () => {
      if (disposed) return;
      try {
        const ws = new WebSocket(COINBASE_WS_URL);
        cbSocket = ws;

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          cbAttempt = 0;
          setCbConnected(true);
          ws.send(
            JSON.stringify({
              type: "subscribe",
              product_ids: ["BTC-USD", "ETH-USD", "SOL-USD"],
              channels: ["ticker"],
            })
          );
        };

        ws.onmessage = (event) => {
          if (disposed || typeof event.data !== "string") return;
          const tick = parseCoinbaseTickerMessage(event.data);
          if (!tick) return;
          setPrices((prev) => appendLiveTick(prev, tick));
        };

        ws.onerror = () => {
          ws.close();
        };

        ws.onclose = () => {
          setCbConnected(false);
          if (disposed) return;
          cbAttempt += 1;
          const delayMs = Math.min(15_000, 1_500 * Math.pow(1.6, Math.min(cbAttempt, 5)));
          cbRetryTimer = setTimeout(connectCoinbase, delayMs);
        };
      } catch {
        setCbConnected(false);
      }
    };

    const connectKraken = () => {
      if (disposed) return;
      try {
        const ws = new WebSocket(KRAKEN_WS_URL);
        krSocket = ws;

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          krAttempt = 0;
          setKrConnected(true);
          ws.send(
            JSON.stringify({
              method: "subscribe",
              params: {
                channel: "ticker",
                symbol: ["PAXG/USD", "BTC/USD", "ETH/USD", "SOL/USD"],
              },
            })
          );
        };

        ws.onmessage = (event) => {
          if (disposed || typeof event.data !== "string") return;
          const ticks = parseKrakenTickerMessage(event.data);
          if (ticks.length === 0) return;
          setPrices((prev) => {
            let next = prev;
            for (const tick of ticks) {
              next = appendLiveTick(next, tick);
            }
            return next;
          });
        };

        ws.onerror = () => {
          ws.close();
        };

        ws.onclose = () => {
          setKrConnected(false);
          if (disposed) return;
          krAttempt += 1;
          const delayMs = Math.min(15_000, 2_000 * Math.pow(1.6, Math.min(krAttempt, 5)));
          krRetryTimer = setTimeout(connectKraken, delayMs);
        };
      } catch {
        setKrConnected(false);
      }
    };

    connectCoinbase();
    connectKraken();

    return () => {
      disposed = true;
      if (cbRetryTimer) clearTimeout(cbRetryTimer);
      if (krRetryTimer) clearTimeout(krRetryTimer);
      cbSocket?.close();
      krSocket?.close();
    };
  }, []);

  return {
    prices,
    wsConnected: cbConnected || krConnected,
  };
}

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

export function LiveMiniSparkline({
  tick,
  width = 64,
  height = 20,
}: {
  tick: LiveAssetTick | undefined;
  width?: number;
  height?: number;
}) {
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

  const values = points.map((p) => p.price);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const pad = Math.max((maxVal - minVal) * 0.25, values[0] * 0.00012);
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
      <circle cx={tip.x} cy={tip.y} r="4" fill={color} fillOpacity="0.24" />
      <circle cx={tip.x} cy={tip.y} r="2" fill={color} />
    </svg>
  );
}

export function LiveTickerBar({
  prices,
  wsConnected,
  onSelectSymbol,
}: {
  prices: LiveSpotPriceMap;
  wsConnected: boolean;
  onSelectSymbol?: (symbol: LiveAssetSymbol) => void;
}) {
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
          const isUp = tick ? tick.direction === "up" : false;
          const isDown = tick ? tick.direction === "down" : false;
          const flashClass = tick
            ? isUp
              ? "tick-flash-up"
              : isDown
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
}

export function LivePriceChart({
  symbol,
  tick,
  secondarySymbol,
  secondaryTick,
  targetPrice,
  compact = false,
}: {
  symbol: LiveAssetSymbol;
  tick: LiveAssetTick | undefined;
  secondarySymbol?: LiveAssetSymbol;
  secondaryTick?: LiveAssetTick | undefined;
  targetPrice?: number;
  compact?: boolean;
}) {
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
        linePath: "",
        areaPath: "",
        tip: null as { x: number; y: number } | null,
        refY: null as number | null,
        yTicks: [] as { y: number; label: string }[],
        xTicks: [] as { x: number; label: string }[],
      };
    }

    const vals = history.map((p) => p.price);
    let rawMin = Math.min(...vals);
    let rawMax = Math.max(...vals);

    // Only include referencePrice in Y-axis scale when within 0.15% of spot so live ticks stay visibly dynamic
    const includeRef =
      referencePrice !== null &&
      currentPrice !== null &&
      Math.abs(referencePrice - currentPrice) / currentPrice <= 0.0015;
    if (includeRef && referencePrice !== null) {
      rawMin = Math.min(rawMin, referencePrice);
      rawMax = Math.max(rawMax, referencePrice);
    }

    const minSpread = Math.max((rawMax - rawMin) * 0.28, vals[vals.length - 1] * 0.00004);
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

    const linePath = coords
      .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
    const first = coords[0];
    const last = coords[coords.length - 1];
    const areaPath =
      coords.length >= 2
        ? `${linePath} L${last.x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${first.x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
        : "";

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
      linePath,
      areaPath,
      tip: { x: last.x, y: last.y },
      refY: includeRef && referencePrice !== null ? toY(referencePrice) : null,
      yTicks,
      xTicks,
    };
  }, [compact, currentPrice, referencePrice, symbol, tick]);

  return (
    <div className="op1-screen rounded-xl p-3.5 sm:p-4 space-y-3">
      {/* Jupiter-inspired Target vs. Live Ticking Current Price header */}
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
              {currentPrice !== null ? formatLiveSpotPrice(symbol, currentPrice) : "Connecting…"}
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

      {/* Live Streaming SVG Price Plot */}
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

          {/* Horizontal OP-1 OLED grid lines + Y-axis labels */}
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

          {/* Target / Session-Open dashed line */}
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

          {/* Area + streaming price line */}
          {chart.areaPath && (
            <path d={chart.areaPath} fill={`url(#${gradId})`} />
          )}
          {chart.linePath && (
            <path
              d={chart.linePath}
              fill="none"
              stroke={theme.stroke}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Horizontal live-price tracking dashed line + glowing pulsing live endpoint */}
          {chart.tip && (
            <g>
              <line
                x1={chart.padLeft}
                y1={chart.tip.y}
                x2={chart.padLeft + chart.plotW}
                y2={chart.tip.y}
                stroke={theme.stroke}
                strokeOpacity="0.45"
                strokeWidth="1"
                strokeDasharray="5 5"
              />
              <circle
                cx={chart.tip.x}
                cy={chart.tip.y}
                r="10"
                fill={theme.stroke}
                fillOpacity="0.18"
                className="motion-safe:animate-ping"
                style={{ transformOrigin: `${chart.tip.x}px ${chart.tip.y}px` }}
              />
              <circle
                cx={chart.tip.x}
                cy={chart.tip.y}
                r="6"
                fill={theme.stroke}
                fillOpacity="0.34"
              />
              <circle
                cx={chart.tip.x}
                cy={chart.tip.y}
                r="3.8"
                fill={theme.stroke}
                stroke="#07090d"
                strokeWidth="1.2"
              />
            </g>
          )}

          {/* X-axis live timestamps */}
          {chart.xTicks.map((xt, idx) => (
            <text
              key={idx}
              x={xt.x}
              y={chart.H - 6}
              textAnchor={idx === 0 ? "start" : idx === chart.xTicks.length - 1 ? "end" : "middle"}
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
}
