"use client";

import React from "react";
import { LambMark, WolfMark } from "./KindredEmblem";

interface DualityBarProps {
  yesProb: number; // 0..1
  lambLabel?: string;
  wolfLabel?: string;
  size?: "sm" | "md" | "lg";
  showLabels?: boolean;
}

export function DualityBar({
  yesProb,
  lambLabel = "YES",
  wolfLabel = "NO",
  size = "md",
  showLabels = true,
}: DualityBarProps) {
  const clampedYes = Math.min(98, Math.max(2, yesProb * 100));
  const clampedNo = 100 - clampedYes;

  const heightClass = size === "lg" ? "h-2" : size === "md" ? "h-1.5" : "h-1";

  return (
    <div className="w-full select-none">
      {showLabels && (
        <div className="flex items-baseline justify-between mb-1.5 gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <LambMark className="w-3 h-3 text-[var(--lamb)] shrink-0" />
            <span className="font-mono-num text-xs font-semibold text-[var(--lamb)]">
              YES {clampedYes.toFixed(1)}¢
            </span>
            {size !== "sm" && (
              <span className="text-[11px] text-[var(--ink-muted)] truncate hidden sm:inline">
                {lambLabel}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            {size !== "sm" && (
              <span className="text-[11px] text-[var(--ink-muted)] truncate hidden sm:inline">
                {wolfLabel}
              </span>
            )}
            <span className="font-mono-num text-xs font-semibold text-[var(--wolf)]">
              NO {clampedNo.toFixed(1)}¢
            </span>
            <WolfMark className="w-3 h-3 text-[var(--wolf)] shrink-0" />
          </div>
        </div>
      )}

      {/* Razor-Sharp Split Track */}
      <div
        className={`relative w-full ${heightClass} rounded-xs overflow-hidden bg-[var(--bg-elevated)] flex`}
      >
        <div
          className="h-full bg-[var(--lamb)] transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ width: `${clampedYes}%` }}
        />
        <div
          className="h-full bg-[var(--wolf)] transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ width: `${clampedNo}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-white -translate-x-1/2 transition-[left] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ left: `${clampedYes}%` }}
        />
      </div>
    </div>
  );
}
