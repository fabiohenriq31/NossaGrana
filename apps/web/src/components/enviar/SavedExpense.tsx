import { useEffect, useRef, useState } from "react";
import { Check, Undo2 } from "lucide-react";
import { Link } from "react-router-dom";
import { money } from "@/lib/utils";
import {
  isExtra,
  statusOf,
  undoExpense,
  type QuickResult,
} from "@/lib/quick-expense";
import {
  clamp,
  createScene,
  easeOut,
  fillWater,
  mix,
  motionOff,
  paintDrops,
  strokeWater,
  tide,
  type Scene,
} from "@/lib/water";

const FALL = 460,
  RISE = 420;
const whole = (cents: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
const monthName = (date: string) =>
  new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(
    new Date(date.slice(0, 7) + "-01T12:00:00Z"),
  );
const paidWith = ({ paymentMethod, card }: QuickResult) =>
  paymentMethod === "CREDITO"
    ? (card?.name ?? "cartão")
    : { PIX: "Pix", DEBITO: "débito", DINHEIRO: "dinheiro" }[paymentMethod];
const dayMonth = (date: string) => date.slice(8, 10) + "/" + date.slice(5, 7);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** O número acompanha a água e termina no valor confirmado pelo servidor. */
function Falling({ from, to }: { from: number; to: number }) {
  const [value, setValue] = useState(() => (motionOff() ? to : from));
  useEffect(() => {
    if (motionOff()) return setValue(to);
    let id = 0,
      start = 0;
    const step = (now: number) => {
      start ||= now;
      const k = (now - start - FALL) / RISE;
      setValue(k >= 1 ? to : Math.round(mix(from, to, easeOut(k))));
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    // Em segundo plano os quadros param; o valor certo aparece de qualquer jeito.
    const end = window.setTimeout(() => setValue(to), 1500);
    return () => {
      cancelAnimationFrame(id);
      window.clearTimeout(end);
    };
  }, [from, to]);
  return (
    <>
      <span aria-hidden="true">{money(value)}</span>
      <span className="sr-only">{money(to)}</span>
    </>
  );
}

export interface SavedInfo {
  result: QuickResult;
  /** Onde estava a faixa do valor: é dela que a gota nasce. */
  band: { top: number; width: number; height: number } | null;
}

export function SavedExpense({
  saved,
  onAnother,
  refresh,
}: {
  saved: SavedInfo;
  onAnother: () => void;
  refresh: () => Promise<void>;
}) {
  const { result, band } = saved,
    { month, category } = result;
  const box = useRef<HTMLElement>(null),
    title = useRef<HTMLHeadingElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    scene = useRef<Scene | null>(null);
  const [undo, setUndo] = useState<"no" | "going" | "unsure" | "done">("no"),
    [error, setError] = useState(""),
    [after, setAfter] = useState(month);
  // Categoria sem limite numa casa com limites: o gasto não entra na conta da linha.
  const outside = !!month.budget && category.budget == null;
  // A água é só o que entra no limite, como no Orçamento. Sem limite nenhum não há
  // escala de verdade: ela só sobe um pouco, sem linha e sem número.
  const share = (inLimits: number, last: boolean) =>
    month.budget ? inLimits / month.budget : last ? 0.62 : 0.45;
  const level = useRef({
    from: share(month.previousSpentInLimits, false),
    to: share(month.spentInLimits, true),
    at: 0,
    back: false,
  });
  const extra = isExtra(category.essentiality);
  const limitText = month.budget
    ? `limite de ${monthName(result.date)} ${whole(month.budget)}`
    : "";

  useEffect(() => {
    const el = canvas.current!,
      heading = title.current!;
    const top = box.current!.getBoundingClientRect().top;
    let landed = false;
    const s = createScene(el, (s) => {
      const { g, w, h, colors } = s,
        plan = level.current;
      const base = heading.offsetTop - 26,
        line = Math.min(h * 0.26, base - 56);
      const i = s.time - plan.at;
      const now = mix(
        plan.from,
        plan.to,
        easeOut((i - (plan.back ? 0 : FALL)) / RISE),
      );
      const mean = Math.max(12, mix(base, line, now));
      const y = (x: number) => mean + tide(s, x, 2.4);
      fillWater(s, y, colors.essential);
      if (limitText && mean < line + 20) {
        g.save();
        g.beginPath();
        g.rect(0, 0, w, line);
        g.clip();
        fillWater(s, y, colors.over);
        g.restore();
      }
      strokeWater(s, y);
      if (limitText) {
        // O nome fica do lado que tem fundo liso: acima da linha, ou dentro d'água quando passou.
        const under = mean < line;
        g.fillStyle = under ? colors.ink : colors.text;
        g.fillRect(0, line - 1, w, 2);
        g.font = "700 15px Barlow, sans-serif";
        g.textAlign = "left";
        g.fillText(limitText, heading.offsetLeft, line + (under ? 21 : -9));
      }
      if (s.still) return;
      const k = plan.back ? 1 - i / FALL : i / FALL,
        // Fora dos limites, a gota passa por cima da água e sai pelo lado.
        x = outside ? w / 2 + (w / 2 + 60) * clamp(k) ** 2 : w / 2;
      if (k >= 0 && k <= 1) {
        const close = easeOut(k / 0.55),
          r = 19,
          start = band && !plan.back ? band.top - top + band.height / 2 : -40,
          cy = outside
            ? mix(start, Math.min(mean, line) - 50, k * k)
            : mix(start, y(x), k * k * k);
        const bw = band && !plan.back ? mix(band.width, r * 2, close) : r * 2,
          bh = band && !plan.back ? mix(band.height, r * 2, close) : r * 2;
        g.fillStyle = extra ? colors.extra : colors.essential;
        g.beginPath();
        g.roundRect(
          x - bw / 2,
          cy - bh / 2,
          bw,
          bh,
          (Math.min(bw, bh) / 2) * close,
        );
        if (close > 0.9) {
          g.moveTo(x - r * 0.86, cy - r * 0.45);
          g.lineTo(x, cy - r * 2.1);
          g.lineTo(x + r * 0.86, cy - r * 0.45);
        }
        g.fill();
      }
      if (!landed && !plan.back && k >= 1) {
        landed = true;
        if (outside) return;
        s.ripple(x, 20);
        s.splash(
          x,
          mean,
          16,
          extra ? colors.extra : mean < line ? colors.over : colors.essential,
        );
      }
      paintDrops(s, (x) => y(x) + 6);
    });
    scene.current = s;
    s?.wake();
    title.current?.focus({ preventScroll: true });
    return () => {
      s?.destroy();
      scene.current = null;
    };
    // A cena nasce uma vez por gasto; desfazer só muda o nível.
  }, []);

  async function takeBack() {
    if (undo === "going" || undo === "done") return;
    setUndo("going");
    setError("");
    try {
      const { month: next } = await undoExpense(result.clientId);
      setAfter({ ...month, ...next });
      setUndo("done");
      const s = scene.current;
      if (s) {
        level.current = {
          from: level.current.to,
          to: share(next.spentInLimits, false),
          at: s.time,
          back: true,
        };
        if (!outside) s.ripple(s.w / 2, 14);
        s.wake();
      }
      title.current?.focus({ preventScroll: true });
      void refresh().catch(() => {});
    } catch (e) {
      const status = statusOf(e),
        lost = !status || status >= 500;
      setUndo(lost ? "unsure" : "no");
      setError(
        lost
          ? "Não deu para confirmar se o gasto foi desfeito. Toque em Tentar de novo."
          : (e as Error).message,
      );
      // Pode ter sido desfeito: as outras telas buscam o que ficou valendo.
      if (lost) void refresh().catch(() => {});
    }
  }

  const name = monthName(result.date),
    left = category.remaining,
    added = month.spent - month.previousSpent,
    gone = undo === "done";
  return (
    <section className="saved" ref={box}>
      <canvas ref={canvas} aria-hidden="true" />
      <h1 ref={title} tabIndex={-1}>
        {gone ? <Undo2 size={42} /> : <Check size={44} strokeWidth={3} />}
        {gone ? "Desfeito." : "Anotado."}
      </h1>
      {gone ? (
        <p className="saved-text">
          {money(result.amount)} saiu{" "}
          {outside
            ? `dos gastos fora dos limites de ${name}.`
            : `do total de ${name}.`}
        </p>
      ) : (
        <p className="saved-text">
          {result.description}, {money(result.amount)}
          {result.installments > 1 ? ` em ${result.installments}x` : ""}.{" "}
          <span>
            {outside ? (
              `${category.name} não tem limite: ficou fora dos limites de ${name}.`
            ) : left == null ? (
              `${category.name} não tem limite, mas conta no total de ${name}.`
            ) : left < 0 ? (
              <>
                {category.name} está{" "}
                <Falling from={Math.max(0, -left - added)} to={-left} /> acima
                do limite de {category.budget === 0 && "R$ 0 de "}
                {name}.
              </>
            ) : left === 0 ? (
              `${category.name} chegou ao limite de ${name}.`
            ) : (
              <>
                {category.name} ainda tem{" "}
                <Falling from={left + added} to={left} /> em {name}.
              </>
            )}
          </span>
        </p>
      )}
      {!gone && (
        <p className="saved-month">
          Pago com {paidWith(result)}
          {result.differs && result.installments === 1 && result.card
            ? ", à vista,"
            : ""}{" "}
          por {result.owner} em {dayMonth(result.date)}.
        </p>
      )}
      {result.differs && !gone && (
        <p className="saved-note" role="status">
          Este gasto já estava salvo antes da sua mudança, e ela não entrou.
          Para trocar, toque em Desfazer e anote de novo.
        </p>
      )}
      <p className="saved-month">
        {month.budget
          ? `${capital(name)}: ${money(after.spentInLimits)} de ${whole(month.budget)}`
          : `${capital(name)}: ${money(after.spent)}.` +
            (category.budget == null ? " O mês ainda não tem limite." : "")}
        {!!month.budget && after.outsideLimits > 0 && (
          <small>+ {money(after.outsideLimits)} fora dos limites</small>
        )}
      </p>
      {error && (
        <p className="saved-note" role="alert">
          {error}
        </p>
      )}
      <div className="saved-actions">
        <button type="button" className="send-button ink" onClick={onAnother}>
          Anotar outro
        </button>
        {gone ? (
          <Link to="/" className="send-button hollow">
            Ver o orçamento
          </Link>
        ) : (
          <button
            type="button"
            className="send-button hollow"
            onClick={() => void takeBack()}
            aria-disabled={undo === "going"}
          >
            {undo === "going"
              ? "Desfazendo…"
              : undo === "unsure"
                ? "Tentar de novo"
                : "Desfazer"}
          </button>
        )}
      </div>
    </section>
  );
}
