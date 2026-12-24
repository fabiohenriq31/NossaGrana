/**
 * O texto continua em HTML (seleção, leitor de tela, busca). Aqui cada letra é
 * medida onde o navegador a pôs e copiada para um mapa que a água desenha.
 */
import { brl, EXAMPLE_MONTH } from "./example";
import type { SceneShape } from "./scenes";

export interface Scene {
  shape: SceneShape;
  el: HTMLElement;
  stage: HTMLElement;
  top: number;
  h: number;
  /** altura do palco */
  ph: number;
  p: number;
}
export interface Sprite {
  text: string;
  font: string;
  spacing: number;
  size: number;
  /** nitidez usada no mapa */
  k: number;
  u: number;
  v: number;
  u2: number;
  v2: number;
  w: number;
  h: number;
  left: number;
  up: number;
  adv: number;
  asc: number;
  desc: number;
}
interface Base {
  scene: Scene;
  mode: string;
  accent: number;
  part: string;
}
export interface Glyph extends Base {
  s: Sprite;
  x: number;
  y: number;
  i: number;
  row: number;
  size: number;
  lead: number;
}
export interface Num extends Base {
  el: HTMLElement;
  x: number;
  y: number;
  lh: number;
  spacing: number;
  text: string;
  chars: Record<string, Sprite>;
  whole: Record<string, Sprite>;
}
export interface TextMap {
  glyphs: Glyph[];
  nums: Record<string, Num>;
  sprites: Sprite[];
  size: [number, number];
}

const MAX_ATLAS = 4096;
/** Letra gigante não precisa de mapa gigante. */
const MAX_LETTER = 420;
let ruler: CanvasRenderingContext2D | null = null;

/** Só lê a página e faz conta. Não desenha nada. */
export function measureText(
  root: HTMLElement,
  scenes: Scene[],
  still: boolean,
  dpr: number,
): TextMap {
  ruler ??= document.createElement("canvas").getContext("2d")!;
  const cx = ruler;
  const map: Record<string, Sprite> = {};
  const sprite = (
    text: string,
    weight: string,
    size: number,
    spacing: number,
  ) => {
    const key = `${weight}|${size}|${spacing}|${text}`;
    if (map[key]) return map[key];
    const font = `${weight} ${size}px Barlow, sans-serif`;
    cx.font = font;
    cx.letterSpacing = spacing + "px";
    const m = cx.measureText(text),
      k = Math.min(dpr, MAX_LETTER / size),
      pad = 2 / k,
      left = Math.max(0, m.actualBoundingBoxLeft) + pad,
      up = m.actualBoundingBoxAscent + pad;
    return (map[key] = {
      text,
      font,
      spacing,
      size,
      k,
      u: 0,
      v: 0,
      u2: 0,
      v2: 0,
      w: Math.ceil((m.actualBoundingBoxRight + left + pad) * k) / k,
      h: Math.ceil((up + m.actualBoundingBoxDescent + pad) * k) / k,
      left,
      up,
      adv: m.width,
      asc: m.fontBoundingBoxAscent,
      desc: m.fontBoundingBoxDescent,
    });
  };
  const glyphs: Glyph[] = [],
    nums: Record<string, Num> = {};
  for (const el of root.querySelectorAll<HTMLElement>("[data-g]")) {
    const scene = scenes.find((s) => s.el.contains(el));
    if (!scene) continue;
    const partEl = el.closest<HTMLElement>("[data-part]"),
      rb = (still && partEl ? partEl : scene.stage).getBoundingClientRect(),
      base: Base = {
        scene,
        mode:
          el.dataset.m || el.closest<HTMLElement>("[data-m]")?.dataset.m || "",
        accent: el.dataset.accent ? 1 : 0,
        part: partEl?.dataset.part || "",
      };
    const num = el.dataset.num;
    if (num) {
      const c = getComputedStyle(el),
        size = parseFloat(c.fontSize),
        spacing = parseFloat(c.letterSpacing) || 0,
        b = el.getBoundingClientRect(),
        text = el.textContent || "",
        n: Num = {
          ...base,
          el,
          x: b.left - rb.left,
          y: b.top - rb.top,
          lh: b.height,
          spacing,
          text,
          chars: {},
          whole: {},
        };
      if (num === "spent")
        for (const [name, cents] of EXAMPLE_MONTH) {
          const t = `${name}, ${brl(cents)}`;
          n.whole[t] = sprite(t, c.fontWeight, size, spacing);
        }
      else
        for (const ch of new Set("0123456789R$.," + text))
          n.chars[ch] = sprite(ch, c.fontWeight, size, 0);
      nums[num] = n;
      continue;
    }
    const kind = el.dataset.g,
      walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node: Node | null,
      i = 0,
      row = -1,
      rowTop = -1e9;
    while ((node = walker.nextNode())) {
      const c = getComputedStyle(node.parentElement!),
        size = parseFloat(c.fontSize),
        spacing = parseFloat(c.letterSpacing) || 0,
        re =
          kind === "letra"
            ? /\S/gu
            : kind === "palavra"
              ? /\S+/g
              : /\S(?:.*\S)?/g;
      for (const m of (node as Text).data.matchAll(re)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const b = range.getBoundingClientRect();
        if (!b.width) continue;
        const s = sprite(
          m[0],
          c.fontWeight,
          size,
          kind === "letra" ? 0 : spacing,
        );
        if (b.top > rowTop + size * 0.5) {
          row++;
          rowTop = b.top;
        }
        glyphs.push({
          ...base,
          s,
          x: b.left - rb.left - s.left,
          y: b.top - rb.top + (b.height - (s.asc + s.desc)) / 2 + s.asc - s.up,
          i: i++,
          row,
          size,
          lead: parseFloat(c.lineHeight) || size,
        });
      }
    }
  }
  const sprites = Object.values(map).sort((a, b) => b.h * b.k - a.h * a.k);
  let size: [number, number] = [MAX_ATLAS, MAX_ATLAS];
  for (const w of [1024, 2048, MAX_ATLAS]) {
    const h = pack(sprites, w);
    if (h <= w || w === MAX_ATLAS) {
      size = [w, Math.min(MAX_ATLAS, h)];
      break;
    }
  }
  for (const s of sprites) {
    s.u /= size[0];
    s.u2 /= size[0];
    s.v /= size[1];
    s.v2 /= size[1];
  }
  return { glyphs, nums, sprites, size };
}

function pack(sprites: Sprite[], width: number) {
  let x = 1,
    y = 1,
    row = 0;
  for (const s of sprites) {
    const w = Math.round(s.w * s.k),
      h = Math.round(s.h * s.k);
    if (x + w + 1 > width) {
      x = 1;
      y += row + 1;
      row = 0;
    }
    s.u = x;
    s.v = y;
    s.u2 = x + w;
    s.v2 = y + h;
    x += w + 1;
    row = Math.max(row, h);
  }
  return Math.ceil((y + row + 1) / 4) * 4;
}

/** Desenha o mapa aos poucos para não prender o toque. */
export async function drawAtlas(
  map: TextMap,
  pause: () => Promise<void>,
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas"),
    [w, h] = map.size;
  canvas.width = w;
  canvas.height = h;
  const cx = canvas.getContext("2d")!;
  cx.fillStyle = "#fff";
  let last = performance.now();
  for (const s of map.sprites) {
    cx.setTransform(s.k, 0, 0, s.k, s.u * w, s.v * h);
    cx.font = s.font;
    cx.letterSpacing = s.spacing + "px";
    cx.fillText(s.text, s.left, s.up);
    if (performance.now() - last > 6) {
      await pause();
      last = performance.now();
    }
  }
  return canvas;
}
