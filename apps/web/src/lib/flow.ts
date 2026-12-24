import { motionOff } from "./water";

/** Continuidade entre telas: a água da tela anterior escorre até a forma da próxima. */
interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}
let origin: { box: Box; color: string; at: number } | null = null;

export function flowFrom(el: Element | null, color = "var(--water-essential)") {
  if (!el || motionOff()) return;
  const { top, left, width, height } = el.getBoundingClientRect();
  origin = { box: { top, left, width, height }, color, at: performance.now() };
}
const inset = (b: Box) => {
  const clip = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const w = window.innerWidth,
    h = window.innerHeight;
  return `inset(${clip(b.top, h)}px ${clip(w - b.left - b.width, w)}px ${clip(h - b.top - b.height, h)}px ${clip(b.left, w)}px round 12px)`;
};
/** Enfeite por cima da tela já pronta: não recebe toque e não segura nada. */
export function flowTo(el: Element | null) {
  const from = origin;
  origin = null;
  if (!el || !from || motionOff() || performance.now() - from.at > 1200) return;
  const to = inset(el.getBoundingClientRect());
  const water = document.createElement("div");
  water.className = "water-flow";
  water.setAttribute("aria-hidden", "true");
  water.style.background = from.color;
  document.body.append(water);
  water.animate(
    [
      { clipPath: inset(from.box), opacity: 0.85 },
      { clipPath: to, opacity: 0.85, offset: 0.75 },
      { clipPath: to, opacity: 0 },
    ],
    { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  ).onfinish = () => water.remove();
  // Segundo plano pode segurar o fim da animação; o enfeite nunca fica para trás.
  window.setTimeout(() => water.remove(), 1000);
}
