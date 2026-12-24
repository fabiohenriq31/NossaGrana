/** Geometria do rio: cada cena diz onde ficam as margens em cada altura. */
import { LIMIT_CENTS } from "./example";

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (a: number, b: number, v: number) => {
  const k = clamp((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

/** Medidas da tela e valores que as cenas leem a cada quadro. */
export interface View {
  w: number;
  h: number;
  big: boolean;
  /** gasto mostrado nas cenas "mês" e "telegram", em centavos */
  month: number;
  game: number;
  /** pontos [y, x, meia largura] do rio que contorna os textos de funções */
  path: [number, number, number][];
  pathEnd: number;
}
/** 0 e 1: margens da primeira água; 2 e 3: da segunda; 4: supérfluo; 5: balanço. */
export type Line = [number, number, number, number, number, number];
export interface Pool {
  y: number;
  limit: number;
  amp: number;
  x: number;
  over: number;
  end: number;
}
export type SceneId =
  | "abertura"
  | "mes"
  | "abre"
  | "funcoes"
  | "telegram"
  | "casal"
  | "planos"
  | "fim";
export interface SceneShape {
  id: SceneId;
  pinned?: boolean;
  /** a água desta cena continua no rodapé */
  open?: boolean;
  line(v: View, y: number, p: number, h: number, o: Line): void;
  pool?(v: View, p: number, h: number): Pool;
}

const OVER = 60;
export const mainX = (v: View) => v.w * (v.big ? 0.64 : 0.86);
const mainW = (v: View) => (v.big ? 64 : 25);
export const thinX = (v: View) => (v.big ? v.w * 0.72 : v.w - 32);
export const thinW = (v: View) => (v.big ? 42 : 13);
/** Mesmas alturas usadas em home.css para as linhas "limite do mês". */
export const monthLimitY = (v: View, h: number) => h * (v.big ? 0.4 : 0.42);
export const gameLimitY = (v: View, h: number, p = 0) =>
  h *
  (v.big
    ? 0.5
    : // no celular a linha sobe quando os balões saem: "Indo bem." ocupa a tela
      mix(h < 700 ? 0.59 : h < 790 ? 0.63 : 0.58, 0.32, smooth(0.5, 0.72, p)));
export const levelY = (cents: number, h: number, limit: number) =>
  h - (cents * (h - limit)) / LIMIT_CENTS;

/** Faixa de água ao lado dos planos: cabe na margem da página. */
const strip = (v: View) => {
  const k = clamp((v.w - 900) / 500);
  return [mix(12, 30, k), mix(34, 66, k)];
};

function pathAt(v: View, y: number): [number, number] {
  const { path, big } = v;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i],
      b = path[i + 1];
    if (y > b[0]) continue;
    const t = clamp((y - a[0]) / (b[0] - a[0])),
      k = t * t * (3 - 2 * t),
      // trecho deitado: alarga a medida horizontal para o rio não afinar
      flat = clamp(Math.abs(b[1] - a[1]) / (b[0] - a[0]) / 3) * 2.2,
      wide = 1 + flat * (4 * t * (1 - t)) ** 2,
      calm = 1 - smooth(v.pathEnd - 240, v.pathEnd - 10, y);
    return [
      mix(a[1], b[1], k) + Math.sin(y / 140) * (big ? 16 : 3) * calm,
      mix(a[2], b[2], k) * wide,
    ];
  }
  const last = path[path.length - 1];
  return last ? [last[1], last[2]] : [thinX(v), thinW(v)];
}

export const SCENES: SceneShape[] = [
  {
    // dois rios se encontram. "você" e "seu par" seguem esta conta em home.css
    id: "abertura",
    line(v, y, _p, h, o) {
      const { w, big } = v,
        yc = h * (big ? 0.7 : 0.47),
        k = smooth(-h * 0.1, yc, y),
        m = big
          ? mainX(v)
          : mix(w * 0.78, mainX(v), smooth(h * 0.5, h * 0.68, y)),
        half = mainW(v),
        bend = Math.sin(smooth(yc, h, y) * Math.PI * 2) * (big ? 34 : 4);
      const a = mix(big ? -w * 0.2 : -w * 0.4, m - half / 2, k),
        b = mix(big ? w * 0.97 : w * 1.24, m + half / 2, k),
        ha = mix(big ? w * 0.075 : w * 0.17, half / 2, k),
        hb = mix(big ? w * 0.09 : w * 0.24, half / 2, k);
      o[0] = a - ha + bend;
      o[1] = a + ha + bend;
      o[2] = b - hb + bend;
      o[3] = b + hb + bend;
      o[4] = 0;
      o[5] =
        (big ? 26 : 12) *
        smooth(h * 0.3, yc, y) *
        (1 - smooth(h * (big ? 0.8 : 0.55), h * (big ? 1 : 0.7), y) * 0.4);
    },
  },
  {
    id: "mes",
    pinned: true,
    line(v, y, _p, h, o) {
      const m = mainX(v) + Math.sin((y / h) * Math.PI * 2) * (v.big ? 26 : 5),
        w = mainW(v);
      o[0] = m - w;
      o[1] = o[2] = m;
      o[3] = m + w;
      o[4] = 0;
      o[5] = v.big ? 15.6 : 7.2;
    },
    pool(v, _p, h) {
      const limit = monthLimitY(v, h),
        over = smooth(LIMIT_CENTS * 0.93, LIMIT_CENTS * 1.06, v.month);
      return {
        y: levelY(v.month, h, limit),
        limit,
        amp: mix(3, v.big ? 15 : 9, over),
        x: mainX(v),
        over,
        end: h,
      };
    },
  },
  {
    id: "abre",
    pinned: true,
    line(v, y, p, h, o) {
      const k = smooth(0.04, 0.5, p),
        s = mix(v.w + OVER, v.w * 0.54, k),
        gap = k * smooth(h * 0.3, h, y) * v.w * 0.04;
      o[0] = -OVER;
      o[1] = s - gap;
      o[2] = s + gap;
      o[3] = v.w + OVER + 80;
      o[4] = 1;
      o[5] = v.big ? 20 : 8;
    },
  },
  {
    id: "funcoes",
    line(v, y, _p, _h, o) {
      const t = v.h * (v.big ? 0.5 : 0.4),
        k = smooth(0, t, y),
        gap = v.w * 0.04,
        s = v.w * 0.54,
        [c, w] = pathAt(v, y);
      o[0] = mix(-OVER, c - w, k);
      o[1] = mix(s - gap, c + w, k);
      o[2] = mix(s + gap, v.w + OVER + 90, smooth(0, t * 0.9, y));
      o[3] = v.w + OVER + 80;
      o[4] = 1;
      o[5] = v.big ? 20 : 8;
    },
  },
  {
    id: "telegram",
    pinned: true,
    line(v, _y, _p, _h, o) {
      const m = thinX(v),
        w = thinW(v);
      o[0] = m - w;
      o[1] = m + w;
      o[2] = o[3] = v.w + 900;
      o[4] = 0;
      o[5] = 6;
    },
    pool(v, p, h) {
      const limit = gameLimitY(v, h, p);
      return {
        y: levelY(v.game, h, limit),
        limit,
        amp: mix(3.4, 5, smooth(0.5, 0.78, p)),
        x: thinX(v),
        over: smooth(LIMIT_CENTS, LIMIT_CENTS * 1.02, v.game),
        end: h,
      };
    },
  },
  {
    id: "casal",
    line(v, y, _p, h, o) {
      const { w, big } = v,
        c = h * 0.5,
        m = big
          ? mix(w + OVER + 20, w * 0.5, smooth(-v.h * 0.05, v.h * 0.62, y))
          : mix(w + OVER + 20, -OVER, smooth(c - v.h * 0.3, c + v.h * 0.26, y));
      o[0] = -OVER;
      o[1] = o[2] = m;
      o[3] = w + OVER + 20;
      o[4] = 0;
      o[5] = big ? 46 : 26;
    },
  },
  {
    id: "planos",
    line(v, y, _p, h, o) {
      const { w, big } = v,
        [near, far] = strip(v),
        t = big ? v.h * 0.44 : 240,
        k = smooth(0, t, y),
        bend =
          Math.sin(y / 170) *
          (big ? near * 0.4 : 0) *
          (1 - smooth(h - 240, h - 10, y)) *
          k;
      o[0] = -OVER;
      if (big) {
        o[1] = o[2] = mix(w * 0.5, near, k) + bend;
        o[3] = mix(w + OVER + 20, far, k) + bend;
      } else {
        o[1] = o[2] = -OVER;
        o[3] = mix(w + OVER + 20, 9, k);
      }
      o[4] = 0;
      o[5] = mix(big ? 46 : 26, 5, k);
    },
  },
  {
    id: "fim",
    open: true,
    line(v, y, _p, h, o) {
      const { w, big } = v,
        [near, far] = strip(v),
        k = smooth(-20, h * 0.46, y);
      o[0] = o[1] = o[2] = -OVER;
      o[3] = mix(big ? far : 9, w * (big ? 0.62 : 0.8), k * k);
      if (big) o[1] = o[2] = mix(near, w * 0.25, k * k);
      o[4] = 0;
      o[5] = 8;
    },
    pool(v, _p, h) {
      return {
        y: h * (v.big ? 0.47 : 0.44),
        limit: -999,
        amp: v.big ? 7 : 4,
        x: v.w * 0.2,
        over: 0,
        end: 1e5,
      };
    },
  },
];
