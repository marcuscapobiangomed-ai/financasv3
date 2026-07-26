import type { FinanceRepository } from "./finance-repository";
import type { FinanceState, FinanceEntry, Invoice, Card } from "../types";
import { supabase } from "../supabase";

export class SupabaseFinanceRepository implements FinanceRepository {
  userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  async loadState(): Promise<FinanceState> {
    // 1. Meta do perfil
    const { data: profile } = await supabase
      .from("profiles")
      .select("goal")
      .eq("id", this.userId)
      .maybeSingle();

    const goal = profile ? Number(profile.goal) / 100 : 10000;

    // 2. Contas
    const { data: accountsData } = await supabase
      .from("accounts")
      .select("*")
      .eq("user_id", this.userId);

    const accounts = (accountsData || []).map((a: any) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      balance: Number(a.balance_cents) / 100,
      available: a.available,
      note: a.note || undefined,
    }));

    // 3. Cartões
    const { data: cardsData } = await supabase
      .from("cards")
      .select("*")
      .eq("user_id", this.userId);

    const cards: Card[] = (cardsData || []).map((card: any) => ({
      id: card.id,
      name: card.name,
      brand: card.brand || "other",
      lastFour: card.last_four || undefined,
      closingDay: Number(card.closing_day),
      dueDay: Number(card.due_day),
      creditLimit: card.credit_limit_cents == null ? undefined : Number(card.credit_limit_cents) / 100,
      paymentAccountId: card.payment_account_id || undefined,
      color: card.color || undefined,
      status: card.status === "inactive" ? "inactive" : "active",
    }));

    // 4. Faturas
    const { data: invoicesData } = await supabase
      .from("invoices")
      .select("*")
      .eq("user_id", this.userId);

    const invoices: Invoice[] = (invoicesData || []).map((i: any) => ({
      id: i.id,
      cardId: i.card_id,
      cardRefId: i.card_ref_id || undefined,
      referenceMonth: i.reference_month,
      closingDate: i.closing_date || "",
      dueDate: i.due_date || "",
      officialTotal: Number(i.official_total_cents) / 100,
      identifiedSubtotal: Number(i.subtotal_identified_cents) / 100,
      status: (i.status as "open" | "closed" | "paid" | "partial") || "open",
      dataQuality: (i.data_quality as "completo" | "parcial" | "estimado") || "parcial",
      sourceFileId: i.source_file_id || undefined,
    }));

    // 4. Lançamentos
    const { data: transactionsData } = await supabase
      .from("transactions")
      .select("*")
      .eq("user_id", this.userId)
      .is("deleted_at", null);

    const entries: FinanceEntry[] = (transactionsData || []).map((t: any) => ({
      id: t.id,
      title: t.title,
      amount: Number(t.amount_cents) / 100,
      kind: t.kind as "income" | "expense",
      dueDate: t.due_date,
      paymentDate: t.payment_date || undefined,
      status: t.status as any,
      category: t.category,
      account: t.account_id || undefined,
      cardId: t.card_id || undefined,
      paidBy: t.paid_by as "me" | "father",
      origin: t.origin as any,
      dataQuality: t.data_quality as any,
      isOfficial: t.is_official,
      note: t.notes || undefined,
      purchaseDate: t.purchase_date || undefined,
      invoiceMonth: t.invoice_month || undefined,
      invoiceId: t.invoice_id || undefined,
      transactionType: t.transaction_type as any || undefined,
      installmentNumber: t.installment_number != null ? Number(t.installment_number) : undefined,
      installmentTotal: t.installment_total != null ? Number(t.installment_total) : undefined,
      includeInSpending: t.include_in_spending !== false,
      installment: t.installment || undefined,
    }));

    const effectiveCards = cards.length > 0 ? cards : Array.from(new Set([
      ...invoices.map((invoice) => invoice.cardId),
      ...entries
        .filter((entry) => entry.account && (entry.invoiceMonth || entry.installment || entry.transactionType === "invoice_payment"))
        .map((entry) => entry.account!),
    ])).map((name, index): Card => ({
      id: `legacy-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name,
      brand: "other",
      closingDay: 1,
      dueDay: name.toLowerCase() === "unicred" ? 11 : 10,
      color: index % 2 === 0 ? "#7c3aed" : "#0891b2",
      status: "active",
    }));

    return {
      schemaVersion: 4,
      goal,
      accounts,
      cards: effectiveCards,
      entries,
      invoices,
      updatedAt: new Date().toISOString(),
    };
  }

  async saveState(state: FinanceState): Promise<void> {
    const now = new Date().toISOString();

    // Helper: lança erro se Supabase retornar error
    const check = (error: any, ctx: string) => {
      if (error) throw new Error(`[Supabase] ${ctx}: ${error.message || JSON.stringify(error)}`);
    };

    // 1. Meta / perfil
    const { error: profileErr } = await supabase
      .from("profiles")
      .upsert([{ id: this.userId, goal: Math.round(state.goal * 100), updated_at: now }]);
    check(profileErr, "profiles.upsert");

    // 2. Contas
    if (state.accounts.length > 0) {
      const { error: accErr } = await supabase.from("accounts").upsert(
        state.accounts.map((a) => ({
          id: a.id,
          user_id: this.userId,
          name: a.name,
          type: a.type,
          balance_cents: Math.round(a.balance * 100),
          available: a.available,
          note: a.note || null,
          updated_at: now,
        }))
      );
      check(accErr, "accounts.upsert");
    }

    // 3. Cartões
    if (state.cards) {
      if (state.cards.length > 0) {
        const { error: cardsErr } = await supabase.from("cards").upsert(
          state.cards.map((card) => ({
            id: card.id,
            user_id: this.userId,
            name: card.name,
            brand: card.brand || "other",
            last_four: card.lastFour || null,
            closing_day: card.closingDay,
            due_day: card.dueDay,
            credit_limit_cents: card.creditLimit == null ? null : Math.round(card.creditLimit * 100),
            payment_account_id: card.paymentAccountId || null,
            color: card.color || null,
            status: card.status,
            updated_at: now,
          }))
        );
        check(cardsErr, "cards.upsert");
      }

      const { data: remoteCards, error: cardsListErr } = await supabase
        .from("cards")
        .select("id")
        .eq("user_id", this.userId);
      check(cardsListErr, "cards.select(ids)");
      const activeCardIds = new Set(state.cards.map((card) => card.id));
      const removedCardIds = (remoteCards || [])
        .map((card: { id: string }) => card.id)
        .filter((id: string) => !activeCardIds.has(id));
      if (removedCardIds.length > 0) {
        const { error: cardsDeleteErr } = await supabase
          .from("cards")
          .delete()
          .eq("user_id", this.userId)
          .in("id", removedCardIds);
        check(cardsDeleteErr, "cards.delete removidos");
      }
    }

    // 4. Faturas
    if (state.invoices && state.invoices.length > 0) {
      const { error: invErr } = await supabase.from("invoices").upsert(
        state.invoices.map((i) => ({
          id: i.id,
        card_id: i.cardId,
          card_ref_id: i.cardRefId || null,
          user_id: this.userId,
          reference_month: i.referenceMonth,
          closing_date: i.closingDate || null,
          due_date: i.dueDate || null,
          official_total_cents: Math.round((i.officialTotal ?? 0) * 100),
          subtotal_identified_cents: Math.round(i.identifiedSubtotal * 100),
          status: i.status,
          data_quality: i.dataQuality,
          source_file_id: i.sourceFileId || null,
          updated_at: now,
        }))
      );
      check(invErr, "invoices.upsert");
    }

    // 5. Lançamentos em lotes de 100
    if (state.entries.length > 0) {
      const BATCH = 100;
      const rows = state.entries.map((e) => ({
        id: e.id,
        user_id: this.userId,
        title: e.title,
        amount_cents: Math.round(e.amount * 100),
        kind: e.kind,
        due_date: e.dueDate,
        payment_date: e.paymentDate || null,
        status: e.status,
        category: e.category,
        account_id: e.account || null,
        card_id: e.cardId || null,
        paid_by: e.paidBy,
        origin: e.origin,
        data_quality: e.dataQuality || "high",
        is_official: e.isOfficial,
        notes: e.note || null,
        purchase_date: e.purchaseDate || null,
        invoice_month: e.invoiceMonth || null,
        invoice_id: e.invoiceId || null,
        transaction_type: e.transactionType || null,
        installment_number: e.installmentNumber ?? null,
        installment_total: e.installmentTotal ?? null,
        include_in_spending: e.includeInSpending !== false,
        installment: e.installment || null,
        updated_at: now,
      }));

      for (let i = 0; i < rows.length; i += BATCH) {
        const { error: txErr } = await supabase
          .from("transactions")
          .upsert(rows.slice(i, i + BATCH));
        check(txErr, `transactions.upsert lote ${Math.floor(i / BATCH) + 1}`);
      }

      // 5. Exclusão lógica de entradas removidas localmente
      const activeIds = state.entries.map((e) => e.id);
      const { data: remoteActive, error: listErr } = await supabase
        .from("transactions")
        .select("id")
        .eq("user_id", this.userId)
        .is("deleted_at", null);
      check(listErr, "transactions.select(ids)");

      const remoteIds = (remoteActive || []).map((r: any) => r.id);
      const toDelete = remoteIds.filter((id: string) => !activeIds.includes(id));

      if (toDelete.length > 0) {
        const { error: delErr } = await supabase
          .from("transactions")
          .update({ deleted_at: new Date().toISOString() })
          .eq("user_id", this.userId)
          .in("id", toDelete);
        check(delErr, "transactions.soft-delete");
      }
    }
  }

  async createBackup(state: FinanceState, label?: string) {
    const { createBackup: localCreate } = await import("../backup");
    return localCreate(state, label);
  }

  async restoreBackup(backupId: string): Promise<FinanceState | null> {
    const { restoreFromBackup } = await import("../backup");
    return restoreFromBackup(backupId);
  }

  async loadBackupList() {
    const { loadBackupList } = await import("../backup");
    return loadBackupList();
  }
}
