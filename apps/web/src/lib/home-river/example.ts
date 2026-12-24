/** Mês de exemplo da home. Tudo fictício e identificado na tela como exemplo. */
export const LIMIT_CENTS = 460000;
/** Quanto o mês de exemplo já tem quando a cena do Telegram começa. */
export const GAME_START_CENTS = 333820;

export const EXAMPLE_MONTH: readonly (readonly [string, number])[] = [
  ["Aluguel", 185000],
  ["Feira", 16430],
  ["Posto", 12000],
  ["Streaming", 3990],
  ["Farmácia", 4280],
  ["Mercado", 21845],
  ["Jantar", 18640],
  ["Pizzaria", 7200],
  ["Loja de roupas", 34990],
  ["Posto", 11000],
  ["Delivery", 7890],
  ["Mercado", 18720],
  ["Cinema", 6400],
  ["Bar", 14200],
  ["Padaria", 2350],
  ["Presentes", 42000],
  ["Mercado", 14690],
  ["Loja online", 28990],
  ["Tênis", 12990],
  ["Passeio", 21000],
  ["Almoço", 5800],
  ["Delivery", 9650],
  ["Mercado", 9235],
  ["Padaria", 1890],
];

export const MONTH_TOTALS = EXAMPLE_MONTH.reduce<number[]>(
  (all, [, cents]) => [...all, all[all.length - 1] + cents],
  [0],
);
export const MONTH_TOTAL_CENTS = MONTH_TOTALS[MONTH_TOTALS.length - 1];
export const ESSENTIAL_CENTS = 297440;
export const EXTRA_CENTS = MONTH_TOTAL_CENTS - ESSENTIAL_CENTS;

export const brl = (cents: number) =>
  "R$ " +
  (cents / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const dayLabel = (day: number) => `Mês de exemplo, dia ${day}`;
export const spentLabel = (day: number) => {
  const [name, cents] = EXAMPLE_MONTH[day - 1];
  return `${name}, ${brl(cents)}`;
};
