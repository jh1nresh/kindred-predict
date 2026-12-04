import React from "react";

export function KindredEmblem({ className = "w-6 h-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="20"
        cy="20"
        r="18"
        fill="#11141d"
        stroke="rgba(232, 238, 248, 0.16)"
        strokeWidth="1.5"
      />
      {/* Lamb half — Kindred midnight teal */}
      <path
        d="M19.5 6.5C12.4 6.8 7 12.6 7 20C7 27.4 12.4 33.2 19.5 33.5C15.8 30.3 14.5 25.4 16.6 20C14.5 14.6 15.8 9.7 19.5 6.5Z"
        fill="#7ee8df"
      />
      {/* Wolf half — Kindred muted violet */}
      <path
        d="M20.5 6.5C27.6 6.8 33 12.6 33 20C33 27.4 27.6 33.2 20.5 33.5C24.2 30.3 25.5 25.4 23.4 20C25.5 14.6 24.2 9.7 20.5 6.5Z"
        fill="#8b7cf6"
      />
      <circle cx="12.6" cy="18.6" r="1.4" fill="#0b0d13" />
      <path d="M25.6 17.6L29.1 19L26.2 20Z" fill="#0b0d13" />
      <path d="M20 17L21.3 20L20 23L18.7 20Z" fill="#eef1f7" />
    </svg>
  );
}
