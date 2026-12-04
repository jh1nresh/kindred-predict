"use client";

/**
 * Lightweight Sakuga VFX impact burst canvas overlay
 * Palette synced with Kindred crisp Sakuga tokens:
 * #4338CA (Indigo) / #E11D6F (Sakuga Pink-Crimson) / #FFFFFF / #14122B
 */

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  kind: "wedge" | "ring";
  color: string;
  life: number;
  maxLife: number;
}

let activeCanvas: HTMLCanvasElement | null = null;
let particles: Particle[] = [];
let rafId: number | null = null;

function ensureCanvas(): HTMLCanvasElement | null {
  if (typeof window === "undefined") return null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  if (!activeCanvas) {
    activeCanvas = document.createElement("canvas");
    activeCanvas.style.position = "fixed";
    activeCanvas.style.inset = "0";
    activeCanvas.style.width = "100vw";
    activeCanvas.style.height = "100vh";
    activeCanvas.style.pointerEvents = "none";
    activeCanvas.style.zIndex = "9999";
    activeCanvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(activeCanvas);
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  activeCanvas.width = window.innerWidth * dpr;
  activeCanvas.height = window.innerHeight * dpr;
  return activeCanvas;
}

function tick() {
  if (!activeCanvas) return;
  const ctx = activeCanvas.getContext("2d");
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  particles = particles.filter((p) => {
    p.life += 1;
    const t = p.life / p.maxLife;
    if (t >= 1) return false;

    const ease = 1 - Math.pow(1 - t, 3);
    p.x += p.vx * (1 - ease * 0.65);
    p.y += p.vy * (1 - ease * 0.65);

    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);

    if (p.kind === "ring") {
      const r = p.size + ease * 46;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, 2.2 * (1 - t));
      ctx.stroke();
    } else {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      const len = p.size * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(len, 0);
      ctx.lineTo(-len * 0.4, len * 0.28);
      ctx.lineTo(-len * 0.4, -len * 0.28);
      ctx.closePath();
      ctx.fillStyle = p.color;
      ctx.fill();
    }

    ctx.restore();
    return true;
  });

  if (particles.length > 0) {
    rafId = requestAnimationFrame(tick);
  } else {
    rafId = null;
  }
}

export function fireSakugaBurst(x: number, y: number, side: "YES" | "NO") {
  const canvas = ensureCanvas();
  if (!canvas) return;

  const primary = side === "YES" ? "#4338CA" : "#E11D6F";
  const secondary = side === "YES" ? "#818CF8" : "#FF3B8D";

  particles.push({
    x,
    y,
    vx: 0,
    vy: 0,
    size: 12,
    angle: 0,
    kind: "ring",
    color: primary,
    life: 0,
    maxLife: 16,
  });

  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.2;
    const speed = 4.2 + Math.random() * 4;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 8 + Math.random() * 4,
      angle,
      kind: "wedge",
      color: i % 2 === 0 ? primary : secondary,
      life: 0,
      maxLife: 16 + Math.floor(Math.random() * 6),
    });
  }

  if (rafId === null) {
    rafId = requestAnimationFrame(tick);
  }
}
