/**
 * Strict allowlisted live-broadcast URL parser for YouTube, Twitch, and Kick embeds.
 * Rejects non-HTTP(S) schemes, userinfo spoofing, lookalike hosts, path traversal,
 * and oversized inputs before constructing embed URLs.
 */

const MAX_STREAM_URL_LENGTH = 2048;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{10,40}$/;
const TWITCH_CHANNEL_RE = /^[A-Za-z0-9_]{1,32}$/;
const KICK_CHANNEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,30}[A-Za-z0-9])?$/;
const SAFE_HOSTNAME_RE =
  /^(?:localhost|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/;

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const YT_SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);
const TWITCH_HOSTS = new Set(["twitch.tv", "www.twitch.tv", "m.twitch.tv"]);
const KICK_HOSTS = new Set(["kick.com", "www.kick.com", "player.kick.com"]);

const TWITCH_RESERVED = new Set([
  "directory",
  "videos",
  "downloads",
  "settings",
  "login",
  "signup",
  "subscriptions",
  "inventory",
  "wallet",
  "search",
  "jobs",
  "p",
]);

const KICK_RESERVED = new Set([
  "categories",
  "browse",
  "following",
  "search",
  "auth",
  "login",
  "register",
  "dashboard",
  "settings",
  "video",
  "clips",
]);

function sanitizeParentHost(parentHost: string): string {
  const cleaned = parentHost.trim().toLowerCase();
  if (cleaned.length > 0 && cleaned.length <= 253 && SAFE_HOSTNAME_RE.test(cleaned)) {
    return cleaned;
  }
  return "localhost";
}

function hasPathTraversal(rawPath: string): boolean {
  if (rawPath.includes("\\") || rawPath.includes("..")) return true;
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }
  return decoded.includes("\\") || decoded.includes("..") || CONTROL_CHARS_RE.test(decoded);
}

function getPathSegments(pathname: string): string[] {
  return pathname.split("/").filter((seg) => seg.length > 0);
}

export function parseStreamEmbedUrl(
  rawInput: string,
  parentHost = "localhost"
): string | null {
  if (typeof rawInput !== "string") return null;
  if (rawInput.length > MAX_STREAM_URL_LENGTH || CONTROL_CHARS_RE.test(rawInput)) {
    return null;
  }
  const input = rawInput.replace(/^ +| +$/g, "");
  if (!input) {
    return null;
  }

  // Reject raw path-traversal sequences before URL normalization can collapse them
  if (/(?:^|[/?#\\])\.\.(?:[/?#\\]|$)|%2e%2e|%5c/i.test(input)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (hasPathTraversal(parsed.pathname)) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = getPathSegments(parsed.pathname);

  // 1. YouTube (youtube.com / www.youtube.com / m.youtube.com)
  if (YT_HOSTS.has(host)) {
    if (segments.length === 2 && segments[0] === "channel" && YT_CHANNEL_ID_RE.test(segments[1])) {
      return `https://www.youtube.com/embed/live_stream?channel=${segments[1]}&autoplay=1&mute=1`;
    }
    if (segments.length === 2 && segments[0] === "embed" && segments[1] === "live_stream") {
      const ch = parsed.searchParams.get("channel") ?? "";
      if (YT_CHANNEL_ID_RE.test(ch)) {
        return `https://www.youtube.com/embed/live_stream?channel=${ch}&autoplay=1&mute=1`;
      }
      return null;
    }
    if (segments.length === 1 && segments[0] === "watch") {
      const v = parsed.searchParams.get("v") ?? "";
      if (YT_VIDEO_ID_RE.test(v)) {
        return `https://www.youtube.com/embed/${v}?autoplay=1&mute=1&rel=0`;
      }
      return null;
    }
    if (
      segments.length === 2 &&
      (segments[0] === "live" || segments[0] === "embed") &&
      YT_VIDEO_ID_RE.test(segments[1])
    ) {
      return `https://www.youtube.com/embed/${segments[1]}?autoplay=1&mute=1&rel=0`;
    }
    return null;
  }

  // 2. YouTube Short URLs (youtu.be/{videoId})
  if (YT_SHORT_HOSTS.has(host)) {
    if (segments.length === 1 && YT_VIDEO_ID_RE.test(segments[0])) {
      return `https://www.youtube.com/embed/${segments[0]}?autoplay=1&mute=1&rel=0`;
    }
    return null;
  }

  // 3. Twitch (player.twitch.tv/?channel=... or twitch.tv/{channel})
  if (host === "player.twitch.tv") {
    if (segments.length !== 0) return null;
    const ch = parsed.searchParams.get("channel") ?? "";
    if (TWITCH_CHANNEL_RE.test(ch) && !TWITCH_RESERVED.has(ch.toLowerCase())) {
      const safeParent = sanitizeParentHost(parentHost);
      return `https://player.twitch.tv/?channel=${ch}&parent=${safeParent}&muted=true`;
    }
    return null;
  }
  if (TWITCH_HOSTS.has(host)) {
    if (
      segments.length === 1 &&
      TWITCH_CHANNEL_RE.test(segments[0]) &&
      !TWITCH_RESERVED.has(segments[0].toLowerCase())
    ) {
      const safeParent = sanitizeParentHost(parentHost);
      return `https://player.twitch.tv/?channel=${segments[0]}&parent=${safeParent}&muted=true`;
    }
    return null;
  }

  // 4. Kick (kick.com/{channel} or player.kick.com/{channel})
  if (KICK_HOSTS.has(host)) {
    if (
      segments.length === 1 &&
      KICK_CHANNEL_RE.test(segments[0]) &&
      !KICK_RESERVED.has(segments[0].toLowerCase())
    ) {
      return `https://player.kick.com/${segments[0]}`;
    }
    return null;
  }

  return null;
}
