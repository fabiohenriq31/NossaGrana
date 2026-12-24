import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { atomic, prisma } from "./db";
import { budgetStatus, currentMonth } from "./budget";
import { RESERVED_PERSON } from "./people";
import { createTransaction, fail, protectInvoice } from "./service";
import { isBenefitAccount } from "../../../packages/shared/src/validation";
import {
  AUTO_ACCOUNT_ID_PREFIX,
  quickExpenseInput,
  quickPaymentMethod,
  type DeleteQuickExpenseResponse,
  type QuickExpenseCategoryOption,
  type QuickExpenseInput,
  type QuickExpenseOptionsResponse,
  type QuickExpenseResponse,
  type QuickPaymentMethod,
} from "../../../packages/shared/src/quick-expense";

const FALLBACK_CATEGORIES = [
  "Mercado",
  "Alimentação",
  "Restaurantes",
  "Farmácia",
  "Combustível",
] as const;

const WALLET_TYPES = ["Carteira", "Dinheiro"];
const AUTO_ACCOUNT_NAME = "Conta da casa";
const RECENT_DAYS = 90;

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

function normalizeMonthBudget(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null;
}

function recentWindow(now = new Date()) {
  const today = now.toLocaleDateString("en-CA", {
    timeZone: "America/Sao_Paulo",
  });
  const since = new Date(
    new Date(today + "T00:00:00Z").getTime() - RECENT_DAYS * 86400000,
  );
  const until = new Date(
    new Date(today + "T23:59:59.999Z").getTime() + 86400000,
  );
  return { since, until };
}

async function runWithConflictRetry<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await atomic(work);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (e.code === "P2002" || e.code === "P2034") &&
        attempt < 5
      ) {
        continue;
      }
      throw e;
    }
  }
}

function computeDiffers(
  v: QuickExpenseInput,
  saved: {
    amount: number;
    date: string;
    categoryId: string;
    description: string;
    paymentMethod: QuickPaymentMethod;
    cardId: string | null;
    accountId: string | null;
    owner: string;
    installments: number;
  },
): boolean {
  if (v.amount !== saved.amount) return true;
  if (v.date !== saved.date) return true;
  if (v.categoryId !== saved.categoryId) return true;
  if (v.description && v.description !== saved.description) return true;
  if (v.paymentMethod !== saved.paymentMethod) return true;
  if (v.cardId && v.cardId !== saved.cardId) return true;
  if (v.accountId && v.accountId !== saved.accountId) return true;
  if (v.owner && v.owner !== saved.owner) return true;
  if (v.installments !== saved.installments) return true;
  return false;
}

async function buildQuickExpenseResponse(
  tx: Prisma.TransactionClient,
  householdId: string,
  row: {
    id: string;
    amount: number;
    description: string;
    date: Date;
    paymentMethod: QuickPaymentMethod;
    owner: string;
    account: { id: string; name: string } | null;
    card: { id: string; name: string } | null;
    category: { id: string; name: string; essentiality: string };
    installmentPurchase: {
      totalAmount: number;
      description: string;
      installments: number;
    } | null;
  },
  repeated: boolean,
  differs: boolean,
): Promise<QuickExpenseResponse> {
  const dateStr = row.date.toISOString().slice(0, 10);
  const monthKey = dateStr.slice(0, 7);
  const status = await budgetStatus(householdId, monthKey, tx);
  const catRow = status.categories.find((c) => c.id === row.category.id);
  const catSpent = catRow?.spent ?? 0;
  // Limite R$ 0 na categoria volta como 0 (estourado), não nulo; nulo só sem limite.
  const catBudget = catRow?.budget ?? null;
  const catRemaining = catBudget == null ? null : catBudget - catSpent;
  const monthSpent = status.totals.spent;
  const monthBudget = normalizeMonthBudget(status.totals.budget);
  const spentInLimits = status.totals.spentInBudgeted;
  const outsideLimits = status.totals.unbudgetedSpent;
  const previousSpent = Math.max(0, monthSpent - row.amount);
  const previousSpentInLimits =
    catBudget != null ? Math.max(0, spentInLimits - row.amount) : spentInLimits;

  return {
    clientId: row.id,
    amount: row.installmentPurchase?.totalAmount ?? row.amount,
    description: row.installmentPurchase?.description ?? row.description,
    date: dateStr,
    repeated,
    differs,
    paymentMethod: row.paymentMethod,
    account: row.account
      ? { id: row.account.id, name: row.account.name }
      : null,
    card: row.card ? { id: row.card.id, name: row.card.name } : null,
    owner: row.owner,
    installments: row.installmentPurchase?.installments ?? 1,
    category: {
      id: row.category.id,
      name: row.category.name,
      essentiality: row.category.essentiality,
      spent: catSpent,
      budget: catBudget,
      remaining: catRemaining,
    },
    month: {
      spent: monthSpent,
      budget: monthBudget,
      spentInLimits,
      outsideLimits,
      previousSpent,
      previousSpentInLimits,
    },
  };
}

async function resolveAutomaticAccount(
  tx: Prisma.TransactionClient,
  householdId: string,
  paymentMethod: Exclude<QuickPaymentMethod, "CREDITO">,
  expenseDate: string,
): Promise<{ id: string; name: string }> {
  const activeAccounts = await tx.account.findMany({
    where: { householdId, active: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, type: true, openingDate: true },
  });

  const eligible = activeAccounts.filter((a) => {
    if (a.openingDate.toISOString().slice(0, 10) > expenseDate) return false;
    if (paymentMethod === "DINHEIRO") return WALLET_TYPES.includes(a.type);
    return !isBenefitAccount(a.type) && a.type !== "Investimento";
  });

  if (eligible.length === 1) {
    return { id: eligible[0].id, name: eligible[0].name };
  }

  if (eligible.length > 1) {
    const eligibleIds = eligible.map((a) => a.id);
    const { since, until } = recentWindow();
    const recentUsage = await tx.transaction.groupBy({
      by: ["accountId"],
      where: {
        householdId,
        accountId: { in: eligibleIds },
        status: "CONFIRMADA",
        date: { gte: since, lte: until },
      },
      _count: { _all: true },
      _max: { date: true, createdAt: true },
    });

    if (recentUsage.length > 0) {
      const orderIndex = new Map(eligible.map((a, idx) => [a.id, idx]));
      recentUsage.sort((a, b) => {
        const countDiff = b._count._all - a._count._all;
        if (countDiff !== 0) return countDiff;
        const dateDiff =
          (b._max.date?.getTime() ?? 0) - (a._max.date?.getTime() ?? 0);
        if (dateDiff !== 0) return dateDiff;
        const createdDiff =
          (b._max.createdAt?.getTime() ?? 0) -
          (a._max.createdAt?.getTime() ?? 0);
        if (createdDiff !== 0) return createdDiff;
        return (
          (orderIndex.get(a.accountId!) ?? 0) -
          (orderIndex.get(b.accountId!) ?? 0)
        );
      });
      const winner = eligible.find((a) => a.id === recentUsage[0].accountId)!;
      return { id: winner.id, name: winner.name };
    }

    const latestEver = await tx.transaction.findFirst({
      where: {
        householdId,
        accountId: { in: eligibleIds },
        status: "CONFIRMADA",
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: { accountId: true },
    });
    if (latestEver?.accountId) {
      const winner = eligible.find((a) => a.id === latestEver.accountId);
      if (winner) return { id: winner.id, name: winner.name };
    }

    return { id: eligible[0].id, name: eligible[0].name };
  }

  // Nenhuma conta ativa que sirva: cria uma única "Conta da casa" (Carteira, banco "outro", saldo 0).
  const outroBank = await tx.bank.findUnique({
    where: { id: "outro" },
    select: { id: true },
  });
  if (!outroBank) {
    await tx.bank.create({ data: { id: "outro", name: "Outro" } });
  }

  // ID determinístico com prefixo fixo garante unicidade sob concorrência e reconhecimento
  // de contas automáticas mesmo após arquivar a primeira.
  const existingAutos = await tx.account.findMany({
    where: { householdId, id: { startsWith: AUTO_ACCOUNT_ID_PREFIX } },
    select: { id: true },
  });
  const usedIds = new Set(existingAutos.map((a) => a.id));
  let autoId = AUTO_ACCOUNT_ID_PREFIX + householdId;
  for (let n = 2; usedIds.has(autoId); n++) {
    autoId = `${AUTO_ACCOUNT_ID_PREFIX}${householdId}-${n}`;
  }

  const created = await tx.account.create({
    data: {
      id: autoId,
      householdId,
      bankId: "outro",
      name: AUTO_ACCOUNT_NAME,
      owner: RESERVED_PERSON,
      type: "Carteira",
      initialBalance: 0,
    },
    select: { id: true, name: true },
  });

  return created;
}

export async function quickExpenseRoutes(app: FastifyInstance) {
  app.get("/api/quick-expenses/options", async (req) => {
    const query = z
      .object({
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês inválido.")
          .optional(),
      })
      .parse(req.query);

    const householdId = req.user.householdId;
    const { since, until } = recentWindow();

    const [categories, usage, status] = await Promise.all([
      prisma.category.findMany({
        where: { householdId },
        orderBy: { name: "asc" },
        select: { id: true, name: true, essentiality: true },
      }),
      prisma.transaction.groupBy({
        by: ["categoryId"],
        where: {
          householdId,
          type: "DESPESA",
          status: "CONFIRMADA",
          paymentInvoiceId: null,
          categoryId: { not: null },
          date: { gte: since, lte: until },
        },
        _count: { _all: true },
        _max: { date: true, createdAt: true },
      }),
      budgetStatus(householdId, query.month || currentMonth()),
    ]);

    const byId = new Map(categories.map((c) => [c.id, c]));
    const selected: QuickExpenseCategoryOption[] = [];
    const selectedIds = new Set<string>();

    const ranked = usage
      .map((u) => {
        const cat = u.categoryId ? byId.get(u.categoryId) : undefined;
        return cat ? { cat, usage: u } : null;
      })
      .filter(
        (
          item,
        ): item is {
          cat: QuickExpenseCategoryOption;
          usage: (typeof usage)[number];
        } => item !== null && plain(item.cat.name) !== "outros",
      )
      .sort((a, b) => {
        const countDiff = b.usage._count._all - a.usage._count._all;
        if (countDiff !== 0) return countDiff;
        const dateDiff =
          (b.usage._max.date?.getTime() ?? 0) -
          (a.usage._max.date?.getTime() ?? 0);
        if (dateDiff !== 0) return dateDiff;
        const createdDiff =
          (b.usage._max.createdAt?.getTime() ?? 0) -
          (a.usage._max.createdAt?.getTime() ?? 0);
        if (createdDiff !== 0) return createdDiff;
        return a.cat.name.localeCompare(b.cat.name, "pt-BR");
      });

    for (const { cat } of ranked) {
      if (selected.length >= 5) break;
      selected.push(cat);
      selectedIds.add(cat.id);
    }

    if (selected.length < 5) {
      const byPlainName = new Map(categories.map((c) => [plain(c.name), c]));
      for (const fallbackName of FALLBACK_CATEGORIES) {
        if (selected.length >= 5) break;
        const cat = byPlainName.get(plain(fallbackName));
        if (cat && !selectedIds.has(cat.id) && plain(cat.name) !== "outros") {
          selected.push(cat);
          selectedIds.add(cat.id);
        }
      }
    }

    const response: QuickExpenseOptionsResponse = {
      topCategories: selected,
      month: {
        spent: status.totals.spent,
        budget: normalizeMonthBudget(status.totals.budget),
        spentInLimits: status.totals.spentInBudgeted,
        outsideLimits: status.totals.unbudgetedSpent,
      },
    };
    return response;
  });

  app.post("/api/quick-expenses", async (req) => {
    const v = quickExpenseInput.parse(req.body);
    const householdId = req.user.householdId;
    const userId = req.user.id;

    return runWithConflictRetry(async (tx) => {
      const existing = await tx.transaction.findUnique({
        where: { id: v.clientId },
        select: {
          id: true,
          householdId: true,
          status: true,
          type: true,
          paymentMethod: true,
          owner: true,
          paymentInvoiceId: true,
          amount: true,
          description: true,
          date: true,
          account: { select: { id: true, name: true } },
          card: { select: { id: true, name: true } },
          category: { select: { id: true, name: true, essentiality: true } },
          installmentPurchase: {
            select: { totalAmount: true, description: true, installments: true },
          },
        },
      });

      if (existing) {
        if (existing.householdId !== householdId) {
          fail(
            "Não foi possível registrar este gasto com o identificador informado.",
            409,
          );
        }
        if (existing.status === "CANCELADA") {
          fail(
            "Este gasto já foi desfeito. Registre um novo gasto se quiser lançar novamente.",
            409,
          );
        }
        const parsedMethod = quickPaymentMethod.safeParse(
          existing.paymentMethod,
        );
        if (
          existing.type !== "DESPESA" ||
          existing.paymentInvoiceId ||
          !existing.category ||
          !parsedMethod.success
        ) {
          fail(
            "Não foi possível registrar este gasto com o identificador informado.",
            409,
          );
        }
        const savedAmount =
          existing.installmentPurchase?.totalAmount ?? existing.amount;
        const savedDescription =
          existing.installmentPurchase?.description ?? existing.description;
        const savedDate = existing.date.toISOString().slice(0, 10);
        const savedInstallments =
          existing.installmentPurchase?.installments ?? 1;

        const differs = computeDiffers(v, {
          amount: savedAmount,
          date: savedDate,
          categoryId: existing.category.id,
          description: savedDescription,
          paymentMethod: parsedMethod.data,
          cardId: existing.card?.id ?? null,
          accountId: existing.account?.id ?? null,
          owner: existing.owner,
          installments: savedInstallments,
        });

        return buildQuickExpenseResponse(
          tx,
          householdId,
          {
            id: existing.id,
            amount: existing.amount,
            description: existing.description,
            date: existing.date,
            paymentMethod: parsedMethod.data,
            owner: existing.owner,
            account: existing.account,
            card: existing.card,
            category: existing.category,
            installmentPurchase: existing.installmentPurchase,
          },
          true,
          differs,
        );
      }

      const category = await tx.category.findFirst({
        where: { id: v.categoryId, householdId },
        select: { id: true, name: true, essentiality: true },
      });
      if (!category) fail("Categoria não encontrada.", 404);

      const cardId = v.cardId || null;
      let resolvedCard: { id: string; name: string } | null = null;
      if (cardId) {
        const card = await tx.creditCard.findFirst({
          where: { id: cardId, householdId },
          select: { id: true, name: true },
        });
        if (!card) fail("Cartão não encontrado.", 404);
        resolvedCard = card;
      }

      let resolvedAccount: { id: string; name: string } | null = null;
      if (v.paymentMethod !== "CREDITO") {
        if (v.accountId) {
          const account = await tx.account.findFirst({
            where: { id: v.accountId, householdId },
            select: { id: true, name: true },
          });
          if (!account) fail("Conta não encontrada.", 404);
          resolvedAccount = account;
        }
      }

      const resolvedOwner =
        v.owner ||
        (
          await tx.user.findUniqueOrThrow({
            where: { id: userId },
            select: { name: true },
          })
        ).name;

      const resolvedDescription = v.description || category.name;

      // Resolve ou cria conta automática somente após validar categoria, cartão e responsável.
      if (v.paymentMethod !== "CREDITO" && !resolvedAccount) {
        resolvedAccount = await resolveAutomaticAccount(
          tx,
          householdId,
          v.paymentMethod,
          v.date,
        );
      }

      const created = await createTransaction(
        tx,
        householdId,
        {
          description: resolvedDescription,
          amount: v.amount,
          date: v.date,
          type: "DESPESA",
          paymentMethod: v.paymentMethod,
          status: "CONFIRMADA",
          owner: resolvedOwner,
          accountId: resolvedAccount?.id ?? null,
          destinationAccountId: null,
          cardId,
          categoryId: category.id,
          subcategoryId: null,
          notes: "",
          tags: [],
          installments: v.installments,
        },
        { id: v.clientId },
      );

      const first = created[0];
      return buildQuickExpenseResponse(
        tx,
        householdId,
        {
          id: first.id,
          amount: first.amount,
          description: resolvedDescription,
          date: first.date,
          paymentMethod: v.paymentMethod,
          owner: first.owner,
          account: resolvedAccount,
          card: resolvedCard,
          category,
          installmentPurchase:
            v.installments > 1
              ? {
                  totalAmount: v.amount,
                  description: resolvedDescription,
                  installments: v.installments,
                }
              : null,
        },
        false,
        false,
      );
    });
  });

  app.delete<{ Params: { clientId: string } }>(
    "/api/quick-expenses/:clientId",
    async (req) => {
      const householdId = req.user.householdId;
      const clientId = req.params.clientId;

      return atomic(async (tx): Promise<DeleteQuickExpenseResponse> => {
        const txRow = await tx.transaction.findFirst({
          where: { id: clientId, householdId },
          select: {
            id: true,
            type: true,
            status: true,
            date: true,
            invoiceId: true,
            paymentInvoiceId: true,
            installmentPurchaseId: true,
          },
        });

        if (!txRow) fail("Gasto não encontrado.", 404);
        if (txRow.type !== "DESPESA" || txRow.paymentInvoiceId) {
          fail("Este lançamento não pode ser desfeito por aqui.", 400);
        }

        if (txRow.installmentPurchaseId) {
          const activeRows = await tx.transaction.findMany({
            where: {
              installmentPurchaseId: txRow.installmentPurchaseId,
              householdId,
              status: { not: "CANCELADA" },
            },
            select: { id: true, invoiceId: true },
          });
          for (const row of activeRows) {
            await protectInvoice(tx, row.invoiceId);
          }
          if (activeRows.length > 0) {
            await tx.transaction.updateMany({
              where: { id: { in: activeRows.map((r) => r.id) } },
              data: { status: "CANCELADA", cancelledAt: new Date() },
            });
          }
        } else if (txRow.status !== "CANCELADA") {
          await protectInvoice(tx, txRow.invoiceId);
          await tx.transaction.update({
            where: { id: txRow.id },
            data: { status: "CANCELADA", cancelledAt: new Date() },
          });
        }

        const status = await budgetStatus(
          householdId,
          txRow.date.toISOString().slice(0, 7),
          tx,
        );

        return {
          ok: true,
          month: {
            spent: status.totals.spent,
            budget: normalizeMonthBudget(status.totals.budget),
            spentInLimits: status.totals.spentInBudgeted,
            outsideLimits: status.totals.unbudgetedSpent,
          },
        };
      });
    },
  );
}
