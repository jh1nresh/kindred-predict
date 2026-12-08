import { ImageResponse } from "next/og";

export const alt = "Kindred — Solana Binary pm-AMM Prediction Terminal";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          backgroundColor: "#090b0f",
          backgroundImage:
            "radial-gradient(ellipse 80% 45% at 50% 0%, rgba(56, 189, 248, 0.16), transparent 65%), radial-gradient(circle at 82% 84%, rgba(34, 197, 94, 0.12), transparent 55%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
            <div
              style={{
                width: "52px",
                height: "52px",
                borderRadius: "14px",
                backgroundColor: "#07090d",
                border: "2px solid #dce6f2",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "26px",
                fontWeight: 600,
                color: "#4ade80",
              }}
            >
              K
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: "12px" }}>
              <span style={{ fontSize: "34px", fontWeight: 600, color: "#dce6f2" }}>
                Kindred
              </span>
              <span
                style={{
                  fontSize: "16px",
                  fontWeight: 500,
                  color: "#7dd3fc",
                  border: "1px solid #1e3a54",
                  backgroundColor: "#0e1722",
                  padding: "4px 10px",
                  borderRadius: "4px",
                }}
              >
                2K·PM
              </span>
            </div>
          </div>

          <div
            style={{
              fontSize: "18px",
              color: "#34d399",
              border: "1px solid #1e3a32",
              backgroundColor: "#0f1716",
              padding: "8px 16px",
              borderRadius: "999px",
            }}
          >
            Solana $PREDICT Dynamic pm-AMM
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "960px" }}>
          <div style={{ fontSize: "58px", fontWeight: 600, lineHeight: 1.08, color: "#ffffff" }}>
            Live broadcast prediction exchange &amp; DeFi terminal on Solana.
          </div>
          <div style={{ fontSize: "24px", color: "#c7d1dc", lineHeight: 1.4 }}>
            1-Click live markets · Zero-liquidation range corridors · Any-token Jupiter Zap · Yield-backed kLP vaults.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: "14px", fontSize: "18px" }}>
            <span
              style={{
                padding: "8px 16px",
                borderRadius: "999px",
                backgroundColor: "#122620",
                border: "1px solid #1e3a32",
                color: "#4ade80",
              }}
            >
              Yes / No pm-AMM
            </span>
            <span
              style={{
                padding: "8px 16px",
                borderRadius: "999px",
                backgroundColor: "#0e1722",
                border: "1px solid #1e3a54",
                color: "#7dd3fc",
              }}
            >
              Zero-Liq Range
            </span>
            <span
              style={{
                padding: "8px 16px",
                borderRadius: "999px",
                backgroundColor: "#151423",
                border: "1px solid #2e2a4a",
                color: "#c4b5fd",
              }}
            >
              Jupiter Zap
            </span>
          </div>
          <span style={{ fontSize: "20px", color: "#8b97a8" }}>
            kindred.jeezlabs.io
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
