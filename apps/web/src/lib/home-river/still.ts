/**
 * Versão parada: movimento reduzido, aparelho sem WebGL2 ou lento demais.
 * Mesmas margens, em Canvas 2D, com a cor do texto trocando na borda da água.
 */
import type { Sprite } from "./text";
import type { Colors } from "./water-gl";
import { COLS, ROWS } from "./water-gl";

export interface Placed {
  s: Sprite;
  x: number;
  y: number;
  turn: number;
  accent: number;
}
export interface StillShot {
  w: number;
  h: number;
  lines: Float32Array;
  surface: Float32Array;
  pool: { y: number; limit: number; end: number } | null;
  text: Placed[];
  good: boolean;
}
const css = (c: number[]) =>
  `rgb(${c.map((x) => Math.round(x * 255)).join(" ")})`;
const noise = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

export function paintStill(
  canvas: HTMLCanvasElement,
  shot: StillShot,
  colors: Colors,
  dpr: number,
) {
  const { w, h, lines, pool } = shot,
    k = Math.min(dpr, Math.sqrt(5e6 / (w * h)));
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const g = canvas.getContext("2d")!;
  g.setTransform(k, 0, 0, k, 0, 0);
  const rowY = (i: number) => (i / (ROWS - 1)) * h,
    extra = lines[ROWS * 4] > 0.5,
    band = (a: number, b: number) => {
      const path = new Path2D(),
        edge = (i: number, side: number) =>
          lines[i * 4 + side] +
          Math.sin(rowY(i) / 34 + side) * 1.6 +
          Math.sin(rowY(i) / 13 + side * 2) * 0.8;
      for (let i = 0; i < ROWS; i++) path.lineTo(edge(i, a), rowY(i));
      for (let i = ROWS - 1; i >= 0; i--) path.lineTo(edge(i, b), rowY(i));
      path.closePath();
      return path;
    };
  const first = band(0, 1),
    second = band(2, 3),
    body = new Path2D();
  if (pool) {
    for (let i = 0; i < COLS; i++)
      body.lineTo((i / (COLS - 1)) * w, shot.surface[i]);
    body.lineTo(w, h + 9);
    body.lineTo(0, h + 9);
    body.closePath();
  }
  const outline = (p: Path2D) => {
    if (!colors.cont) return;
    g.strokeStyle = css(colors.ink);
    g.lineWidth = 4;
    g.stroke(p);
  };
  outline(first);
  outline(second);
  if (pool) outline(body);
  g.fillStyle = css(colors.agua);
  g.fill(first);
  g.fillStyle = css(extra ? colors.esp : colors.par);
  g.fill(second);

  // correnteza: poucos riscos ao longo de cada margem
  const flow = (a: number, b: number, color: string, alpha: number) => {
    g.strokeStyle = color;
    g.globalAlpha = alpha;
    g.lineCap = "round";
    for (let n = 0; n < h / 26; n++) {
      const from = Math.floor(noise(n + a * 9) * (ROWS - 8)),
        at = 0.12 + noise(n * 3 + a) * 0.76,
        long = 5 + noise(n * 7) * 14;
      g.lineWidth = 1.2 + noise(n * 5) * 1.8;
      g.beginPath();
      for (let i = from; i < Math.min(ROWS, from + (long * 844) / h); i++) {
        const l = lines[i * 4 + a],
          r = lines[i * 4 + b];
        if (r - l < 12) break;
        g.lineTo(l + (r - l) * at, rowY(i));
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  flow(0, 1, css(colors.ink), 0.22);
  if (extra) {
    g.save();
    g.clip(second);
    g.strokeStyle = css(colors.ink);
    g.globalAlpha = 0.18;
    g.lineWidth = 1.5;
    for (let y = 0; y < h; y += 38)
      for (let x = 0; x < w; x += 38) {
        const n = x * 0.7 + y * 3.1;
        if (noise(n) < 0.35) continue;
        g.beginPath();
        g.arc(
          x + 12 + noise(n + 1) * 14,
          y + 12 + noise(n + 2) * 14,
          4 + noise(n + 3) * 8,
          0,
          7,
        );
        g.stroke();
      }
    g.restore();
  } else flow(2, 3, css(colors.claro), 0.3);

  if (pool) {
    g.fillStyle = css(colors.agua);
    g.fill(body);
    g.save();
    g.clip(body);
    g.fillStyle = css(colors.cheia);
    g.fillRect(0, 0, w, pool.limit);
    g.strokeStyle = css(colors.ink);
    g.globalAlpha = 0.22;
    for (let n = 0; n < 26; n++) {
      const y = Math.max(pool.y, pool.limit) + 14 + noise(n) * (h - pool.y),
        x = noise(n + 40) * w,
        long = 50 + noise(n + 80) * 160;
      g.lineWidth = 1.2 + noise(n + 3) * 1.8;
      g.beginPath();
      for (let i = 0; i <= 8; i++)
        g.lineTo(x + (long * i) / 8, y + Math.sin(i * 0.7 + n) * 2);
      g.stroke();
    }
    g.restore();
    if (pool.limit > 0) {
      g.fillStyle = css(colors.tex);
      g.fillRect(0, pool.limit - 1, w, 2);
      g.save();
      g.clip(body);
      g.fillStyle = css(colors.ink);
      g.fillRect(0, pool.limit - 1, w, 2);
      g.restore();
    }
  }

  const write = (accent: string | null, color: string) => {
    for (const t of shot.text) {
      g.save();
      g.translate(t.x, t.y);
      g.rotate(t.turn);
      g.font = t.s.font;
      g.letterSpacing = t.s.spacing + "px";
      g.fillStyle = accent && t.accent ? accent : color;
      g.fillText(t.s.text, t.s.left - t.s.w / 2, t.s.up - t.s.h / 2);
      g.restore();
    }
  };
  write(css(shot.good ? colors.bem : colors.caos), css(colors.tex));
  const inside = (p: Path2D, background: number[], color: number[]) => {
    g.save();
    g.clip(p);
    // repinta o fundo das letras com a cor da água antes de escrever por cima
    write(css(background), css(background));
    write(null, css(color));
    g.restore();
  };
  inside(first, colors.agua, colors.ink);
  inside(
    second,
    extra ? colors.esp : colors.par,
    extra ? colors.ink : colors.claro,
  );
  if (pool) inside(body, colors.agua, colors.ink);
}
