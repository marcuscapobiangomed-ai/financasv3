import type { FinanceEntry } from "@/lib/types";

export type ImportFileKind = "csv" | "pdf" | "image";
export type ExtractionMethod = "csv" | "pdf-text" | "ocr";
export type ImportJobStatus = "queued" | "extracting" | "interpreting" | "ready" | "warning" | "error";

export type ExtractedPage = {
  page: number;
  text: string;
  method: "pdf-text" | "ocr";
  confidence?: number;
};

export type ExtractedDocument = {
  id: string;
  fileName: string;
  fileKind: ImportFileKind;
  fileHash: string;
  method: ExtractionMethod;
  text: string;
  pages: ExtractedPage[];
  warnings: string[];
};

export type ImportJob = {
  id: string;
  fileName: string;
  fileKind: ImportFileKind;
  status: ImportJobStatus;
  progress: number;
  message: string;
  method?: ExtractionMethod;
  extractedCharacters?: number;
  warnings: string[];
  error?: string;
};

export type InterpretedImport = {
  documentType: "credit_card_invoice" | "bank_statement" | "receipt" | "transactions" | "unknown";
  issuer?: string | null;
  cardLastDigits?: string | null;
  referenceMonth?: string | null;
  dueDate?: string | null;
  officialTotal?: number | null;
  entries: Array<Partial<FinanceEntry> & {
    sourcePage?: number;
    confidence?: number;
    warnings?: string[];
  }>;
  warnings: string[];
};

export type ImportProcessResult = {
  document: ExtractedDocument;
  interpretation: InterpretedImport;
};
