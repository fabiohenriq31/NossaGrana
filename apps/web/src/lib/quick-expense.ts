import type { Overview } from "../../../../packages/shared/src/types";
import type {
  DeleteQuickExpenseResponse,
  QuickExpenseCategoryOption,
  QuickExpenseOptionsResponse,
  QuickExpenseRequest,
  QuickExpenseResponse,
  QuickPaymentMethod,
} from "../../../../packages/shared/src/quick-expense";
import { api } from "./api";
import { today } from "./utils";

export type Method = QuickPaymentMethod;
export type TopCategory = QuickExpenseCategoryOption;
export type QuickResult = QuickExpenseResponse;

/** Um gasto sendo anotado. O `clientId` nasce com ele e vai igual em toda tentativa. */
export interface Draft {
  clientId: string;
  amount: number;
  categoryId: string | null;
  description: string;
  method: Method | null;
  cardId: string | null;
  accountId: string | null;
  /** null = hoje, decidido na hora de enviar. */
  date: string | null;
  /** null = pessoa logada. */
  owner: string | null;
  installments: number;
  /** Já saiu do aparelho uma vez, sem resposta confirmada. */
  sent: boolean;
}
export type Way = "gasto" | "fatura";
export interface Payment {
  method: Method;
  cardId: string | null;
}

// ---------- Guardado no aparelho, separado por pessoa ----------
const slot = (userId: string, what: string) => `ng-enviar:${userId}:${what}`;
function read<T>(userId: string, what: string): T | null {
  try {
    return JSON.parse(
      localStorage.getItem(slot(userId, what)) || "null",
    ) as T | null;
  } catch {
    return null;
  }
}
function write(userId: string, what: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(slot(userId, what));
    else localStorage.setItem(slot(userId, what), JSON.stringify(value));
  } catch {
    // Aparelho sem espaço ou com armazenamento bloqueado: a tela segue funcionando.
  }
}
export const readWay = (userId: string) => {
  const way = read<string>(userId, "jeito");
  return way === "gasto" || way === "fatura" ? way : null;
};
export const saveWay = (userId: string, way: Way) =>
  write(userId, "jeito", way);

const activeCard = (data: Overview, id: string | null) =>
  data.cards.some((c) => c.active && c.id === id);
export function readPayment(data: Overview): Payment | null {
  const last = read<Payment>(data.user.id, "pagamento");
  if (!last?.method) return null;
  if (last.method !== "CREDITO") return { method: last.method, cardId: null };
  return activeCard(data, last.cardId) ? last : null;
}
export const savePayment = (userId: string, payment: Payment) =>
  write(userId, "pagamento", payment);

/** `randomUUID` só existe em endereço seguro; em rede local sem https usa o sorteio comum. */
export function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const hex = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
export function newDraft(data: Overview): Draft {
  const payment = readPayment(data);
  return {
    clientId: newId(),
    amount: 0,
    categoryId: null,
    description: "",
    method: payment?.method ?? null,
    cardId: payment?.cardId ?? null,
    accountId: null,
    date: null,
    owner: null,
    installments: 1,
    sent: false,
  };
}
export function readDraft(data: Overview): Draft {
  const blank = newDraft(data);
  const saved = read<Partial<Draft>>(data.user.id, "rascunho");
  if (!saved?.clientId) return blank;
  const draft: Draft = { ...blank, ...saved };
  // Algo pode ter sido arquivado ou apagado desde então.
  if (!data.categories.some((c) => c.id === draft.categoryId))
    draft.categoryId = null;
  if (draft.method === "CREDITO" && !activeCard(data, draft.cardId)) {
    draft.method = null;
    draft.cardId = null;
    draft.installments = 1;
  }
  if (!data.accounts.some((a) => a.active && a.id === draft.accountId))
    draft.accountId = null;
  if (draft.owner && !data.people.includes(draft.owner)) draft.owner = null;
  return draft;
}
export const saveDraft = (userId: string, draft: Draft) =>
  write(
    userId,
    "rascunho",
    draft.amount || draft.categoryId || draft.description || draft.sent
      ? draft
      : null,
  );
/** Só apaga se ainda for o mesmo gasto: outro pode ter começado enquanto este ia. */
export function clearDraft(userId: string, clientId: string) {
  if (read<Draft>(userId, "rascunho")?.clientId === clientId)
    write(userId, "rascunho", null);
}

// ---------- Listas ----------
const incomeNames = new Set(["salario", "freelance", "rendimentos"]);
const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
export const expenseCategories = (data: Overview) =>
  data.categories
    .filter((c) => !incomeNames.has(plain(c.name)))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
/** Sem resposta da API, sugere as mais comuns: a pessoa não fica esperando para anotar. */
export function commonCategories(data: Overview): TopCategory[] {
  const list = expenseCategories(data);
  const usual = [
    "Mercado",
    "Alimentação",
    "Restaurantes",
    "Farmácia",
    "Combustível",
  ].flatMap((name) => list.filter((c) => c.name === name));
  return [...new Set([...usual, ...list])]
    .filter((c) => plain(c.name) !== "outros")
    .slice(0, 5)
    .map((c) => ({ id: c.id, name: c.name, essentiality: "UNCLASSIFIED" }));
}
/** Só o que a casa marcou como supérfluo vira espuma; o resto conta como essencial. */
export const isExtra = (essentiality?: string) =>
  essentiality === "NON_ESSENTIAL";

// ---------- API ----------
const patience = () =>
  typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(15000)
    : undefined;
export const fetchOptions = () =>
  api<QuickExpenseOptionsResponse>("/quick-expenses/options", {
    signal: patience(),
  });
export function sendExpense(d: Draft, me: string) {
  if (!d.categoryId || !d.method) throw new Error("Complete o gasto.");
  const body: QuickExpenseRequest = {
    clientId: d.clientId,
    amount: d.amount,
    categoryId: d.categoryId,
    description: d.description.trim() || undefined,
    paymentMethod: d.method,
    cardId: d.method === "CREDITO" ? (d.cardId ?? undefined) : undefined,
    accountId: d.method === "CREDITO" ? undefined : (d.accountId ?? undefined),
    date: d.date ?? today(),
    // Vai sempre: se o gasto já estava salvo com outra pessoa, o servidor avisa.
    owner: d.owner ?? me,
    installments: d.method === "CREDITO" ? d.installments : undefined,
  };
  return api<QuickResult>("/quick-expenses", {
    method: "POST",
    signal: patience(),
    body: JSON.stringify(body),
  });
}
export const undoExpense = (clientId: string) =>
  api<DeleteQuickExpenseResponse>(
    "/quick-expenses/" + encodeURIComponent(clientId),
    { method: "DELETE", signal: patience() },
  );
/** Sem status é porque a resposta não chegou: pode ter salvado ou não. */
export const statusOf = (e: unknown) => (e as { status?: number }).status;
