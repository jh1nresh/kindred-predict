import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(REPO_ROOT, "src");

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out.sort();
}

function isClientModule(content) {
  return /^\s*["']use client["'];?/m.test(content.slice(0, 120));
}

function findPatternViolations(content, relPath, regex) {
  const violations = [];
  const lines = content.split(/\r?\n/);
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);
  for (let i = 0; i < lines.length; i += 1) {
    re.lastIndex = 0;
    const match = re.exec(lines[i]);
    if (match) {
      violations.push(`${relPath}:${i + 1}: matched "${match[0]}"`);
    }
  }
  return violations;
}

const GUARDS = {
  noPureBlack: {
    description: "No pure black #000 or #000000 in src/",
    regex: /#000(?:000)?(?![0-9a-fA-F])/,
  },
  noTransitionAll: {
    description: "No transition-all in src/",
    regex: /\btransition-all\b/,
  },
  noArbitrarySpacing: {
    description: "No arbitrary Tailwind spacing p-[...], m-[...], gap-[...] in src/",
    regex: /(?:^|[\s"'`:])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y)-\[/,
  },
  noUppercaseWideTracking: {
    description: "No uppercase or wide-tracked labels in src/",
    regex: /\b(?:uppercase|tracking-wider|tracking-widest)\b/,
  },
  noHeavyFontWeight: {
    description: "No font weights 700+ (font-bold / extrabold / black / 700-900) in src/",
    regex: /\b(?:font-bold|font-extrabold|font-black)\b|font-\[[789]00\]|font-weight\s*:\s*[789]00/,
  },
  noMinHScreen: {
    description: "No min-h-screen (use min-h-dvh) in src/",
    regex: /\bmin-h-screen\b/,
  },
  noForbiddenMotion: {
    description: "No scale(0) or ease-in motion in src/",
    regex: /scale\(\s*0\s*\)|(?:^|[\s"'`:])ease-in(?=$|[\s"'`;,])/,
  },
  noServerSecretsInClient: {
    description: "No COINGECKO_API_KEY, COINGECKO_API_TIER, or PANDASCORE_API_KEY in 'use client' files",
    regex: /\b(?:COINGECKO_API_KEY|COINGECKO_API_TIER|PANDASCORE_API_KEY)\b/,
    clientOnly: true,
  },
  noPrivyOrSolanaSecretsInClient: {
    description: "No Privy app secret or Solana private key env vars in 'use client' files",
    regex: /\b(?:PRIVY_APP_SECRET|SOLANA_PRIVATE_KEY|WALLET_PRIVATE_KEY|ANCHOR_WALLET)\b/,
    clientOnly: true,
  },
  noDateNowInInitialUseState: {
    description: "No Date.now() in initial useState(...) inside 'use client' files",
    regex: /\buseState\s*(?:<[^>]*>)?\s*\([^)]*Date\.now\s*\(/,
    clientOnly: true,
  },
  noDeFiOrRpcSecretsInClient: {
    description:
      "No Jupiter, Kamino, Helius, or server RPC secret env vars in 'use client' files",
    regex: /\b(?:JUPITER_API_KEY|KAMINO_API_KEY|HELIUS_API_KEY|SOLANA_RPC_URL|RPC_SECRET|ALCHEMY_API_KEY)\b/,
    clientOnly: true,
  },
  noNextPublicSecretPrefix: {
    description: "No NEXT_PUBLIC_ prefix on server-only API keys or wallet secrets in src/",
    regex:
      /\bNEXT_PUBLIC_(?:COINGECKO_API_KEY|COINGECKO_API_TIER|PANDASCORE_API_KEY|JUPITER_API_KEY|KAMINO_API_KEY|HELIUS_API_KEY|PRIVY_APP_SECRET|SOLANA_PRIVATE_KEY|WALLET_PRIVATE_KEY|ANCHOR_WALLET)\b/,
  },
  noHardcodedApiSecrets: {
    description: "No hardcoded CoinGecko, Jupiter, Privy, or Bearer API secrets in src/",
    regex:
      /["'`]CG-[A-Za-z0-9_-]{12,}["'`]|["'`]privy_app_secret_[A-Za-z0-9_-]{8,}["'`]|["'`]sk_(?:live|test)_[A-Za-z0-9_-]{12,}["'`]|(?:JUPITER_API_KEY|COINGECKO_API_KEY|PANDASCORE_API_KEY|PRIVY_APP_SECRET)\s*[:=]\s*["'`][A-Za-z0-9_-]{12,}["'`]|Authorization["']?\s*:\s*["']Bearer\s+[A-Za-z0-9._-]{20,}["']/,
  },
  noHydrationUnsafeHooksInClient: {
    description:
      "No new Date() or Math.random() inside initial useState/useRef, or Date.now() in initial useRef in 'use client' files",
    regex:
      /\buse(?:State|Ref)\s*(?:<[^>]*>)?\s*\([^)]*(?:new\s+Date\s*\(\s*\)|Math\.random\s*\()|\buseRef\s*(?:<[^>]*>)?\s*\([^)]*Date\.now\s*\(/,
    clientOnly: true,
  },
  noFabricatedYieldOrMockMetricIdentifiers: {
    description:
      "No MOCK/FAKE/FALLBACK/DEFAULT/SIMULATED APY, APR, yield, TVL, volume, PnL, or balance identifiers in src/",
    regex:
      /\b(?:MOCK|FAKE|FALLBACK|DEFAULT|SIMULATED|HARDCODED)_(?:APY|APR|YIELD|TVL|VOLUME|PNL|BALANCE)\b|\b(?:mock|fake|fallback|simulated|hardcoded)(?:Apy|Apr|Yield|Tvl|Volume|Pnl)\b/,
  },
  noHardcodedApyDisplayLiterals: {
    description: "No hardcoded static percentage APY/APR display literals in src/components/",
    regex: /["'>]\s*~?\d+(?:\.\d+)?%\s*(?:APY|APR)\b/,
    componentsOnly: true,
  },
  noLocalHomePathsInCode: {
    description: "No machine-specific /Users/ or /home/ filesystem paths in src/",
    regex: /["'`]\/(?:Users|home)\/[A-Za-z0-9._-]+\//,
  },
};

function checkLayoutContract(content) {
  const errors = [];
  if (!/export\s+const\s+viewport\b/.test(content)) {
    errors.push("layout.tsx missing exported viewport");
  }
  for (const required of [
    /viewportFit\s*:\s*["']cover["']/,
    /interactiveWidget\s*:\s*["']resizes-content["']/,
    /themeColor\s*:\s*["']#090b0f["']/,
    /colorScheme\s*:\s*["']dark["']/,
  ]) {
    if (!required.test(content)) {
      errors.push(`layout.tsx missing viewport property matching ${required}`);
    }
  }
  if (/userScalable\s*:\s*false/.test(content)) {
    errors.push("layout.tsx must not set userScalable: false");
  }
  if (/maximumScale\s*:\s*1\b/.test(content)) {
    errors.push("layout.tsx must not set maximumScale: 1");
  }
  return errors;
}

function checkGlobalsContract(content) {
  const errors = [];
  for (const required of [
    /scrollbar-gutter\s*:\s*stable/,
    /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/,
    /@media\s*\(\s*pointer\s*:\s*coarse\s*\)/,
    /--ease-out\s*:\s*cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)/,
  ]) {
    if (!required.test(content)) {
      errors.push(`globals.css missing rule matching ${required}`);
    }
  }
  return errors;
}

function parseDesignFrontmatterHexColors(designContent) {
  const match = designContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/);
  const colors = {};
  let inColors = false;
  for (const line of lines) {
    if (/^colors:\s*$/.test(line)) {
      inColors = true;
      continue;
    }
    if (inColors && /^\S/.test(line)) {
      break;
    }
    if (inColors) {
      const entry = line.match(/^\s{2}([a-z0-9-]+)\s*:\s*["']?(#[0-9a-fA-F]{6})["']?/);
      if (entry) {
        colors[entry[1]] = entry[2].toLowerCase();
      }
    }
  }
  return colors;
}

function checkTypographyAndDesignSyncContract(layoutContent, globalsContent, designContent) {
  const errors = [];
  if (!/import\s*\{[^}]*\bInter\b[^}]*\bSpace_Grotesk\b[^}]*\}\s*from\s*["']next\/font\/google["']/.test(layoutContent)) {
    errors.push("layout.tsx must load strict 2-font pair Inter and Space_Grotesk from next/font/google");
  }
  if (!/display\s*:\s*["']swap["']/.test(layoutContent)) {
    errors.push("layout.tsx fonts must specify display: 'swap'");
  }
  if (!/adjustFontFallback\s*:\s*true/.test(layoutContent)) {
    errors.push("layout.tsx fonts must enable adjustFontFallback: true");
  }
  if (/weight\s*:\s*\[[^\]]*["'][789]00["']/.test(layoutContent)) {
    errors.push("layout.tsx must not load font weights 700+");
  }
  if (!/font-variant-numeric\s*:\s*tabular-nums/.test(globalsContent)) {
    errors.push("globals.css must declare font-variant-numeric: tabular-nums");
  }

  const globalsLower = globalsContent.toLowerCase();
  const designColors = parseDesignFrontmatterHexColors(designContent);
  const designKeys = Object.keys(designColors);
  if (designKeys.length === 0) {
    errors.push("DESIGN.md frontmatter missing colors block");
  } else {
    for (const [token, hex] of Object.entries(designColors)) {
      if (!globalsLower.includes(hex)) {
        errors.push(`globals.css missing DESIGN.md token color ${token} (${hex})`);
      }
    }
  }
  return errors;
}

function checkProtocolAndNext16Contract({
  solanaConfigContent,
  marketsDataContent,
  nextConfigContent,
  apiRouteContents,
}) {
  const errors = [];
  const canonicalProgramId = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
  if (!solanaConfigContent.includes(canonicalProgramId)) {
    errors.push(`solana-config.ts missing canonical PM_AMM_PROGRAM_ID ${canonicalProgramId}`);
  }
  if (!marketsDataContent.includes(canonicalProgramId)) {
    errors.push(`markets.ts missing canonical PREDICT_PROGRAM_ID ${canonicalProgramId}`);
  }
  if (!/PM_AMM_MIN_DURATION_SECS\s*=\s*300\b/.test(solanaConfigContent)) {
    errors.push("solana-config.ts must enforce PM_AMM_MIN_DURATION_SECS = 300");
  }
  if (!/PM_AMM_SWAP_FEE_BPS\s*=\s*200\b/.test(solanaConfigContent)) {
    errors.push("solana-config.ts must enforce PM_AMM_SWAP_FEE_BPS = 200");
  }

  if (/cacheComponents\s*:\s*true/.test(nextConfigContent)) {
    for (const [routePath, content] of Object.entries(apiRouteContents)) {
      if (!/\bawait\s+connection\s*\(\s*\)/.test(content)) {
        errors.push(`${routePath} must call await connection() when cacheComponents: true`);
      }
    }
  }
  return errors;
}

function checkEnvExampleAndExtensionHygiene({ envExampleContent, extensionFiles }) {
  const errors = [];
  if (GUARDS.noNextPublicSecretPrefix.regex.test(envExampleContent)) {
    errors.push(".env.example must never prefix server secrets with NEXT_PUBLIC_");
  }
  for (const line of envExampleContent.split(/\r?\n/)) {
    const m = line.match(/^(COINGECKO_API_KEY|PANDASCORE_API_KEY|JUPITER_API_KEY|PRIVY_APP_SECRET)\s*=\s*(.+)$/);
    if (m && m[2].trim().length > 0) {
      errors.push(`.env.example must leave ${m[1]} blank (found non-empty value)`);
    }
  }

  let sawDeepLinkBuilder = false;
  for (const file of extensionFiles) {
    if (GUARDS.noHardcodedApiSecrets.regex.test(file.content)) {
      errors.push(`${file.relPath} contains hardcoded API secret`);
    }
    if (GUARDS.noNextPublicSecretPrefix.regex.test(file.content)) {
      errors.push(`${file.relPath} contains NEXT_PUBLIC_ server secret`);
    }
    if (GUARDS.noLocalHomePathsInCode.regex.test(file.content)) {
      errors.push(`${file.relPath} contains hardcoded local home path`);
    }
    if (
      file.relPath.endsWith("sidepanel.js") &&
      /params\.set\(\s*["']market["']/.test(file.content) &&
      /params\.set\(\s*["']side["']/.test(file.content)
    ) {
      sawDeepLinkBuilder = true;
    }
  }
  if (!sawDeepLinkBuilder) {
    errors.push("extension/sidepanel.js missing /?market=<id>&side=YES|NO deep-link builder");
  }
  return errors;
}

const sourceFiles = walkFiles(SRC_DIR, new Set([".ts", ".tsx", ".css"])).map((fullPath) => ({
  relPath: path.relative(REPO_ROOT, fullPath),
  content: fs.readFileSync(fullPath, "utf8"),
}));

for (const [name, guard] of Object.entries(GUARDS)) {
  test(`repo guard: ${guard.description} (${name})`, () => {
    const violations = [];
    for (const file of sourceFiles) {
      if (guard.clientOnly && !isClientModule(file.content)) continue;
      if (guard.componentsOnly && !file.relPath.startsWith(`src${path.sep}components${path.sep}`)) {
        continue;
      }
      violations.push(...findPatternViolations(file.content, file.relPath, guard.regex));
    }
    assert.deepEqual(violations, [], `Guard ${name} failed:\n${violations.join("\n")}`);
  });
}

test("repo guard: layout.tsx mobile-native viewport contract", () => {
  const layoutContent = fs.readFileSync(path.join(SRC_DIR, "app", "layout.tsx"), "utf8");
  assert.deepEqual(checkLayoutContract(layoutContent), []);
});

test("repo guard: globals.css stability, motion & coarse-pointer contracts", () => {
  const globalsContent = fs.readFileSync(path.join(SRC_DIR, "app", "globals.css"), "utf8");
  assert.deepEqual(checkGlobalsContract(globalsContent), []);
});

test("repo guard: DESIGN.md typography & Obsidian palette sync with layout.tsx and globals.css", () => {
  const layoutContent = fs.readFileSync(path.join(SRC_DIR, "app", "layout.tsx"), "utf8");
  const globalsContent = fs.readFileSync(path.join(SRC_DIR, "app", "globals.css"), "utf8");
  const designContent = fs.readFileSync(path.join(REPO_ROOT, "DESIGN.md"), "utf8");
  assert.deepEqual(
    checkTypographyAndDesignSyncContract(layoutContent, globalsContent, designContent),
    []
  );
});

test("repo guard: canonical pm-AMM protocol constants & Next.js 16 cacheComponents dynamic API contract", () => {
  const solanaConfigContent = fs.readFileSync(
    path.join(SRC_DIR, "lib", "solana-config.ts"),
    "utf8"
  );
  const marketsDataContent = fs.readFileSync(path.join(SRC_DIR, "data", "markets.ts"), "utf8");
  const nextConfigContent = fs.readFileSync(path.join(REPO_ROOT, "next.config.ts"), "utf8");
  const apiRouteFiles = walkFiles(path.join(SRC_DIR, "app", "api"), new Set([".ts"])).filter((p) =>
    p.endsWith(`${path.sep}route.ts`)
  );
  const apiRouteContents = Object.fromEntries(
    apiRouteFiles.map((fullPath) => [
      path.relative(REPO_ROOT, fullPath),
      fs.readFileSync(fullPath, "utf8"),
    ])
  );
  assert.ok(apiRouteFiles.length >= 6, "Expected at least 6 API route handlers under src/app/api/");
  assert.deepEqual(
    checkProtocolAndNext16Contract({
      solanaConfigContent,
      marketsDataContent,
      nextConfigContent,
      apiRouteContents,
    }),
    []
  );
});

test("repo guard: .env.example secret hygiene & Chrome extension code contracts", () => {
  const envExampleContent = fs.readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8");
  const extensionDir = path.join(REPO_ROOT, "extension");
  const extensionFiles = walkFiles(extensionDir, new Set([".js", ".html", ".css", ".json"])).map(
    (fullPath) => ({
      relPath: path.relative(REPO_ROOT, fullPath),
      content: fs.readFileSync(fullPath, "utf8"),
    })
  );
  assert.deepEqual(
    checkEnvExampleAndExtensionHygiene({ envExampleContent, extensionFiles }),
    []
  );
});

test("repo guard self-test: every guard demonstrably catches synthetic violations", () => {
  const syntheticViolations = {
    noPureBlack: `const bg = "bg-[#000]"; const bg2 = "#000000";`,
    noTransitionAll: `<div className="transition-all duration-150" />`,
    noArbitrarySpacing: `<div className="p-[13px] mt-[5px] gap-[7px]" />`,
    noUppercaseWideTracking: `<span className="uppercase tracking-wider" />`,
    noHeavyFontWeight: `<h1 className="font-bold">Title</h1>`,
    noMinHScreen: `<main className="min-h-screen" />`,
    noForbiddenMotion: `.bad { transform: scale(0); transition: opacity 150ms ease-in; }`,
    noServerSecretsInClient: `"use client";\nconst k = process.env.COINGECKO_API_KEY;\nconst p = process.env.PANDASCORE_API_KEY;`,
    noPrivyOrSolanaSecretsInClient: `"use client";\nconst s = process.env.PRIVY_APP_SECRET;\nconst pk = process.env.SOLANA_PRIVATE_KEY;`,
    noDateNowInInitialUseState: `"use client";\nconst [now] = useState<number>(Date.now());`,
    noDeFiOrRpcSecretsInClient: `"use client";\nconst j = process.env.JUPITER_API_KEY;\nconst r = process.env.SOLANA_RPC_URL;`,
    noNextPublicSecretPrefix: `const bad = process.env.NEXT_PUBLIC_COINGECKO_API_KEY;`,
    noHardcodedApiSecrets: `const key = "CG-AbCdEf1234567890"; const hdr = { Authorization: "Bearer superSecretToken1234567890" };`,
    noHydrationUnsafeHooksInClient: `"use client";\nconst [d] = useState(new Date());\nconst r = useRef(Date.now());`,
    noFabricatedYieldOrMockMetricIdentifiers: `const FALLBACK_APY = 8.4; const mockVolume = 100000;`,
    noHardcodedApyDisplayLiterals: `<span>12.4% APY</span>`,
    noLocalHomePathsInCode: `const dir = "/Users/dev/projects/kindred";`,
  };

  assert.deepEqual(
    Object.keys(syntheticViolations).sort(),
    Object.keys(GUARDS).sort(),
    "Every guard in GUARDS must have a matching synthetic violation self-test"
  );

  for (const [name, sample] of Object.entries(syntheticViolations)) {
    const guard = GUARDS[name];
    assert.ok(guard, `Missing guard definition for ${name}`);
    if (guard.clientOnly) {
      assert.equal(isClientModule(sample), true, `Sample for ${name} must be a client module`);
    }
    const found = findPatternViolations(sample, `synthetic/${name}.tsx`, guard.regex);
    assert.ok(found.length > 0, `Guard ${name} failed to catch its synthetic violation`);
  }

  assert.ok(
    checkLayoutContract(`export const viewport = { userScalable: false, maximumScale: 1 };`).length >= 2,
    "layout contract must reject userScalable: false / maximumScale: 1"
  );
  assert.ok(
    checkGlobalsContract(`body { color: white; }`).length >= 4,
    "globals contract must reject missing stability/motion rules"
  );
  assert.ok(
    checkTypographyAndDesignSyncContract(
      `import { Roboto } from "next/font/google"; const f = Roboto({ weight: ["700"] });`,
      `body { color: #ffffff; }`,
      `---\ncolors:\n  neutral: "#090B0F"\n---`
    ).length >= 5,
    "typography & design sync contract must reject wrong font, weight 700, missing tabular-nums, and drifted hex tokens"
  );
  assert.ok(
    checkProtocolAndNext16Contract({
      solanaConfigContent: `export const PM_AMM_MIN_DURATION_SECS = 60;`,
      marketsDataContent: `export const PREDICT_PROGRAM_ID = "wrong";`,
      nextConfigContent: `const c = { cacheComponents: true };`,
      apiRouteContents: { "src/app/api/markets/route.ts": `export async function GET() {}` },
    }).length >= 5,
    "protocol & Next.js 16 contract must reject drifted program ID, duration/fee constants, and missing await connection()"
  );
  assert.ok(
    checkEnvExampleAndExtensionHygiene({
      envExampleContent: `NEXT_PUBLIC_COINGECKO_API_KEY=foo\nJUPITER_API_KEY=CG-SecretValue123456`,
      extensionFiles: [
        {
          relPath: "extension/sidepanel.js",
          content: `const p = "/Users/dev/x"; const k = "CG-AbCdEf1234567890";`,
        },
      ],
    }).length >= 4,
    "env & extension hygiene contract must reject leaked secrets, home paths, and missing deep-link builder"
  );
});

test("repo guard: PortfolioView and wallet usdcBalance never fall back to fake demo cash", () => {
  const walletContent = fs.readFileSync(
    path.join(SRC_DIR, "components", "KindredWalletProvider.tsx"),
    "utf8"
  );
  const portfolioContent = fs.readFileSync(
    path.join(SRC_DIR, "components", "PortfolioView.tsx"),
    "utf8"
  );

  assert.equal(
    /usdcBalance:\s*[\s\S]{0,120}\?\s*onchainUsdcBalance\s*:\s*demoUsdcBalance/.test(walletContent),
    false,
    "KindredWalletProvider must not fall back usdcBalance to demoUsdcBalance"
  );
  assert.equal(
    /demoUsdcBalance|DEFAULT_DEMO_USDC_BALANCE/.test(portfolioContent),
    false,
    "PortfolioView must never read fake demoUsdcBalance"
  );

  const earnViewPath = path.join(SRC_DIR, "components", "EarnView.tsx");
  if (fs.existsSync(earnViewPath)) {
    const earnContent = fs.readFileSync(earnViewPath, "utf8");
    assert.equal(
      /demoUsdcBalance|DEFAULT_DEMO_USDC_BALANCE/.test(earnContent),
      false,
      "EarnView must never read fake demoUsdcBalance"
    );
  }
});

function stripJsComments(source) {
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match[0] === "/" ? " " : match)
  );
}

const IMPORT_STMT_RE =
  /(?:^|[;\n])\s*import\s+["']([^"']+)["']|(?:^|[;\n])\s*(?:import|export)\s+(type\b)?[^;"'`]*?\bfrom\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;

const parsedImportsCache = new WeakMap();

function parseFileImports(file) {
  const cached = parsedImportsCache.get(file);
  if (cached) return cached;

  const cleaned = stripJsComments(file.content);
  const all = [];
  const runtime = [];
  IMPORT_STMT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_STMT_RE.exec(cleaned))) {
    const spec = m[1] ?? m[3] ?? m[4];
    const isTypeOnly = Boolean(m[2]);
    all.push(spec);
    if (!isTypeOnly) runtime.push(spec);
  }
  const result = { all, runtime };
  parsedImportsCache.set(file, result);
  return result;
}

function checkNoOrphanSrcModules({ moduleRelPaths, allFiles }) {
  const normalizedInbound = new Set();
  for (const file of allFiles) {
    const dir = path.posix.dirname(file.relPath.replace(/\\/g, "/"));
    for (const spec of parseFileImports(file).all) {
      let resolved = null;
      if (spec.startsWith("@/")) {
        resolved = `src/${spec.slice(2)}`;
      } else if (spec.startsWith(".")) {
        resolved = path.posix.normalize(path.posix.join(dir, spec));
      }
      if (!resolved) continue;
      const stripped = resolved.replace(/\.(?:ts|tsx|mjs|js)$/, "");
      normalizedInbound.add(stripped);
      normalizedInbound.add(`${stripped}/index`);
    }
  }

  const orphans = [];
  for (const relPath of moduleRelPaths) {
    const posix = relPath.replace(/\\/g, "/");
    const stripped = posix.replace(/\.(?:ts|tsx)$/, "");
    if (!normalizedInbound.has(stripped)) {
      orphans.push(`${posix}: module has zero inbound imports in src/ or tests/`);
    }
  }
  return orphans;
}

const FORBIDDEN_CLIENT_IMPORTS = [
  /^next\/server(?:\/|$)/,
  /^node:/,
  /^@\/app\/api(?:\/|$)/,
  /^@\/lib\/live-feeds(?:\.ts)?$/,
  /(?:^|\/)live-feeds(?:\.ts)?$/,
  /^@\/lib\/coingecko-analyst(?:\.ts)?$/,
  /(?:^|\/)coingecko-analyst(?:\.ts)?$/,
];

function checkClientServerImportBoundary(files) {
  const violations = [];
  for (const file of files) {
    if (!isClientModule(file.content)) continue;
    for (const spec of parseFileImports(file).runtime) {
      if (FORBIDDEN_CLIENT_IMPORTS.some((re) => re.test(spec))) {
        violations.push(`${file.relPath}: 'use client' module imports server-only specifier "${spec}"`);
      }
    }
  }
  return violations;
}

test("repo guard: No orphan/dead modules in src/components, src/lib, or src/data (noOrphanSrcModules)", () => {
  const candidateDirs = ["components", "lib", "data"].map((d) => path.join(SRC_DIR, d));
  const moduleRelPaths = candidateDirs.flatMap((dir) =>
    walkFiles(dir, new Set([".ts", ".tsx"])).map((p) => path.relative(REPO_ROOT, p))
  );
  const testFiles = walkFiles(path.join(REPO_ROOT, "tests"), new Set([".mjs", ".ts"])).map(
    (fullPath) => ({
      relPath: path.relative(REPO_ROOT, fullPath),
      content: fs.readFileSync(fullPath, "utf8"),
    })
  );
  const allFiles = [...sourceFiles, ...testFiles];
  assert.deepEqual(checkNoOrphanSrcModules({ moduleRelPaths, allFiles }), []);

  // Synthetic negative + comment-bypass self-tests
  assert.ok(
    checkNoOrphanSrcModules({
      moduleRelPaths: ["src/components/GhostWidget.tsx"],
      allFiles: [
        {
          relPath: "src/app/page.tsx",
          content: `// import { GhostWidget } from "@/components/GhostWidget";\n/* import "@/components/GhostWidget"; */\nexport const X = "@/components/GhostWidget";`,
        },
      ],
    }).length === 1,
    "noOrphanSrcModules must catch unreferenced modules even when mentioned in comments or string literals"
  );
});

test("repo guard: 'use client' modules never import next/server, node:*, or server-only libs (clientServerImportBoundary)", () => {
  assert.deepEqual(checkClientServerImportBoundary(sourceFiles), []);

  // Parameterized adversarial counterexamples (including export-type preceding runtime import & dynamic import)
  const badCases = [
    {
      name: "direct next/server + server lib",
      content: `"use client";\nimport { NextResponse } from "next/server";\nimport { getLiveMarketsPayload } from "@/lib/live-feeds";`,
      expectedCount: 2,
    },
    {
      name: "counterexample #1: export type followed by runtime server import",
      content: `"use client";\nexport type Props = { a: string };\nimport { NextResponse } from "next/server";`,
      expectedCount: 1,
    },
    {
      name: "dynamic import() of node:fs",
      content: `"use client";\nexport async function x() { return import("node:fs"); }`,
      expectedCount: 1,
    },
    {
      name: "type-only import is allowed",
      content: `"use client";\nimport type { LiveMarketsResponse } from "@/lib/live-feeds";\nexport const OK = "next/server";`,
      expectedCount: 0,
    },
  ];
  for (const c of badCases) {
    const violations = checkClientServerImportBoundary([
      { relPath: "src/components/Probe.tsx", content: c.content },
    ]);
    assert.equal(violations.length, c.expectedCount, `Case failed: ${c.name}`);
  }
});

function checkCoinGeckoAttributionContract(filesByName) {
  const errors = [];
  for (const [name, content] of Object.entries(filesByName)) {
    if (!content.includes("COINGECKO_ATTRIBUTION_URL")) {
      errors.push(`${name}: missing clickable COINGECKO_ATTRIBUTION_URL attribution link`);
    }
    if (!content.includes("Data by CoinGecko API")) {
      errors.push(`${name}: missing required "Data by CoinGecko API" attribution copy`);
    }
  }
  return errors;
}

test("repo guard: CoinGecko Attribution Guide links stay clickable across TopNav, Risk Screener, Portfolio & Footer", () => {
  const targets = [
    "TopNav.tsx",
    "LongTailRiskScreener.tsx",
    "PortfolioView.tsx",
    "KindredApp.tsx",
  ];
  const filesByName = Object.fromEntries(
    targets.map((name) => [
      name,
      fs.readFileSync(path.join(SRC_DIR, "components", name), "utf8"),
    ])
  );
  assert.deepEqual(checkCoinGeckoAttributionContract(filesByName), []);

  // Negative probe self-test: unlinked plain text attribution must fail the gate
  assert.equal(
    checkCoinGeckoAttributionContract({
      "TopNav.tsx": `<span>Data by CoinGecko API</span>`,
    }).length,
    1
  );
});
