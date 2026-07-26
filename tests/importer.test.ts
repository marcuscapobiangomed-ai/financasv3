import { describe, expect, it } from "vitest";
import { normalizeImportDate, parseBrazilianAmount } from "../lib/importer/csv";
import { validateFileSignature } from "../lib/security";

describe("importer normalization", () => {
  it("normalizes Brazilian and international monetary values", () => {
    expect(parseBrazilianAmount("R$ 1.234,56")).toBe(1234.56);
    expect(parseBrazilianAmount("(89,90)")).toBe(-89.9);
    expect(parseBrazilianAmount("-12.50")).toBe(-12.5);
  });

  it("normalizes supported invoice dates", () => {
    expect(normalizeImportDate("25/07/2026")).toBe("2026-07-25");
    expect(normalizeImportDate("5.7.26")).toBe("2026-07-05");
    expect(normalizeImportDate("2026-07-25")).toBe("2026-07-25");
    expect(normalizeImportDate("sem data")).toBeNull();
  });
});

describe("importer file signatures", () => {
  it("accepts valid signatures and rejects disguised files", async () => {
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], "invoice.pdf", { type: "application/pdf" });
    const fakePdf = new File(["not a pdf"], "invoice.pdf", { type: "application/pdf" });
    const csv = new File(["data;descricao;valor\n2026-07-25;Teste;10"], "invoice.csv", { type: "text/csv" });

    expect((await validateFileSignature(pdf)).valid).toBe(true);
    expect((await validateFileSignature(fakePdf)).valid).toBe(false);
    expect((await validateFileSignature(csv)).valid).toBe(true);
  });
});
