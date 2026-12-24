/**
 * Parte WebGL2 do rio, sem biblioteca. Duas nitidezes: a água é desenhada em
 * resolução menor e as letras (e a borda da água) na resolução da tela.
 */
import {
  FULL_VS,
  GLYPH_VS,
  MASK_FS,
  SCREEN_FS,
  SIM_FS,
  TEXT_FS,
  WATER_FS,
} from "./shaders";

export const ROWS = 192;
export const COLS = 256;
export const MAX_QUADS = 900;
export const QUAD_FLOATS = 12;
const MASK_SCALE = 0.5;
const SIM_CELL = 6;

export interface Colors {
  bg: number[];
  agua: number[];
  par: number[];
  esp: number[];
  cheia: number[];
  ink: number[];
  tex: number[];
  caos: number[];
  bem: number[];
  claro: number[];
  cont: number;
}
export interface Splat {
  x: number;
  y: number;
  h: number;
  r: number;
  vx?: number;
  vy?: number;
}
/** Tudo que muda de um quadro para o outro. */
export interface Frame {
  lines: Float32Array;
  surface: Float32Array;
  quads: Float32Array;
  glyphs: number;
  total: number;
  pool: { limit: number; end: number; x: number; fall: number } | null;
  good: boolean;
  time: number;
  scroll: number;
  scrolled: number;
  steps: number;
  splats: Splat[];
  front: number;
}
interface Program {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface Target {
  t: WebGLTexture[];
  f: WebGLFramebuffer;
}

export interface WaterGl {
  setAtlas(image: HTMLCanvasElement): void;
  setColors(c: Colors): void;
  resize(w: number, h: number, sharp: number, water: number): void;
  draw(f: Frame): void;
  /** Espera a placa terminar. Só para medir. */
  finish(): void;
  dispose(): void;
}

export async function createWater(
  canvas: HTMLCanvasElement,
  pause: () => Promise<void>,
): Promise<WaterGl | null> {
  const ctx = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!ctx) return null;
  const gl = ctx;
  const floats = !!(
    gl.getExtension("EXT_color_buffer_float") ||
    gl.getExtension("EXT_color_buffer_half_float")
  );
  const textures = new Set<WebGLTexture>(),
    buffers = new Set<WebGLFramebuffer>(),
    programs: WebGLProgram[] = [],
    shaders: WebGLShader[] = [];

  // o navegador compila em paralelo quando sabe; a página segue livre
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const build = (vs: string, fs: string) => {
    const p = gl.createProgram();
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(kind)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
      shaders.push(s);
    }
    gl.linkProgram(p);
    programs.push(p);
    return p;
  };
  const drop = () => {
    textures.forEach((t) => gl.deleteTexture(t));
    buffers.forEach((f) => gl.deleteFramebuffer(f));
    programs.forEach((p) => gl.deleteProgram(p));
    shaders.forEach((s) => gl.deleteShader(s));
  };
  const raw = {
    sim: build(FULL_VS, SIM_FS),
    mask: build(GLYPH_VS, MASK_FS),
    water: build(FULL_VS, WATER_FS),
    screen: build(FULL_VS, SCREEN_FS),
    text: build(GLYPH_VS, TEXT_FS),
  };
  if (parallel)
    for (let i = 0; i < 200; i++) {
      if (
        programs.every((p) =>
          gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR),
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 25));
    }
  const finishProgram = (p: WebGLProgram): Program => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(
        gl.getProgramInfoLog(p) ||
          shaders.map((s) => gl.getShaderInfoLog(s)).join("\n"),
      );
    const u: Program["u"] = {},
      n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i)!.name.replace("[0]", "");
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };
  const ready: Partial<Record<keyof typeof raw, Program>> = {};
  try {
    for (const key of Object.keys(raw) as (keyof typeof raw)[]) {
      await pause();
      ready[key] = finishProgram(raw[key]);
    }
  } catch (e) {
    drop();
    if (gl.isContextLost()) return null;
    throw e;
  }
  const P = ready as Record<keyof typeof raw, Program>;

  const texture = (
    unit: number,
    internal: number,
    format: number,
    type: number,
    w: number,
    h: number,
    filter: number,
    data: ArrayBufferView | null = null,
  ) => {
    const t = gl.createTexture();
    textures.add(t);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      internal,
      w,
      h,
      0,
      format,
      type,
      data as never,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return t;
  };
  const target = (...t: WebGLTexture[]): Target => {
    const f = gl.createFramebuffer();
    buffers.add(f);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    t.forEach((x, i) =>
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0 + i,
        gl.TEXTURE_2D,
        x,
        0,
      ),
    );
    gl.drawBuffers(t.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, f };
  };
  const release = (x: Target | null) => {
    if (!x) return;
    gl.deleteFramebuffer(x.f);
    buffers.delete(x.f);
    for (const t of x.t) {
      gl.deleteTexture(t);
      textures.delete(t);
    }
  };

  // 0 margens, 1 superfície, 2 toque, 3 máscara, 4 letras, 5 água, 6 qual água
  const tLines = texture(0, gl.RGBA32F, gl.RGBA, gl.FLOAT, ROWS, 2, gl.NEAREST),
    tSurface = texture(1, gl.R32F, gl.RED, gl.FLOAT, COLS, 1, gl.NEAREST);
  let tAtlas = texture(
    4,
    gl.R8,
    gl.RED,
    gl.UNSIGNED_BYTE,
    1,
    1,
    gl.LINEAR,
    new Uint8Array(1),
  );
  const quadBuffer = gl.createBuffer(),
    quadArray = gl.createVertexArray();
  gl.bindVertexArray(quadArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, MAX_QUADS * QUAD_FLOATS * 4, gl.DYNAMIC_DRAW);
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, QUAD_FLOATS * 4, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.bindVertexArray(null);

  let W = 1,
    H = 1,
    waterScale = 1,
    mask: Target | null = null,
    water: Target | null = null,
    sims: Target[] = [],
    simW = 4,
    simH = 4,
    colors: Colors | null = null;
  let mw = 0,
    mh = 0,
    ww = 0,
    wh = 0;
  const bind = (unit: number, t: WebGLTexture) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
  };
  const splatA = new Float32Array(32),
    splatB = new Float32Array(32);

  function simulate(f: Frame) {
    if (!floats) return;
    let dy = f.scrolled;
    gl.useProgram(P.sim.p);
    gl.viewport(0, 0, simW, simH);
    gl.uniform1i(P.sim.u.s, 2);
    gl.uniform2f(P.sim.u.px, 1 / simW, 1 / simH);
    gl.uniform2f(P.sim.u.W, W, H);
    for (let n = f.steps; n > 0; n--) {
      splatA.fill(0);
      splatB.fill(0);
      f.splats.splice(0, 8).forEach((s, i) => {
        splatA.set([s.x, s.y, s.h, s.r], i * 4);
        splatB.set([s.vx || 0, s.vy || 0, 0, 0], i * 4);
      });
      bind(2, sims[0].t[0]);
      gl.uniform1f(P.sim.u.dy, -dy / H);
      gl.uniform4fv(P.sim.u.e, splatA);
      gl.uniform4fv(P.sim.u.v, splatB);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sims[1].f);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      sims.reverse();
      dy = 0;
    }
  }

  return {
    setAtlas(image) {
      gl.deleteTexture(tAtlas);
      textures.delete(tAtlas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.activeTexture(gl.TEXTURE4);
      tAtlas = gl.createTexture();
      textures.add(tAtlas);
      gl.bindTexture(gl.TEXTURE_2D, tAtlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    },
    setColors(c) {
      colors = c;
    },
    resize(w, h, sharp, scale) {
      const cw = Math.round(w * sharp),
        ch = Math.round(h * sharp),
        sameBox = w === W && h === H;
      W = w;
      H = h;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      if (!sameBox || !mask) {
        release(mask);
        mw = Math.max(2, Math.round(w * MASK_SCALE));
        mh = Math.max(2, Math.round(h * MASK_SCALE));
        const t = texture(
          3,
          gl.RGBA8,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          mw,
          mh,
          gl.LINEAR,
        );
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          gl.LINEAR_MIPMAP_LINEAR,
        );
        mask = target(t);
        sims.forEach(release);
        simW = floats ? Math.max(8, Math.round(w / SIM_CELL)) : 4;
        simH = floats ? Math.max(8, Math.round(h / SIM_CELL)) : 4;
        sims = (floats ? [0, 1] : [0]).map(() =>
          target(
            floats
              ? texture(
                  2,
                  gl.RGBA16F,
                  gl.RGBA,
                  gl.HALF_FLOAT,
                  simW,
                  simH,
                  gl.LINEAR,
                )
              : texture(
                  2,
                  gl.RGBA8,
                  gl.RGBA,
                  gl.UNSIGNED_BYTE,
                  simW,
                  simH,
                  gl.LINEAR,
                ),
          ),
        );
      }
      const nw = Math.round(w * scale),
        nh = Math.round(h * scale);
      waterScale = scale;
      if (nw !== ww || nh !== wh || !water) {
        ww = nw;
        wh = nh;
        release(water);
        water = target(
          texture(5, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, nw, nh, gl.LINEAR),
          texture(6, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, nw, nh, gl.LINEAR),
        );
      }
    },
    draw(f) {
      if (!colors || !mask || !water || gl.isContextLost()) return;
      const c = colors;
      gl.disable(gl.BLEND);
      bind(0, tLines);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        ROWS,
        2,
        gl.RGBA,
        gl.FLOAT,
        f.lines,
      );
      bind(1, tSurface);
      if (f.pool)
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          COLS,
          1,
          gl.RED,
          gl.FLOAT,
          f.surface,
        );
      // desliga as saídas antes de escrever nelas
      bind(5, tAtlas);
      bind(6, tAtlas);
      bind(3, tAtlas);
      simulate(f);
      bind(2, sims[0].t[0]);
      bind(4, tAtlas);
      if (f.total) {
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.quads, 0, f.total * QUAD_FLOATS);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, mask.f);
      gl.viewport(0, 0, mw, mh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (f.total) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(P.mask.p);
        gl.uniform2f(P.mask.u.W, W, H);
        gl.uniform1f(P.mask.u.push, 0);
        gl.uniform1i(P.mask.u.at, 4);
        gl.uniform1i(P.mask.u.sim, 2);
        gl.uniform1i(P.mask.u.wat, 5);
        gl.bindVertexArray(quadArray);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.total);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
      bind(3, mask.t[0]);
      gl.generateMipmap(gl.TEXTURE_2D);

      gl.bindFramebuffer(gl.FRAMEBUFFER, water.f);
      gl.viewport(0, 0, ww, wh);
      gl.useProgram(P.water.p);
      let u = P.water.u;
      gl.uniform1i(u.lin, 0);
      gl.uniform1i(u.sup, 1);
      gl.uniform1i(u.sim, 2);
      gl.uniform1i(u.txt, 3);
      gl.uniform2f(u.W, W, H);
      gl.uniform1f(u.H, H);
      gl.uniform1f(u.D, waterScale);
      gl.uniform1f(u.T, f.time);
      gl.uniform1f(u.sy, f.scroll);
      gl.uniform1f(u.front, f.front);
      gl.uniform1f(u.queda, f.pool ? f.pool.fall : 0);
      if (f.pool) gl.uniform4f(u.poco, f.pool.limit, f.pool.end, f.pool.x, 1);
      else gl.uniform4f(u.poco, 0, 0, 0, 0);
      for (const k of ["agua", "par", "esp", "cheia", "ink", "claro"] as const)
        gl.uniform3fv(u[k], c[k]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      bind(5, water.t[0]);
      bind(6, water.t[1]);
      const sharp = canvas.width / W;
      gl.useProgram(P.screen.p);
      u = P.screen.u;
      gl.uniform1i(u.wat, 5);
      gl.uniform2f(u.px, 1 / canvas.width, 1 / canvas.height);
      gl.uniform1f(u.D, sharp);
      gl.uniform1f(u.H, H);
      gl.uniform1f(u.cont, c.cont);
      gl.uniform2f(u.lim, f.pool ? f.pool.limit : 0, f.pool ? f.pool.end : 0);
      gl.uniform3fv(u.bg, c.bg);
      gl.uniform3fv(u.ink, c.ink);
      gl.uniform3fv(u.tex, c.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (f.glyphs) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(P.text.p);
        u = P.text.u;
        gl.uniform2f(u.W, W, H);
        gl.uniform1f(u.push, floats ? 0.35 : 0);
        gl.uniform1i(u.at, 4);
        gl.uniform1i(u.sim, 2);
        gl.uniform1i(u.wat, 5);
        gl.uniform1i(u.inf, 6);
        gl.uniform2f(u.px, 1 / canvas.width, 1 / canvas.height);
        gl.uniform1f(u.D, sharp);
        gl.uniform3fv(u.tex, c.tex);
        gl.uniform3fv(u.ink, c.ink);
        gl.uniform3fv(u.claro, c.claro);
        gl.uniform3fv(u.cAc, f.good ? c.bem : c.caos);
        gl.bindVertexArray(quadArray);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.glyphs);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
    },
    finish() {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    },
    dispose() {
      if (gl.isContextLost()) return;
      drop();
      gl.deleteBuffer(quadBuffer);
      gl.deleteVertexArray(quadArray);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
