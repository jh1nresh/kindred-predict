"use client";

/**
 * Lightweight Sakuga VFX impact burst canvas overlay
 * Palette directly inspired by finktheartist/sakuga-vfx:
 * fill: #ffffff | shade: #b8b3ff | line: #5a4fd8 | accent: #ff5fa8 | ink: #1d1a4a
 */

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  kind: "wedge" | "puff" | "ring";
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
      const r = p.size + ease * 54;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, 3 * (1 - t));
      ctx.stroke();
    } else if (p.kind === "wedge") {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      const len = p.size * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(len, 0);
      ctx.lineTo(-len * 0.45, len * 0.34);
      ctx.lineTo(-len * 0.45, -len * 0.34);
      ctx.closePath();
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.strokeStyle = "#1D1A4A";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      const r = p.size * (0.6 + ease * 0.7) * (1 - t * 0.4);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, r), 0, Math.PI * 2);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#5A4FD8";
      ctx.lineWidth = 1.6;
      ctx.stroke();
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

  const primary = side === "YES" ? "#5A4FD8" : "#FF5FA8";
  const secondary = side === "YES" ? "#B8B3FF" : "#FFFFFF";

  // Crisp impact ring
  particles.push({
    x,
    y,
    vx: 0,
    vy: 0,
    size: 14,
    angle: 0,
    kind: "ring",
    color: primary,
    life: 0,
    maxLife: 18,
  });

  // 10 crisp sakuga impact wedges
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.25;
    const speed = 4.5 + Math.random() * 4.5;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 9 + Math.random() * 6,
      angle,
      kind: "wedge",
      color: i % 2 === 0 ? primary : secondary,
      life: 0,
      maxLife: 20 + Math.floor(Math.random() * 8),
    });
  }

  // 5 cel smoke puffs
  for (let i = 0; i < 5; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 1.8 + Math.random() * 2.5;
    particles.push({
      x: x + Math.cos(angle) * 8,
      y: y + Math.sin(angle) * 8,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.6,
      size: 8 + Math.random() * 6,
      angle: 0,
      kind: "puff",
      color: "#FFFFFF",
      life: 0,
      maxLife: 24 + Math.floor(Math.random() * 8),
    });
  }

  if (rafId === null) {
    rafId = requestAnimationFrame(tick);
  }
}
