import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 60;

const requestSchema = z.object({
  fileName: z.string().min(1).max(255),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/),
  text: z.string().min(1).max(150_000),
});

const entrySchema = z.object({
  title: z.string().min(1),
  amount: z.number().positive(),
  kind: z.enum(["income", "expense"]).default("expense"),
  dueDate: z.string().nullable().optional(),
  purchaseDate: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  account: z.string().nullable().optional(),
  installmentNumber: z.number().int().positive().nullable().optional(),
  installmentTotal: z.number().int().positive().nullable().optional(),
  transactionType: z.enum(["purchase", "iof", "fee", "refund", "invoice_payment"]).nullable().optional(),
  sourcePage: z.number().int().positive().nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  warnings: z.array(z.string()).optional().default([]),
});

const interpretationSchema = z.object({
  documentType: z.enum(["credit_card_invoice", "bank_statement", "receipt", "transactions", "unknown"]),
  issuer: z.string().nullable().optional(),
  cardLastDigits: z.string().nullable().optional(),
  referenceMonth: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  officialTotal: z.number().nonnegative().nullable().optional(),
  entries: z.array(entrySchema).max(500),
  warnings: z.array(z.string()).optional().default([]),
});

async function isAuthorized(request: NextRequest) {
  if (process.env.NODE_ENV !== "production" || process.env.REQUIRE_IMPORT_AUTH === "false") return true;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!url || !anonKey || !token) return false;
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.getUser(token);
  return !error && Boolean(data.user);
}

function extractJson(content: string) {
  const cleaned = content.trim().replace(/^```json\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned) as unknown;
}

export async function POST(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: "Faça login para interpretar documentos com a API." }, { status: 401 });
  }
  if (!process.env.DEEPSEEK_API_KEY) {
    return NextResponse.json({ error: "DEEPSEEK_API_KEY não está configurada no servidor." }, { status: 503 });
  }

  try {
    const body = requestSchema.parse(await request.json());
    const today = new Date().toISOString().slice(0, 10);
    const prompt = `Você é um extrator financeiro brasileiro. Analise APENAS o texto fornecido e devolva JSON.

REGRAS:
- Não invente transações nem valores. Campo desconhecido deve ser null.
- Valores devem ser números positivos em reais, sem "R$".
- Datas devem usar YYYY-MM-DD. Hoje é ${today}.
- Em fatura de cartão, compras são expense mesmo quando aparecem com sinal negativo.
- Pagamento de fatura é transactionType "invoice_payment" e não deve ser confundido com compra.
- Estorno é "refund", IOF é "iof" e tarifa é "fee".
- Preserve parcelas como installmentNumber e installmentTotal.
- sourcePage deve apontar para a marca [PÁGINA N].
- confidence varia de 0 a 1.
- O JSON deve seguir exatamente este formato:
{
  "documentType": "credit_card_invoice|bank_statement|receipt|transactions|unknown",
  "issuer": null,
  "cardLastDigits": null,
  "referenceMonth": "YYYY-MM ou null",
  "dueDate": "YYYY-MM-DD ou null",
  "officialTotal": 0,
  "entries": [{
    "title": "descrição",
    "amount": 0,
    "kind": "expense|income",
    "dueDate": "YYYY-MM-DD ou null",
    "purchaseDate": "YYYY-MM-DD ou null",
    "category": "categoria ou null",
    "account": "conta/cartão ou null",
    "installmentNumber": null,
    "installmentTotal": null,
    "transactionType": "purchase|iof|fee|refund|invoice_payment ou null",
    "sourcePage": 1,
    "confidence": 0.9,
    "warnings": []
  }],
  "warnings": []
}

ARQUIVO: ${body.fileName}
HASH: ${body.fileHash}

TEXTO EXTRAÍDO:
${body.text}`;

    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || "deepseek-v4-flash",
        messages: [
          { role: "system", content: "Extraia dados financeiros e responda somente com JSON válido." },
          { role: "user", content: prompt },
        ],
        response_format: { type: "json_object" },
        thinking: { type: "disabled" },
        max_tokens: 16_000,
      }),
      signal: AbortSignal.timeout(55_000),
    });

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      return NextResponse.json({ error: `DeepSeek recusou a interpretação (${response.status}).`, detail }, { status: 502 });
    }

    const completion = await response.json();
    const content = completion?.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json({ error: "O DeepSeek retornou uma resposta vazia. Tente novamente." }, { status: 502 });
    }
    const parsed = interpretationSchema.parse(extractJson(content));
    const identifiedSubtotalCents = parsed.entries
      .filter((entry) => entry.kind === "expense" && entry.transactionType !== "invoice_payment")
      .reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0);
    const identifiedSubtotal = identifiedSubtotalCents / 100;
    const difference = parsed.officialTotal == null
      ? null
      : (Math.round(parsed.officialTotal * 100) - identifiedSubtotalCents) / 100;

    return NextResponse.json({ ...parsed, identifiedSubtotal, difference });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "O documento ou a resposta da IA não segue o formato esperado.", issues: error.issues }, { status: 422 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha inesperada na interpretação." }, { status: 500 });
  }
}
