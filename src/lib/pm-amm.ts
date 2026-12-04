/**
 * Paradigm Dynamic pm-AMM Mathematical Engine
 *
 * Gaussian Invariant:
 *   (y - x) * Phi((y - x) / L) + L * phi((y - x) / L) - y = 0
 *
 * Parametric form in z = Phi^-1(p), where p = price of YES (Lamb):
 *   y(z) = L * (phi(z) + z * Phi(z))   [NO reserve]
 *   x(z) = L * (phi(z) - z * (1 - Phi(z))) [YES reserve]
 *
 * Dynamic liquidity decay:
 *   L(t) = L_0 * sqrt((T - t) / (T - t_0))
 */

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

/** Standard normal PDF phi(z) */
export function normalPdf(z: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * z * z);
}

/** Standard normal CDF Phi(z) — Abramowitz & Stegun 7.1.26 (error < 7.5e-8) */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
    t;
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Inverse standard normal CDF Phi^-1(p) — Acklam rational approximation */
export function normalInvCdf(p: number): number {
  const clamped = Math.min(0.9999, Math.max(0.0001, p));

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) *
        q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/** Dynamic liquidity L(t) = L_0 * sqrt(remaining / total) */
export function dynamicLiquidity(
  initialL: number,
  remainingSec: number,
  totalDurationSec: number
): number {
  if (!Number.isFinite(initialL) || initialL <= 0) return 0;
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return initialL * 0.08;
  }
  const safeRem = Number.isFinite(remainingSec) ? remainingSec : 0;
  const ratio = Math.max(0.015, Math.min(1, safeRem / totalDurationSec));
  return initialL * Math.sqrt(ratio);
}

/** Pool reserves at z = Phi^-1(pYes) */
export function reservesAtZ(z: number, L: number): { xYes: number; yNo: number } {
  const phi = normalPdf(z);
  const Phi = normalCdf(z);
  const yNo = L * (phi + z * Phi);
  const xYes = L * (phi - z * (1 - Phi));
  return { xYes, yNo };
}

export interface PmAmmQuote {
  side: "YES" | "NO";
  usdcIn: number;
  feeUsdc: number;
  sharesOut: number;
  avgPrice: number;
  spotPriceBefore: number;
  spotPriceAfter: number;
  priceImpactPct: number;
  maxPayoutUsdc: number;
  potentialProfitUsdc: number;
  roiPct: number;
  newYesProb: number;
}

/**
 * Exact quote for buying YES (Lamb) or NO (Wolf) with USDC collateral on pm-AMM.
 * Flow: take fee -> mint complete set (netIn YES + netIn NO) -> swap unwanted leg into pm-AMM.
 */
export function quoteBuyOutcome(params: {
  side: "YES" | "NO";
  usdcIn: number;
  currentYesProb: number;
  activeL: number;
  feeBps?: number;
}): PmAmmQuote {
  const { side, usdcIn, currentYesProb, activeL, feeBps = 35 } = params;
  const safeCurrentProb = Number.isFinite(currentYesProb) ? currentYesProb : 0.5;
  const pYes = Math.min(0.985, Math.max(0.015, safeCurrentProb));
  const spotPriceBefore = side === "YES" ? pYes : 1 - pYes;
  const safeFeeBps = Number.isFinite(feeBps) ? Math.min(2500, Math.max(0, feeBps)) : 35;

  if (usdcIn <= 0 || !Number.isFinite(usdcIn)) {
    return {
      side,
      usdcIn: 0,
      feeUsdc: 0,
      sharesOut: 0,
      avgPrice: spotPriceBefore,
      spotPriceBefore,
      spotPriceAfter: spotPriceBefore,
      priceImpactPct: 0,
      maxPayoutUsdc: 0,
      potentialProfitUsdc: 0,
      roiPct: 0,
      newYesProb: pYes,
    };
  }

  const feeUsdc = usdcIn * (safeFeeBps / 10000);
  const netIn = usdcIn - feeUsdc;
  const safeActiveL = Number.isFinite(activeL) ? activeL : 0;
  const L = Math.max(50, safeActiveL);
  const z0 = normalInvCdf(pYes);
  const { xYes: x0, yNo: y0 } = reservesAtZ(z0, L);

  let z1 = z0;
  let swapOut = 0;

  if (side === "YES") {
    // Deposit netIn of NO (y increases -> z increases -> x decreases)
    const targetY = y0 + netIn;
    let lo = z0;
    let hi = Math.max(z0 + 4, 8);
    while (reservesAtZ(hi, L).yNo < targetY && hi < 50) {
      hi *= 1.6;
    }
    for (let i = 0; i < 42; i++) {
      const mid = 0.5 * (lo + hi);
      if (reservesAtZ(mid, L).yNo < targetY) lo = mid;
      else hi = mid;
    }
    z1 = 0.5 * (lo + hi);
    const { xYes: x1 } = reservesAtZ(z1, L);
    swapOut = Math.max(0, x0 - x1);
  } else {
    // Deposit netIn of YES (x increases -> z decreases -> y decreases)
    const targetX = x0 + netIn;
    let hi = z0;
    let lo = Math.min(z0 - 4, -8);
    while (reservesAtZ(lo, L).xYes < targetX && lo > -50) {
      lo *= 1.6;
    }
    for (let i = 0; i < 42; i++) {
      const mid = 0.5 * (lo + hi);
      if (reservesAtZ(mid, L).xYes < targetX) hi = mid;
      else lo = mid;
    }
    z1 = 0.5 * (lo + hi);
    const { yNo: y1 } = reservesAtZ(z1, L);
    swapOut = Math.max(0, y0 - y1);
  }

  const sharesOut = Math.max(0, netIn + swapOut);
  const newYesProb = Math.min(0.992, Math.max(0.008, normalCdf(z1)));
  const spotPriceAfter = side === "YES" ? newYesProb : 1 - newYesProb;
  const avgPrice = sharesOut > 0 ? usdcIn / sharesOut : spotPriceBefore;
  const priceImpactPct = Math.max(0, (spotPriceAfter - spotPriceBefore) * 100);
  const maxPayoutUsdc = sharesOut; // 1 winning share = 1 USDC
  const potentialProfitUsdc = Math.max(0, maxPayoutUsdc - usdcIn);
  const roiPct = usdcIn > 0 ? (potentialProfitUsdc / usdcIn) * 100 : 0;

  return {
    side,
    usdcIn,
    feeUsdc,
    sharesOut,
    avgPrice,
    spotPriceBefore,
    spotPriceAfter,
    priceImpactPct,
    maxPayoutUsdc,
    potentialProfitUsdc,
    roiPct,
    newYesProb,
  };
}

/**
 * Calibrate suggested initial pm-AMM liquidity L_0 and fee (bps) from CoinGecko realized volatility.
 */
export function calibrateFromVolatility(
  annualizedVolPct: number,
  durationMinutes: number
): { recommendedFeeBps: number; recommendedL0: number; riskTier: "Calm" | "Active" | "Feral" } {
  const safeVol = Number.isFinite(annualizedVolPct) ? annualizedVolPct : 45;
  const safeMins = Number.isFinite(durationMinutes) ? durationMinutes : 60;
  const vol = Math.min(500, Math.max(10, safeVol));
  const feeBps = Math.round(Math.min(120, Math.max(25, vol * 0.65)));
  const timeScale = Math.sqrt(Math.max(15, safeMins) / 60);
  const recommendedL0 = Math.round((14000 / Math.sqrt(vol / 45)) * timeScale / 500) * 500;
  const riskTier = vol < 35 ? "Calm" : vol < 65 ? "Active" : "Feral";
  return {
    recommendedFeeBps: feeBps,
    recommendedL0: Math.max(4000, recommendedL0),
    riskTier,
  };
}
