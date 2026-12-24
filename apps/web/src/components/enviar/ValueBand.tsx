import { useEffect, useRef } from "react";
import {
  createScene,
  easeOut,
  fillWater,
  foam,
  mix,
  strokeWater,
  tide,
  type Scene,
} from "@/lib/water";

const TOP = 12;
const plain = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });

interface Level {
  from: number;
  to: number;
  at: number;
}
const levelAt = (l: Level, time: number) =>
  mix(l.from, l.to, easeOut((time - l.at) / 260));

/** Faixa do valor: a água sobe com o primeiro número e cada toque faz uma onda. */
export function ValueBand({
  amount,
  extra,
  bandRef,
}: {
  amount: number;
  extra: boolean;
  bandRef: React.RefObject<HTMLDivElement | null>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    digits = useRef<HTMLSpanElement>(null),
    scene = useRef<Scene | null>(null),
    water = useRef<Level>({ from: 0, to: amount ? 1 : 0, at: 0 }),
    froth = useRef<Level>({ from: 0, to: extra ? 1 : 0, at: 0 }),
    before = useRef(amount);
  useEffect(() => {
    const s = createScene(
      canvas.current!,
      (s) => {
        const level = levelAt(water.current, s.time),
          white = levelAt(froth.current, s.time);
        if (level <= 0.001) return;
        const top = (k: number) => (x: number) =>
          mix(s.h + 4, TOP, k) + tide(s, x, 1.6);
        const surface = top(level);
        fillWater(s, surface, s.colors.essential);
        if (white > 0.001) {
          const cover = top(level * white);
          fillWater(s, cover, s.colors.extra);
          foam(s, cover, 0.16);
        }
        strokeWater(s, surface);
      },
      2600,
    );
    scene.current = s;
    water.current.at = froth.current.at = 0;
    s?.wake();
    return () => {
      s?.destroy();
      scene.current = null;
    };
  }, []);
  useEffect(() => {
    const s = scene.current;
    if (!s || before.current === amount) return;
    before.current = amount;
    const to = amount ? 1 : 0;
    if (water.current.to !== to)
      water.current = {
        from: levelAt(water.current, s.time),
        to,
        at: s.time,
      };
    const el = digits.current;
    if (el && amount) s.ripple(el.offsetLeft + el.offsetWidth - 14, 7);
    s.wake();
  }, [amount]);
  useEffect(() => {
    const s = scene.current,
      to = extra ? 1 : 0;
    if (!s || froth.current.to === to) return;
    froth.current = { from: levelAt(froth.current, s.time), to, at: s.time };
    s.wake();
  }, [extra]);
  const text = plain(amount);
  return (
    <div
      ref={bandRef}
      className={
        "value-band" +
        (amount ? "" : " empty-value") +
        (text.length > 12 ? " huge" : text.length > 8 ? " long" : "")
      }
    >
      <canvas ref={canvas} aria-hidden="true" />
      <p className="value-line" aria-hidden="true">
        <small>R$</small>
        <span ref={digits}>
          {text.slice(0, -1)}
          <i key={text} className={amount ? "tic" : ""}>
            {text.slice(-1)}
          </i>
        </span>
      </p>
      <p className="sr-only" aria-live="polite">
        Valor: R$ {text}
      </p>
    </div>
  );
}
