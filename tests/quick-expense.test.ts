import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { buildApp } from "../apps/api/src/app";
import { prisma } from "../apps/api/src/db";
import { banks, categories as defaultCategories } from "../apps/api/src/reference-data";
import {
  AUTO_ACCOUNT_ID_PREFIX,
  isUninformedBalanceAccount,
} from "../packages/shared/src/quick-expense";

function todayIso() {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Sao_Paulo",
  });
}

function daysAgoIso(days: number) {
  const base = new Date(todayIso() + "T12:00:00Z");
  base.setUTCDate(base.getUTCDate() - days);
  return base.toISOString().slice(0, 10);
}

test("PostgreSQL: API do gasto rápido (entrega 1A)", async (t) => {
  process.env.NODE_ENV = "test";
  process.env.APP_MODE = "REAL";
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = "test-jwt-secret-quick-expense-0123456789abcdef";
  }

  const app = await buildApp();
  const createdHouseholds: string[] = [];
  let sessionSeq = 1;

  async function createHouseholdSession(label: string, withDefaultCategories = true) {
    const id = "qe-" + label + "-" + randomUUID();
    const email = id + "@example.test";
    const password = randomUUID();
    const remoteAddress = "127.0.1." + sessionSeq++;
    createdHouseholds.push(id);

    await prisma.household.create({ data: { id, name: "Casa " + label } });
    const user = await prisma.user.create({
      data: {
        householdId: id,
        name: "Ana " + label,
        email,
        passwordHash: await bcrypt.hash(password, 4),
      },
    });
    if (withDefaultCategories) {
      await prisma.category.createMany({
        data: defaultCategories.map((c) => ({
          ...c,
          householdId: id,
          essentiality: c.name === "Restaurantes" ? "NON_ESSENTIAL" : "ESSENTIAL",
        })),
      });
    }

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      remoteAddress,
      payload: { email, password },
    });
    assert.equal(loginRes.statusCode, 200);
    const cookie = String(loginRes.headers["set-cookie"]).split(";")[0];

    const call = async (method: string, url: string, payload?: unknown) => {
      const r = await app.inject({
        method: method as "GET",
        url,
        headers: {
          cookie,
          ...(payload !== undefined
            ? { "content-type": "application/json" }
            : {}),
        },
        payload: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return { code: r.statusCode, body: r.json() };
    };

    const cats = await prisma.category.findMany({
      where: { householdId: id },
    });
    const catByName = (name: string) => {
      const found = cats.find((c) => c.name === name);
      assert.ok(found, "Categoria não encontrada: " + name);
      return found;
    };

    return { householdId: id, user, cookie, call, catByName };
  }

  try {
    await prisma.bank.createMany({ data: banks, skipDuplicates: true });

    await t.test("exige autenticação nas rotas de gasto rápido", async () => {
      const r1 = await app.inject({
        method: "GET",
        url: "/api/quick-expenses/options",
      });
      assert.equal(r1.statusCode, 401);

      const r2 = await app.inject({
        method: "POST",
        url: "/api/quick-expenses",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({}),
      });
      assert.equal(r2.statusCode, 401);

      const r3 = await app.inject({
        method: "DELETE",
        url: "/api/quick-expenses/" + randomUUID(),
      });
      assert.equal(r3.statusCode, 401);
    });

    await t.test(
      "options retorna fallback na ordem correta, exclui Outros e prioriza uso nos últimos 90 dias",
      async () => {
        const s = await createHouseholdSession("options");
        const initial = await s.call("GET", "/api/quick-expenses/options");
        assert.equal(initial.code, 200, JSON.stringify(initial.body));
        assert.deepEqual(
          initial.body.topCategories.map((c: any) => c.name),
          ["Mercado", "Alimentação", "Restaurantes", "Farmácia", "Combustível"],
        );
        assert.equal(initial.body.topCategories[2].essentiality, "NON_ESSENTIAL");
        assert.deepEqual(initial.body.month, {
          spent: 0,
          budget: null,
          spentInLimits: 0,
          outsideLimits: 0,
        });

        // Cria gastos em "Outros" (deve ser ignorado), "Lazer" (2x), "Saúde" (1x)
        // e um gasto antigo (> 90 dias) em "Moradia" (não deve entrar).
        const outros = s.catByName("Outros");
        const lazer = s.catByName("Lazer");
        const saude = s.catByName("Saúde");
        const moradia = s.catByName("Moradia");
        const today = todayIso();

        const acc = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Nubank",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });

        await prisma.transaction.createMany({
          data: [
            {
              householdId: s.householdId,
              description: "Outros 1",
              amount: 1000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: outros.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Outros 2",
              amount: 1000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: outros.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Cinema 1",
              amount: 4500,
              date: new Date(daysAgoIso(5) + "T12:00:00Z"),
              competence: daysAgoIso(5).slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: lazer.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Cinema 2",
              amount: 4500,
              date: new Date(daysAgoIso(2) + "T12:00:00Z"),
              competence: daysAgoIso(2).slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: lazer.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Consulta",
              amount: 12000,
              date: new Date(daysAgoIso(10) + "T12:00:00Z"),
              competence: daysAgoIso(10).slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: saude.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Aluguel antigo",
              amount: 150000,
              date: new Date(daysAgoIso(120) + "T12:00:00Z"),
              competence: daysAgoIso(120).slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: moradia.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Aluguel pendente",
              amount: 150000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "PENDENTE",
              owner: s.user.name,
              accountId: acc.id,
              categoryId: moradia.id,
              tags: [],
            },
          ],
        });

        const updated = await s.call("GET", "/api/quick-expenses/options");
        assert.equal(updated.code, 200);
        assert.deepEqual(
          updated.body.topCategories.map((c: any) => c.name),
          ["Lazer", "Saúde", "Mercado", "Alimentação", "Restaurantes"],
        );
        assert.ok(
          !updated.body.topCategories.some((c: any) => c.name === "Outros"),
        );
      },
    );

    await t.test(
      "casa sem conta: PIX e dinheiro criam e reutilizam uma única Conta da casa",
      async () => {
        // Caso 1: PIX primeiro, depois DINHEIRO
        const s1 = await createHouseholdSession("sem-conta-pix");
        const mercado1 = s1.catByName("Mercado");
        const today = todayIso();

        const pixId = randomUUID();
        const rPix = await s1.call("POST", "/api/quick-expenses", {
          clientId: pixId,
          amount: 8750,
          categoryId: mercado1.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(rPix.code, 200, JSON.stringify(rPix.body));
        assert.equal(rPix.body.clientId, pixId);
        assert.equal(rPix.body.amount, 8750);
        assert.equal(rPix.body.description, "Mercado");
        assert.equal(rPix.body.repeated, false);
        assert.equal(rPix.body.account?.name, "Conta da casa");
        assert.equal(rPix.body.category.budget, null);
        assert.equal(rPix.body.category.remaining, null);
        assert.equal(rPix.body.month.spent, 8750);
        assert.equal(rPix.body.month.budget, null);
        assert.equal(rPix.body.month.previousSpent, 0);

        const accounts1 = await prisma.account.findMany({
          where: { householdId: s1.householdId },
        });
        assert.equal(accounts1.length, 1);
        assert.equal(accounts1[0].name, "Conta da casa");
        assert.equal(accounts1[0].type, "Carteira");
        assert.equal(accounts1[0].bankId, "outro");
        assert.equal(accounts1[0].initialBalance, 0);

        const savedTx = await prisma.transaction.findUniqueOrThrow({
          where: { id: pixId },
        });
        assert.equal(savedTx.source, "MANUAL");
        assert.equal(savedTx.owner, s1.user.name);

        // Envio seguinte em dinheiro deve reutilizar a mesma "Conta da casa"
        const cashId = randomUUID();
        const rCash = await s1.call("POST", "/api/quick-expenses", {
          clientId: cashId,
          amount: 1250,
          categoryId: mercado1.id,
          description: "Padaria",
          paymentMethod: "DINHEIRO",
          cardId: null,
          owner: "",
          date: today,
        });
        assert.equal(rCash.code, 200, JSON.stringify(rCash.body));
        assert.equal(rCash.body.account?.id, accounts1[0].id);
        assert.equal(rCash.body.description, "Padaria");
        assert.equal(rCash.body.month.previousSpent, 8750);
        assert.equal(rCash.body.month.spent, 10000);
        assert.equal(
          await prisma.account.count({ where: { householdId: s1.householdId } }),
          1,
        );

        // Caso 2: DINHEIRO primeiro em casa zerada, depois PIX
        const s2 = await createHouseholdSession("sem-conta-dinheiro");
        const farmacia2 = s2.catByName("Farmácia");
        const rCashFirst = await s2.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 3200,
          categoryId: farmacia2.id,
          paymentMethod: "DINHEIRO",
          date: today,
        });
        assert.equal(rCashFirst.code, 200, JSON.stringify(rCashFirst.body));
        assert.equal(rCashFirst.body.account?.name, "Conta da casa");

        const rPixSecond = await s2.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1800,
          categoryId: farmacia2.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(rPixSecond.code, 200, JSON.stringify(rPixSecond.body));
        assert.equal(rPixSecond.body.account?.id, rCashFirst.body.account?.id);
        assert.equal(
          await prisma.account.count({ where: { householdId: s2.householdId } }),
          1,
        );
      },
    );

    await t.test(
      "conta automática escolhe a mais usada recentemente em PIX/débito e cria carteira em dinheiro se só houver conta corrente",
      async () => {
        const s = await createHouseholdSession("conta-mais-usada");
        const mercado = s.catByName("Mercado");
        const today = todayIso();

        const accA = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Nubank Principal",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });
        const accB = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "itau",
            name: "Itaú Diário",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });

        await prisma.transaction.createMany({
          data: [
            {
              householdId: s.householdId,
              description: "Uso Itaú 1",
              amount: 1000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: accB.id,
              categoryId: mercado.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Uso Itaú 2",
              amount: 2000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "DEBITO",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: accB.id,
              categoryId: mercado.id,
              tags: [],
            },
            {
              householdId: s.householdId,
              description: "Uso Nubank 1",
              amount: 1000,
              date: new Date(today + "T12:00:00Z"),
              competence: today.slice(0, 7),
              type: "DESPESA",
              paymentMethod: "PIX",
              status: "CONFIRMADA",
              owner: s.user.name,
              accountId: accA.id,
              categoryId: mercado.id,
              tags: [],
            },
          ],
        });

        const rDebito = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 2500,
          categoryId: mercado.id,
          paymentMethod: "DEBITO",
          date: today,
        });
        assert.equal(rDebito.code, 200, JSON.stringify(rDebito.body));
        assert.equal(rDebito.body.account?.id, accB.id);

        // Em dinheiro, nenhuma conta Corrente serve -> cria "Conta da casa" (Carteira)
        const rDinheiro = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1500,
          categoryId: mercado.id,
          paymentMethod: "DINHEIRO",
          date: today,
        });
        assert.equal(rDinheiro.code, 200, JSON.stringify(rDinheiro.body));
        assert.equal(rDinheiro.body.account?.name, "Conta da casa");
        assert.notEqual(rDinheiro.body.account?.id, accA.id);
        assert.notEqual(rDinheiro.body.account?.id, accB.id);
      },
    );

    await t.test(
      "envios simultâneos em casa sem conta criam apenas uma Conta da casa",
      async () => {
        const s = await createHouseholdSession("concorrencia-conta");
        const mercado = s.catByName("Mercado");
        const today = todayIso();

        const payloads = [
          {
            clientId: randomUUID(),
            amount: 1100,
            categoryId: mercado.id,
            paymentMethod: "PIX",
            date: today,
          },
          {
            clientId: randomUUID(),
            amount: 2200,
            categoryId: mercado.id,
            paymentMethod: "DINHEIRO",
            date: today,
          },
          {
            clientId: randomUUID(),
            amount: 3300,
            categoryId: mercado.id,
            paymentMethod: "DEBITO",
            date: today,
          },
        ];

        const results = await Promise.all(
          payloads.map((p) => s.call("POST", "/api/quick-expenses", p)),
        );
        for (const r of results) {
          assert.equal(r.code, 200, JSON.stringify(r.body));
          assert.equal(r.body.account?.name, "Conta da casa");
          assert.equal(r.body.repeated, false);
        }

        const accounts = await prisma.account.findMany({
          where: { householdId: s.householdId },
        });
        assert.equal(accounts.length, 1);
        assert.equal(accounts[0].name, "Conta da casa");

        const txCount = await prisma.transaction.count({
          where: { householdId: s.householdId, status: "CONFIRMADA" },
        });
        assert.equal(txCount, 3);
      },
    );

    await t.test(
      "reenvio sequencial e simultâneo do mesmo clientId não duplica gasto",
      async () => {
        const s = await createHouseholdSession("idempotencia");
        const mercado = s.catByName("Mercado");
        const today = todayIso();

        // Sequencial
        const clientId1 = randomUUID();
        const first = await s.call("POST", "/api/quick-expenses", {
          clientId: clientId1,
          amount: 5000,
          categoryId: mercado.id,
          description: "Feira",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(first.code, 200, JSON.stringify(first.body));
        assert.equal(first.body.repeated, false);
        assert.equal(first.body.month.spent, 5000);
        assert.equal(first.body.month.previousSpent, 0);

        const retry = await s.call("POST", "/api/quick-expenses", {
          clientId: clientId1,
          amount: 5000,
          categoryId: mercado.id,
          description: "Feira",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(retry.code, 200, JSON.stringify(retry.body));
        assert.equal(retry.body.repeated, true);
        assert.equal(retry.body.clientId, clientId1);
        assert.equal(retry.body.amount, 5000);
        assert.equal(retry.body.description, "Feira");
        assert.equal(retry.body.month.spent, 5000);
        assert.equal(retry.body.month.previousSpent, 0);

        assert.equal(
          await prisma.transaction.count({ where: { householdId: s.householdId } }),
          1,
        );

        // Simultâneo com mesmo clientId
        const clientId2 = randomUUID();
        const payload2 = {
          clientId: clientId2,
          amount: 3500,
          categoryId: mercado.id,
          description: "Açougue",
          paymentMethod: "PIX",
          date: today,
        };
        const concurrent = await Promise.all([
          s.call("POST", "/api/quick-expenses", payload2),
          s.call("POST", "/api/quick-expenses", payload2),
          s.call("POST", "/api/quick-expenses", payload2),
        ]);
        for (const r of concurrent) {
          assert.equal(r.code, 200, JSON.stringify(r.body));
          assert.equal(r.body.clientId, clientId2);
          assert.equal(r.body.amount, 3500);
        }
        assert.equal(
          concurrent.filter((r) => r.body.repeated === false).length,
          1,
        );
        assert.equal(
          concurrent.filter((r) => r.body.repeated === true).length,
          2,
        );
        assert.equal(
          await prisma.transaction.count({ where: { householdId: s.householdId } }),
          2,
        );
      },
    );

    await t.test(
      "desfazer, repetir o desfazer e reenvio após desfazer (409)",
      async () => {
        const s = await createHouseholdSession("desfazer");
        const mercado = s.catByName("Mercado");
        await prisma.category.update({
          where: { id: mercado.id },
          data: { monthlyBudget: 50000 },
        });
        const today = todayIso();

        const clientId = randomUUID();
        const created = await s.call("POST", "/api/quick-expenses", {
          clientId,
          amount: 12000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(created.code, 200);
        assert.equal(created.body.category.budget, 50000);
        assert.equal(created.body.category.spent, 12000);
        assert.equal(created.body.category.remaining, 38000);
        assert.equal(created.body.month.spent, 12000);
        assert.equal(created.body.month.budget, 50000);

        const undo1 = await s.call("DELETE", "/api/quick-expenses/" + clientId);
        assert.equal(undo1.code, 200, JSON.stringify(undo1.body));
        assert.deepEqual(undo1.body, {
          ok: true,
          month: {
            spent: 0,
            budget: 50000,
            spentInLimits: 0,
            outsideLimits: 0,
          },
        });

        const txRow = await prisma.transaction.findUniqueOrThrow({
          where: { id: clientId },
        });
        assert.equal(txRow.status, "CANCELADA");

        // Repetir o DELETE responde igual, sem erro
        const undo2 = await s.call("DELETE", "/api/quick-expenses/" + clientId);
        assert.equal(undo2.code, 200, JSON.stringify(undo2.body));
        assert.deepEqual(undo2.body, undo1.body);

        // Reenvio após desfazer não recria e responde 409
        const resend = await s.call("POST", "/api/quick-expenses", {
          clientId,
          amount: 12000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(resend.code, 409, JSON.stringify(resend.body));
        assert.match(resend.body.message, /desfeito/i);

        const txAfter = await prisma.transaction.findUniqueOrThrow({
          where: { id: clientId },
        });
        assert.equal(txAfter.status, "CANCELADA");
      },
    );

    await t.test(
      "parcelas no crédito, limite do cartão, cartão arquivado e fatura paga",
      async () => {
        const s = await createHouseholdSession("credito");
        const compras = s.catByName("Compras");
        const mercado = s.catByName("Mercado");
        await prisma.category.update({
          where: { id: compras.id },
          data: { monthlyBudget: 3000 },
        });
        const today = "2026-12-10";

        const card = await prisma.creditCard.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Nubank Casa",
            owner: s.user.name,
            brand: "Mastercard",
            last4: "4821",
            limit: 15000,
            closingDay: 15,
            dueDay: 22,
            color: "#8000cc",
          },
        });
        const archivedCard = await prisma.creditCard.create({
          data: {
            householdId: s.householdId,
            bankId: "itau",
            name: "Itaú Antigo",
            owner: s.user.name,
            brand: "Visa",
            last4: "1234",
            limit: 50000,
            closingDay: 10,
            dueDay: 17,
            color: "#ff6600",
            active: false,
          },
        });

        // Parcelamento fora do crédito deve falhar em português
        const badInst = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 10000,
          categoryId: compras.id,
          paymentMethod: "PIX",
          date: today,
          installments: 3,
        });
        assert.equal(badInst.code, 400);
        assert.match(badInst.body.message, /Parcelamento/i);

        // Crédito sem cartão falha em português
        const noCard = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 5000,
          categoryId: compras.id,
          paymentMethod: "CREDITO",
          date: today,
        });
        assert.equal(noCard.code, 400);
        assert.match(noCard.body.message, /cartão/i);

        // Cartão arquivado falha em português
        const onArchived = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 5000,
          categoryId: compras.id,
          paymentMethod: "CREDITO",
          cardId: archivedCard.id,
          date: today,
        });
        assert.equal(onArchived.code, 400);
        assert.match(onArchived.body.message, /arquivado/i);

        // Compra parcelada em 3x de R$ 100,00 (3334 + 3333 + 3333)
        const instClientId = randomUUID();
        const parcelada = await s.call("POST", "/api/quick-expenses", {
          clientId: instClientId,
          amount: 10000,
          categoryId: compras.id,
          description: "Cafeteira",
          paymentMethod: "CREDITO",
          cardId: card.id,
          date: today,
          installments: 3,
        });
        assert.equal(parcelada.code, 200, JSON.stringify(parcelada.body));
        assert.equal(parcelada.body.clientId, instClientId);
        assert.equal(parcelada.body.amount, 10000);
        assert.equal(parcelada.body.description, "Cafeteira");
        assert.equal(parcelada.body.account, null);
        assert.equal(parcelada.body.repeated, false);
        // No mês da compra entra apenas a 1ª parcela (3334), estourando o limite de 3000 (-334)
        assert.equal(parcelada.body.category.spent, 3334);
        assert.equal(parcelada.body.category.budget, 3000);
        assert.equal(parcelada.body.category.remaining, -334);
        assert.equal(parcelada.body.month.spent, 3334);
        assert.equal(parcelada.body.month.previousSpent, 0);

        const parts = await prisma.transaction.findMany({
          where: { householdId: s.householdId, cardId: card.id },
          orderBy: { installmentNumber: "asc" },
        });
        assert.equal(parts.length, 3);
        assert.equal(parts[0].id, instClientId);
        assert.deepEqual(
          parts.map((p) => p.amount),
          [3334, 3333, 3333],
        );

        // Reenvio da parcelada retorna o total e repeated: true
        const retryInst = await s.call("POST", "/api/quick-expenses", {
          clientId: instClientId,
          amount: 10000,
          categoryId: compras.id,
          description: "Cafeteira",
          paymentMethod: "CREDITO",
          cardId: card.id,
          date: today,
          installments: 3,
        });
        assert.equal(retryInst.code, 200, JSON.stringify(retryInst.body));
        assert.equal(retryInst.body.repeated, true);
        assert.equal(retryInst.body.amount, 10000);
        assert.equal(retryInst.body.description, "Cafeteira");

        // Compra acima do limite restante (limite 15000 - usado 10000 = 5000)
        const overLimit = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 6000,
          categoryId: mercado.id,
          paymentMethod: "CREDITO",
          cardId: card.id,
          date: today,
        });
        assert.equal(overLimit.code, 400, JSON.stringify(overLimit.body));
        assert.match(overLimit.body.message, /limite/i);

        // Categoria sem limite em casa que tem limite em outra categoria
        const noCatBudget = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 2000,
          categoryId: mercado.id,
          paymentMethod: "CREDITO",
          cardId: card.id,
          date: today,
        });
        assert.equal(noCatBudget.code, 200, JSON.stringify(noCatBudget.body));
        assert.equal(noCatBudget.body.category.budget, null);
        assert.equal(noCatBudget.body.category.remaining, null);
        assert.equal(noCatBudget.body.category.spent, 2000);
        assert.equal(noCatBudget.body.month.spent, 5334);
        assert.equal(noCatBudget.body.month.previousSpent, 3334);
        assert.equal(noCatBudget.body.month.budget, 3000);

        // Desfazer compra parcelada cancela TODAS as 3 parcelas
        const undoInst = await s.call(
          "DELETE",
          "/api/quick-expenses/" + instClientId,
        );
        assert.equal(undoInst.code, 200, JSON.stringify(undoInst.body));
        assert.deepEqual(undoInst.body, {
          ok: true,
          month: {
            spent: 2000,
            budget: 3000,
            spentInLimits: 0,
            outsideLimits: 2000,
          },
        });
        const remainingActive = await prisma.transaction.count({
          where: {
            installmentPurchaseId: parts[0].installmentPurchaseId,
            status: { not: "CANCELADA" },
          },
        });
        assert.equal(remainingActive, 0);

        // Proteção de fatura paga ao tentar desfazer
        const payAccount = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Conta Pagamento",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 100000,
          },
        });
        const cardTx = await prisma.transaction.findUniqueOrThrow({
          where: { id: noCatBudget.body.clientId },
        });
        const payRes = await s.call(
          "POST",
          "/api/invoices/" + cardTx.invoiceId + "/pay",
          {
            accountId: payAccount.id,
            amount: 2000,
            date: "2026-12-20",
          },
        );
        assert.equal(payRes.code, 200, JSON.stringify(payRes.body));

        const blockedUndo = await s.call(
          "DELETE",
          "/api/quick-expenses/" + noCatBudget.body.clientId,
        );
        assert.equal(blockedUndo.code, 400, JSON.stringify(blockedUndo.body));
        assert.match(blockedUndo.body.message, /fatura/i);
      },
    );

    await t.test(
      "isolamento entre casas: categoria, cartão, conta e clientId",
      async () => {
        const casaA = await createHouseholdSession("casa-a");
        const casaB = await createHouseholdSession("casa-b");
        const today = todayIso();

        const catA = casaA.catByName("Mercado");
        const catB = casaB.catByName("Mercado");
        const accB = await prisma.account.create({
          data: {
            householdId: casaB.householdId,
            bankId: "nubank",
            name: "Conta B",
            owner: casaB.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });
        const cardB = await prisma.creditCard.create({
          data: {
            householdId: casaB.householdId,
            bankId: "nubank",
            name: "Cartão B",
            owner: casaB.user.name,
            brand: "Mastercard",
            last4: "0001",
            limit: 100000,
            closingDay: 15,
            dueDay: 22,
            color: "#8000cc",
          },
        });

        // Casa A tentando usar categoria de Casa B -> 404
        const foreignCat = await casaA.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1000,
          categoryId: catB.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(foreignCat.code, 404);

        // Casa A tentando usar conta de Casa B -> 404
        const foreignAcc = await casaA.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1000,
          categoryId: catA.id,
          accountId: accB.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(foreignAcc.code, 404);

        // Casa A tentando usar cartão de Casa B -> 404
        const foreignCard = await casaA.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1000,
          categoryId: catA.id,
          cardId: cardB.id,
          paymentMethod: "CREDITO",
          date: today,
        });
        assert.equal(foreignCard.code, 404);

        // Casa B cria gasto com clientId; Casa A tenta reusar o mesmo clientId -> 409 sem vazar dados
        const sharedClientId = randomUUID();
        const createdB = await casaB.call("POST", "/api/quick-expenses", {
          clientId: sharedClientId,
          amount: 7777,
          categoryId: catB.id,
          description: "Segredo Casa B",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(createdB.code, 200);

        const collisionA = await casaA.call("POST", "/api/quick-expenses", {
          clientId: sharedClientId,
          amount: 1000,
          categoryId: catA.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(collisionA.code, 409, JSON.stringify(collisionA.body));
        assert.ok(!JSON.stringify(collisionA.body).includes("Segredo Casa B"));
        assert.ok(!JSON.stringify(collisionA.body).includes("7777"));
        assert.equal(collisionA.body.clientId, undefined);

        // Casa A tentando desfazer gasto de Casa B -> 404 e gasto de B segue intacto
        const foreignDelete = await casaA.call(
          "DELETE",
          "/api/quick-expenses/" + sharedClientId,
        );
        assert.equal(foreignDelete.code, 404);
        const txB = await prisma.transaction.findUniqueOrThrow({
          where: { id: sharedClientId },
        });
        assert.equal(txB.status, "CONFIRMADA");
      },
    );

    await t.test(
      "B1: spentInLimits, outsideLimits e previousSpentInLimits batem com o Orçamento",
      async () => {
        const s = await createHouseholdSession("b1-limites");
        const restaurantes = s.catByName("Restaurantes");
        const mercado = s.catByName("Mercado");
        const farmacia = s.catByName("Farmácia");
        const today = "2026-12-12";

        // Cenário exato do Reviewer (B1): Mercado com limite R$ 500; Restaurantes e Farmácia sem limite.
        await prisma.category.update({
          where: { id: mercado.id },
          data: { monthlyBudget: 50000 },
        });

        // 1) R$ 400 em Restaurantes (sem limite)
        const rRest = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 40000,
          categoryId: restaurantes.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(rRest.code, 200, JSON.stringify(rRest.body));
        assert.equal(rRest.body.category.budget, null);
        assert.equal(rRest.body.category.remaining, null);
        assert.deepEqual(rRest.body.month, {
          spent: 40000,
          budget: 50000,
          spentInLimits: 0,
          outsideLimits: 40000,
          previousSpent: 0,
          previousSpentInLimits: 0,
        });

        // 2) R$ 200 em Mercado (com limite de R$ 500)
        const mercadoId = randomUUID();
        const rMerc = await s.call("POST", "/api/quick-expenses", {
          clientId: mercadoId,
          amount: 20000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(rMerc.code, 200, JSON.stringify(rMerc.body));
        assert.equal(rMerc.body.category.spent, 20000);
        assert.equal(rMerc.body.category.budget, 50000);
        assert.equal(rMerc.body.category.remaining, 30000);
        assert.deepEqual(rMerc.body.month, {
          spent: 60000,
          budget: 50000,
          spentInLimits: 20000,
          outsideLimits: 40000,
          previousSpent: 40000,
          previousSpentInLimits: 0,
        });

        // GET options e GET budget concordam exatamente nos números
        const opts = await s.call(
          "GET",
          "/api/quick-expenses/options?month=2026-12",
        );
        assert.equal(opts.code, 200);
        assert.deepEqual(opts.body.month, {
          spent: 60000,
          budget: 50000,
          spentInLimits: 20000,
          outsideLimits: 40000,
        });
        const budget = await s.call("GET", "/api/budget?month=2026-12");
        assert.equal(budget.code, 200);
        assert.equal(budget.body.totals.spentInBudgeted, opts.body.month.spentInLimits);
        assert.equal(budget.body.totals.unbudgetedSpent, opts.body.month.outsideLimits);
        assert.equal(budget.body.totals.spent, opts.body.month.spent);
        assert.equal(budget.body.totals.remaining, 30000);

        // 3) Novo gasto em categoria sem limite (R$ 100 em Farmácia) não sobe spentInLimits
        const farmaciaId = randomUUID();
        const rFarm = await s.call("POST", "/api/quick-expenses", {
          clientId: farmaciaId,
          amount: 10000,
          categoryId: farmacia.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(rFarm.code, 200, JSON.stringify(rFarm.body));
        assert.deepEqual(rFarm.body.month, {
          spent: 70000,
          budget: 50000,
          spentInLimits: 20000,
          outsideLimits: 50000,
          previousSpent: 60000,
          previousSpentInLimits: 20000,
        });

        // 4) DELETE devolve spentInLimits e outsideLimits atualizados
        const undoFarm = await s.call(
          "DELETE",
          "/api/quick-expenses/" + farmaciaId,
        );
        assert.equal(undoFarm.code, 200);
        assert.deepEqual(undoFarm.body, {
          ok: true,
          month: {
            spent: 60000,
            budget: 50000,
            spentInLimits: 20000,
            outsideLimits: 40000,
          },
        });

        const undoMerc = await s.call(
          "DELETE",
          "/api/quick-expenses/" + mercadoId,
        );
        assert.equal(undoMerc.code, 200);
        assert.deepEqual(undoMerc.body, {
          ok: true,
          month: {
            spent: 40000,
            budget: 50000,
            spentInLimits: 0,
            outsideLimits: 40000,
          },
        });
      },
    );

    await t.test(
      "B2: devolve dados salvos (forma, cartão, pessoa, parcelas) e differs para todos os 9 campos",
      async () => {
        const s = await createHouseholdSession("b2-differs");
        const mercado = s.catByName("Mercado");
        const lazer = s.catByName("Lazer");
        const today = "2026-12-14";

        await prisma.user.create({
          data: {
            householdId: s.householdId,
            name: "Bruno B2",
            email: "bruno-" + randomUUID() + "@example.test",
            passwordHash: await bcrypt.hash("senha-ficticia-1234", 4),
          },
        });
        const card1 = await prisma.creditCard.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Nubank 1",
            owner: s.user.name,
            brand: "Mastercard",
            last4: "1111",
            limit: 500000,
            closingDay: 15,
            dueDay: 22,
            color: "#8000cc",
          },
        });
        const card2 = await prisma.creditCard.create({
          data: {
            householdId: s.householdId,
            bankId: "itau",
            name: "Itaú 2",
            owner: s.user.name,
            brand: "Visa",
            last4: "2222",
            limit: 500000,
            closingDay: 10,
            dueDay: 17,
            color: "#ff6600",
          },
        });
        const acc1 = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "nubank",
            name: "Conta 1",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });
        const acc2 = await prisma.account.create({
          data: {
            householdId: s.householdId,
            bankId: "itau",
            name: "Conta 2",
            owner: s.user.name,
            type: "Corrente",
            initialBalance: 0,
          },
        });

        // Caso exato B2 do Reviewer: R$ 900 à vista no cartão; reenvio com 3x devolve 1x e differs: true
        const b2ClientId = randomUUID();
        const b2Base = {
          clientId: b2ClientId,
          amount: 90000,
          categoryId: mercado.id,
          description: "Compra mês",
          paymentMethod: "CREDITO",
          cardId: card1.id,
          date: today,
          owner: s.user.name,
          installments: 1,
        };
        const firstCard = await s.call("POST", "/api/quick-expenses", b2Base);
        assert.equal(firstCard.code, 200, JSON.stringify(firstCard.body));
        assert.equal(firstCard.body.repeated, false);
        assert.equal(firstCard.body.differs, false);
        assert.equal(firstCard.body.paymentMethod, "CREDITO");
        assert.deepEqual(firstCard.body.card, { id: card1.id, name: card1.name });
        assert.equal(firstCard.body.account, null);
        assert.equal(firstCard.body.owner, s.user.name);
        assert.equal(firstCard.body.installments, 1);

        // Reenvio idêntico -> repeated: true, differs: false
        const sameCard = await s.call("POST", "/api/quick-expenses", b2Base);
        assert.equal(sameCard.code, 200);
        assert.equal(sameCard.body.repeated, true);
        assert.equal(sameCard.body.differs, false);

        // 1) Parcelas diferentes (1x salvo, 3x reenviado) -> devolve 1x salvo e differs: true
        const diffInst = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          installments: 3,
        });
        assert.equal(diffInst.code, 200);
        assert.equal(diffInst.body.repeated, true);
        assert.equal(diffInst.body.differs, true);
        assert.equal(diffInst.body.installments, 1);
        assert.equal(diffInst.body.amount, 90000);
        assert.equal(
          await prisma.transaction.count({ where: { householdId: s.householdId } }),
          1,
        );

        // 2) Valor total diferente
        const diffAmount = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          amount: 95000,
        });
        assert.equal(diffAmount.body.repeated, true);
        assert.equal(diffAmount.body.differs, true);
        assert.equal(diffAmount.body.amount, 90000);

        // 3) Data diferente
        const diffDate = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          date: "2026-12-10",
        });
        assert.equal(diffDate.body.repeated, true);
        assert.equal(diffDate.body.differs, true);
        assert.equal(diffDate.body.date, today);

        // 4) Categoria diferente
        const diffCat = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          categoryId: lazer.id,
        });
        assert.equal(diffCat.body.repeated, true);
        assert.equal(diffCat.body.differs, true);
        assert.equal(diffCat.body.category.id, mercado.id);

        // 5) Descrição diferente
        const diffDesc = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          description: "Outra loja",
        });
        assert.equal(diffDesc.body.repeated, true);
        assert.equal(diffDesc.body.differs, true);
        assert.equal(diffDesc.body.description, "Compra mês");

        // 6) Cartão diferente
        const diffCard = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          cardId: card2.id,
        });
        assert.equal(diffCard.body.repeated, true);
        assert.equal(diffCard.body.differs, true);
        assert.deepEqual(diffCard.body.card, { id: card1.id, name: card1.name });

        // 7) Pessoa diferente
        const diffOwner = await s.call("POST", "/api/quick-expenses", {
          ...b2Base,
          owner: "Bruno B2",
        });
        assert.equal(diffOwner.body.repeated, true);
        assert.equal(diffOwner.body.differs, true);
        assert.equal(diffOwner.body.owner, s.user.name);

        // 8) Forma de pagamento diferente (CREDITO salvo vs PIX reenviado)
        const diffMethodFromCard = await s.call("POST", "/api/quick-expenses", {
          clientId: b2ClientId,
          amount: 90000,
          categoryId: mercado.id,
          description: "Compra mês",
          paymentMethod: "PIX",
          date: today,
          owner: s.user.name,
        });
        assert.equal(diffMethodFromCard.body.repeated, true);
        assert.equal(diffMethodFromCard.body.differs, true);
        assert.equal(diffMethodFromCard.body.paymentMethod, "CREDITO");
        assert.deepEqual(diffMethodFromCard.body.card, {
          id: card1.id,
          name: card1.name,
        });

        // Gasto em PIX sem campos opcionais preenchidos pelo servidor (description, accountId, owner)
        const pixClientId = randomUUID();
        const pixOmitted = {
          clientId: pixClientId,
          amount: 15000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        };
        const firstPix = await s.call("POST", "/api/quick-expenses", pixOmitted);
        assert.equal(firstPix.code, 200, JSON.stringify(firstPix.body));
        assert.equal(firstPix.body.repeated, false);
        assert.equal(firstPix.body.differs, false);
        assert.equal(firstPix.body.account?.id, acc1.id);
        assert.equal(firstPix.body.card, null);
        assert.equal(firstPix.body.owner, s.user.name);
        assert.equal(firstPix.body.installments, 1);

        // Campos não enviados e preenchidos pelo servidor não contam como diferença
        const retryOmitted = await s.call(
          "POST",
          "/api/quick-expenses",
          pixOmitted,
        );
        assert.equal(retryOmitted.code, 200);
        assert.equal(retryOmitted.body.repeated, true);
        assert.equal(retryOmitted.body.differs, false);

        // 9) Conta diferente enviada no reenvio -> differs: true e devolve conta salva (acc1)
        const diffAccount = await s.call("POST", "/api/quick-expenses", {
          ...pixOmitted,
          accountId: acc2.id,
        });
        assert.equal(diffAccount.body.repeated, true);
        assert.equal(diffAccount.body.differs, true);
        assert.equal(diffAccount.body.account?.id, acc1.id);

        // Trocar PIX por Dinheiro + descrição (cenário citado pelo Reviewer em B2)
        const pixToCash = await s.call("POST", "/api/quick-expenses", {
          ...pixOmitted,
          paymentMethod: "DINHEIRO",
          description: "Feira livre",
        });
        assert.equal(pixToCash.body.repeated, true);
        assert.equal(pixToCash.body.differs, true);
        assert.equal(pixToCash.body.paymentMethod, "PIX");
        assert.equal(pixToCash.body.description, "Mercado");
      },
    );

    await t.test(
      "M4 e M5: limite zero na categoria volta como 0 (mês segue nulo sem limite > 0) e descrição exige 2 caracteres",
      async () => {
        const s = await createHouseholdSession("m4-m5");
        const lazer = s.catByName("Lazer");
        const mercado = s.catByName("Mercado");
        const today = "2026-12-15";

        await prisma.category.update({
          where: { id: lazer.id },
          data: { monthlyBudget: 0 },
        });

        // M5: descrição de 1 caractere é rejeitada com mensagem em português
        const oneChar = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 2500,
          categoryId: lazer.id,
          description: "a",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(oneChar.code, 400);
        assert.match(oneChar.body.message, /2 caracteres/i);

        const oneCharPadded = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 2500,
          categoryId: lazer.id,
          description: " x ",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(oneCharPadded.code, 400);

        // M5: 2 caracteres aceita normalmente
        const twoChars = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 2500,
          categoryId: lazer.id,
          description: "99",
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(twoChars.code, 200, JSON.stringify(twoChars.body));
        assert.equal(twoChars.body.description, "99");

        // M4: limite zero volta como 0 e estourado (-2500); mês sem limite > 0 segue null
        assert.equal(twoChars.body.category.budget, 0);
        assert.equal(twoChars.body.category.spent, 2500);
        assert.equal(twoChars.body.category.remaining, -2500);
        assert.equal(twoChars.body.month.budget, null);
        assert.equal(twoChars.body.month.spentInLimits, 2500);
        assert.equal(twoChars.body.month.outsideLimits, 0);
        assert.equal(twoChars.body.month.previousSpentInLimits, 0);

        // Com outra categoria tendo limite > 0, mês traz o limite e categoria zero segue como 0
        await prisma.category.update({
          where: { id: mercado.id },
          data: { monthlyBudget: 40000 },
        });
        const secondZero = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 1000,
          categoryId: lazer.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(secondZero.code, 200);
        assert.equal(secondZero.body.category.budget, 0);
        assert.equal(secondZero.body.category.remaining, -3500);
        assert.equal(secondZero.body.month.budget, 40000);
        assert.equal(secondZero.body.month.spentInLimits, 3500);
        assert.equal(secondZero.body.month.previousSpentInLimits, 2500);
      },
    );

    await t.test(
      "M2: conta automática negativa fica fora das somas de saldo, conta comum negativa entra e informar saldo inicial traz de volta",
      async () => {
        const s = await createHouseholdSession("m2-conta-auto");
        const mercado = s.catByName("Mercado");
        const today = "2026-12-16";

        // 1) Casa sem conta: PIX cria "Conta da casa" automática com saldo negativo (-12000)
        const r1 = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 12000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(r1.code, 200, JSON.stringify(r1.body));
        const auto1Id = r1.body.account.id as string;
        assert.ok(auto1Id.startsWith(AUTO_ACCOUNT_ID_PREFIX));

        const ov1 = await s.call("GET", "/api/overview?month=2026-12");
        assert.equal(ov1.code, 200);
        const auto1 = ov1.body.accounts.find((a: any) => a.id === auto1Id);
        assert.equal(auto1.balance, -12000);
        assert.equal(isUninformedBalanceAccount(auto1), true);
        // Fora das somas de saldo, mas gasto continua nos totais de gastos
        assert.equal(ov1.body.analytics.accountTotal, 0);
        assert.equal(ov1.body.analytics.summary.balance, 0);
        assert.equal(ov1.body.analytics.summary.expenses, 12000);
        assert.equal(
          ov1.body.analytics.wealth[ov1.body.analytics.wealth.length - 1].value,
          0,
        );

        // 2) Arquivar a primeira "Conta da casa" e lançar novo PIX -> recriada também tem prefixo e fica fora da soma
        const arch = await s.call("DELETE", "/api/accounts/" + auto1Id);
        assert.equal(arch.code, 200);

        const r2 = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 5000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          date: today,
        });
        assert.equal(r2.code, 200, JSON.stringify(r2.body));
        const auto2Id = r2.body.account.id as string;
        assert.notEqual(auto2Id, auto1Id);
        assert.ok(auto2Id.startsWith(AUTO_ACCOUNT_ID_PREFIX));

        const ov2 = await s.call("GET", "/api/overview?month=2026-12");
        const auto2 = ov2.body.accounts.find((a: any) => a.id === auto2Id);
        assert.equal(auto2.balance, -5000);
        assert.equal(isUninformedBalanceAccount(auto2), true);
        assert.equal(ov2.body.analytics.accountTotal, 0);
        assert.equal(ov2.body.analytics.summary.balance, 0);
        assert.equal(ov2.body.analytics.summary.expenses, 17000);

        // 3) Conta comum negativa continua dentro das somas de saldo
        const normalAcc = await s.call("POST", "/api/accounts", {
          bankId: "nubank",
          name: "Nubank Comum",
          owner: s.user.name,
          type: "Corrente",
          initialBalance: 0,
          openingDate: "2026-01-01",
        });
        assert.equal(normalAcc.code, 200, JSON.stringify(normalAcc.body));

        const rNormal = await s.call("POST", "/api/quick-expenses", {
          clientId: randomUUID(),
          amount: 8000,
          categoryId: mercado.id,
          paymentMethod: "PIX",
          accountId: normalAcc.body.id,
          date: today,
        });
        assert.equal(rNormal.code, 200, JSON.stringify(rNormal.body));

        const ov3 = await s.call("GET", "/api/overview?month=2026-12");
        const normalView = ov3.body.accounts.find(
          (a: any) => a.id === normalAcc.body.id,
        );
        assert.equal(normalView.balance, -8000);
        assert.equal(isUninformedBalanceAccount(normalView), false);
        assert.equal(ov3.body.analytics.accountTotal, -8000);
        assert.equal(ov3.body.analytics.summary.balance, -8000);
        assert.equal(ov3.body.analytics.summary.expenses, 25000);

        // 4) Informar saldo inicial na conta automática faz ela voltar a ser conta comum (dentro da soma)
        const informBalance = await s.call("PUT", "/api/accounts/" + auto2Id, {
          bankId: "outro",
          name: "Conta da casa",
          owner: "Casa",
          type: "Carteira",
          initialBalance: 20000,
          openingDate: auto2.openingDate.slice(0, 10),
        });
        assert.equal(
          informBalance.code,
          200,
          JSON.stringify(informBalance.body),
        );

        const ov4 = await s.call("GET", "/api/overview?month=2026-12");
        const auto2Updated = ov4.body.accounts.find(
          (a: any) => a.id === auto2Id,
        );
        assert.equal(auto2Updated.initialBalance, 20000);
        assert.equal(auto2Updated.balance, 15000);
        assert.equal(isUninformedBalanceAccount(auto2Updated), false);
        // 15000 (auto2 agora comum) + (-8000) (conta comum negativa) = 7000; auto1 continua fora
        assert.equal(ov4.body.analytics.accountTotal, 7000);
        assert.equal(ov4.body.analytics.summary.balance, 7000);

        // Caso adicional: conta automática com saldo inicial informado (não zero), mesmo ficando negativa, entra na soma
        assert.equal(
          isUninformedBalanceAccount({
            id: auto2Id,
            initialBalance: 1000,
            balance: -4000,
          }),
          false,
        );
      },
    );
  } finally {
    await app.close();
    for (const h of createdHouseholds) {
      await prisma.invoicePayment.deleteMany({
        where: { transaction: { householdId: h } },
      });
      await prisma.installment.deleteMany({
        where: { transaction: { householdId: h } },
      });
      await prisma.transfer.deleteMany({
        where: { transaction: { householdId: h } },
      });
      await prisma.transaction.deleteMany({ where: { householdId: h } });
      await prisma.installmentPurchase.deleteMany({
        where: { card: { householdId: h } },
      });
      await prisma.invoice.deleteMany({ where: { card: { householdId: h } } });
      await prisma.creditCard.deleteMany({ where: { householdId: h } });
      await prisma.account.deleteMany({ where: { householdId: h } });
      await prisma.category.deleteMany({ where: { householdId: h } });
      await prisma.user.deleteMany({ where: { householdId: h } });
      await prisma.household.deleteMany({ where: { id: h } });
    }
    await prisma.$disconnect();
  }
});
