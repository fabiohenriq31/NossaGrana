import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { ChevronDown, CloudOff, Delete, PencilLine } from "lucide-react";
import type { Overview } from "../../../../../packages/shared/src/types";
import { Dialog } from "@/components/ui/dialog";
import { money, today } from "@/lib/utils";
import { flowTo } from "@/lib/flow";
import { motionOff } from "@/lib/water";
import {
  clearDraft,
  commonCategories,
  expenseCategories,
  fetchOptions,
  isExtra,
  newId,
  readDraft,
  saveDraft,
  savePayment,
  sendExpense,
  statusOf,
  type Draft,
  type Method,
  type TopCategory,
} from "@/lib/quick-expense";
import type { SavedInfo } from "./SavedExpense";
import { ValueBand } from "./ValueBand";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0"];
const MAX_DIGITS = 9;
const PARCELS = [...Array.from({ length: 24 }, (_, i) => i + 1), 30, 36, 48];
// As sugestões de cada casa ficam na memória: reabrir a tela não pisca nem muda a ordem sob o dedo.
const known = new Map<string, TopCategory[]>();

type Trouble =
  | { kind: "none" }
  | { kind: "offline"; text: string }
  | { kind: "refused"; text: string }
  | { kind: "conflict"; text: string };

export type Blocked = "session" | "forbidden";

export function QuickExpense({
  data,
  refresh,
  onSaved,
  onBlocked,
}: {
  data: Overview;
  refresh: () => Promise<void>;
  onSaved: (saved: SavedInfo) => void;
  onBlocked: (why: Blocked, amount: number) => void;
}) {
  const me = data.user.id;
  const [draft, setDraft] = useState<Draft>(() => readDraft(data)),
    [sending, setSending] = useState(false),
    [trouble, setTrouble] = useState<Trouble>(() =>
      readDraft(data).sent
        ? {
            kind: "offline",
            text: "Não deu para confirmar o último envio. Está tudo guardado aqui.",
          }
        : { kind: "none" },
    ),
    [top, setTop] = useState<TopCategory[] | null>(() => known.get(me) ?? null),
    [picking, setPicking] = useState(false),
    [details, setDetails] = useState(
      () =>
        !!(draft.date || draft.owner || draft.accountId) ||
        draft.installments > 1,
    );
  const band = useRef<HTMLDivElement>(null),
    pay = useRef<HTMLDivElement>(null),
    fields = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null),
    busy = useRef(false),
    mounted = useRef(true),
    current = useRef(draft);
  current.current = draft;

  useEffect(() => {
    mounted.current = true;
    flowTo(band.current);
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const show = (list: TopCategory[]) => {
      if (alive) setTop((now) => now ?? list);
    };
    // Rede lenta não segura ninguém: depois de 1,2 s entram as sugestões comuns.
    const wait = window.setTimeout(() => show(commonCategories(data)), 1200);
    fetchOptions()
      .then((o) => {
        const list = o.topCategories.length
          ? o.topCategories
          : commonCategories(data);
        known.set(me, list);
        show(list);
      })
      .catch(() => show(commonCategories(data)));
    return () => {
      alive = false;
      window.clearTimeout(wait);
    };
  }, [me]);

  const change = useCallback(
    (part: Partial<Draft>) => {
      // Enquanto o envio vai, nada muda: a tela mostra o que está sendo enviado.
      if (busy.current) return;
      const next = { ...current.current, ...part };
      current.current = next;
      setDraft(next);
      saveDraft(me, next);
      setTrouble((t) => (t.kind === "refused" ? { kind: "none" } : t));
    },
    [me],
  );
  const press = useCallback(
    (key: string) => {
      const now = String(current.current.amount || "");
      const next =
        key === "back" ? now.slice(0, -1) : (now + key).replace(/^0+/, "");
      if (next.length > MAX_DIGITS) return;
      change({ amount: Number(next) || 0 });
    },
    [change],
  );

  const cards = data.cards.filter((c) => c.active);
  const payments = useMemo(() => {
    const repeated = (name: string) =>
      cards.filter((c) => c.name === name).length > 1;
    const list: {
      key: string;
      label: string;
      method: Method;
      cardId: string | null;
    }[] = cards.map((c) => ({
      key: c.id,
      label:
        cards.length === 1
          ? "Cartão"
          : repeated(c.name)
            ? `${c.name} ${c.last4}`
            : c.name,
      method: "CREDITO",
      cardId: c.id,
    }));
    return [
      ...list,
      { key: "PIX", label: "Pix", method: "PIX" as const, cardId: null },
      {
        key: "DEBITO",
        label: "Débito",
        method: "DEBITO" as const,
        cardId: null,
      },
      {
        key: "DINHEIRO",
        label: "Dinheiro",
        method: "DINHEIRO" as const,
        cardId: null,
      },
    ];
  }, [data.cards]);
  const accounts = data.accounts.filter(
    (a) =>
      a.active &&
      (draft.method !== "DINHEIRO" ||
        ["Carteira", "Dinheiro"].includes(a.type)),
  );
  const chosen = data.categories.find((c) => c.id === draft.categoryId),
    chosenTop = top?.find((c) => c.id === draft.categoryId),
    other = !!chosen && !!top && !chosenTop;
  const shortText = draft.description.trim().length === 1;
  const ready =
    draft.amount > 0 && !!chosen && !!draft.method && !shortText && !sending;
  const label = sending
    ? "Anotando…"
    : !draft.amount
      ? "Digite o valor"
      : !chosen
        ? "Escolha o que foi"
        : !draft.method
          ? "Escolha como pagou"
          : shortText
            ? "Complete a descrição"
            : trouble.kind === "offline"
              ? "Tentar de novo"
              : trouble.kind === "conflict"
                ? "Anotar como gasto novo"
                : "Anotar " + money(draft.amount);

  async function submit() {
    if (busy.current || !ready) return;
    busy.current = true;
    const fresh = trouble.kind === "conflict";
    // A data fica presa a esta tentativa: repetir depois da meia-noite não muda o gasto.
    const going: Draft = {
      ...current.current,
      clientId: fresh ? newId() : current.current.clientId,
      date: current.current.date ?? today(),
      sent: true,
    };
    const dated = current.current.date;
    current.current = going;
    setDraft(going);
    saveDraft(me, going);
    setSending(true);
    setTrouble({ kind: "none" });
    try {
      const result = await sendExpense(going, data.user.name);
      clearDraft(me, going.clientId);
      // Lembra o que ficou salvo, que pode não ser o que está no rascunho.
      savePayment(me, {
        method: result.paymentMethod,
        cardId: result.card?.id ?? null,
      });
      void refresh().catch(() => {});
      if (!mounted.current) {
        toast.success(
          `Anotado: ${result.description}, ${money(result.amount)}.` +
            (result.differs
              ? " Ele já estava salvo antes da sua mudança. Confira em Transações."
              : ""),
        );
        return;
      }
      const box = band.current?.getBoundingClientRect();
      onSaved({
        result,
        band: box
          ? { top: box.top, width: box.width, height: box.height }
          : null,
      });
    } catch (e) {
      const status = statusOf(e);
      // Só uma recusa clara do servidor garante que nada foi salvo.
      const unsure = !status || status >= 500;
      if (!unsure) {
        const back = { ...going, date: dated, sent: false };
        current.current = back;
        if (mounted.current) setDraft(back);
        saveDraft(me, back);
      }
      if (!mounted.current) {
        toast.error(
          "O gasto ainda não foi confirmado. Ele está guardado em Enviar.",
        );
        return;
      }
      if (status === 401) return onBlocked("session", going.amount);
      if (status === 403) return onBlocked("forbidden", going.amount);
      setTrouble(
        unsure
          ? {
              kind: "offline",
              text: status
                ? "O Coflu não respondeu direito. Está tudo guardado aqui."
                : navigator.onLine
                  ? "A resposta não chegou. Está tudo guardado aqui."
                  : "Sem internet. Está tudo guardado aqui.",
            }
          : {
              kind: status === 409 ? "conflict" : "refused",
              text: (e as Error).message,
            },
      );
    } finally {
      busy.current = false;
      if (mounted.current) setSending(false);
    }
  }
  const send = useRef(submit);
  send.current = submit;

  // Teclado do computador: números, apagar e Enter funcionam sem clicar em nada.
  useEffect(() => {
    if (picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = document.activeElement;
      if (el?.closest("input,select,textarea,[role=dialog],[role=menu]"))
        return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Enter" && (!el || el === document.body))
        void send.current();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking, press]);

  // Em tela baixa a lista corre de lado: a forma escolhida nunca fica escondida.
  useEffect(() => {
    const row = pay.current,
      chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    const a = row.getBoundingClientRect(),
      b = chip.getBoundingClientRect();
    if (b.left < a.left + 20) row.scrollLeft += b.left - a.left - 20;
    else if (b.right > a.right - 20) row.scrollLeft += b.right - a.right + 20;
  }, [draft.method, draft.cardId]);

  /** Em tela baixa, a barra de salvar fica por cima: sobe a página até o campo aparecer inteiro. */
  function reveal(el: Element | null) {
    if (!el || !bar.current) return;
    const hidden =
      el.getBoundingClientRect().bottom +
      10 -
      bar.current.getBoundingClientRect().top;
    // No computador a barra fica ao lado, não por baixo.
    if (hidden > 0 && getComputedStyle(bar.current).position === "sticky")
      window.scrollBy({
        top: hidden,
        behavior: motionOff() ? "auto" : "smooth",
      });
  }
  // O aviso de erro aumenta a barra: o campo em uso continua à vista.
  useEffect(() => {
    const el = document.activeElement;
    if (el && fields.current?.contains(el)) reveal(el);
  }, [trouble]);

  const credit = draft.method === "CREDITO";
  return (
    <form
      className="quick"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h1 className="sr-only">Anotar gasto</h1>
      <ValueBand
        amount={draft.amount}
        extra={isExtra(chosenTop?.essentiality)}
        bandRef={band}
      />
      <div className="quick-body">
        <div className="quick-choices">
          <h2 className="quick-label" id="what">
            O que foi?
          </h2>
          <div className="chips three" role="group" aria-labelledby="what">
            {top
              ? top.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="chip"
                    aria-pressed={draft.categoryId === c.id}
                    onClick={() => change({ categoryId: c.id })}
                  >
                    {c.name}
                  </button>
                ))
              : Array.from({ length: 5 }, (_, i) => (
                  <span key={i} className="chip ghost" aria-hidden="true" />
                ))}
            <button
              type="button"
              className="chip"
              aria-pressed={other}
              aria-haspopup="dialog"
              onClick={() => setPicking(true)}
            >
              {other ? chosen.name : "Outro"}
            </button>
          </div>
          {!top && (
            <p className="sr-only" role="status">
              Buscando as categorias mais usadas…
            </p>
          )}
          {draft.description.trim() && (
            <button
              type="button"
              className="quick-note"
              onClick={() => setPicking(true)}
              aria-label={"Mudar descrição: " + draft.description}
            >
              <PencilLine size={16} />
              <span>{draft.description}</span>
            </button>
          )}
          <div className="quick-label row">
            <h2 id="how">Como pagou?</h2>
            <button
              type="button"
              className="quick-more"
              aria-expanded={details}
              aria-controls="quick-details"
              onClick={() => {
                flushSync(() => setDetails(!details));
                reveal(fields.current);
              }}
            >
              Mais detalhes <ChevronDown size={18} />
            </button>
          </div>
          <div
            className="chips pay"
            role="group"
            aria-labelledby="how"
            ref={pay}
          >
            {payments.map((p) => (
              <button
                key={p.key}
                type="button"
                className="chip"
                aria-pressed={
                  draft.method === p.method && draft.cardId === p.cardId
                }
                onClick={() =>
                  change({
                    method: p.method,
                    cardId: p.cardId,
                    ...(p.method === "CREDITO"
                      ? { accountId: null }
                      : {
                          installments: 1,
                          accountId:
                            p.method === "DINHEIRO" ? null : draft.accountId,
                        }),
                  })
                }
              >
                {p.label}
              </button>
            ))}
          </div>
          {details && (
            <div
              className="quick-details"
              id="quick-details"
              ref={fields}
              onFocus={(e) => reveal(e.target)}
            >
              <label>
                Data
                <input
                  type="date"
                  value={draft.date ?? today()}
                  onChange={(e) =>
                    change({
                      date:
                        !e.target.value || e.target.value === today()
                          ? null
                          : e.target.value,
                    })
                  }
                />
              </label>
              <label>
                Quem gastou
                <select
                  value={draft.owner ?? data.user.name}
                  onChange={(e) =>
                    change({
                      owner:
                        e.target.value === data.user.name
                          ? null
                          : e.target.value,
                    })
                  }
                >
                  {data.people.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              {credit ? (
                <label>
                  Parcelas
                  <select
                    value={draft.installments}
                    onChange={(e) =>
                      change({ installments: Number(e.target.value) })
                    }
                  >
                    {PARCELS.map((n) => (
                      <option key={n} value={n}>
                        {n === 1
                          ? "À vista"
                          : draft.amount
                            ? `${n}x de ${money(Math.floor(draft.amount / n))}`
                            : `${n}x`}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Conta
                  <select
                    value={draft.accountId ?? ""}
                    onChange={(e) =>
                      change({ accountId: e.target.value || null })
                    }
                  >
                    <option value="">O Coflu escolhe</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
        </div>
        <div className="quick-register">
          <div className="keypad" role="group" aria-label="Teclado do valor">
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-disabled={sending}
                onClick={() => press(k)}
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              aria-label="Apagar último número"
              aria-disabled={sending}
              onClick={() => press("back")}
            >
              <Delete size={26} />
            </button>
          </div>
          <div className="quick-save" ref={bar}>
            {trouble.kind !== "none" && (
              <p className="quick-trouble" role="alert">
                {trouble.kind === "offline" && <CloudOff size={20} />}
                {trouble.text}
              </p>
            )}
            <button
              type="submit"
              className="send-button strong"
              disabled={!ready && !sending}
              aria-disabled={sending}
            >
              {label}
            </button>
          </div>
        </div>
      </div>
      <Dialog
        open={picking}
        onOpenChange={setPicking}
        title="O que foi?"
        description="Escolha a categoria. A descrição é opcional."
      >
        <div className="category-sheet">
          <label>
            Descrição
            <input
              value={draft.description}
              maxLength={160}
              placeholder="Ex.: cinema no domingo"
              autoComplete="off"
              onChange={(e) => change({ description: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (draft.categoryId) setPicking(false);
                }
              }}
            />
          </label>
          <div className="chips two" role="group" aria-label="Categorias">
            {expenseCategories(data).map((c) => (
              <button
                key={c.id}
                type="button"
                className="chip"
                aria-pressed={draft.categoryId === c.id}
                onClick={() => {
                  change({ categoryId: c.id });
                  setPicking(false);
                }}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      </Dialog>
    </form>
  );
}
