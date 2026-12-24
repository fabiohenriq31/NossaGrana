import { useRef } from "react";
import { FileText, Pencil } from "lucide-react";
import type { Way } from "@/lib/quick-expense";
import { flowFrom } from "@/lib/flow";

/** Primeira visita: duas correntes que caem no mesmo mês. */
export function WayChoice({ onChoose }: { onChoose: (way: Way) => void }) {
  const left = useRef<HTMLButtonElement>(null),
    right = useRef<HTMLButtonElement>(null);
  return (
    <section className="way-choice">
      <header className="send-title">
        <h1>Como você prefere registrar?</h1>
        <p>
          A escolha é sua, e cada pessoa da casa faz a dela. Só muda o que abre
          primeiro neste aparelho.
        </p>
      </header>
      <div className="confluence">
        <svg
          className="confluence-water"
          viewBox="0 0 390 540"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            className="essential"
            d="M0 0H189V270C189 330 206 350 206 400C206 450 170 470 170 540H0V470C44 440 52 420 52 390C52 350 0 340 0 270Z"
          />
          <path
            className="extra"
            d="M390 0H201V270C201 325 206 350 206 400C206 450 170 470 170 540H390V470C346 440 338 420 338 390C338 350 390 340 390 270Z"
          />
          <g className="veins">
            <path d="M50 300C60 350 92 360 92 400C92 450 40 470 40 540M95 300C100 350 130 360 130 400C130 450 84 470 84 540M142 300C146 350 168 360 168 400C168 450 128 470 128 540" />
            <path d="M248 300C246 350 244 360 244 400C244 450 236 470 236 540M296 300C292 350 274 360 274 400C274 450 290 470 290 540M340 300C334 350 306 360 306 400C306 450 342 470 342 540" />
          </g>
        </svg>
        <button
          ref={left}
          type="button"
          onClick={() => {
            flowFrom(left.current);
            onChoose("gasto");
          }}
        >
          <Pencil size={30} />
          <strong>
            Gasto
            <br />a gasto
          </strong>
          <span>Anoto na hora, em poucos toques.</span>
          <em>Escolher</em>
        </button>
        <button
          ref={right}
          type="button"
          onClick={() => {
            flowFrom(right.current, "var(--water-extra)");
            onChoose("fatura");
          }}
        >
          <FileText size={30} />
          <strong>
            Pela
            <br />
            fatura
          </strong>
          <span>Mando o print ou PDF pelo Telegram.</span>
          <em>Escolher</em>
        </button>
        <p>Os dois caem no mesmo mês</p>
      </div>
    </section>
  );
}
