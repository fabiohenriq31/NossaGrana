/**
 * Coflu, home: uma água só, da abertura ao rodapé. Um canvas WebGL2 fixo atrás
 * da página, escrito à mão. A página é dona do texto e dos botões; o rio só lê
 * as posições, escreve os números de exemplo e avisa se não puder continuar.
 */
import {
  brl,
  dayLabel,
  ESSENTIAL_CENTS,
  EXAMPLE_MONTH,
  EXTRA_CENTS,
  GAME_START_CENTS,
  LIMIT_CENTS,
  MONTH_TOTAL_CENTS,
  MONTH_TOTALS,
  spentLabel,
} from "./example";
import {
  clamp,
  levelY,
  mainX,
  mix,
  type Line,
  monthLimitY,
  type Pool,
  SCENES,
  smooth,
  thinW,
  thinX,
  type View,
} from "./scenes";
import { paintStill, type Placed } from "./still";
import {
  drawAtlas,
  type Glyph,
  measureText,
  type Num,
  type Scene,
  type Sprite,
  type TextMap,
} from "./text";
import {
  COLS,
  type Colors,
  createWater,
  MAX_QUADS,
  QUAD_FLOATS,
  ROWS,
  type Splat,
  type WaterGl,
} from "./water-gl";

export interface River {
  /** o tema mudou */
  recolor(): void;
  /** o texto da página mudou */
  remeasure(): void;
  /** a mensagem vira gota e cai no nível; `land` roda quando ela chega */
  drop(from: HTMLElement, land: () => void): void;
  setGame(cents: number, wave?: boolean): void;
  destroy(): void;
}
export interface RiverOptions {
  still: boolean;
  /** sem WebGL2, contexto perdido ou aparelho lento: a página usa a versão parada */
  onFallback(reason: "webgl" | "contexto" | "lento"): void;
}
interface Seen {
  scene: Scene;
  p: number;
  top: number;
  h: number;
  stage: number;
  part: string;
  pool?: LivePool;
}
type LivePool = Pool & { calm: number };
interface Droplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  r: number;
  kind: number;
  t: number;
  land?: (x: number, y: number) => void;
}

const SLEEP_MS = 14000;
const FLOOR_SCALE = 0.5;
const easeOut = (k: number) => 1 - Math.pow(1 - clamp(k), 4);
const monthAt = (day: number) => {
  const d = clamp(day, 1, 24),
    i = Math.floor(d);
  return i >= 24
    ? MONTH_TOTAL_CENTS
    : mix(MONTH_TOTALS[i], MONTH_TOTALS[i + 1], smooth(0.35, 1, d - i));
};

function readColors(root: HTMLElement): Colors {
  const style = getComputedStyle(root),
    probe = document.createElement("canvas").getContext("2d")!,
    rgb = (name: string) => {
      probe.fillStyle = style.getPropertyValue("--" + name).trim();
      const v = String(probe.fillStyle);
      return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
    };
  return {
    bg: rgb("background"),
    agua: rgb("water-essential"),
    par: rgb("par"),
    esp: rgb("water-extra"),
    cheia: rgb("water-over"),
    ink: rgb("water-ink"),
    tex: rgb("foreground"),
    caos: rgb("alert-text"),
    bem: rgb("bem"),
    claro: rgb("claro"),
    cont: Number(style.getPropertyValue("--contorno")) || 0,
  };
}

export function startRiver(
  root: HTMLElement,
  holder: HTMLElement,
  { still, onFallback }: RiverOptions,
): River {
  const off = new AbortController(),
    { signal } = off,
    timers = new Set<number>(),
    dpr = Math.min(2, window.devicePixelRatio || 1);
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };
  const pause = () =>
    new Promise<void>((resolve) => {
      if ("requestIdleCallback" in window)
        window.requestIdleCallback(() => resolve(), { timeout: 60 });
      else setTimeout(resolve, 0);
    });

  const view: View = {
    w: 1,
    h: 1,
    big: false,
    month: MONTH_TOTALS[1],
    game: GAME_START_CENTS,
    path: [],
    pathEnd: 0,
  };
  const scenes: Scene[] = SCENES.map((shape) => {
    const el = root.querySelector<HTMLElement>(`[data-scene="${shape.id}"]`)!;
    return {
      shape,
      el,
      stage: shape.pinned ? el.querySelector<HTMLElement>("[data-stage]")! : el,
      top: 0,
      h: 0,
      ph: 0,
      p: 0,
    };
  });
  const scene = Object.fromEntries(
    scenes.map((s) => [s.shape.id, s]),
  ) as Record<(typeof SCENES)[number]["id"], Scene>;

  let colors = readColors(root),
    map: TextMap | null = null,
    canvas: HTMLCanvasElement | null = null,
    water: WaterGl | null = null,
    running = false,
    ch = 1,
    scale = 1,
    failed = false;
  // relógio
  let t = 0,
    raf = 0,
    last = 0,
    awakeUntil = 0,
    calm = 1,
    lastScroll = 0,
    simDebt = 0,
    born = -1;
  // cena
  let game = GAME_START_CENTS,
    day = 1,
    waves: { x: number; a: number; t: number }[] = [],
    drops: Droplet[] = [],
    lastTouch = -9,
    lastAuto = 0,
    pointer: { x: number; y: number; t: number } | null = null,
    lastWave = 0,
    fade = -1;
  const splats: Splat[] = [],
    lines = new Float32Array(ROWS * 8),
    surface = new Float32Array(COLS),
    quads = new Float32Array(MAX_QUADS * QUAD_FLOATS),
    line: Line = [0, 0, 0, 0, 0, 0];
  let count = 0,
    placed: Placed[] | null = null,
    viewH = 1;
  const stage = scene.telegram.stage,
    bubbles = stage.querySelector<HTMLElement>("[data-bubbles]"),
    fading = stage.querySelectorAll<HTMLElement>("[data-fade]");

  // ---------- medidas ----------
  function measureBoxes() {
    view.w = root.clientWidth;
    view.big = view.w >= 900;
    const y = window.scrollY;
    for (const s of scenes) {
      const b = s.el.getBoundingClientRect();
      s.top = b.top + y;
      s.h = b.height;
      s.ph = s.stage.offsetHeight;
    }
    view.h = scene.mes.ph;
    ch = canvas?.clientHeight || window.innerHeight;
    // o rio contorna cada item da seção de funções
    const f = scene.funcoes,
      { w, big } = view,
      start = view.h * (big ? 0.5 : 0.4) * 0.6;
    view.path = [[start, big ? w * 0.74 : w - 34, big ? 84 : 24]];
    f.el.querySelectorAll<HTMLElement>("[data-item]").forEach((e, i) => {
      const b = e.getBoundingClientRect(),
        y0 = b.top + y - f.top,
        right = i % 2 === 0,
        x = big ? w * (right ? 0.76 : 0.24) : right ? w - 34 : 34,
        half = big ? 84 : 22;
      view.path.push(
        [y0 + 6, x, half],
        [
          y0 + b.height - (big ? 30 : 0),
          x + (right ? -1 : 1) * (big ? 30 : 0),
          half,
        ],
      );
    });
    view.path.push([f.h, thinX(view), thinW(view)]);
    view.pathEnd = f.h;
  }
  let measuring = 0;
  async function measure() {
    const turn = ++measuring;
    measureBoxes();
    const next = measureText(root, scenes, still, dpr);
    if (still || !water) {
      map = next;
      return;
    }
    const atlas = await drawAtlas(next, running ? async () => {} : pause);
    if (signal.aborted || turn !== measuring || !water) return;
    map = next;
    water.setAtlas(atlas);
    atlas.width = atlas.height = 0;
    water.resize(view.w, ch, dpr, scale);
  }

  // ---------- superfície: a mesma conta para a água e para as letras que boiam ----------
  function surfaceAt(x: number, b: LivePool) {
    let y =
      b.y +
      b.amp *
        b.calm *
        (Math.sin(x / (view.big ? 104 : 62) + t * 1.25) +
          0.6 * Math.sin(x / (view.big ? 49 : 33) - t * 1.8) +
          0.3 * Math.sin(x / 21 + t * 2.6));
    if (!still) {
      const far = Math.abs(x - b.x);
      y +=
        b.calm *
        (view.big ? 5 : 3) *
        Math.exp(-far / (view.big ? 120 : 60)) *
        Math.sin(far / 13 - t * 7);
    }
    for (const o of waves) {
      const i = t - o.t,
        d = Math.abs(x - o.x);
      y +=
        o.a *
        Math.exp(-i * 2) *
        Math.exp(-Math.abs(d - i * 260) / 70) *
        Math.cos((d - i * 260) / 22);
    }
    return y;
  }
  const wave = (x: number, a: number) => {
    waves.push({ x, a, t });
    if (waves.length > 14) waves.shift();
  };
  const splash = (x: number, y: number, n: number, kind: number, f = 1) => {
    for (let i = 0; i < n && drops.length < 70; i++)
      drops.push({
        x: x + (Math.random() - 0.5) * 20,
        y,
        vx: (Math.random() - 0.5) * 330 * f,
        vy: -(140 + Math.random() * 330) * f,
        g: 620,
        r: 3 + Math.random() * (view.big ? 8 : 5.5),
        kind,
        t,
      });
  };
  const overflow = (a: number, n: number, f: number, y: () => number) => {
    for (let i = 0; i < 4; i++)
      later(() => {
        const x = view.w * (0.15 + 0.23 * i);
        wave(x, a);
        splash(x, y(), n, 1, f);
      }, i * 90);
  };

  // ---------- letras ----------
  function put(
    s: Sprite,
    cx: number,
    cy: number,
    turn: number,
    alpha: number,
    accent: number,
  ) {
    if (alpha <= 0.003 || cy + s.h < -20 || cy - s.h > viewH + 20) return;
    if (placed) {
      placed.push({ s, x: cx, y: cy, turn, accent });
      return;
    }
    if (count >= MAX_QUADS - 80) return;
    quads.set(
      [cx, cy, s.w / 2, s.h / 2, s.u, s.v, s.u2, s.v2, turn, alpha, accent, 0],
      count++ * QUAD_FLOATS,
    );
  }
  /** Rolha: metade para fora, inclinada pela onda. */
  function float(g: Glyph, b: LivePool, enter: number, out: number, up = 0) {
    const { s, size } = g,
      cx = g.x + s.w / 2,
      dx = size * 0.3,
      slope = (surfaceAt(cx + dx, b) - surfaceAt(cx - dx, b)) / (2 * dx),
      rise = mix(size * 1.5, -size * out, enter),
      drift = s.h / 2 - s.up + size * 0.36;
    put(
      s,
      cx + up * Math.sin(slope * 0.5),
      surfaceAt(cx, b) + rise + drift - up,
      Math.atan(slope) * 0.9 +
        b.over * b.calm * Math.sin(t * 1.7 + g.i * 2.1) * 0.13 +
        (b.over ? Math.sin(g.i * 4.7) * 0.07 : 0),
      smooth(0, 0.3, enter),
      g.accent,
    );
  }
  function letter(g: Glyph, top: number, b: LivePool | undefined, p: number) {
    const { s, x } = g,
      y = g.y + top,
      hw = s.w / 2,
      hh = s.h / 2;
    let alpha = 1,
      dy = 0,
      turn = 0;
    switch (g.mode) {
      case "boia": {
        const e = still
          ? 1
          : easeOut((view.month - LIMIT_CENTS * 0.985) / (LIMIT_CENTS * 0.07));
        if (e > 0 && b) float(g, b, e, 0.05);
        return;
      }
      case "bem": {
        const e = still ? 1 : easeOut((p - 0.62 + (1 - g.row) * 0.02) / 0.16);
        if (e > 0 && b)
          float(g, b, e, 0.13, view.big ? 0 : (1 - g.row) * g.lead);
        return;
      }
      case "fim":
        if (g.row === 1 && b) {
          float(g, b, 1, 0.02);
          return;
        }
        break;
      case "afunda": {
        if (still || !b) break;
        const below = y + hh - surfaceAt(x + hw, b),
          k = clamp(below / (g.size * 2.4) - 0.3 + smooth(0.66, 0.8, p) * 1.1);
        dy = k * k * g.size * 1.3 * (1 + 0.5 * Math.sin(g.i * 3.3));
        turn = k * Math.sin(g.i * 2.3) * 0.7;
        alpha = 1 - smooth(0.35, 1, k);
        break;
      }
      case "antes":
        // sai antes de a água cobrir a linha
        alpha = still ? 0 : 1 - smooth(4e5, 455e3, view.month);
        break;
      case "depois":
        alpha = still ? 1 : smooth(0.8, 0.87, p);
        break;
      case "espuma":
        alpha = still ? 1 : smooth(0.3, 0.5, p);
        break;
      case "fa":
        alpha = still ? 1 : 1 - smooth(0.44, 0.54, p);
        break;
      case "fb":
        alpha = still ? 1 : smooth(0.7, 0.8, p);
        break;
    }
    const snap = (v: number) => (turn || dy ? v : Math.round(v * dpr) / dpr);
    put(s, snap(x) + hw, snap(y) + hh + dy, turn, alpha, g.accent);
  }
  function number(n: Num, top: number, p: number) {
    const alpha = still
      ? 1
      : n.mode === "espuma"
        ? smooth(0.3, 0.5, p)
        : n.mode === "fa"
          ? 1 - smooth(0.44, 0.54, p)
          : 1;
    if (alpha <= 0) return;
    let x = n.x;
    const at = (s: Sprite) => {
      const base = n.y + top + (n.lh - (s.asc + s.desc)) / 2 + s.asc;
      put(
        s,
        Math.round((x - s.left) * dpr) / dpr + s.w / 2,
        Math.round((base - s.up) * dpr) / dpr + s.h / 2,
        0,
        alpha,
        0,
      );
    };
    if (n.whole[n.text]) {
      at(n.whole[n.text]);
      return;
    }
    for (const c of n.text) {
      const s = n.chars[c];
      if (!s) continue;
      const zero = n.chars["0"].adv,
        digit = c >= "0" && c <= "9",
        adv = digit ? (c === "1" ? (zero + s.adv) / 2 : zero) : s.adv,
        from = x;
      x += (adv - s.adv) / 2;
      at(s);
      x = from + adv + n.spacing;
    }
  }
  const write = (id: string, text: string) => {
    const n = map?.nums[id];
    if (!n || n.text === text) return;
    n.text = text;
    n.el.textContent = text;
  };

  // ---------- monta um quadro: margens por linha, superfície por coluna, letras ----------
  function compose(seen: Seen[], h: number): LivePool | null {
    viewH = h;
    count = 0;
    let pool: LivePool | null = null;
    for (let i = 0; i < ROWS; i++) {
      const y = (i / (ROWS - 1)) * h,
        s =
          seen.find((v) => y >= v.top && y < v.top + v.h) ||
          (y < seen[0].top ? seen[0] : seen[seen.length - 1]);
      s.scene.shape.line(view, y - s.stage, s.p, s.scene.ph, line);
      const j = i * 4,
        k = (ROWS + i) * 4;
      lines[j] = line[0];
      lines[j + 1] = line[1];
      lines[j + 2] = line[2];
      lines[j + 3] = line[3];
      lines[k] = line[4];
      lines[k + 1] = line[5];
    }
    // quanto a margem está deitada: corrige a espessura do balanço
    for (let i = 0; i < ROWS; i++) {
      const a = Math.max(0, i - 3) * 4,
        b = Math.min(ROWS - 1, i + 3) * 4,
        q = (((b - a) / 4) * h) / (ROWS - 1),
        tilt = (k: number) =>
          1 / (1 + ((lines[b + k] - lines[a + k]) / q) ** 2 * 0.8),
        j = (ROWS + i) * 4;
      lines[j + 2] = tilt(1);
      lines[j + 3] = tilt(3);
    }
    for (const v of seen) {
      const { shape, ph } = v.scene;
      if (!shape.pool) continue;
      const b = { ...shape.pool(view, v.p, ph), calm };
      b.y += v.stage;
      b.limit += v.stage;
      b.end += v.stage;
      v.pool = b;
      if (b.y < h && b.end > 0) pool = b;
    }
    if (pool)
      for (let i = 0; i < COLS; i++)
        surface[i] = surfaceAt((i / (COLS - 1)) * view.w, pool);
    if (map) {
      for (const g of map.glyphs) {
        const v = seen.find(
          (s) => s.scene === g.scene && (!s.part || s.part === g.part),
        );
        if (v) letter(g, v.stage, v.pool, v.p);
      }
      for (const id in map.nums) {
        const n = map.nums[id],
          v = seen.find(
            (s) => s.scene === n.scene && (!s.part || s.part === n.part),
          );
        if (v) number(n, v.stage, v.p);
      }
    }
    return pool;
  }

  // ---------- um quadro da rolagem ----------
  function gameSurface() {
    const s = scene.telegram,
      b = s.shape.pool!(view, s.p, s.ph),
      top = s.top - window.scrollY;
    return b.y + top + clamp(-top, 0, s.h - s.ph);
  }
  function frame(dt: number) {
    if (!water || !map) return;
    const y = window.scrollY,
      moved = y - lastScroll,
      seen: Seen[] = [];
    lastScroll = y;
    for (const s of scenes) {
      const pinned = s.shape.pinned;
      s.p = pinned ? clamp((y - s.top) / Math.max(1, s.h - s.ph)) : 0;
      const top = s.top - y;
      if (top < ch && top + s.h > 0)
        seen.push({
          scene: s,
          p: s.p,
          top,
          h: s.h,
          stage: pinned ? clamp(y - s.top, 0, s.h - s.ph) + top : top,
          part: "",
        });
    }
    if (!seen.length) return;
    const on = (s: Scene) => seen.find((v) => v.scene === s);

    // mês: a rolagem escolhe o dia, a água persegue o valor com inércia
    const d = 1 + 23 * clamp((scene.mes.p - 0.08) / 0.66),
      goal = monthAt(d),
      today = Math.round(clamp(d, 1, 24)),
      month = on(scene.mes);
    view.month =
      Math.abs(goal - view.month) < 90
        ? goal
        : mix(view.month, goal, 1 - Math.exp(-dt * 9));
    if (month) {
      write("day", dayLabel(today));
      write("month", brl(Math.round(view.month)));
      write("spent", spentLabel(today));
      if (today !== day && dt) {
        const { ph } = scene.mes,
          top = month.stage,
          cents = EXAMPLE_MONTH[today - 1][1],
          at = () => levelY(view.month, ph, monthLimitY(view, ph)) + top;
        if (today > day) {
          wave(mainX(view), 4 + Math.min(24, cents / 1500));
          splash(
            mainX(view),
            at(),
            3 + Math.min(12, Math.floor(cents / 3500)),
            view.month > LIMIT_CENTS ? 1 : 0,
            0.7 + Math.min(0.6, cents / 60000),
          );
        }
        if (day < 22 && today >= 22) overflow(20, 11, 1.25, at);
      }
    }
    day = today;

    const pt = scene.telegram.p,
      target = mix(game, GAME_START_CENTS, smooth(0.46, 0.64, pt));
    view.game =
      Math.abs(target - view.game) < 90
        ? target
        : mix(view.game, target, 1 - Math.exp(-dt * 8));
    if (on(scene.telegram)) {
      write("game", brl(Math.round(view.game)));
      const f = smooth(0.44, 0.54, pt);
      if (f !== fade) {
        fade = f;
        fading.forEach((e) => {
          e.style.opacity = f ? String(1 - f) : "";
          e.style.visibility = f > 0.5 ? "hidden" : "";
        });
      }
    }
    if (scene.abre.p > 0 && on(scene.abre)) {
      const k = smooth(0.1, 0.5, scene.abre.p);
      write("extra", brl(Math.round(EXTRA_CENTS * k)));
      write(
        "essential",
        brl(Math.round(mix(MONTH_TOTAL_CENTS, ESSENTIAL_CENTS, k))),
      );
    }

    waves = waves.filter((o) => t - o.t < 2.6);
    const pool = compose(seen, ch),
      glyphs = count;
    drops = drops.filter((o) => {
      const i = t - o.t;
      if (i > 3) {
        o.land?.(o.x, o.y);
        return false;
      }
      const x = o.x + o.vx * i,
        yy = o.y + o.vy * i + o.g * i * i,
        v = o.vy + 2 * o.g * i;
      if (pool && i > 0.12 && v > 0 && yy > surfaceAt(x, pool)) {
        splats.push({ x, y: yy + 4, h: o.r > 12 ? 1.6 : 0.35, r: o.r * 1.6 });
        o.land?.(x, yy);
        return false;
      }
      const long = 1 + Math.min(0.5, Math.abs(v) / 2600);
      if (count < MAX_QUADS)
        quads.set(
          [
            x,
            yy,
            (o.r * 2) / Math.sqrt(long),
            o.r * 2 * long,
            0,
            0,
            0,
            0,
            -Math.atan2(o.vx, Math.abs(v) + 200) * Math.sign(v),
            1,
            -1 - o.kind,
            0,
          ],
          count++ * QUAD_FLOATS,
        );
      return true;
    });
    // quem ainda não mexeu vê a água responder sozinha
    if (
      seen[0].scene === scene.abertura &&
      t > 2.4 &&
      t - lastTouch > 5 &&
      t - lastAuto > 2.6
    ) {
      lastAuto = t;
      splats.push({
        x: mainX(view) + (Math.random() - 0.5) * view.w * 0.2,
        y: ch * (0.3 + Math.random() * 0.5),
        h: 0.4,
        r: 19,
      });
    }
    // a onda do toque anda por tempo, não por quadro
    const hz = view.big ? 180 : 120;
    simDebt = Math.min(4, simDebt + dt * hz);
    const steps = Math.max(moved ? 1 : 0, Math.floor(simDebt));
    simDebt = Math.max(0, simDebt - steps);
    // na chegada, o rio desce a página
    let front = 1e5;
    if (born >= 0) {
      const k = (t - born) / 1.25;
      if (k >= 1) born = -1;
      else front = -90 + (ch + 260) * Math.pow(k, 1.7);
    }
    water.draw({
      lines,
      surface,
      quads,
      glyphs,
      total: count,
      pool: pool && {
        limit: pool.limit,
        end: pool.end,
        x: pool.x,
        fall: (view.big ? 92 : 44) * (pool.limit > -500 ? 1 : 0),
      },
      good: !pool || pool.over < 0.5,
      time: t,
      scroll: y,
      scrolled: moved,
      steps,
      splats,
      front,
    });
  }

  // ---------- relógio: dorme depois do último gesto e em segundo plano ----------
  function wake() {
    awakeUntil = performance.now() + SLEEP_MS;
    if (!raf && running && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    raf = 0;
    const raw = last ? now - last : 0;
    last = now;
    const dt = Math.min(50, Math.max(0, raw || 16)) / 1000;
    calm = clamp((awakeUntil - now) / 2600);
    t += dt * calm;
    if (raw && !regulate(raw)) return;
    frame(dt);
    if (now < awakeUntil) raf = requestAnimationFrame(tick);
    else last = 0;
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }
  function fail(reason: "webgl" | "contexto" | "lento") {
    if (failed || signal.aborted) return;
    failed = true;
    running = false;
    stop();
    delete root.dataset.water;
    onFallback(reason);
  }

  /** Aparelho lento: corta a nitidez da água; no piso, passa para a versão parada. */
  let times: number[] = [],
    slowWindows = 0,
    stuck = 0;
  function regulate(ms: number): boolean {
    stuck = ms > 160 ? stuck + 1 : 0;
    if (stuck >= 5) {
      fail("lento");
      return false;
    }
    if (ms > 400) return true;
    times.push(ms);
    const long = times.reduce((a, b) => a + b, 0);
    if (times.length < 45 && long < 1100) return true;
    const mean = long / times.length,
      late = times.sort((a, b) => a - b)[Math.floor(times.length * 0.75)];
    times = [];
    if (scale > FLOOR_SCALE && (mean > 18.2 || late > 18.2)) {
      scale = Math.max(FLOOR_SCALE, scale * (mean > 30 ? 0.65 : 0.82));
      water?.resize(view.w, ch, dpr, scale);
      slowWindows = 0;
    } else if (mean > 40) {
      if (++slowWindows >= 2) {
        fail("lento");
        return false;
      }
    } else slowWindows = 0;
    return true;
  }

  // ---------- toque ----------
  function gesture(x: number, y: number) {
    const now = performance.now();
    if (pointer && now - pointer.t < 120) {
      const dx = x - pointer.x,
        dy = y - pointer.y,
        speed = Math.hypot(dx, dy);
      if (speed > 1) {
        const n = Math.min(4, Math.ceil(speed / 26));
        for (let i = 1; i <= n; i++)
          splats.push({
            x: mix(pointer.x, x, i / n),
            y: mix(pointer.y, y, i / n),
            h: Math.min(0.32, speed * 0.012),
            r: view.big ? 30 : 24,
            vx: clamp((dx / n) * 0.55, -16, 16),
            vy: clamp((dy / n) * 0.55, -16, 16),
          });
        if (splats.length > 24) splats.splice(0, splats.length - 24);
        const s = [scene.mes, scene.telegram].find((q) => q.p > 0 && q.p < 1);
        if (s && now - lastWave > 90 && Math.abs(dy) > 3) {
          const q = s.shape.pool!(view, s.p, s.ph);
          if (Math.abs(y - q.y) < 40) {
            lastWave = now;
            wave(x, clamp(dy * 0.8, -14, 14));
          }
        }
      }
    }
    pointer = { x, y, t: now };
    lastTouch = t;
    wake();
  }

  // ---------- versão parada: um quadro por cena, sem rolagem vazia ----------
  const shots = new Map<HTMLElement, () => void>();
  let near: IntersectionObserver | null = null;
  function paintAll() {
    write("day", dayLabel(24));
    write("month", brl(MONTH_TOTAL_CENTS));
    write("spent", spentLabel(24));
    write("essential", brl(ESSENTIAL_CENTS));
    write("extra", brl(EXTRA_CENTS));
    write("game", brl(game));
    near?.disconnect();
    shots.clear();
    near = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          near?.unobserve(e.target);
          shots.get(e.target as HTMLElement)?.();
        }
      },
      { rootMargin: "80% 0px" },
    );
    for (const s of scenes) {
      const parts = [...s.el.querySelectorAll<HTMLElement>("[data-part]")],
        targets = parts.length ? parts : [s.stage];
      for (const el of targets) {
        shots.set(el, () => paint(s, el, el.dataset.part || ""));
        near.observe(el);
      }
    }
  }
  function paint(s: Scene, el: HTMLElement, part: string) {
    t = 3;
    calm = 1;
    waves = [];
    view.month = MONTH_TOTAL_CENTS;
    view.game = part === "fb" ? GAME_START_CENTS : game;
    if (s === scene.telegram) write("game", brl(game));
    const h = el.offsetHeight,
      was = s.ph;
    if (!h) return;
    s.ph = h;
    placed = [];
    const pool = compose(
      [
        {
          scene: s,
          p: part === "fa" ? 0 : 1,
          top: 0,
          h: h + 9,
          stage: 0,
          part,
        },
      ],
      h,
    );
    s.ph = was;
    let photo = el.querySelector<HTMLCanvasElement>(":scope > canvas");
    if (!photo) {
      photo = document.createElement("canvas");
      photo.className = "h-photo";
      photo.setAttribute("aria-hidden", "true");
      el.append(photo);
    }
    paintStill(
      photo,
      {
        w: view.w,
        h,
        lines,
        surface,
        pool,
        text: placed,
        good: !pool || pool.over < 0.5,
      },
      colors,
      dpr,
    );
    placed = null;
    el.dataset.painted = "";
  }

  // ---------- partida: o texto já está na tela em HTML; a água entra depois ----------
  async function start() {
    await Promise.all(
      [500, 700, 800].map((w) =>
        document.fonts.load(`${w} 20px Barlow`).catch(() => {}),
      ),
    );
    if (signal.aborted) return;
    if (still) {
      await measure();
      running = true;
      paintAll();
      watch();
      return;
    }
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        fail("contexto");
      },
      { signal },
    );
    const made = await createWater(canvas, pause).catch((e) => {
      if (!signal.aborted) console.warn("Home sem água animada:", e);
      return null;
    });
    if (signal.aborted) {
      made?.dispose();
      return;
    }
    if (!made) return fail("webgl");
    water = made;
    holder.append(canvas);
    view.big = root.clientWidth >= 900;
    scale = Math.min(dpr, view.big ? 1.5 : 1.25);
    water.setColors(colors);
    await measure();
    if (signal.aborted || !map) return;
    lastScroll = window.scrollY;
    // ensaio fora da vista: se a placa não aguenta, o visitante nem percebe
    for (let round = 0; ; round++) {
      let best = 1e9;
      for (let i = 0; i < 3; i++) {
        await pause();
        if (signal.aborted) return;
        const from = performance.now();
        frame(0);
        water.finish();
        best = Math.min(best, performance.now() - from);
        if (best < 12) break;
      }
      if (best < 24) break;
      if (scale > FLOOR_SCALE) {
        scale = Math.max(FLOOR_SCALE, scale * (best > 60 ? 0.4 : 0.7));
        water.resize(view.w, ch, dpr, scale);
      } else if (best > 45) return fail("lento");
      else break;
      if (round > 4) break;
    }
    if (window.scrollY < ch * 0.5) born = t;
    frame(0);
    root.dataset.water = "";
    running = true;
    listen();
    watch();
    wake();
  }

  function listen() {
    const passive = { passive: true, signal } as const;
    addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "touch") gesture(e.clientX, e.clientY);
      },
      passive,
    );
    addEventListener(
      "touchmove",
      (e) => gesture(e.touches[0].clientX, e.touches[0].clientY),
      passive,
    );
    addEventListener(
      "pointerdown",
      (e) => {
        pointer = null;
        splats.push({ x: e.clientX, y: e.clientY, h: 1.5, r: 18 });
        lastTouch = t;
        wake();
      },
      passive,
    );
    addEventListener("scroll", wake, passive);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) stop();
        else wake();
      },
      { signal },
    );
  }
  let sizes: ResizeObserver | null = null;
  function watch() {
    let wait = 0,
      width = root.clientWidth,
      tall = scene.mes.stage.offsetHeight;
    sizes = new ResizeObserver(() => {
      clearTimeout(wait);
      timers.delete(wait);
      wait = later(() => {
        const w = root.clientWidth,
          h = scene.mes.stage.offsetHeight;
        // os planos chegaram: só as posições mudam
        if (w === width && h === tall) {
          measureBoxes();
          if (still) paintAll();
          else wake();
          return;
        }
        width = w;
        tall = h;
        void refresh();
      }, 120);
    });
    sizes.observe(root);
    sizes.observe(scene.mes.stage);
  }
  async function refresh() {
    await measure();
    if (signal.aborted) return;
    if (still) paintAll();
    else wake();
  }

  void start();

  return {
    recolor() {
      colors = readColors(root);
      if (still) {
        if (running) paintAll();
        return;
      }
      water?.setColors(colors);
      if (running) {
        frame(0);
        wake();
      }
    },
    remeasure() {
      if (running) void refresh();
    },
    setGame(cents, back) {
      const before = game;
      game = cents;
      if (!running) return;
      if (still) {
        const part = stage.querySelector<HTMLElement>('[data-part="fa"]');
        if (part) paint(scene.telegram, part, "fa");
        return;
      }
      if (back) wave(view.w * 0.5, -14);
      else if (cents > LIMIT_CENTS && before <= LIMIT_CENTS)
        later(() => overflow(17, 9, 1.1, gameSurface), 260);
      wake();
    },
    drop(from, land) {
      if (still || !running || !bubbles) {
        land();
        return;
      }
      // o balão encolhe até virar gota (só enfeite: o botão já respondeu)
      const b = from.getBoundingClientRect(),
        x = b.left + b.width / 2,
        y = b.top + b.height / 2,
        r = view.big ? 24 : 18,
        ghost = document.createElement("span"),
        style = getComputedStyle(from);
      ghost.textContent = from.textContent;
      ghost.className = "h-ghost";
      ghost.setAttribute("aria-hidden", "true");
      Object.assign(ghost.style, {
        left: b.left + "px",
        top: b.top + "px",
        width: b.width + "px",
        height: b.height + "px",
        fontSize: style.fontSize,
      });
      bubbles.append(ghost);
      let done = false;
      const fall = () => {
        if (done) return;
        done = true;
        ghost.remove();
        if (signal.aborted) return;
        drops.push({
          x,
          y,
          vx: 0,
          vy: 0,
          g: 1100,
          r,
          kind: 0,
          t,
          land: (lx, ly) => {
            wave(lx, view.big ? 34 : 24);
            splash(lx, ly, 14, 0, 1.1);
            splats.push({ x: lx, y: ly + 14, h: 2.4, r: 34 });
            // fora do filtro das gotas, para não perder os respingos novos
            later(land, 0);
          },
        });
        wake();
      };
      ghost
        .animate(
          [
            {},
            {
              clipPath: `inset(${b.height / 2 - r}px ${b.width / 2 - r}px round 60px)`,
              background:
                getComputedStyle(root).getPropertyValue("--water-essential"),
              color: "transparent",
            },
          ],
          {
            duration: 240,
            easing: "cubic-bezier(.5,0,.8,.4)",
            fill: "forwards",
          },
        )
        .finished.then(fall, fall);
      wake();
    },
    destroy() {
      off.abort();
      running = false;
      stop();
      timers.forEach(clearTimeout);
      timers.clear();
      sizes?.disconnect();
      near?.disconnect();
      water?.dispose();
      water = null;
      canvas?.remove();
      delete root.dataset.water;
      bubbles?.replaceChildren();
      fading.forEach((e) => {
        e.style.opacity = e.style.visibility = "";
      });
      for (const el of shots.keys()) {
        el.querySelector(":scope > canvas")?.remove();
        delete el.dataset.painted;
      }
    },
  };
}
