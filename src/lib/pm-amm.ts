/**
 * Paradigm Dynamic pm-AMM Mathematical Engine
 *
 * Gaussian Invariant:
 *   (y - x) * Phi((y - x) / L) + L * phi((y - x) / L) - y = 0
 *
 * Parametric form in z = Phi^-1(p), where p = price of YES (Lamb):
 *   y(z) = L * (phi(z) + z * Phi(z))       [NO reserve]
 *   x(z) = L * (phi(z) - z * (1 - Phi(z))) [YES reserve]
 *   y(z) - x(z) = L * z
 *
 * Dynamic liquidity decay:
 *   L(t) = L_0 * sqrt((T - t) / (T - t_0))
 */

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const INV_SQRT_PI = 1 / Math.sqrt(Math.PI);
const INV_SQRT2 = Math.SQRT1_2;

// Acklam inverse-normal rational coefficients
const ACKLAM_A0 = -3.969683028665376e1;
const ACKLAM_A1 = 2.209460984245205e2;
const ACKLAM_A2 = -2.759285104469687e2;
const ACKLAM_A3 = 1.38357751867269e2;
const ACKLAM_A4 = -3.066479806614716e1;
const ACKLAM_A5 = 2.506628277459239;

const ACKLAM_B0 = -5.447609879822406e1;
const ACKLAM_B1 = 1.615858368580409e2;
const ACKLAM_B2 = -1.556989798598866e2;
const ACKLAM_B3 = 6.680131188771972e1;
const ACKLAM_B4 = -1.328068155288572e1;

const ACKLAM_C0 = -7.784894002430293e-3;
const ACKLAM_C1 = -3.223964580411365e-1;
const ACKLAM_C2 = -2.400758277161838;
const ACKLAM_C3 = -2.549732539343734;
const ACKLAM_C4 = 4.374664141464968;
const ACKLAM_C5 = 2.938163982698783;

const ACKLAM_D0 = 7.784695709041462e-3;
const ACKLAM_D1 = 3.224671290700398e-1;
const ACKLAM_D2 = 2.445134137142996;
const ACKLAM_D3 = 3.754408661907416;

// Cody (1969) Chebyshev rational coefficients for erfc (error < 1e-15 across float64)
const ERF_A0 = 3.1611237438705656;
const ERF_A1 = 1.13864154151050156e2;
const ERF_A2 = 3.77485237685302021e2;
const ERF_A3 = 3.20937758913846947e3;
const ERF_A4 = 1.85777706184603153e-1;

const ERF_B0 = 2.36012909523441209e1;
const ERF_B1 = 2.44024637934444173e2;
const ERF_B2 = 1.28261652607737228e3;
const ERF_B3 = 2.84423683343917062e3;

const ERFC_C0 = 5.64188496988670089e-1;
const ERFC_C1 = 8.88314979438837594;
const ERFC_C2 = 6.61191906371416295e1;
const ERFC_C3 = 2.98635138197400131e2;
const ERFC_C4 = 8.8195222124176909e2;
const ERFC_C5 = 1.71204761263407058e3;
const ERFC_C6 = 2.05107837782607147e3;
const ERFC_C7 = 1.23033935479799725e3;
const ERFC_C8 = 2.15311535474403846e-8;

const ERFC_D0 = 1.57449261107098347e1;
const ERFC_D1 = 1.17693950891312499e2;
const ERFC_D2 = 5.37181101862009858e2;
const ERFC_D3 = 1.62138957456669019e3;
const ERFC_D4 = 3.29079923573345963e3;
const ERFC_D5 = 4.36261909014324716e3;
const ERFC_D6 = 3.43936767414372164e3;
const ERFC_D7 = 1.23033935480374942e3;

const ERFC_P0 = 3.05326634961232344e-1;
const ERFC_P1 = 3.60344899949804439e-1;
const ERFC_P2 = 1.25781726111229246e-1;
const ERFC_P3 = 1.60837851487422766e-2;
const ERFC_P4 = 6.58749161529837803e-4;
const ERFC_P5 = 1.63153871373020978e-2;

const ERFC_Q0 = 2.56852019228982242;
const ERFC_Q1 = 1.87295284992346047;
const ERFC_Q2 = 5.27905102951428412e-1;
const ERFC_Q3 = 6.05183413124413191e-2;
const ERFC_Q4 = 2.33520497626869185e-3;

/** Standard normal PDF phi(z) */
export function normalPdf(z: number): number {
  if (!Number.isFinite(z)) return 0;
  return INV_SQRT_2PI * Math.exp(-0.5 * z * z);
}

/**
 * Compute Phi(z) given z and precomputed expZ = Math.exp(-0.5 * z * z)
 * using Cody (1969) rational Chebyshev erfc (full IEEE-754 float64 precision).
 */
function cdfFromZAndExp(z: number, expZ: number): number {
  if (z === 0) return 0.5;
  const ax = Math.abs(z) * INV_SQRT2;
  if (ax <= 0.46875) {
    const y = ax * ax;
    const num = (((ERF_A4 * y + ERF_A0) * y + ERF_A1) * y + ERF_A2) * y + ERF_A3;
    const den = (((y + ERF_B0) * y + ERF_B1) * y + ERF_B2) * y + ERF_B3;
    const erf = (ax * num) / den;
    return 0.5 * (1 + (z < 0 ? -erf : erf));
  }
  let erfcVal: number;
  if (ax <= 4.0) {
    const num =
      (((((((ERFC_C8 * ax + ERFC_C0) * ax + ERFC_C1) * ax + ERFC_C2) * ax + ERFC_C3) * ax +
        ERFC_C4) *
        ax +
        ERFC_C5) *
        ax +
        ERFC_C6) *
        ax +
      ERFC_C7;
    const den =
      (((((((ax + ERFC_D0) * ax + ERFC_D1) * ax + ERFC_D2) * ax + ERFC_D3) * ax + ERFC_D4) * ax +
        ERFC_D5) *
        ax +
        ERFC_D6) *
        ax +
      ERFC_D7;
    erfcVal = (expZ * num) / den;
  } else if (ax < 26.5) {
    const y = 1 / (ax * ax);
    const num = ((((ERFC_P5 * y + ERFC_P0) * y + ERFC_P1) * y + ERFC_P2) * y + ERFC_P3) * y + ERFC_P4;
    const den = ((((y + ERFC_Q0) * y + ERFC_Q1) * y + ERFC_Q2) * y + ERFC_Q3) * y + ERFC_Q4;
    erfcVal = (expZ / ax) * (INV_SQRT_PI - (y * num) / den);
  } else {
    erfcVal = 0;
  }
  return z < 0 ? 0.5 * erfcVal : 1 - 0.5 * erfcVal;
}

/** Standard normal CDF Phi(z) — Cody (1969) rational erfc (error < 1e-15) */
export function normalCdf(z: number): number {
  if (Number.isNaN(z)) return 0.5;
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  return cdfFromZAndExp(z, Math.exp(-0.5 * z * z));
}

/** Inverse standard normal CDF Phi^-1(p) — Acklam rational approximation + 1 Halley polish step */
export function normalInvCdf(p: number): number {
  if (!Number.isFinite(p)) return 0;
  const clamped = Math.min(0.9999, Math.max(0.0001, p));

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let z: number;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    z =
      (((((ACKLAM_C0 * q + ACKLAM_C1) * q + ACKLAM_C2) * q + ACKLAM_C3) * q + ACKLAM_C4) * q +
        ACKLAM_C5) /
      ((((ACKLAM_D0 * q + ACKLAM_D1) * q + ACKLAM_D2) * q + ACKLAM_D3) * q + 1);
  } else if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    z =
      ((((((ACKLAM_A0 * r + ACKLAM_A1) * r + ACKLAM_A2) * r + ACKLAM_A3) * r + ACKLAM_A4) * r +
        ACKLAM_A5) *
        q) /
      (((((ACKLAM_B0 * r + ACKLAM_B1) * r + ACKLAM_B2) * r + ACKLAM_B3) * r + ACKLAM_B4) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - clamped));
    z = -(
      (((((ACKLAM_C0 * q + ACKLAM_C1) * q + ACKLAM_C2) * q + ACKLAM_C3) * q + ACKLAM_C4) * q +
        ACKLAM_C5) /
      ((((ACKLAM_D0 * q + ACKLAM_D1) * q + ACKLAM_D2) * q + ACKLAM_D3) * q + 1)
    );
  }

  // Single Halley refinement lifts Acklam (1e-9) to full float64 precision (~1e-15)
  const expZ = Math.exp(-0.5 * z * z);
  const err = cdfFromZAndExp(z, expZ) - clamped;
  const u = err / (INV_SQRT_2PI * expZ);
  return z - u / (1 + 0.5 * z * u);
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
  if (!Number.isFinite(z) || !Number.isFinite(L) || L <= 0) {
    return { xYes: 0, yNo: 0 };
  }
  const expZ = Math.exp(-0.5 * z * z);
  const phi = INV_SQRT_2PI * expZ;
  const Phi = cdfFromZAndExp(z, expZ);
  const yNo = Math.max(0, L * (phi + z * Phi));
  const xYes = Math.max(0, L * (phi - z * (1 - Phi)));
  return { xYes, yNo };
}

/**
 * Solve gY(z0 + dz) - gY(z0) = delta for dz > 0, where gY(z) = phi(z) + z * Phi(z)
 * and gY'(z) = Phi(z) > 0, gY''(z) = phi(z) > 0.
 *
 * By exact symmetry gX(z) = gY(-z), buying NO at z0 is identical to solving at -z0.
 * Uses Taylor expansion for tiny delta (avoiding cancellation), exact asymptote for
 * extreme delta, and safeguarded Newton-Raphson (3-5 iterations to 1e-12) otherwise.
 */
function solveDimensionlessShift(z0: number, delta: number): number {
  const exp0 = Math.exp(-0.5 * z0 * z0);
  const phi0 = INV_SQRT_2PI * exp0;
  const Phi0 = cdfFromZAndExp(z0, exp0);

  // Small-trade branch: avoids catastrophic cancellation when delta << gY(z0)
  if (delta < 1e-6 * Math.max(1, Phi0)) {
    let dz = delta / Phi0;
    const halfPhi0 = 0.5 * phi0;
    const sixthZPhi0 = (z0 * phi0) / 6;
    for (let i = 0; i < 2; i += 1) {
      const dz2 = dz * dz;
      dz = (delta - halfPhi0 * dz2 + sixthZPhi0 * dz2 * dz) / Phi0;
    }
    return Math.max(delta, dz);
  }

  const g0 = phi0 + z0 * Phi0;
  const target = g0 + delta;

  // Extreme-trade asymptote: for z >= 12, phi(z) < 1e-31 and Phi(z) === 1 in float64
  if (target >= 12) {
    return Math.max(delta, target - z0);
  }

  // Exact bracket: gY(z) = z + gX(z) >= z, so gY(target + 1e-6) >= target always
  let lo = z0;
  let hi = Math.max(z0 + delta, target + 1e-6);
  // Since gY is strictly convex and increasing, both hi and z0 + delta / Phi0 are >= root;
  // starting from above guarantees monotone quadratic Newton convergence in 3-5 steps.
  let z = Math.min(hi, z0 + delta / Math.max(Phi0, 1e-6));
  if (!(z > lo && z <= hi)) {
    z = hi;
  }

  const tolF = 1e-13 * Math.min(delta, 1 + target);
  for (let i = 0; i < 56; i += 1) {
    const expZ = Math.exp(-0.5 * z * z);
    const phi = INV_SQRT_2PI * expZ;
    const Phi = cdfFromZAndExp(z, expZ);
    const f = phi + z * Phi - target;

    if (Math.abs(f) <= tolF) break;
    if (f < 0) lo = z;
    else hi = z;

    let nextZ = Phi > 1e-12 ? z - f / Phi : 0.5 * (lo + hi);
    if (!(nextZ > lo && nextZ < hi)) {
      nextZ = 0.5 * (lo + hi);
    }
    if (Math.abs(nextZ - z) <= 1e-12 * Math.min(Math.abs(z - z0), 1 + Math.abs(z))) {
      z = nextZ;
      break;
    }
    z = nextZ;
  }

  return Math.max(delta, z - z0);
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
 *
 * Exact algebraic identity:
 *   sharesOut = netIn + swapOut = (y1 - y0) + (x0 - x1) = L * |z1 - z0| >= netIn.
 *   avgPrice  = netIn / sharesOut in (0, 1] (execution price on the AMM curve, excluding protocol fee).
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
  const pYes = Math.min(0.999, Math.max(0.001, safeCurrentProb));
  const spotPriceBefore = side === "YES" ? pYes : 1 - pYes;
  const safeFeeBps = Number.isFinite(feeBps) ? Math.min(9999, Math.max(0, feeBps)) : 35;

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
  const delta = netIn / L;

  const dz = solveDimensionlessShift(side === "YES" ? z0 : -z0, delta);
  const z1 = side === "YES" ? z0 + dz : z0 - dz;

  const sharesOut = Math.max(netIn, L * dz);
  const newYesProb = Math.min(0.9999, Math.max(0.0001, normalCdf(z1)));
  const spotPriceAfter = side === "YES" ? newYesProb : 1 - newYesProb;
  const avgPrice = Math.min(1, Math.max(spotPriceBefore, netIn / sharesOut));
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
 * Exact O(1) closed-form inverse of `quoteBuyOutcome`:
 * computes the exact USDC collateral required to receive `targetShares` outcome shares
 * on the Gaussian pm-AMM curve without iterative bisection.
 *
 * Algebraic identity:
 *   dz = targetShares / L
 *   delta = gY(u0 + dz) - gY(u0), where u0 = +z0 (YES) or -z0 (NO) and gY(u) = phi(u) + u*Phi(u)
 *   netIn = L * delta, usdcIn = netIn / (1 - feeBps / 10_000)
 */
export function quoteBuyExactShares(params: {
  side: "YES" | "NO";
  targetShares: number;
  currentYesProb: number;
  activeL: number;
  feeBps?: number;
}): PmAmmQuote {
  const { side, targetShares, currentYesProb, activeL, feeBps = 35 } = params;
  const safeCurrentProb = Number.isFinite(currentYesProb) ? currentYesProb : 0.5;
  const pYes = Math.min(0.999, Math.max(0.001, safeCurrentProb));
  const spotPriceBefore = side === "YES" ? pYes : 1 - pYes;
  const safeFeeBps = Number.isFinite(feeBps) ? Math.min(9999, Math.max(0, feeBps)) : 35;

  if (!Number.isFinite(targetShares) || targetShares <= 0) {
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

  const safeActiveL = Number.isFinite(activeL) ? activeL : 0;
  const L = Math.max(50, safeActiveL);
  const z0 = normalInvCdf(pYes);
  const dz = targetShares / L;
  const u0 = side === "YES" ? z0 : -z0;
  const u1 = u0 + dz;

  const exp0 = Math.exp(-0.5 * u0 * u0);
  const phi0 = INV_SQRT_2PI * exp0;
  const Phi0 = cdfFromZAndExp(u0, exp0);

  let delta: number;
  let Phi1: number;
  if (dz < 1e-5) {
    // 3rd-order Taylor expansion avoids float64 cancellation when dz << gY(u0)
    const dz2 = dz * dz;
    delta = Phi0 * dz + 0.5 * phi0 * dz2 - ((u0 * phi0) / 6) * dz2 * dz;
    Phi1 = Math.min(1, Math.max(0, Phi0 + phi0 * dz - 0.5 * u0 * phi0 * dz2));
  } else if (u1 >= 12) {
    delta = u1 - (phi0 + u0 * Phi0);
    Phi1 = 1;
  } else {
    const exp1 = Math.exp(-0.5 * u1 * u1);
    Phi1 = cdfFromZAndExp(u1, exp1);
    delta = INV_SQRT_2PI * exp1 + u1 * Phi1 - (phi0 + u0 * Phi0);
  }

  delta = Math.min(dz, Math.max(0, delta));
  const netIn = L * delta;
  const netFactor = 1 - safeFeeBps / 10_000;
  const usdcIn = netIn / netFactor;
  const feeUsdc = usdcIn - netIn;

  const rawYesAfter = side === "YES" ? Phi1 : 1 - Phi1;
  const newYesProb = Math.min(0.9999, Math.max(0.0001, rawYesAfter));
  const spotPriceAfter = side === "YES" ? newYesProb : 1 - newYesProb;
  const avgPrice = Math.min(1, Math.max(spotPriceBefore, netIn / targetShares));
  const priceImpactPct = Math.max(0, (spotPriceAfter - spotPriceBefore) * 100);
  const maxPayoutUsdc = targetShares;
  const potentialProfitUsdc = Math.max(0, maxPayoutUsdc - usdcIn);
  const roiPct = usdcIn > 0 ? (potentialProfitUsdc / usdcIn) * 100 : 0;

  return {
    side,
    usdcIn,
    feeUsdc,
    sharesOut: targetShares,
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
  const recommendedL0 = Math.round(((14000 / Math.sqrt(vol / 45)) * timeScale) / 500) * 500;
  const riskTier = vol < 35 ? "Calm" : vol < 65 ? "Active" : "Feral";
  return {
    recommendedFeeBps: feeBps,
    recommendedL0: Math.max(4000, recommendedL0),
    riskTier,
  };
}
