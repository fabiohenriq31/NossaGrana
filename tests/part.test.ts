import test from "node:test";
import assert from "node:assert/strict";
import { canReload, hasTyped, partFile } from "../apps/web/src/lib/part";

test("arquivo separado: depois de falhar, busca de novo e guarda só o que deu certo", async () => {
  let calls = 0;
  const file = partFile(async () => {
    if (++calls === 1) throw new Error("Failed to fetch");
    return "tela";
  });
  await assert.rejects(file.load());
  assert.equal(file.ready(), null);
  assert.equal(await file.load(), "tela");
  assert.equal(await file.load(), "tela");
  assert.equal(file.ready(), "tela");
  assert.equal(calls, 2);
});
test("arquivo separado: dois pedidos ao mesmo tempo viram uma busca só", async () => {
  let calls = 0;
  const file = partFile(async () => ++calls);
  await Promise.all([file.load(), file.load()]);
  assert.equal(calls, 1);
});
test("arquivo separado: sem o CSS a tela não abre pela metade", async () => {
  let calls = 0;
  const file = partFile(async () => {
    if (++calls === 1)
      throw new Error("Unable to preload CSS for /assets/a.css");
    return "tela sem estilo";
  });
  await assert.rejects(file.load());
  await assert.rejects(file.load());
  assert.equal(calls, 1);
});
test("recarga: só com internet, sem nada digitado e uma vez por minuto", () => {
  const now = 10_000_000,
    base = { asked: false, online: true, typed: false, last: 0, now };
  assert.equal(canReload(base), true);
  assert.equal(canReload({ ...base, typed: true }), false);
  assert.equal(canReload({ ...base, online: false }), false);
  assert.equal(canReload({ ...base, last: now - 59_000 }), false);
  assert.equal(canReload({ ...base, last: now - 60_000 }), true);
  // tocar em "Tentar novamente" não espera o minuto, mas respeita o digitado
  assert.equal(canReload({ ...base, asked: true, last: now - 1000 }), true);
  assert.equal(canReload({ ...base, asked: true, typed: true }), false);
});
test("recarga: reconhece campo preenchido que ainda está na tela", () => {
  const field = (changes: object = {}) => ({
    type: "text",
    value: "Ana",
    isConnected: true,
    closest: () => null as unknown,
    ...changes,
  });
  assert.equal(hasTyped([]), false);
  assert.equal(hasTyped([field()]), true);
  assert.equal(hasTyped([field({ value: "" })]), false);
  assert.equal(hasTyped([field({ isConnected: false })]), false);
  assert.equal(hasTyped([field({ type: "checkbox", value: "" })]), true);
  const search = field({ closest: () => ({}) });
  assert.equal(hasTyped([search]), true);
  assert.equal(hasTyped([search], true), false);
  assert.equal(hasTyped([search, field()], true), true);
});
