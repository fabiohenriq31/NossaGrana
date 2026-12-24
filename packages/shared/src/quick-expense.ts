import { z } from "zod";

export const quickPaymentMethod = z.enum(
  ["CREDITO", "DEBITO", "PIX", "DINHEIRO"],
  {
    errorMap: () => ({ message: "Escolha uma forma de pagamento válida." }),
  },
);
export type QuickPaymentMethod = z.infer<typeof quickPaymentMethod>;

const quickDate = z
  .string({
    required_error: "Informe a data do gasto.",
    invalid_type_error: "Data inválida.",
  })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((s) => {
    const d = new Date(s + "T12:00:00Z");
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Data inválida.");

export const quickExpenseInput = z
  .object({
    clientId: z
      .string({
        required_error: "Identificador do gasto obrigatório.",
        invalid_type_error: "Identificador do gasto inválido.",
      })
      .uuid("Identificador do gasto inválido."),
    amount: z
      .number({
        required_error: "Informe o valor do gasto.",
        invalid_type_error: "Informe um valor válido.",
      })
      .int("Informe o valor em centavos inteiros.")
      .min(1, "O valor do gasto precisa ser maior que zero.")
      .max(1000000000, "O valor informado é alto demais."),
    categoryId: z
      .string({
        required_error: "Escolha uma categoria.",
        invalid_type_error: "Escolha uma categoria.",
      })
      .trim()
      .min(1, "Escolha uma categoria."),
    description: z
      .string({ invalid_type_error: "Descrição inválida." })
      .trim()
      .max(160, "A descrição pode ter no máximo 160 caracteres.")
      .nullish(),
    paymentMethod: quickPaymentMethod,
    cardId: z
      .string({ invalid_type_error: "Cartão inválido." })
      .trim()
      .nullish(),
    accountId: z
      .string({ invalid_type_error: "Conta inválida." })
      .trim()
      .nullish(),
    date: quickDate,
    owner: z
      .string({ invalid_type_error: "Responsável inválido." })
      .trim()
      .max(40, "Nome do responsável muito longo.")
      .nullish(),
    installments: z
      .number({ invalid_type_error: "Informe o número de parcelas." })
      .int("O número de parcelas precisa ser inteiro.")
      .min(1, "Informe pelo menos 1 parcela.")
      .max(120, "O limite é de 120 parcelas.")
      .default(1),
  })
  .strict("Campos inválidos no envio do gasto.")
  .superRefine((v, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const hasCard = Boolean(v.cardId);
    const hasAccount = Boolean(v.accountId);
    if (v.paymentMethod === "CREDITO") {
      if (!hasCard) issue("Escolha um cartão para pagar no crédito.");
      if (hasAccount) issue("Compras no crédito não usam conta bancária.");
    } else {
      if (hasCard) issue("Cartão só pode ser usado em compras no crédito.");
      if (v.installments > 1)
        issue("Parcelamento só está disponível no cartão de crédito.");
    }
    if (v.installments > 1 && v.amount < v.installments) {
      issue("O valor precisa ter pelo menos um centavo por parcela.");
    }
  });

export type QuickExpenseInput = z.infer<typeof quickExpenseInput>;

export interface QuickExpenseRequest {
  clientId: string;
  amount: number;
  categoryId: string;
  description?: string;
  paymentMethod: QuickPaymentMethod;
  cardId?: string;
  accountId?: string;
  date: string;
  owner?: string;
  installments?: number;
}

export interface QuickExpenseCategoryOption {
  id: string;
  name: string;
  essentiality: string;
}

export interface QuickExpenseMonthSummary {
  spent: number;
  budget: number | null;
}

export interface QuickExpenseOptionsResponse {
  topCategories: QuickExpenseCategoryOption[];
  month: QuickExpenseMonthSummary;
}

export interface QuickExpenseCategorySummary {
  id: string;
  name: string;
  essentiality: string;
  spent: number;
  budget: number | null;
  remaining: number | null;
}

export interface QuickExpenseResponse {
  clientId: string;
  amount: number;
  description: string;
  date: string;
  repeated: boolean;
  account: { id: string; name: string } | null;
  category: QuickExpenseCategorySummary;
  month: {
    spent: number;
    budget: number | null;
    previousSpent: number;
  };
}

export interface DeleteQuickExpenseResponse {
  ok: true;
  month: QuickExpenseMonthSummary;
}
