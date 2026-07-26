import { describe, expect, it } from "vitest";
import { buildInvoiceView } from "../lib/invoice";
import type { FinanceState } from "../lib/types";

const baseState: FinanceState = {
  schemaVersion: 5,
  goal: 10000,
  accounts: [],
  entries: [
    { id: "entry-1", title: "Compra", amount: 120, kind: "expense", dueDate: "2026-08-10", account: "Nome antigo", cardId: "card-1", invoiceMonth: "2026-08", status: "a_pagar", category: "Compras" },
  ],
  invoices: [{ id: "invoice-1", cardId: "Nome antigo", cardRefId: "card-1", referenceMonth: "2026-08", closingDate: "2026-07-31", dueDate: "2026-08-10", identifiedSubtotal: 120, status: "partial", dataQuality: "parcial" }],
  updatedAt: "2026-07-26T00:00:00.000Z",
};

describe("stable card links", () => {
  it("keeps the invoice linked after the card display name changes", () => {
    const view = buildInvoiceView(baseState, "Nome novo", "2026-08", "card-1");

    expect(view.entries).toHaveLength(1);
    expect(view.identifiedSubtotal).toBe(120);
    expect(view.status).toBe("partial");
  });
});
