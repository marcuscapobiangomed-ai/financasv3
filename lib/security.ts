import { logger } from "./logger";

const ALLOWED_MIME_TYPES = [
  "text/csv",
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/plain",
  "application/json",
];

const MAX_FILE_SIZE = 10 * 1024 * 1024;

type ValidationResult = { valid: boolean; error?: string };

export function validateFile(file: File): ValidationResult {
  if (file.size > MAX_FILE_SIZE) {
    logger.warn("security", "File rejected — too large", { name: file.name, size: file.size });
    return { valid: false, error: `Arquivo muito grande (máx ${MAX_FILE_SIZE / 1024 / 1024} MB)` };
  }

  const ext = file.name.split(".").pop()?.toLowerCase();
  const allowedExts = ["csv", "pdf", "png", "jpg", "jpeg", "json"];
  if (!ext || !allowedExts.includes(ext)) {
    logger.warn("security", "File rejected — invalid extension", { name: file.name, ext });
    return { valid: false, error: `Tipo de arquivo não permitido (.${ext})` };
  }

  if (file.type && !ALLOWED_MIME_TYPES.includes(file.type) && file.type !== "") {
    if (!file.type.startsWith("image/")) {
      logger.warn("security", "File rejected — invalid MIME type", { name: file.name, mime: file.type });
      return { valid: false, error: "Tipo de arquivo não reconhecido" };
    }
  }

  return { valid: true };
}

export async function validateFileSignature(file: File): Promise<ValidationResult> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const startsWith = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);

  if (ext === "pdf" && !startsWith(0x25, 0x50, 0x44, 0x46, 0x2d)) {
    return { valid: false, error: "O arquivo possui extensão PDF, mas seu conteúdo não é um PDF válido." };
  }
  if (ext === "png" && !startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return { valid: false, error: "O arquivo possui extensão PNG, mas sua assinatura é inválida." };
  }
  if ((ext === "jpg" || ext === "jpeg") && !startsWith(0xff, 0xd8, 0xff)) {
    return { valid: false, error: "O arquivo possui extensão JPEG, mas sua assinatura é inválida." };
  }
  if (ext === "csv" && bytes.some((byte) => byte === 0)) {
    return { valid: false, error: "O CSV parece ser um arquivo binário ou está corrompido." };
  }

  return { valid: true };
}

export function sanitizeString(input: string): string {
  return input
    .replace(/[<>]/g, "")
    .replace(/javascript:/gi, "")
    .replace(/on\w+=/gi, "")
    .trim();
}

export function sanitizeForStorage(value: unknown): unknown {
  if (typeof value === "string") {
    return sanitizeString(value).slice(0, 5000);
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = sanitizeForStorage(v);
    }
    return result;
  }
  return value;
}

export const RATE_LIMIT = {
  maxImportsPerMinute: 5,
  maxEntriesPerImport: 500,
  maxFormSubmissionsPerMinute: 20,
};

const actionTimestamps: Record<string, number[]> = {};

export function checkRateLimit(action: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const timestamps = (actionTimestamps[action] = actionTimestamps[action] || []);
  const recent = timestamps.filter((t) => now - t < 60000);
  actionTimestamps[action] = recent;
  if (recent.length >= maxPerMinute) return false;
  recent.push(now);
  return true;
}

export function generateCsrfToken(): string {
  return crypto.randomUUID();
}
