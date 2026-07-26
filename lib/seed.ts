import type { FinanceState } from "./types";

/**
 * Estado inicial limpo para uma nova instalação ou restauração local.
 * O saldo informado pelo usuário é preservado; lançamentos e faturas ficam vazios.
 */
export const initialFinanceState: FinanceState = {
  schemaVersion: 5,
  goal: 10000,
  accounts: [
    {
      id: "cofrinho",
      name: "Cofrinho 123% CDI",
      type: "reserve",
      balance: 4805.56,
      available: false,
      note: "Saldo inicial informado pelo usuário",
    },
  ],
  entries: [],
  invoices: [],
  budgets: {},
  updatedAt: new Date().toISOString(),
};
