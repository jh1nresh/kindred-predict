"use client";

import React, { useState } from "react";
import { KindredMarket } from "@/data/markets";
import { dynamicLiquidity, normalPdf } from "@/lib/pm-amm";
import { formatCompactUsd } from "./KindredEmblem";

interface ArenaChartsProps {
  market: KindredMarket;
}

export function ArenaCharts({ market }: ArenaChartsProps) {
  const [tab, setTab] = useState<"odds" | "pmamm" | "tape">("odds");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const activeL = dynamicLiquidity(
    market.initialL,
    market.remainingSec,
    market.totalDurationSec
  );
  const progressRatio = Math.min(
    0.98,
    Math.max(0.02, 1 - market.remainingSec / Math.max(1, market.totalDurationSec))
  );

  const points = market.history;
  const activePoint = hoverIdx !== null ? points[hoverIdx] : points[points.length - 1];

  const w = 800;
  const h = 190;
  const padX = 14;
  const padY = 18;

  const oddsPath = points
    .map((pt, idx) => {
      const x = padX + (idx / Math.max(1, points.length - 1)) * (w - padX * 2);
      const y = h - padY - pt.yesProb * (h - padY * 2);
      return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const oddsArea = `${oddsPath} L${w - padX},${h - padY} L${padX},${h - padY} Z`;

  const decaySamples = Array.from({ length: 28 }, (_, i) => {
    const frac = i / 27;
    const val = Math.sqrt(Math.max(0.015, 1 - frac));
    return { frac, val };
  });

  const decayPath = decaySamples
    .map((s, i) => {
      const x = padX + s.frac * (w - padX * 2);
      const y = h - padY - s.val * (h - padY * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const currentDecayX = padX + progressRatio * (w - padX * 2);
  const currentDecayY =
    h - padY - Math.sqrt(Math.max(0.015, 1 - progressRatio)) * (h - padY * 2);

  const gaussianBars = Array.from({ length: 19 }, (_, i) => {
    const z = -2.25 + i * 0.25;
    return { z, density: normalPdf(z) / normalPdf(0) };
  });

  return (
    <section className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-mist)] overflow-hidden">
      {/* Crisp Underline Content Tabs */}
      <div className="px-4 border-b border-[var(--border-mist)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-5">
          {[
            { id: "odds", label: "Probability" },
            { id: "pmamm", label: "pm-AMM Dynamics" },
            { id: "tape", label: `Live Tape (${market.recentFills.length})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as "odds" | "pmamm" | "tape")}
              className={`py-2.5 text-xs font-semibold border-b-2 transition-colors duration-150 ${
                tab === item.id
                  ? "border-[var(--lamb)] text-[var(--ink-primary)]"
                  : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === "odds" && activePoint && (
          <div className="flex items-center gap-3 font-mono-num text-xs py-1">
            <span className="text-[var(--ink-muted)]">{activePoint.t}</span>
            <span className="text-[var(--lamb)] font-semibold">
              YES {(activePoint.yesProb * 100).toFixed(1)}¢
            </span>
            <span className="text-[var(--wolf)] font-semibold">
              NO {((1 - activePoint.yesProb) * 100).toFixed(1)}¢
            </span>
          </div>
        )}
      </div>

      <div className="p-4">
        {tab === "odds" && (
          <div>
            <svg
              viewBox={`0 0 ${w} ${h}`}
              className="w-full h-44 overflow-visible"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id="sakugaOddsArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4338CA" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#4338CA" stopOpacity="0" />
                </linearGradient>
              </defs>

              <line
                x1={padX}
                y1={h / 2}
                x2={w - padX}
                y2={h / 2}
                stroke="#E4E4EE"
                strokeDasharray="4 4"
              />
              <text
                x={w - padX}
                y={h / 2 - 5}
                textAnchor="end"
                fill="#86859D"
                fontSize="10"
                className="font-mono-num"
              >
                50¢
              </text>

              <path d={oddsArea} fill="url(#sakugaOddsArea)" />
              <path
                d={oddsPath}
                fill="none"
                stroke="#4338CA"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {points.map((pt, idx) => {
                const x = padX + (idx / Math.max(1, points.length - 1)) * (w - padX * 2);
                const y = h - padY - pt.yesProb * (h - padY * 2);
                const isSelected =
                  hoverIdx === idx || (hoverIdx === null && idx === points.length - 1);
                const isEvent = Boolean(pt.event);
                const isHighlighted = isSelected || isEvent;
                return (
                  <g key={idx}>
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 4.5 : isEvent ? 3.5 : 2.5}
                      fill={isHighlighted ? "#E11D6F" : "#4338CA"}
                      stroke="#FFFFFF"
                      strokeWidth="1.6"
                    />
                    {pt.event && (
                      <text
                        x={x}
                        y={y - 10}
                        textAnchor="middle"
                        fill="#14122B"
                        fontSize="10"
                        fontWeight="600"
                        className="font-mono-num"
                      >
                        {pt.event}
                      </text>
                    )}
                    <rect
                      x={x - 28}
                      y={0}
                      width={56}
                      height={h}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoverIdx(idx)}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="flex items-center justify-between text-[11px] font-mono-num text-[var(--ink-muted)] mt-1 px-1">
              {points.map((pt, i) => (
                <span key={i}>{pt.t}</span>
              ))}
            </div>
          </div>
        )}

        {tab === "pmamm" && (
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-mist)]">
            <div className="pb-4 md:pb-0 md:pr-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[var(--ink-primary)]">
                  Dynamic Liquidity Decay L(t)
                </span>
                <span className="font-mono-num text-[11px] font-semibold text-[var(--lamb)]">
                  {formatCompactUsd(activeL)} / {formatCompactUsd(market.initialL)}
                </span>
              </div>
              <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
                <path
                  d={decayPath}
                  fill="none"
                  stroke="#14122B"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <line
                  x1={currentDecayX}
                  y1={padY}
                  x2={currentDecayX}
                  y2={h - padY}
                  stroke="#E11D6F"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={currentDecayX}
                  cy={currentDecayY}
                  r="9"
                  fill="rgba(225,29,111,0.18)"
                />
                <circle
                  cx={currentDecayX}
                  cy={currentDecayY}
                  r="5"
                  fill="#E11D6F"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </svg>
              <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed mt-1">
                Active depth scales with <span className="font-mono-num font-semibold text-[var(--ink-primary)]">√(T − t)</span> so LP adverse selection stays uniform into expiry.
              </p>
            </div>

            <div className="pt-4 md:pt-0 md:pl-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-semibold text-[var(--ink-primary)]">
                    Gaussian Depth φ(z)
                  </span>
                  <span className="font-mono-num text-[11px] font-semibold text-[var(--wolf)]">
                    Peak at 50¢
                  </span>
                </div>
                <div className="h-32 flex items-end gap-1 pt-4">
                  {gaussianBars.map((b, i) => (
                    <div
                      key={i}
                      className="flex-1 rounded-xs"
                      style={{
                        height: `${Math.max(10, b.density * 100)}%`,
                        background:
                          i < 9
                            ? "#4338CA"
                            : i === 9
                              ? "#14122B"
                              : "#E11D6F",
                        opacity: 0.32 + b.density * 0.68,
                      }}
                    />
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-[var(--ink-muted)] leading-relaxed mt-3">
                Capital concentrates around live uncertainty (50¢) and tapers cleanly toward 0¢ and 100¢.
              </p>
            </div>
          </div>
        )}

        {tab === "tape" && (
          <div className="divide-y divide-[var(--border-mist)]">
            {market.recentFills.map((fill) => (
              <div
                key={fill.id}
                className="py-2 flex items-center justify-between text-xs font-mono-num"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`px-1.5 py-0.5 rounded-xs text-[10px] font-semibold ${
                      fill.side === "YES"
                        ? "bg-[var(--lamb-muted)] text-[var(--lamb)]"
                        : "bg-[var(--wolf-muted)] text-[var(--wolf)]"
                    }`}
                  >
                    {fill.side}
                  </span>
                  <span className="text-[var(--ink-secondary)]">{fill.wallet}</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-[var(--ink-primary)] font-semibold">${fill.usdc.toFixed(0)}</span>
                  <span className="text-[var(--ink-muted)] w-12 text-right">
                    {fill.priceCents.toFixed(1)}¢
                  </span>
                  <span className="text-[var(--ink-muted)] w-14 text-right text-[11px]">
                    {fill.timeAgo}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
