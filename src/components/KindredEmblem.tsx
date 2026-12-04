import React from "react";

export function KindredEmblem({ className = "w-7 h-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Crisp white cel badge with deep indigo ink outline */}
      <circle cx="20" cy="20" r="18" fill="#FFFFFF" stroke="#1D1A4A" strokeWidth="2.2" />
      {/* Lamb (YES) — Left Indigo/Periwinkle Mask */}
      <path
        d="M20 5.5C12.3 5.5 6.5 11.8 6.5 20C6.5 28.2 12.3 34.5 20 34.5C15.8 31.2 14.4 25.8 16.7 20C14.4 14.2 15.8 8.8 20 5.5Z"
        fill="#5A4FD8"
      />
      {/* Wolf (NO) — Right Sakuga Pink Mask */}
      <path
        d="M20 5.5C27.7 5.5 33.5 11.8 33.5 20C33.5 28.2 27.7 34.5 20 34.5C24.2 31.2 25.6 25.8 23.3 20C25.6 14.2 24.2 8.8 20 5.5Z"
        fill="#FF5FA8"
      />
      {/* Eye Slits */}
      <circle cx="12.6" cy="18.3" r="1.4" fill="#FFFFFF" />
      <path d="M25.5 17.3L29.2 18.8L26.1 19.9Z" fill="#1D1A4A" />
      {/* Center Cel Spark */}
      <path d="M20 16L21.8 20L20 24L18.2 20Z" fill="#1D1A4A" />
    </svg>
  );
}

export function LambMark({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M10 2C6 2.2 3 4.9 3 8C3 11.1 6 13.8 10 14C7.9 12.2 7 10.2 7.8 8C7 5.8 7.9 3.8 10 2Z"
        fill="currentColor"
      />
      <circle cx="6.2" cy="7.4" r="0.9" fill="#FFFFFF" />
    </svg>
  );
}

export function WolfMark({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M6 2C10 2.2 13 4.9 13 8C13 11.1 10 13.8 6 14C8.1 12.2 9 10.2 8.2 8C9 5.8 8.1 3.8 6 2Z"
        fill="currentColor"
      />
      <path d="M9 7.1L11.3 8L9.3 8.7Z" fill="#1D1A4A" />
    </svg>
  );
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatCompactUsd(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(0)}`;
}
