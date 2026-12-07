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
    description: "No COINGECKO_API_KEY or PANDASCORE_API_KEY in 'use client' files",
    regex: /\b(?:COINGECKO_API_KEY|PANDASCORE_API_KEY)\b/,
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

const sourceFiles = walkFiles(SRC_DIR, new Set([".ts", ".tsx", ".css"])).map((fullPath) => ({
  relPath: path.relative(REPO_ROOT, fullPath),
  content: fs.readFileSync(fullPath, "utf8"),
}));

for (const [name, guard] of Object.entries(GUARDS)) {
  test(`repo guard: ${guard.description} (${name})`, () => {
    const violations = [];
    for (const file of sourceFiles) {
      if (guard.clientOnly && !isClientModule(file.content)) continue;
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
  };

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
});
