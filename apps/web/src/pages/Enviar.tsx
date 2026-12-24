import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Overview } from "../../../../packages/shared/src/types";
import { money } from "@/lib/utils";
import { readWay, saveWay, type Way } from "@/lib/quick-expense";
import { flowFrom } from "@/lib/flow";
import { WayChoice } from "@/components/enviar/WayChoice";
import { ByInvoice } from "@/components/enviar/ByInvoice";
import { QuickExpense, type Blocked } from "@/components/enviar/QuickExpense";
import { SavedExpense, type SavedInfo } from "@/components/enviar/SavedExpense";

type View =
  | { at: "escolha" | Way }
  | { at: "salvo"; saved: SavedInfo }
  | { at: "bloqueado"; why: Blocked; amount: number };

interface Props {
  data: Overview;
  refresh: () => Promise<void>;
}

/** Tocar em Enviar no menu, mesmo já estando aqui, começa de novo. */
export function EnviarPage(props: Props) {
  const { key } = useLocation();
  return <Enviar key={key} {...props} />;
}

function Enviar({ data, refresh }: Props) {
  const { search } = useLocation();
  const me = data.user.id;
  const [way, setWay] = useState<Way | null>(() => readWay(me));
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(search).get("abrir") === "gasto"
      ? { at: "gasto" }
      : { at: way ?? "escolha" },
  );
  const page = useRef<HTMLDivElement>(null);
  // Com chaves: no Chrome novo, scrollTo devolve uma promessa e o React tentaria usá-la como limpeza.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [view.at]);

  function prefer(next: Way) {
    saveWay(me, next);
    setWay(next);
  }
  if (view.at === "salvo")
    return (
      <div className="enviar" ref={page}>
        <SavedExpense
          saved={view.saved}
          refresh={refresh}
          onAnother={() => {
            flowFrom(page.current?.querySelector(".saved-actions") ?? null);
            setView({ at: "gasto" });
          }}
        />
      </div>
    );
  if (view.at === "bloqueado") return <SendBlocked {...view} />;
  if (view.at === "escolha")
    return (
      <div className="enviar">
        <WayChoice
          onChoose={(next) => {
            prefer(next);
            setView({ at: next });
          }}
        />
      </div>
    );
  const here = view.at;
  return (
    <div className="enviar">
      <nav className="send-tabs" aria-label="Jeito de registrar">
        {(
          [
            ["gasto", "Gasto"],
            ["fatura", "Fatura"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={here === id ? "true" : undefined}
            onClick={() => setView({ at: id })}
          >
            {label}
          </button>
        ))}
      </nav>
      {here === "gasto" ? (
        <QuickExpense
          data={data}
          refresh={refresh}
          onSaved={(saved) => setView({ at: "salvo", saved })}
          onBlocked={(why, amount) => setView({ at: "bloqueado", why, amount })}
        />
      ) : (
        <ByInvoice />
      )}
      <p className="send-first">
        {way === here ? (
          "É isto que abre quando você toca em Enviar."
        ) : (
          <button type="button" onClick={() => prefer(here)}>
            Abrir Enviar sempre por aqui
          </button>
        )}
      </p>
    </div>
  );
}

/** Sem permissão ou sessão encerrada: leito seco, motivo e saída. */
function SendBlocked({ why, amount }: { why: Blocked; amount: number }) {
  const kept = `${money(amount)} ficou guardado neste aparelho.`;
  return (
    <section className="enviar send-state" role="alert">
      <svg viewBox="0 0 390 200" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 40C80 40 90 150 195 150S310 40 390 40" />
        <path className="dashed" d="M0 40H390" />
      </svg>
      <h1>
        {why === "session"
          ? "Sua sessão terminou."
          : "Você ainda não faz parte desta casa."}
      </h1>
      <p>
        {why === "session"
          ? `${kept} Entre de novo e toque em Enviar.`
          : `Peça um convite a quem cuida dela. ${kept}`}
      </p>
      {why === "session" ? (
        <a href="/entrar" className="send-button strong">
          Entrar de novo
        </a>
      ) : (
        <Link to="/" className="send-button strong">
          Voltar ao início
        </Link>
      )}
    </section>
  );
}
