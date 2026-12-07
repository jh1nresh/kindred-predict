const ENDPOINTS = {
  prod: "https://kindred.jeezlabs.io",
  local: "http://localhost:3010",
};

const state = {
  env: "prod",
  filter: "all",
  tabTitle: "",
  tabUrl: "",
  markets: [],
  loading: false,
  error: null,
};

const elTabTitle = document.getElementById("tab-title");
const elHeroSlot = document.getElementById("hero-slot");
const elMarketsList = document.getElementById("markets-list");
const elStatusLine = document.getElementById("status-line");
const elOpenAppLink = document.getElementById("open-app-link");
const btnEnvProd = document.getElementById("env-prod");
const btnEnvLocal = document.getElementById("env-local");
const btnRefresh = document.getElementById("refresh-btn");

function getBaseUrl() {
  return ENDPOINTS[state.env] || ENDPOINTS.prod;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatMult(prob) {
  const p = Math.min(0.99, Math.max(0.01, Number(prob) || 0.5));
  return `${(1 / p).toFixed(2)}×`;
}

function formatCompactUsd(val) {
  const n = Number(val) || 0;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function isCuratedOnchain(m) {
  if (!m.isOnchain) return true;
  const q = String(m.question || "");
  if (/\b(exitra|demo|test|mock|sovereign|fed\s+cuts?\s+rates|fomc|november\s+month)\b/i.test(q)) {
    return false;
  }
  if (/^(above|below)\s+\$?\d/i.test(q) || /^blue\s+wins/i.test(q)) {
    return false;
  }
  return true;
}

function scoreTabRelevance(market) {
  const hay = `${state.tabTitle} ${state.tabUrl}`.toLowerCase();
  if (!hay.trim()) return 0;
  const q = String(market.question || "").toLowerCase();
  const league = String(market.league || "").toLowerCase();
  let score = 0;

  if (league && league.length >= 3 && hay.includes(league)) score += 6;
  const tokens = q
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !["will", "the", "beat", "over", "above", "below", "outperform", "price", "next", "hour", "live", "sprint"].includes(w));

  for (const tok of tokens) {
    if (hay.includes(tok)) score += 4;
  }
  if (market.liveFeed?.kind === "sports") {
    const home = String(market.liveFeed.homeTeam?.name || "").toLowerCase();
    const away = String(market.liveFeed.awayTeam?.name || "").toLowerCase();
    if (home && hay.includes(home)) score += 10;
    if (away && hay.includes(away)) score += 10;
  }
  if (hay.includes("wsop") || hay.includes("poker") || hay.includes("hustler")) {
    if (market.category === "poker" || q.includes("wsop")) score += 12;
  }
  return score;
}

function buildArenaUrl(marketId, side) {
  const base = getBaseUrl();
  const params = new URLSearchParams();
  params.set("market", marketId);
  if (side) params.set("side", side);
  return `${base}/?${params.toString()}`;
}

function renderLedStrip(prob, isDark) {
  const lit = Math.max(1, Math.min(20, Math.round(prob * 20)));
  if (isDark) {
    return `<div class="led-strip">${Array.from({ length: 20 }, (_, i) =>
      `<span class="led-seg ${i < lit ? "lit" : ""}"></span>`
    ).join("")}</div>`;
  }
  return `<div class="card-ticks">${Array.from({ length: 20 }, (_, i) => {
    const cls = i === lit - 1 ? "tip" : i < lit - 1 ? "filled" : "";
    return `<span class="card-tick ${cls}"></span>`;
  }).join("")}</div>`;
}

function getContextSubtitle(m) {
  if (m.liveFeed?.kind === "sports") {
    const s = m.liveFeed;
    return `${m.league || "Live"} · ${s.homeTeam.code} ${s.homeTeam.score}–${s.awayTeam.score} ${s.awayTeam.code} · ${s.clockLabel}`;
  }
  if (m.isOnchain) {
    return `Solana Devnet · Vault ${formatCompactUsd(m.onchainCollateralVaultUsdc ?? m.volumeUsdc)}`;
  }
  if (m.liveFeed?.kind === "tokens") {
    return `CoinGecko DEX · 1h live sprint`;
  }
  return m.categoryLabel || "pm-AMM";
}

function render() {
  elOpenAppLink.href = getBaseUrl();
  elTabTitle.textContent = state.tabTitle || "Open any YouTube, Twitch, Kick, or sports stream";

  if (state.loading && state.markets.length === 0) {
    elHeroSlot.innerHTML = "";
    elMarketsList.innerHTML = `<div class="state-card">Loading live Solana pm-AMM pools…</div>`;
    return;
  }

  if (state.error && state.markets.length === 0) {
    elHeroSlot.innerHTML = "";
    elMarketsList.innerHTML = `<div class="state-card">${escapeHtml(state.error)}<br/>Switch between Live / Local above and refresh.</div>`;
    return;
  }

  const ranked = [...state.markets].sort((a, b) => {
    const relDiff = scoreTabRelevance(b) - scoreTabRelevance(a);
    if (relDiff !== 0) return relDiff;
    const onDiff = (b.isOnchain ? 1 : 0) - (a.isOnchain ? 1 : 0);
    if (onDiff !== 0) return onDiff;
    return (b.onchainCollateralVaultUsdc || b.volumeUsdc || 0) - (a.onchainCollateralVaultUsdc || a.volumeUsdc || 0);
  });

  const matchedHero = ranked[0];
  if (matchedHero) {
    const relScore = scoreTabRelevance(matchedHero);
    const prob = Math.min(0.99, Math.max(0.01, Number(matchedHero.yesProb) || 0.5));
    const pct = Math.round(prob * 100);
    const yesCents = (prob * 100).toFixed(1);
    const noCents = ((1 - prob) * 100).toFixed(1);
    const badgeText = relScore > 0 ? "Matched to tab" : matchedHero.isOnchain ? "Top on-chain pool" : "Live now";

    elHeroSlot.innerHTML = `
      <div class="hero-card">
        <div class="hero-meta">
          <span class="hero-badge"><span class="context-dot"></span>${escapeHtml(badgeText)}</span>
          <span class="mono">${escapeHtml(matchedHero.isOnchain ? formatCompactUsd(matchedHero.onchainCollateralVaultUsdc ?? matchedHero.volumeUsdc) : "Live")}</span>
        </div>
        <h2 class="hero-title">${escapeHtml(matchedHero.question)}</h2>
        <p class="hero-sub">${escapeHtml(getContextSubtitle(matchedHero))}</p>
        <div class="hero-prob-row">
          <div class="hero-prob mono">${pct}<span>%</span></div>
          <span class="hero-sub">${escapeHtml(matchedHero.lambLabel || "Yes")}</span>
        </div>
        ${renderLedStrip(prob, true)}
        <div class="cta-row">
          <a class="btn-yes" href="${buildArenaUrl(matchedHero.id, "YES")}" target="_blank" rel="noopener noreferrer">
            <span>Yes ${yesCents}¢</span>
            <span class="mono">${formatMult(prob)}</span>
          </a>
          <a class="btn-no" href="${buildArenaUrl(matchedHero.id, "NO")}" target="_blank" rel="noopener noreferrer">
            <span>No ${noCents}¢</span>
            <span class="mono">${formatMult(1 - prob)}</span>
          </a>
        </div>
      </div>
    `;
  } else {
    elHeroSlot.innerHTML = "";
  }

  const filtered = ranked.filter((m) => {
    if (matchedHero && m.id === matchedHero.id && state.filter === "all") return false;
    if (state.filter === "onchain") return Boolean(m.isOnchain);
    if (state.filter === "live_sports") return m.category === "sports" && m.status === "live";
    if (state.filter === "tokens") return m.category === "tokens" && !m.isOnchain;
    return m.isOnchain || m.status === "live";
  });

  if (filtered.length === 0) {
    elMarketsList.innerHTML = `<div class="state-card">No active markets in this filter right now.</div>`;
    return;
  }

  elMarketsList.innerHTML = filtered
    .slice(0, 12)
    .map((m) => {
      const prob = Math.min(0.99, Math.max(0.01, Number(m.yesProb) || 0.5));
      const pct = Math.round(prob * 100);
      return `
        <article class="market-card">
          <div class="card-top">
            <span>${escapeHtml(m.isOnchain ? "On-chain" : m.league || m.categoryLabel || "Live")}</span>
            <span class="mono">${pct}% Yes</span>
          </div>
          <h3 class="card-title">${escapeHtml(m.question)}</h3>
          <p class="card-sub">${escapeHtml(getContextSubtitle(m))}</p>
          ${renderLedStrip(prob, false)}
          <div class="card-actions">
            <a class="pill-yes" href="${buildArenaUrl(m.id, "YES")}" target="_blank" rel="noopener noreferrer">
              <span>Yes</span>
              <span class="mono">${formatMult(prob)}</span>
            </a>
            <a class="pill-no" href="${buildArenaUrl(m.id, "NO")}" target="_blank" rel="noopener noreferrer">
              <span>No</span>
              <span class="mono">${formatMult(1 - prob)}</span>
            </a>
          </div>
        </article>
      `;
    })
    .join("");
}

async function fetchMarkets() {
  state.loading = true;
  state.error = null;
  render();

  const base = getBaseUrl();
  try {
    const [onchainRes, liveRes] = await Promise.allSettled([
      fetch(`${base}/api/onchain/markets?network=devnet`, { cache: "no-store" }).then((r) => r.json()),
      fetch(`${base}/api/markets`, { cache: "no-store" }).then((r) => r.json()),
    ]);

    const onchain =
      onchainRes.status === "fulfilled" && Array.isArray(onchainRes.value?.markets)
        ? onchainRes.value.markets.filter(isCuratedOnchain)
        : [];
    const offchain =
      liveRes.status === "fulfilled" && Array.isArray(liveRes.value?.markets)
        ? liveRes.value.markets
        : [];

    state.markets = [...onchain, ...offchain];
    if (state.markets.length === 0) {
      state.error = `Could not reach ${base}.`;
    } else {
      elStatusLine.textContent = `${onchain.length} on-chain · ${offchain.filter((m) => m.status === "live").length} live feeds`;
    }
  } catch (err) {
    state.error = err instanceof Error ? err.message : "Failed to load Kindred feeds";
  } finally {
    state.loading = false;
    render();
  }
}

async function detectActiveTab() {
  if (!chrome?.tabs?.query) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) {
      state.tabTitle = tab.title || "";
      state.tabUrl = tab.url || "";
      render();
    }
  } catch {
    // Ignore
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "KINDRED_ACTIVE_TAB" && msg.payload) {
    state.tabTitle = msg.payload.title || "";
    state.tabUrl = msg.payload.url || "";
    render();
  }
});

function setEnv(nextEnv) {
  state.env = nextEnv;
  btnEnvProd.classList.toggle("active", nextEnv === "prod");
  btnEnvLocal.classList.toggle("active", nextEnv === "local");
  if (chrome?.storage?.local) {
    chrome.storage.local.set({ kindredEnv: nextEnv }).catch(() => {});
  }
  void fetchMarkets();
}

btnEnvProd.addEventListener("click", () => setEnv("prod"));
btnEnvLocal.addEventListener("click", () => setEnv("local"));
btnRefresh.addEventListener("click", () => void fetchMarkets());

document.querySelectorAll(".filter-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-chip").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.filter = btn.getAttribute("data-filter") || "all";
    render();
  });
});

(async function init() {
  if (chrome?.storage?.local) {
    try {
      const stored = await chrome.storage.local.get("kindredEnv");
      if (stored?.kindredEnv === "local" || stored?.kindredEnv === "prod") {
        state.env = stored.kindredEnv;
        btnEnvProd.classList.toggle("active", state.env === "prod");
        btnEnvLocal.classList.toggle("active", state.env === "local");
      }
    } catch {
      // Ignore storage errors
    }
  }
  await detectActiveTab();
  await fetchMarkets();
})();
