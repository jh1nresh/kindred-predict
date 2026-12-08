import React, { useId } from "react";

/**
 * Minimalist Y2K Chrome × Kindred Duality Emblem
 * Distilled interlocking Lamb (brushed chrome + calm circle) and Wolf
 * (cyber-cyan/emerald + sharp diamond) dual-spiral inside a sleek OLED bevel.
 */
export function KindredEmblem({ className = "w-7 h-7" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const bevelId = `k-bv-${uid}`;
  const lambId = `k-lm-${uid}`;
  const wolfId = `k-wf-${uid}`;

  return (
    <svg
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bevelId} x1="5" y1="4" x2="39" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#94a3b8" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#dce6f2" stopOpacity="0.82" />
        </linearGradient>
        <linearGradient id={lambId} x1="10" y1="9" x2="33" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#dce6f2" />
          <stop offset="100%" stopColor="#93c5fd" />
        </linearGradient>
        <linearGradient id={wolfId} x1="34" y1="17" x2="11" y2="35" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#4ade80" />
        </linearGradient>
      </defs>

      <rect
        x="3.5"
        y="3.5"
        width="37"
        height="37"
        rx="11.5"
        fill="#07090d"
        stroke={`url(#${bevelId})`}
        strokeWidth="1.25"
      />

      {/* Lamb: brushed liquid-chrome swirl + calm obsidian circle */}
      <path
        d="M33.4 14.4C29.4 9.0 19.6 8.0 13.8 12.2C9.0 15.6 8.3 22.1 11.4 26.8C13.6 29.1 17.6 28.1 19.6 24.5C20.9 22.1 21.5 18.8 24.2 16.6C26.7 14.6 30.2 14.2 33.4 14.4Z"
        fill={`url(#${lambId})`}
      />
      <circle cx="15.2" cy="18.2" r="1.8" fill="#07090d" />

      {/* Wolf: cyber-cyan/emerald swirl + sharp obsidian diamond */}
      <path
        d="M10.6 29.6C14.6 35.0 24.4 36.0 30.2 31.8C35.0 28.4 35.7 21.9 32.6 17.2C30.4 14.9 26.4 15.9 24.4 19.5C23.1 21.9 22.5 25.2 19.8 27.4C17.3 29.4 13.8 29.8 10.6 29.6Z"
        fill={`url(#${wolfId})`}
      />
      <path d="M28.8 23.7L30.9 25.8L28.8 27.9L26.7 25.8Z" fill="#07090d" />
    </svg>
  );
}
