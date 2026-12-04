"use client";

import React from "react";
import { safeProb } from "@/lib/format";

interface DualityBarProps {
  yesProb: number; // 0..1
}

export function DualityBar({ yesProb }: DualityBarProps) {
  const safeYes = safeProb(yesProb, 0.5);
  const clampedYes = Math.min(98, Math.max(2, safeYes * 100));
  const clampedNo = 100 - clampedYes;
  const ratio = clampedYes / 100;

  return (
    <div className="w-full select-none">
      <div className="flex items-baseline justify-between mb-1.5 gap-3">
        <span className="font-mono-num text-xs font-medium text-[var(--yes-text)] shrink-0 whitespace-nowrap">
          Yes {clampedYes.toFixed(1)}¢
        </span>
        <span className="font-mono-num text-xs font-medium text-[var(--no-text)] shrink-0 whitespace-nowrap">
          No {clampedNo.toFixed(1)}¢
        </span>
      </div>

      {/* Transform-based split track — no width/left layout animations */}
      <div className="relative w-full h-1 rounded-sm overflow-hidden bg-[var(--no)]/75">
        <div
          className="absolute inset-0 origin-left bg-[var(--yes)] transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
    </div>
  );
}
