"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Download, Share2 } from "lucide-react";
import {
  buildShareSlipCopy,
  downloadPredictionSlipPng,
  type ShareSlipInput,
} from "@/lib/predictions";

interface ShareSlipButtonProps extends Omit<ShareSlipInput, "origin"> {
  compact?: boolean;
  showDownload?: boolean;
}

export function ShareSlipButton({
  marketId,
  question,
  side,
  entrySideProb,
  stakeUsdc,
  payoutUsdc,
  isFreeCall = false,
  currentStreak,
  compact = false,
  showDownload = false,
}: ShareSlipButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const getInput = (): ShareSlipInput => ({
    marketId,
    question,
    side,
    entrySideProb,
    stakeUsdc,
    payoutUsdc,
    isFreeCall,
    currentStreak,
    origin:
      typeof window !== "undefined" && window.location.origin
        ? window.location.origin
        : "https://kindred.jeezlabs.io",
  });

  const handleCopyShare = async () => {
    const { text, xIntentUrl } = buildShareSlipCopy(getInput());
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 2000);
        return;
      }
    } catch {
      // Fallback to opening X compose intent when clipboard is blocked
    }
    window.open(xIntentUrl, "_blank", "noopener,noreferrer");
  };

  const handleDownloadCard = () => {
    downloadPredictionSlipPng(getInput());
  };

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => void handleCopyShare()}
        title="Copy shareable prediction slip & deep link"
        className={`btn-crisp inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
          compact ? "h-7 px-2" : "h-8 px-2.5"
        }`}
      >
        {copied ? (
          <>
            <Check
              className="w-3.5 h-3.5 text-[var(--yes-text)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="text-[var(--yes-text)]">Copied</span>
          </>
        ) : (
          <>
            <Share2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>{compact ? "Share" : "Share slip"}</span>
          </>
        )}
      </button>

      {showDownload && (
        <button
          type="button"
          onClick={handleDownloadCard}
          aria-label="Download PNG prediction slip"
          title="Download PNG ticket card"
          className={`btn-crisp inline-flex items-center justify-center rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/45 ${
            compact ? "h-7 w-7" : "h-8 w-8"
          }`}
        >
          <Download className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
