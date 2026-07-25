import { describe, it, expect } from "vitest";
import { initialFinanceState } from "../lib/seed";
import { selectInvoiceTotal, selectAllCardPurchases, selectFutureCardInstallments, selectInvoiceEntries } from "../lib/selectors";
import { buildInvoiceView } from "../lib/invoice";

describe("Estado inicial limpo", () => {
  it("preserva somente o saldo inicial informado", () => {
    expect(initialFinanceState.accounts).toHaveLength(1);
    expect(initialFinanceState.accounts[0]).toMatchObject({
      id: "cofrinho",
      balance: 4805.56,
      available: false,
    });
  });

  it("começa sem lançamentos, faturas ou orçamentos", () => {
    expect(initialFinanceState.entries).toEqual([]);
    expect(initialFinanceState.invoices).toEqual([]);
    expect(initialFinanceState.budgets).toEqual({});
  });

  it("mantém as consultas de cartões consistentes com a base vazia", () => {
    expect(selectInvoiceTotal(initialFinanceState, "Unicred", "2026-08")).toBe(0);
    expect(selectInvoiceTotal(initialFinanceState, "Nubank", "2026-08")).toBe(0);
    expect(selectAllCardPurchases(initialFinanceState)).toBe(0);
    expect(selectFutureCardInstallments(initialFinanceState)).toBe(0);
    expect(selectInvoiceEntries(initialFinanceState, "Unicred", "2026-08")).toEqual([]);
    expect(selectInvoiceEntries(initialFinanceState, "Nubank", "2026-08")).toEqual([]);
  });

  it("exibe faturas vazias quando não existem dados importados", () => {
    const unicredView = buildInvoiceView(initialFinanceState, "Unicred", "2026-08");
    const nubankView = buildInvoiceView(initialFinanceState, "Nubank", "2026-08");

    expect(unicredView.identifiedSubtotal).toBe(0);
    expect(nubankView.identifiedSubtotal).toBe(0);
    expect(unicredView.entries).toEqual([]);
    expect(nubankView.entries).toEqual([]);
    expect(unicredView.status).toBe("open");
    expect(nubankView.status).toBe("open");
  });
});
