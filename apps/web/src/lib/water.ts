/**
 * Motor da água: um relógio só para todas as cenas em canvas. Ele dorme quando a
 * água acalma, quando a cena sai da tela e quando o app vai para segundo plano.
 */
const reduced =
  typeof matchMedia === "function"
    ? matchMedia("(prefers-reduced-motion: reduce)")
    : null;
export const motionOff = () => !!reduced?.matches;

export interface WaterColors {
  background: string;
  text: string;
  essential: string;
  extra: string;
  over: string;
  ink: string;
  edge: string;
}
interface Ripple {
  x: number;
  size: number;
  at: number;
}
interface Drop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  at: number;
}
export interface Scene {
  canvas: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** Tempo da cena em ms. Avança no máximo 50 ms por quadro: uma travada do aparelho não engole a animação. */
  time: number;
  /** Força da marola, de 0 (parada) a 1. */
  swell: number;
  colors: WaterColors;
  still: boolean;
  wake: (ms?: number) => void;
  ripple: (x: number, size: number) => void;
  splash: (x: number, y: number, count: number, color: string) => void;
  destroy: () => void;
}
interface Internal extends Scene {
  draw: (s: Scene) => void;
  visible: boolean;
  left: number;
  last: number;
  ripples: Ripple[];
  drops: Drop[];
}

const STEP = 50;
const scenes = new Set<Internal>();
let frame = 0;

export const clamp = (v: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Saída suave usada em toda a água (ease-out quart). */
export const easeOut = (k: number) => 1 - Math.pow(1 - clamp(k), 4);

function readColors(): WaterColors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: v("--background"),
    text: v("--foreground"),
    essential: v("--water-essential"),
    extra: v("--water-extra"),
    over: v("--water-over"),
    ink: v("--water-ink"),
    edge: v("--water-edge"),
  };
}

function paint(s: Internal, step: number) {
  s.time += step;
  s.left = Math.max(0, s.left - step);
  s.swell = s.still ? 0 : clamp(s.left / 2500);
  s.ripples = s.ripples.filter((r) => s.time - r.at < 2600);
  s.g.clearRect(0, 0, s.w, s.h);
  s.draw(s);
}
function tick(now: number) {
  frame = 0;
  let alive = false;
  for (const s of scenes) {
    if (!s.visible || s.left <= 0) continue;
    const step = s.last ? clamp(now - s.last, 0, STEP) : 0;
    s.last = now;
    paint(s, step);
    if (s.left > 0) alive = true;
    else s.last = 0;
  }
  if (alive) schedule();
}
function schedule() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else {
      for (const s of scenes) s.last = 0;
      if (scenes.size) schedule();
    }
  });
  reduced?.addEventListener("change", () => {
    for (const s of scenes) {
      s.still = motionOff();
      s.wake(s.still ? 0 : 1000);
    }
  });
  // Trocar o tema muda a classe do <html>: a água relê as cores.
  new MutationObserver(() => {
    if (!scenes.size) return;
    const colors = readColors();
    for (const s of scenes) {
      s.colors = colors;
      paint(s, 0);
    }
  }).observe(document.documentElement, { attributeFilter: ["class"] });
}

export function createScene(
  canvas: HTMLCanvasElement,
  draw: (s: Scene) => void,
  calm = 6000,
): Scene | null {
  const g = canvas.getContext("2d");
  if (!g) return null;
  listen();
  const s: Internal = {
    canvas,
    g,
    w: 0,
    h: 0,
    time: 0,
    swell: 0,
    colors: readColors(),
    still: motionOff(),
    draw,
    visible: true,
    left: 0,
    last: 0,
    ripples: [],
    drops: [],
    wake(ms = calm) {
      if (s.still) {
        s.ripples = [];
        s.drops = [];
        s.left = 0;
        paint(s, 1e6);
        return;
      }
      if (s.left <= 0) s.last = 0;
      s.left = Math.max(s.left, ms);
      schedule();
    },
    ripple(x, size) {
      if (!s.still) s.ripples.push({ x, size, at: s.time });
    },
    splash(x, y, count, color) {
      if (s.still) return;
      for (let i = 0; i < count; i++)
        s.drops.push({
          x: x + (Math.random() - 0.5) * 16,
          y,
          vx: (Math.random() - 0.5) * 230,
          vy: -(90 + Math.random() * 190),
          r: 2 + Math.random() * 3.6,
          color,
          at: s.time,
        });
    },
    destroy() {
      scenes.delete(s);
      eye.disconnect();
      size.disconnect();
      if (!scenes.size) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      // Solta a memória do desenho já ao sair da tela.
      canvas.width = canvas.height = 0;
    },
  };
  function fit() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h || (w === s.w && h === s.h)) return false;
    s.w = w;
    s.h = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g!.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }
  const eye = new IntersectionObserver(([entry]) => {
    s.visible = entry.isIntersecting;
    s.last = 0;
    if (s.visible && s.left > 0) schedule();
  });
  const size = new ResizeObserver(() => {
    if (fit()) paint(s, 0);
  });
  fit();
  scenes.add(s);
  eye.observe(canvas);
  size.observe(canvas);
  return s;
}

/** Altura da ondulação em um ponto: marola leve mais as ondas de toque e de gota. */
export function tide(scene: Scene, x: number, amount = 2.2) {
  const s = scene as Internal,
    t = s.time;
  let y =
    s.swell *
    amount *
    (Math.sin(x / 34 + t / 620) + 0.6 * Math.sin(x / 19 - t / 480));
  for (const r of s.ripples) {
    const i = (t - r.at) / 1000,
      d = Math.abs(x - r.x);
    y +=
      r.size *
      Math.exp(-i * 2.4) *
      Math.exp(-Math.abs(d - i * 210) / 60) *
      Math.cos((d - i * 210) / 20);
  }
  return y;
}
/** Pinta um corpo d'água da superfície até o fundo do canvas. */
export function fillWater(
  s: Scene,
  surface: (x: number) => number,
  color: string,
) {
  const { g, w, h } = s,
    step = w > 800 ? 8 : 5;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, surface(0));
  for (let x = step; x < w + step; x += step) g.lineTo(x, surface(x));
  g.lineTo(w + step, h);
  g.lineTo(0, h);
  g.fill();
}
/** Contorno escuro da superfície. Só aparece no tema claro, onde a cor contrasta pouco com o fundo. */
export function strokeWater(s: Scene, surface: (x: number) => number) {
  if (s.colors.edge === "transparent") return;
  const { g, w } = s;
  g.strokeStyle = s.colors.edge;
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(0, surface(0));
  for (let x = 5; x <= w + 5; x += 5) g.lineTo(x, surface(x));
  g.stroke();
}
const BUBBLES = Array.from({ length: 64 }, (_, i) => [
  (i * 0.7548776 + 0.3) % 1,
  (i * 0.5698403 + 0.1) % 1,
  2 + ((i * 7) % 5) * 0.9,
]);
/** Bolhas do supérfluo: separam a espuma do essencial sem depender da cor. */
export function foam(s: Scene, surface: (x: number) => number, alpha = 0.2) {
  const { g, w, h } = s;
  g.strokeStyle = s.colors.ink;
  g.lineWidth = 1.2;
  g.globalAlpha = alpha;
  for (const [a, b, r] of BUBBLES) {
    const x = a * w,
      top = surface(x) + r + 4,
      bottom = h - r - 4;
    if (bottom - top < 4) continue;
    const y =
      mix(bottom, top, b) + s.swell * 3 * Math.sin(s.time / 700 + a * 20);
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.stroke();
  }
  g.globalAlpha = 1;
}
export function paintDrops(scene: Scene, floor: (x: number) => number) {
  const s = scene as Internal,
    { g } = s;
  s.drops = s.drops.filter((p) => {
    const i = (s.time - p.at) / 1000,
      x = p.x + p.vx * i,
      y = p.y + p.vy * i + 430 * i * i;
    if (y > floor(x) || i > 1.6) return false;
    g.fillStyle = p.color;
    g.beginPath();
    g.arc(x, y, p.r, 0, 7);
    g.fill();
    return true;
  });
}
