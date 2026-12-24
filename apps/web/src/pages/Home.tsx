import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Moon, Sun } from "lucide-react";
import type { FeatureKey } from "../../../../packages/shared/src/types";
import { api } from "@/lib/api";
import {
  brl,
  dayLabel,
  ESSENTIAL_CENTS,
  EXTRA_CENTS,
  GAME_START_CENTS,
  LIMIT_CENTS,
  MONTH_TOTAL_CENTS,
  spentLabel,
} from "@/lib/home-river/example";
import type { River } from "@/lib/home-river";

interface HomePlan {
  id: string;
  name: string;
  priceCents: number;
  monthlyCredits: number;
  unlimited: boolean;
  features: FeatureKey[];
  highlight: boolean;
}
interface HomeConfig {
  signupEnabled: boolean;
  invitesEnabled: boolean;
  maintenance: string | null;
  signupBonusCredits: number;
  creditCosts: { text: number; receipt: number; statement: number };
  plans: HomePlan[];
}
type ConfigState = HomeConfig | "loading" | "error";

const FEATURES: Record<FeatureKey, string> = {
  telegramText: "Lançar gastos por texto no Telegram",
  telegramReceipt: "Ler comprovantes (PIX, boleto, recibo)",
  statementImport: "Importar fatura do cartão por print ou PDF",
  financialHealth: "Saúde financeira, metas e plano",
  coach: "Análise do mês com IA",
  reports: "Relatórios",
  planning: "Planejamento e calendário",
};
const MESSAGES: [text: string, name: string, cents: number][] = [
  ["mercado 312 no débito", "Mercado", 31200],
  ["tênis 489 no crédito", "Tênis", 48900],
  ["jantar 236 no pix", "Jantar", 23600],
  ["presente 280 no pix", "Presente", 28000],
];
const EXTRAS: [name: string, cents: number, size: number][] = [
  ["Compras", 76970, 27],
  ["Restaurantes", 63380, 24],
  ["Presentes", 42000, 20],
  ["Lazer", 27400, 17],
];
const LIMIT_TEXT = "limite do mês R$ 4.600";

/** Pouca altura (celular deitado, zoom alto) também usa a versão parada. */
const CALM = "(prefers-reduced-motion: reduce), (max-height: 479px)";
const useMedia = (query: string) =>
  useSyncExternalStore(
    (done) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", done);
      return () => m.removeEventListener("change", done);
    },
    () => window.matchMedia(query).matches,
  );

function Brand() {
  return (
    <>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path className="h-leaf" d="M3 28C1 13 10 7 15 10L3 28Z" />
        <path className="h-drop" d="M7 28C9 8 20 5 29 3c-1 16-7 24-22 25Z" />
        <path className="h-vein" d="M7 28 26 7" />
      </svg>
      Coflu
    </>
  );
}

export function HomePage({
  theme,
  setTheme,
}: {
  theme: string;
  setTheme: (theme: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    holder = useRef<HTMLDivElement>(null),
    header = useRef<HTMLElement>(null),
    game = useRef<HTMLParagraphElement>(null),
    messages = useRef<HTMLDivElement>(null),
    river = useRef<River | null>(null),
    anchor = useRef<{ id: string; at: number } | null>(null);
  const calm = useMedia(CALM),
    plain = useMedia("(forced-colors: active)"),
    [fallback, setFallback] = useState(false),
    still = calm || plain || fallback;

  // a água entra depois do texto, em arquivo separado
  useEffect(() => {
    if (plain) return;
    let gone = false,
      mine: River | null = null;
    const begin = () =>
      import("@/lib/home-river").then(
        ({ startRiver }) => {
          if (gone || !root.current || !holder.current) return;
          mine = startRiver(root.current, holder.current, {
            still,
            onFallback: () => {
              anchor.current = whereAmI(root.current!);
              setFallback(true);
            },
          });
          river.current = mine;
          mine.setGame(totalNow.current);
        },
        () => !gone && setFallback(true),
      );
    const frame = requestAnimationFrame(() => setTimeout(begin, 0));
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      mine?.destroy();
      river.current = null;
    };
  }, [still, plain]);
  // a versão parada é mais curta: continua na mesma parte da história
  useLayoutEffect(() => {
    const from = anchor.current;
    anchor.current = null;
    if (!from) return;
    const el = document.querySelector(`[data-scene="${from.id}"]`);
    if (!el) return;
    const b = el.getBoundingClientRect();
    window.scrollTo({
      top: window.scrollY + b.top + b.height * from.at - innerHeight / 2,
      behavior: "instant",
    });
  }, [still]);
  useEffect(() => river.current?.recolor(), [theme]);

  // cabeçalho sai ao descer e volta ao subir
  useEffect(() => {
    let last = window.scrollY;
    const move = () => {
      const y = window.scrollY,
        el = header.current;
      if (!el || Math.abs(y - last) < 6) return;
      el.classList.toggle("is-away", y > last && y > 120);
      el.classList.toggle("is-solid", y > 40);
      last = y;
    };
    addEventListener("scroll", move, { passive: true });
    return () => removeEventListener("scroll", move);
  }, []);
  useLayoutEffect(() => {
    const id = hashId(),
      go = () =>
        document.getElementById(id)?.scrollIntoView({ behavior: "instant" });
    let gone = false;
    if (id) {
      go();
      const at = window.scrollY;
      // a fonte muda a altura do texto acima: acerta o lugar se ninguém rolou
      void document.fonts?.ready.then(
        () => !gone && Math.abs(window.scrollY - at) < 4 && go(),
      );
    }
    return () => {
      gone = true;
      window.scrollTo({ top: 0, behavior: "instant" });
    };
  }, []);

  const [config, setConfig] = useState<ConfigState>("loading");
  const load = useCallback(() => {
    setConfig("loading");
    api<HomeConfig>("/public/config").then(setConfig, () => setConfig("error"));
  }, []);
  useEffect(load, [load]);
  const info = typeof config === "string" ? null : config,
    open = info?.signupEnabled !== false;

  // mensagens de exemplo: o texto responde na hora, o nível quando a gota cai
  const [sent, setSent] = useState<number[]>([]),
    [undone, setUndone] = useState(false),
    total = sent.reduce((sum, i) => sum + MESSAGES[i][2], GAME_START_CENTS),
    totalNow = useRef(total),
    left = LIMIT_CENTS - total,
    latest = sent.length ? MESSAGES[sent[sent.length - 1]][1] : "";
  function change(next: number[], back: boolean) {
    totalNow.current = next.reduce(
      (sum, i) => sum + MESSAGES[i][2],
      GAME_START_CENTS,
    );
    setSent(next);
    setUndone(back);
  }
  function settle(back = false) {
    if (river.current) river.current.setGame(totalNow.current, back);
    else if (game.current) game.current.textContent = brl(totalNow.current);
  }
  function send(i: number, button: HTMLElement) {
    if (sent.includes(i)) return;
    change([...sent, i], false);
    if (river.current) river.current.drop(button, () => settle());
    else settle();
  }
  function undo() {
    const last = sent[sent.length - 1];
    if (last === undefined) return;
    change(sent.slice(0, -1), true);
    settle(true);
    // o botão some quando não há o que desfazer: o foco volta para a mensagem
    if (sent.length === 1)
      requestAnimationFrame(() =>
        messages.current?.querySelectorAll("button")[last]?.focus(),
      );
  }

  const start = (
    <Link className="h-button" to={open ? "/cadastro" : "/entrar"}>
      {open ? "Criar conta grátis" : "Entrar"} <ArrowRight aria-hidden />
    </Link>
  );
  return (
    <div className={"home" + (still ? " is-still" : "")} ref={root}>
      <div className="h-water" ref={holder} aria-hidden="true" />
      <header className="h-header" ref={header}>
        <a className="h-brand" href="#inicio" aria-label="Coflu, início">
          <Brand />
        </a>
        <nav aria-label="Seções">
          <a href="#funcoes">Funções</a>
          <a href="#telegram">Telegram</a>
          <a href="#casal">Para o casal</a>
          <a href="#planos">Planos</a>
        </nav>
        <div className="h-actions">
          <button
            type="button"
            className="h-theme"
            aria-label={
              theme === "light" ? "Usar tema escuro" : "Usar tema claro"
            }
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          >
            {theme === "light" ? <Moon aria-hidden /> : <Sun aria-hidden />}
          </button>
          <Link to="/entrar">Entrar</Link>
          {open && (
            <Link className="h-create" to="/cadastro">
              Criar conta
            </Link>
          )}
        </div>
      </header>
      <main>
        <section className="h-opening" id="inicio" data-scene="abertura">
          <h1 data-g="letra">
            Dois jeitos
            <br />
            de gastar.
            <br />
            Um rio só.
          </h1>
          <span className="h-who is-you" data-g="linha">
            você
          </span>
          <span className="h-who is-pair" data-g="linha">
            seu par
          </span>
          <div className="h-begin">
            <p className="h-text" data-g="palavra">
              O Coflu junta os gastos do casal e mostra se o mês cabe no que
              vocês combinaram.
            </p>
            {start}
            <p className="h-note" role="status">
              {info?.maintenance ||
                (!open
                  ? "Os cadastros estão fechados no momento."
                  : info?.signupBonusCredits
                    ? `Ganhe ${info.signupBonusCredits} créditos de IA ao criar a conta.`
                    : "")}
            </p>
          </div>
        </section>

        <section
          className="h-month"
          data-scene="mes"
          aria-label="Um mês de exemplo"
        >
          <div className="h-stage" data-stage>
            <p className="h-limit" data-g="linha" data-m="antes">
              {LIMIT_TEXT}
            </p>
            <h2 className="h-big" data-g="letra" data-m="afunda">
              Todo mês começa calmo.
            </h2>
            <p className="h-chaos" data-g="letra" data-m="boia" data-accent="1">
              Um caos.
            </p>
            <p className="h-over" data-g="palavra" data-m="depois">
              {brl(MONTH_TOTAL_CENTS - LIMIT_CENTS)} acima do que vocês
              combinaram.
            </p>
            <div className="h-count">
              <p className="h-day" data-g="num" data-num="day">
                {dayLabel(24)}
              </p>
              <p className="h-value" data-g="num" data-num="month">
                {brl(MONTH_TOTAL_CENTS)}
              </p>
              <p className="h-spent" data-g="num" data-num="spent">
                {spentLabel(24)}
              </p>
            </div>
          </div>
        </section>

        <section
          className="h-split"
          data-scene="abre"
          aria-label="Essencial e supérfluo, em um exemplo"
        >
          <div className="h-stage" data-stage>
            <h2 className="h-big" data-g="letra">
              De perto, são duas águas.
            </h2>
            <div className="h-side is-essential">
              <p className="h-example" data-g="linha">
                Mês de exemplo
              </p>
              <h3 data-g="linha">Essencial</h3>
              <p className="h-sum" data-g="num" data-num="essential">
                {brl(ESSENTIAL_CENTS)}
              </p>
              <p className="h-text" data-g="palavra">
                Sustenta a casa.
              </p>
            </div>
            <div className="h-side is-extra" data-m="espuma">
              <ul>
                {EXTRAS.map(([name, cents, size]) => (
                  <li key={name} className={"h-size-" + size} data-g="palavra">
                    {name} <span>{brl(cents)}</span>
                  </li>
                ))}
              </ul>
              <h3 data-g="linha">Supérfluo</h3>
              <p className="h-sum" data-g="num" data-num="extra">
                {brl(EXTRA_CENTS)}
              </p>
            </div>
          </div>
        </section>

        <section className="h-features" data-scene="funcoes">
          <div className="h-head" id="funcoes">
            <h2 className="h-big">Margens para o mês caber.</h2>
          </div>
          <article data-item>
            <h3>Limite por categoria</h3>
            <p>
              Vocês combinam quanto cabe em cada coisa. O Coflu mostra quanto
              ainda sobra.
            </p>
            <p className="h-proof">
              Exemplo: Mercado, <b>R$ 290,80</b> livres de R$ 1.100
            </p>
          </article>
          <article data-item>
            <h3>Cartões e faturas</h3>
            <p>
              Parcelas, fechamento e vencimento de cada cartão, antes de a conta
              chegar.
            </p>
            <p className="h-proof">
              Exemplo: cartão da casa vence dia&nbsp;<b>10</b>
            </p>
          </article>
          <article data-item>
            <h3>Gasto rápido</h3>
            <p>Valor, categoria, anotar. Errou? Toque em Desfazer.</p>
            <p className="h-proof">
              Exemplo: padaria, <b>R$ 18,90</b>. Anotado.
            </p>
          </article>
          <article data-item>
            <h3>Saúde financeira</h3>
            <p>
              Reserva de emergência, metas dos dois e um caminho para chegar lá.
              Depende do plano assinado.
            </p>
            <p className="h-proof">
              Exemplo: <b>2 de 6</b> meses guardados
            </p>
          </article>
        </section>

        <section
          className="h-telegram"
          id="telegram"
          data-scene="telegram"
          aria-label="Anotar pelo Telegram"
        >
          <div className="h-stage" data-stage>
            <div className="h-phase is-game" data-part="fa" data-m="fa">
              <h2 className="h-big" data-g="letra">
                Anotar é uma gota.
              </h2>
              <p className="h-text" data-g="palavra">
                Mande do seu jeito no Telegram. Comprovante e fatura também.
                Toque para testar:
              </p>
              <p className="h-limit" data-g="linha">
                {LIMIT_TEXT}
              </p>
              <div
                className="h-messages"
                role="group"
                aria-label="Mensagens de exemplo"
                ref={messages}
                data-fade
              >
                {MESSAGES.map(([text], i) => (
                  <button
                    key={text}
                    type="button"
                    aria-disabled={sent.includes(i)}
                    onClick={(e) => send(i, e.currentTarget)}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <div className="h-answer">
                <p className="h-label" data-g="linha">
                  Mês de exemplo
                </p>
                <p className="h-value" data-g="num" data-num="game" ref={game}>
                  {brl(GAME_START_CENTS)}
                </p>
                <div data-fade>
                  <output aria-live="polite">
                    {undone
                      ? "Desfeito. "
                      : latest
                        ? `Lançado. ${latest}. `
                        : ""}
                    {left >= 0
                      ? `Ainda cabem ${brl(left)}.`
                      : `Passou ${brl(-left)} do limite.`}
                  </output>
                  <button
                    type="button"
                    className="h-undo"
                    disabled={!sent.length}
                    onClick={undo}
                  >
                    Desfazer
                  </button>
                </div>
              </div>
              <div className="h-bubbles" data-bubbles aria-hidden="true" />
            </div>
            <div className="h-phase is-calm" data-part="fb">
              <p className="h-well" data-g="letra" data-m="bem" data-accent="1">
                Indo bem.
              </p>
              <p className="h-text" data-g="palavra" data-m="fb">
                Quando os dois veem o nível, dá tempo de segurar.
              </p>
            </div>
          </div>
        </section>

        <section className="h-couple" data-scene="casal">
          <div className="h-ours" id="casal">
            <h2 className="h-big" data-g="letra">
              Dois logins.
              <br />A mesma casa.
            </h2>
            <p className="h-text" data-g="palavra">
              Cada gasto é seu, do seu par ou da casa. Os dois olham os mesmos
              números.
            </p>
          </div>
          <div className="h-theirs">
            {info?.invitesEnabled !== false && (
              <div>
                <h3 data-g="palavra">O convite é um link</h3>
                <p className="h-text" data-g="palavra">
                  Crie a casa e mande o link. Quando a outra pessoa entra, está
                  tudo lá.
                </p>
              </div>
            )}
            <div>
              <h3 data-g="palavra">Sem senha de banco</h3>
              <p className="h-text" data-g="palavra">
                Vocês lançam só o que querem acompanhar.
              </p>
            </div>
          </div>
        </section>

        <section className="h-pricing" data-scene="planos">
          <div className="h-head" id="planos">
            <h2 className="h-big">Comece grátis.</h2>
            <p className="h-text">
              Organizar o mês não gasta crédito. Créditos são para a IA ler suas
              mensagens, comprovantes e faturas.
            </p>
          </div>
          <Plans config={config} retry={load} />
        </section>

        <section className="h-end" data-scene="fim">
          <h2 data-g="letra" data-m="fim">
            O mês cabe
            <br />
            nos dois.
          </h2>
          {start}
        </section>
      </main>
      <footer className="h-footer">
        <span>Coflu. Finanças do casal em um só lugar.</span>
        <Link to="/entrar">Entrar</Link>
        {open && <Link to="/cadastro">Criar conta</Link>}
        <a href="#planos">Planos</a>
        <small>Os gastos e valores mostrados aqui são de exemplo.</small>
      </footer>
    </div>
  );
}

/** Em que ponto da história a pessoa está, no meio da tela. */
/** O endereço pode chegar com "%" solto, que não dá para decodificar. */
const hashId = () => {
  const id = location.hash.slice(1);
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
};
function whereAmI(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-scene]")) {
    const b = el.getBoundingClientRect(),
      at = (innerHeight / 2 - b.top) / b.height;
    if (at >= 0 && at <= 1) return { id: el.dataset.scene!, at };
  }
  return null;
}

const contains = (all: FeatureKey[], some: FeatureKey[]) =>
  some.every((f) => all.includes(f));

function Plans({ config, retry }: { config: ConfigState; retry: () => void }) {
  const list = useRef<HTMLDivElement>(null),
    [seen, setSeen] = useState(false),
    ready = typeof config !== "string" && config.plans.length > 0;
  // os vasos enchem quando a pessoa chega
  useEffect(() => {
    if (!ready || !list.current) return;
    const watch = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setSeen(true);
        watch.disconnect();
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    watch.observe(list.current);
    return () => watch.disconnect();
  }, [ready]);

  if (config === "loading")
    return (
      <div className="h-plans" aria-busy="true">
        <p className="sr-only" role="status">
          Carregando planos
        </p>
        <div className="h-plan-wait" />
        <div className="h-plan-wait" />
        <div className="h-plan-wait" />
      </div>
    );
  if (config === "error")
    return (
      <div className="h-plans-note" role="alert">
        <p>Os planos não carregaram. Sua conta grátis não depende disso.</p>
        <button type="button" className="h-button is-outline" onClick={retry}>
          Tentar de novo
        </button>
      </div>
    );
  if (!config.plans.length)
    return (
      <div className="h-plans-note" role="status">
        <p>
          Nenhum plano aberto agora. O app continua valendo para quem já tem
          conta.
        </p>
        <Link className="h-button is-outline" to="/entrar">
          Entrar
        </Link>
      </div>
    );
  const { plans, signupBonusCredits: bonus, creditCosts: cost } = config,
    credits = (p: HomePlan) => p.monthlyCredits || (p.priceCents ? 0 : bonus),
    most = Math.max(
      1,
      ...plans.filter((p) => !p.unlimited).map((p) => credits(p)),
    );
  return (
    <>
      <div className={"h-plans" + (seen ? " is-seen" : "")} ref={list}>
        {plans.map((p, i) => {
          const before = plans[i - 1],
            // só diz "tudo do anterior" quando os dados confirmam
            grows =
              !!before &&
              p.features.length > before.features.length &&
              contains(p.features, before.features),
            list = grows
              ? p.features.filter((f) => !before.features.includes(f))
              : p.features,
            level = p.unlimited
              ? 1
              : credits(p)
                ? Math.max(0.05, (credits(p) / most) * 0.86)
                : 0;
          return (
            <article className="h-plan" key={p.id}>
              <div>
                <h3>{p.name}</h3>
                <p className="h-price">
                  {p.priceCents ? brl(p.priceCents) : "R$ 0"}
                  <small> por mês</small>
                </p>
                <p className="h-credits">
                  {p.unlimited
                    ? "IA sem limite de créditos"
                    : p.monthlyCredits
                      ? `${p.monthlyCredits} créditos por mês`
                      : credits(p)
                        ? `${bonus} créditos para começar`
                        : "Sem créditos de IA inclusos"}
                </p>
              </div>
              <div
                className={"h-vase" + (p.unlimited ? " is-over" : "")}
                aria-hidden="true"
              >
                <svg viewBox="0 0 74 170" preserveAspectRatio="none">
                  <g
                    style={{
                      transform: seen
                        ? `translateY(${(1 - level) * 100}%)`
                        : undefined,
                    }}
                  >
                    <path d="M-20 4q9-8 18 0t18 0t18 0t18 0t18 0t18 0V180H-20z" />
                  </g>
                </svg>
              </div>
              <ul>
                {grows && (
                  <li>
                    <b>Tudo do {before.name}, e mais:</b>
                  </li>
                )}
                {list.map((f) => (
                  <li key={f}>
                    <Check aria-hidden /> {FEATURES[f]}
                  </li>
                ))}
              </ul>
              <Link
                className={"h-button" + (p.highlight ? "" : " is-outline")}
                to={config.signupEnabled ? "/cadastro" : "/entrar"}
              >
                {!config.signupEnabled
                  ? "Entrar"
                  : p.priceCents
                    ? "Criar conta"
                    : "Começar grátis"}
              </Link>
            </article>
          );
        })}
      </div>
      <p className="h-cost">
        Uma mensagem gasta {cost.text}, um comprovante {cost.receipt} e uma
        fatura {cost.statement}. Para um plano pago, crie a conta e peça dentro
        do app.
      </p>
    </>
  );
}
