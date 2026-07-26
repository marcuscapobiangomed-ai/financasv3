import Papa from "papaparse";
import type { FinanceEntry } from "@/lib/types";

type CsvRecord = Record<string, string>;

const HEADER_ALIASES = {
  title: ["descricao", "descrição", "description", "estabelecimento", "historico", "histórico", "merchant", "lançamento"],
  amount: ["valor", "amount", "total", "valor r$", "valor (r$)"],
  date: ["data", "date", "data da compra", "data compra", "vencimento"],
  type: ["tipo", "type", "natureza", "debito/credito", "débito/crédito"],
  category: ["categoria", "category"],
  account: ["conta", "account", "cartao", "cartão"],
} as const;

function normalizeHeader(value: string) {
  return value.replace(/^\uFEFF/, "").trim().toLocaleLowerCase("pt-BR");
}

function pick(record: CsvRecord, aliases: readonly string[]) {
  for (const alias of aliases) {
    const value = record[alias];
    if (value !== undefined && value !== "") return value;
  }
  return "";
}

export function parseBrazilianAmount(value: string): number | null {
  const clean = value.trim().replace(/\s/g, "").replace(/[R$]/gi, "");
  if (!clean) return null;
  const negative = /^\(.*\)$/.test(clean) || clean.startsWith("-");
  const unsigned = clean.replace(/[()-]/g, "");
  const normalized = unsigned.includes(",")
    ? unsigned.replace(/\./g, "").replace(",", ".")
    : unsigned;
  const parsed = Number(normalized.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

export function normalizeImportDate(value: string): string | null {
  const clean = value.trim();
  if (!clean) return null;
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = clean.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/);
  if (!br) return null;
  const year = br[3].length === 2 ? `20${br[3]}` : br[3];
  return `${year}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`;
}

function inferKind(rawType: string): FinanceEntry["kind"] {
  const type = rawType.toLocaleLowerCase("pt-BR");
  if (/(receita|entrada|cr[eé]dito|credit|income)/.test(type)) return "income";
  if (/(despesa|sa[ií]da|d[eé]bito|debit|compra|expense)/.test(type)) return "expense";
  // Sem uma coluna explícita, adotamos despesa: é o padrão mais seguro para faturas.
  // O sinal não é confiável entre bancos e nunca deve sozinho transformar compra em renda.
  return "expense";
}

export function parseCsvFile(file: File, fallbackDate: string): Promise<{
  entries: Array<Partial<FinanceEntry>>;
  warnings: string[];
}> {
  return new Promise((resolve, reject) => {
    Papa.parse<CsvRecord>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: normalizeHeader,
      complete(results) {
        const warnings = results.errors.slice(0, 10).map((error) =>
          `Linha ${(error.row ?? 0) + 2}: ${error.message}`
        );
        const entries = results.data.flatMap((record) => {
          const rawTitle = pick(record, HEADER_ALIASES.title).trim();
          const rawAmount = parseBrazilianAmount(pick(record, HEADER_ALIASES.amount));
          if (!rawTitle || rawAmount === null || rawAmount === 0) return [];
          const kind = inferKind(pick(record, HEADER_ALIASES.type));
          return [{
            title: rawTitle,
            amount: Math.abs(rawAmount),
            kind,
            dueDate: normalizeImportDate(pick(record, HEADER_ALIASES.date)) ?? fallbackDate,
            category: pick(record, HEADER_ALIASES.category) || "Outros",
            account: pick(record, HEADER_ALIASES.account) || "Importado",
            status: kind === "income" ? "a_receber_confirmado" as const : "a_pagar" as const,
            paidBy: "me" as const,
            origin: "csv" as const,
            dataQuality: "completo" as const,
            isOfficial: true,
          }];
        });
        if (!entries.length) warnings.push("Nenhuma linha com descrição e valor reconhecíveis foi encontrada.");
        resolve({ entries, warnings });
      },
      error(error) {
        reject(error);
      },
    });
  });
}
