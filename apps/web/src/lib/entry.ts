/**
 * O que abrir enquanto o servidor não responde. Quem chega vê a Home na hora;
 * quem usou o app há pouco espera no carregamento, sem ver a Home piscar.
 */
export type EntryView = "app" | "loading" | "home" | "login" | "error";
export interface EntryState {
  signedIn: boolean;
  /** a primeira resposta do servidor ainda não chegou */
  checking: boolean;
  /** o servidor respondeu com erro que não é "sem sessão", ou não respondeu */
  failed: boolean;
  returning: boolean;
  path: string;
  search: string;
  installed: boolean;
}
export function entryView(s: EntryState): EntryView {
  if (s.signedIn) return "app";
  if (s.returning && s.checking) return "loading";
  if (s.returning && s.failed) return "error";
  const invited = new URLSearchParams(s.search).has("convite");
  if (s.path === "/") return invited || s.installed ? "login" : "home";
  if (invited || s.path === "/entrar" || s.path === "/cadastro") return "login";
  // endereço de dentro do app: só o servidor sabe se a pessoa pode entrar
  return s.checking ? "loading" : s.failed ? "error" : "login";
}

const KEY = "ng-last-visit";
/** Mesma validade da sessão no servidor. Guarda só a hora, nada da conta. */
const SESSION_MS = 8 * 60 * 60 * 1000;
type Store = Pick<Storage, "getItem" | "setItem">;
export function isReturning(store: Store, now = Date.now()): boolean {
  const seen = store.getItem(KEY);
  // antes desta regra existir, o tema salvo é o único sinal de uso
  if (seen === null) return store.getItem("ng-theme") !== null;
  const age = now - Number(seen);
  return Number(seen) > 0 && age >= 0 && age < SESSION_MS;
}
/** Lê o sinal uma vez, na abertura. Visitante novo fica anotado já aqui: o tema
 * salvo logo em seguida não pode fazer dele um usuário antigo ao recarregar. */
export function startVisit(store: Store): boolean {
  const returning = isReturning(store);
  if (!returning && store.getItem(KEY) === null) markVisit(store, false);
  return returning;
}
export const markVisit = (store: Store, signedIn: boolean, now = Date.now()) =>
  store.setItem(KEY, signedIn ? String(now) : "0");
