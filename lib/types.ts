export type EntryKind = "income" | "expense";
export type EntryStatus =
  | "realizado"
  | "a_pagar"
  | "projetado"
  | "recebido"
  | "a_receber_confirmado"
  | "a_receber_incerto";
export type PaidBy = "me" | "father" | "shared" | "reimbursable";
export type EntryOrigin =
  | "seed"
  | "manual"
  | "csv"
  | "pdf"
  | "image"
  | "migration"
  | "recovery"
  | "recurrence";

export type DataQuality = "completo" | "parcial" | "estimado";

export type InstallmentEditScope = "single" | "current_and_next" | "all";

export type TransactionType =
  | "purchase"
  | "iof"
  | "fee"
  | "refund"
  | "invoice_payment";

export type Account = {
  id: string;
  name: string;
  type: "cash" | "reserve" | "bank" | "wallet";
  balance: number;
  available: boolean;
  note?: string;
};

export type Card = {
  id: string;
  name: string;
  brand?: "mastercard" | "visa" | "elo" | "amex" | "other";
  lastFour?: string;
  closingDay: number;
  dueDay: number;
  creditLimit?: number;
  paymentAccountId?: string;
  color?: string;
  status: "active" | "inactive";
};

export type FinanceEntry = {
  id: string;
  title: string;
  amount: number;
  kind: EntryKind;
  dueDate: string;
  status: EntryStatus;
  category: string;
  source?: string;
  account?: string;
  /** Stable card reference when the entry came from a credit-card invoice. */
  cardId?: string;
  paidBy?: PaidBy;
  recurring?: boolean;
  installment?: string;
  estimatedDate?: boolean;
  note?: string;
  purchaseDate?: string;
  invoiceMonth?: string;
  invoiceId?: string;
  transactionType?: TransactionType;
  installmentNumber?: number;
  installmentTotal?: number;
  includeInSpending?: boolean;
  paymentDate?: string;
  dataQuality?: DataQuality;
  isOfficial?: boolean;
  origin?: EntryOrigin;
};

export type Invoice = {
  id: string;
  cardId: string;
  /** Stable card entity reference; cardId remains the display name for legacy data. */
  cardRefId?: string;
  referenceMonth: string;
  closingDate: string;
  dueDate: string;
  officialTotal?: number;
  identifiedSubtotal: number;
  status: "open" | "closed" | "paid" | "partial";
  dataQuality: "completo" | "parcial" | "estimado";
  sourceFileId?: string;
};

export type FinanceState = {
  goal: number;
  accounts: Account[];
  cards?: Card[];
  entries: FinanceEntry[];
  budgets?: Record<string, number>;
  invoices?: Invoice[];
  updatedAt: string;
  schemaVersion?: number;
};

export type ViewKey = "overview" | "receivables" | "cards" | "spending" | "goal" | "imports" | "tools" | "logs" | "quality" | "corrections" | "recovery_diagnostics" | "all_entries" | "calculation_audit";

export type InvoiceView = {
  id: string;
  card: string;
  month: string;
  closingDate: string;
  dueDate: string;
  officialTotal?: number;
  identifiedSubtotal: number;
  paidAmount: number;
  status: "open" | "closed" | "paid" | "partial";
  entries: FinanceEntry[];
  dataQuality: DataQuality;
};
