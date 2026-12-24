import test from "node:test";
import assert from "node:assert/strict";
import {
  entryView,
  isReturning,
  markVisit,
  startVisit,
  type EntryState,
} from "../apps/web/src/lib/entry";

const state = (changes: Partial<EntryState> = {}): EntryState => ({
  signedIn: false,
  checking: true,
  failed: false,
  returning: false,
  path: "/",
  search: "",
  installed: false,
  ...changes,
});
const store = (start: Record<string, string> = {}) => {
  const data = new Map(Object.entries(start));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

test("entrada: visitante vê a Home sem esperar o servidor", () => {
  assert.equal(entryView(state()), "home");
  assert.equal(entryView(state({ checking: false })), "home");
  assert.equal(entryView(state({ checking: false, failed: true })), "home");
});
test("entrada: quem já está logado nunca passa pela Home", () => {
  assert.equal(entryView(state({ returning: true })), "loading");
  assert.equal(
    entryView(state({ returning: true, checking: false, signedIn: true })),
    "app",
  );
  assert.equal(
    entryView(state({ returning: true, checking: false, failed: true })),
    "error",
  );
  assert.equal(entryView(state({ checking: false, returning: false })), "home");
});
test("entrada: entrar, cadastro, convite e app instalado abrem o login na hora", () => {
  for (const s of [
    { path: "/entrar" },
    { path: "/cadastro" },
    { search: "?convite=abc" },
    { search: "?origem=x&convite=abc" },
    { installed: true },
  ])
    for (const failed of [false, true])
      assert.equal(
        entryView(state({ ...s, failed, checking: !failed })),
        "login",
      );
  assert.equal(entryView(state({ search: "?sem-convite=1" })), "home");
});
test("entrada: endereço de dentro do app espera a resposta", () => {
  const path = "/transacoes";
  assert.equal(entryView(state({ path })), "loading");
  assert.equal(entryView(state({ path, checking: false })), "login");
  assert.equal(
    entryView(state({ path, checking: false, failed: true })),
    "error",
  );
});
test("entrada: a lembrança vale o tempo da sessão e some ao sair", () => {
  const s = store(),
    hour = 3600000;
  assert.equal(isReturning(s, 10 * hour), false);
  assert.equal(isReturning(store({ "ng-theme": "dark" })), true);
  markVisit(s, true, 10 * hour);
  assert.equal(isReturning(s, 17 * hour), true);
  assert.equal(isReturning(s, 18.1 * hour), false);
  assert.equal(isReturning(s, 9 * hour), false);
  markVisit(s, false, 10 * hour);
  assert.equal(isReturning(s, 10 * hour), false);
});
test("entrada: visitante novo que recarrega antes de o servidor responder vê a Home", () => {
  const s = store();
  assert.equal(startVisit(s), false);
  s.setItem("ng-theme", "dark"); // o app salva o tema logo depois
  assert.equal(startVisit(s), false);
  assert.equal(entryView(state({ returning: startVisit(s) })), "home");
});
test("entrada: quem já usava o app antes da lembrança existir segue sem ver a Home", () => {
  const s = store({ "ng-theme": "dark" });
  assert.equal(startVisit(s), true);
  assert.equal(startVisit(s), true);
  assert.equal(s.getItem("ng-last-visit"), null);
});
