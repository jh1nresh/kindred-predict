import React, { useId } from "react";

/**
 * Y2K Cyber-Chrome × Kindred Duality Emblem
 * Inspired by League of Legends' Mark of the Kindred (interlocking Lamb & Wolf
 * eternal spiral), reimagined in liquid Y2K chrome & OP-1 OLED phosphor tones
 * to represent binary YES / NO equilibrium on a continuous pm-AMM curve.
 */
export function KindredEmblem({ className = "w-7 h-7" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const chromeBevelId = `k-bevel-${uid}`;
  const lambChromeId = `k-lamb-${uid}`;
  const wolfCyanId = `k-wolf-${uid}`;
  const orbitGlintId = `k-orbit-${uid}`;

  return (
    <svg
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={chromeBevelId} x1="4" y1="3" x2="40" y2="41" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="36%" stopColor="#cbd5e1" />
          <stop offset="70%" stopColor="#475569" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
        {/* Lamb: luminous liquid brushed chrome */}
        <linearGradient id={lambChromeId} x1="8" y1="8" x2="34" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="52%" stopColor="#dce6f2" />
          <stop offset="100%" stopColor="#93c5fd" />
        </linearGradient>
        {/* Wolf: cyber-cyan to phosphor emerald chrome */}
        <linearGradient id={wolfCyanId} x1="36" y1="16" x2="10" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#4ade80" />
        </linearGradient>
        {/* Subtle Y2K orbital chrome highlight */}
        <linearGradient id={orbitGlintId} x1="4" y1="32" x2="40" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.65" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#4ade80" stopOpacity="0.7" />
        </linearGradient>
      </defs>

      {/* Recessed OLED hardware chassis with Y2K liquid-chrome bevel */}
      <rect
        x="3.5"
        y="3.5"
        width="37"
        height="37"
        rx="11.5"
        fill="#07090d"
        stroke={`url(#${chromeBevelId})`}
        strokeWidth="1.5"
      />

      {/* Thin Y2K diagonal orbital hairline behind the dual spiral */}
      <ellipse
        cx="22"
        cy="22"
        rx="18.2"
        ry="6.4"
        transform="rotate(-28 22 22)"
        stroke={`url(#${orbitGlintId})`}
        strokeWidth="1.15"
      />

      {/* Lamb Swirl (Upper-Left): smooth luminous brushed-chrome crescent tapering into a razor cyber-tail */}
      <path
        d="M34.8 14.2C30.6 7.8 19.6 6.6 13.0 11.2C7.6 15.0 6.8 22.4 10.2 27.6C12.6 30.2 17.2 29.0 19.4 25.0C20.8 22.4 21.4 18.8 24.4 16.4C27.2 14.2 31.2 13.8 34.8 14.2Z"
        fill={`url(#${lambChromeId})`}
      />
      {/* Lamb Mask Eye: calm curved obsidian slit */}
      <path
        d="M12.2 18.9C13.6 17.0 16.2 16.5 17.8 17.8C16.4 19.7 13.8 20.1 12.2 18.9Z"
        fill="#07090d"
      />

      {/* Wolf Swirl (Lower-Right): interlocking cyber-cyan/emerald crescent chasing Lamb in eternal duality */}
      <path
        d="M9.2 29.8C13.4 36.2 24.4 37.4 31.0 32.8C36.4 29.0 37.2 21.6 33.8 16.4C31.4 13.8 26.8 15.0 24.6 19.0C23.2 21.6 22.6 25.2 19.6 27.6C16.8 29.8 12.8 30.2 9.2 29.8Z"
        fill={`url(#${wolfCyanId})`}
      />
      {/* Wolf Mask Eye: angular obsidian slit with glowing white-chrome spark */}
      <path
        d="M26.2 26.2L29.1 23.7L31.9 25.0L28.9 27.3L26.2 26.2Z"
        fill="#07090d"
      />
      <circle cx="29.1" cy="25.5" r="0.95" fill="#ffffff" />

      {/* Central Y2K 4-point cyber-star spark in the negative-space S-channel */}
      <path
        d="M22 19.3L22.7 21.3L24.7 22L22.7 22.7L22 24.7L21.3 22.7L19.3 22L21.3 21.3L22 19.3Z"
        fill="#ffffff"
      />

      {/* Y2K orbital satellite glints */}
      <circle cx="36.2" cy="14.2" r="1.35" fill="#4ade80" />
      <circle cx="7.8" cy="29.8" r="1.25" fill="#38bdf8" />
    </svg>
  );
}
