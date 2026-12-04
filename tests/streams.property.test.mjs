import test from "node:test";
import assert from "node:assert/strict";
import { parseStreamEmbedUrl } from "../src/lib/streams.ts";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALLOWED_EMBED_HOSTS = new Set(["www.youtube.com", "player.twitch.tv", "player.kick.com"]);

function assertEmbedSecurityInvariant(result, sourceInput) {
  if (result === null) return;
  assert.equal(typeof result, "string");
  assert.ok(!/\s/.test(result), `Embed URL contains whitespace for input ${sourceInput}: ${result}`);
  assert.ok(!result.includes(".."), `Embed URL contains traversal for input ${sourceInput}: ${result}`);
  const parsed = new URL(result);
  assert.equal(parsed.protocol, "https:", `Embed URL not https for input ${sourceInput}: ${result}`);
  assert.equal(parsed.username, "", `Embed URL has username for input ${sourceInput}`);
  assert.equal(parsed.password, "", `Embed URL has password for input ${sourceInput}`);
  assert.ok(
    ALLOWED_EMBED_HOSTS.has(parsed.hostname),
    `Embed URL host "${parsed.hostname}" not allowlisted for input ${sourceInput}`
  );
}

test("streams counterexamples: adversarial URLs are strictly rejected", () => {
  const maliciousUrls = [
    "",
    "   ",
    "javascript:alert(1)",
    "javascript:alert(1)//https://www.youtube.com/watch?v=12345678901",
    "data:text/html,<script>alert(1)</script>//https://twitch.tv/lck",
    "vbscript:msgbox(1)",
    "ftp://www.youtube.com/watch?v=12345678901",
    "https://evil-youtube.com/watch?v=12345678901",
    "https://youtube.com.evil.com/watch?v=12345678901",
    "https://youtube.com@evil.com/watch?v=12345678901",
    "https://user:pass@www.youtube.com/watch?v=12345678901",
    "https://evil.com/https://twitch.tv/lck",
    "https://evil.com/?r=https://kick.com/wsop",
    "https://evil-twitch.tv/lck",
    "https://evil-kick.com/wsop",
    "https://twitch.tv/lck/../../admin",
    "https://twitch.tv/lck/videos",
    "https://twitch.tv/directory",
    "https://twitch.tv/..%2f..%2fadmin",
    "https://kick.com/wsop/../evil",
    "https://kick.com/..",
    "https://kick.com/---",
    "https://kick.com/categories",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/watch?v=123456789012345",
    "https://www.youtube.com/channel/UC123/extra",
    "https://youtu.be/12345678901/extra",
    "https://player.twitch.tv/extra?channel=lck",
    `https://www.youtube.com/watch?v=12345678901&pad=${"a".repeat(5000)}`,
    "https://www.youtube.com/watch?v=12345678901\n",
    "https://www.youtube.com/watch?v=12345678901\u0000",
  ];

  for (const url of maliciousUrls) {
    assert.equal(
      parseStreamEmbedUrl(url, "kindred.exchange"),
      null,
      `Expected malicious URL to be rejected: ${url.slice(0, 100)}`
    );
  }

  // Adversarial parentHost injection must be sanitized to localhost
  const safeTwitch = parseStreamEmbedUrl("https://www.twitch.tv/lck", "evil.com&autoplay=false#");
  assert.equal(safeTwitch, "https://player.twitch.tv/?channel=lck&parent=localhost&muted=true");
  assertEmbedSecurityInvariant(safeTwitch, "parentHost injection");
});

test("streams positive allowlist: legitimate YouTube, Twitch, and Kick URLs embed cleanly", () => {
  const validCases = [
    [
      "https://www.youtube.com/watch?v=4xDzrJKXOOY",
      "https://www.youtube.com/embed/4xDzrJKXOOY?autoplay=1&mute=1&rel=0",
    ],
    [
      "https://youtu.be/4xDzrJKXOOY?t=42",
      "https://www.youtube.com/embed/4xDzrJKXOOY?autoplay=1&mute=1&rel=0",
    ],
    [
      "https://www.youtube.com/live/4xDzrJKXOOY",
      "https://www.youtube.com/embed/4xDzrJKXOOY?autoplay=1&mute=1&rel=0",
    ],
    [
      "https://www.youtube.com/channel/UCJPnb9ricOOYLFSlotSfOng",
      "https://www.youtube.com/embed/live_stream?channel=UCJPnb9ricOOYLFSlotSfOng&autoplay=1&mute=1",
    ],
    [
      "https://www.youtube.com/embed/live_stream?channel=UCJPnb9ricOOYLFSlotSfOng",
      "https://www.youtube.com/embed/live_stream?channel=UCJPnb9ricOOYLFSlotSfOng&autoplay=1&mute=1",
    ],
    [
      "https://www.twitch.tv/lck",
      "https://player.twitch.tv/?channel=lck&parent=kindred.gg&muted=true",
    ],
    [
      "https://player.twitch.tv/?channel=eslcs&parent=other.com",
      "https://player.twitch.tv/?channel=eslcs&parent=kindred.gg&muted=true",
    ],
    ["https://kick.com/wsop", "https://player.kick.com/wsop"],
    ["https://player.kick.com/wsop/", "https://player.kick.com/wsop"],
  ];

  for (const [input, expected] of validCases) {
    const out = parseStreamEmbedUrl(input, "kindred.gg");
    assert.equal(out, expected, `Input ${input}`);
    assertEmbedSecurityInvariant(out, input);
  }
});

test("streams property (1,200 seeded adversarial fuzz cases): strict allowlist & zero crashes", () => {
  const rng = mulberry32(777888999);
  const schemes = ["https://", "http://", "javascript:", "data:", "ftp://", "//", ""];
  const hosts = [
    "youtube.com",
    "www.youtube.com",
    "evil-youtube.com",
    "youtube.com.evil.org",
    "youtu.be",
    "twitch.tv",
    "evil.twitch.tv",
    "player.twitch.tv",
    "kick.com",
    "evil-kick.com",
    "youtube.com@evil.com",
  ];
  const paths = [
    "/watch?v=4xDzrJKXOOY",
    "/watch?v=../../../etc",
    "/channel/UCJPnb9ricOOYLFSlotSfOng",
    "/lck",
    "/lck/../admin",
    "/wsop",
    "/wsop/../../secret",
    "/directory",
    "/embed/live_stream?channel=UCJPnb9ricOOYLFSlotSfOng",
    "/?channel=lck",
    "/%2e%2e/lck",
    "/..\\wsop",
  ];
  const parentHosts = [
    "localhost",
    "kindred.exchange",
    "evil.com&x=1",
    "javascript:alert(1)",
    "a".repeat(300),
    "",
  ];

  for (let i = 0; i < 1200; i += 1) {
    const scheme = schemes[Math.floor(rng() * schemes.length)];
    const host = hosts[Math.floor(rng() * hosts.length)];
    const p = paths[Math.floor(rng() * paths.length)];
    const parent = parentHosts[Math.floor(rng() * parentHosts.length)];
    const extra = i % 50 === 0 ? `&blob=${"x".repeat(3000)}` : "";
    const candidate = `${scheme}${host}${p}${extra}`;

    const out = parseStreamEmbedUrl(candidate, parent);
    assertEmbedSecurityInvariant(out, candidate);

    // Explicitly verify non-http(s), evil host, userinfo, traversal, and oversized ALWAYS return null
    const mustReject =
      (scheme !== "https://" && scheme !== "http://") ||
      host.includes("evil") ||
      host.includes("@") ||
      p.includes("..") ||
      p.includes("%2e%2e") ||
      p.includes("\\") ||
      candidate.length > 2048;

    if (mustReject) {
      assert.equal(out, null, `Case ${i}: expected null for ${candidate.slice(0, 120)}, got ${out}`);
    }
  }
});
