"use client";

import React from "react";

interface DualityBarProps {
  yesProb: number; // 0..1
  lambLabel?: string;
  wolfLabel?: string;
  size?: "sm" | "md" | "lg";
  showLabels?: boolean;
}

export function DualityBar({
  yesProb,
  lambLabel = "Yes",
  wolfLabel = "No",
  size = "md",
  showLabels = true,
}: DualityBarProps) {
  const clampedYes = Math.min(98, Math.max(2, yesProb * 100));
  const clampedNo = 100 - clampedYes;
  const ratio = clampedYes / 100;

  const heightClass = size === "lg" ? "h-2" : size === "md" ? "h-1.5" : "h-1";

  return (
    <div className="w-full select-none">
      {showLabels && (
        <div className="flex items-baseline justify-between mb-1.5 gap-3">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="font-mono-num text-xs font-medium text-[var(--yes-text)]">
              Yes {clampedYes.toFixed(1)}¢
            </span>
            {size !== "sm" && (
              <span className="text-xs text-[var(--ink-muted)] truncate hidden sm:inline">
                {lambLabel}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2 min-w-0">
            {size !== "sm" && (
              <span className="text-xs text-[var(--ink-muted)] truncate hidden sm:inline">
                {wolfLabel}
              </span>
            )}
            <span className="font-mono-num text-xs font-medium text-[var(--no-text)]">
              No {clampedNo.toFixed(1)}¢
            </span>
          </div>
        </div>
      )}

      {/* Transform-based split track — no width/left layout animations */}
      <div
        className={`relative w-full ${heightClass} rounded-sm overflow-hidden bg-[var(--no)]/75`}
      >
        <div
          className="absolute inset-0 origin-left bg-[var(--yes)] transition-transform duration-300 ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
    </div>
  );
}
