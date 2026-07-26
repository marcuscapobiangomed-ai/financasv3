"use client";

import type { ExtractedDocument, ExtractedPage, ImportFileKind } from "./types";
import type { PDFPageProxy } from "pdfjs-dist";

const MIN_NATIVE_TEXT_CHARS = 80;
type OcrWorker = Awaited<ReturnType<(typeof import("tesseract.js"))["createWorker"]>>;

export function getImportFileKind(file: File): ImportFileKind {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "csv") return "csv";
  if (extension === "pdf") return "pdf";
  return "image";
}

export async function hashFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function createOcrWorker(
  onProgress: (progress: number, message: string) => void,
) {
  const { createWorker } = await import("tesseract.js");
  return createWorker(["por", "eng"], undefined, {
    logger(message) {
      if (message.status === "recognizing text") {
        onProgress(Math.round((message.progress ?? 0) * 100), "Executando OCR");
      }
    },
  });
}

async function recognizeImage(worker: OcrWorker, image: File | HTMLCanvasElement) {
  const result = await worker.recognize(image);
  return {
    text: result.data.text.trim(),
    confidence: Math.round(result.data.confidence),
  };
}

async function extractImage(
  file: File,
  fileHash: string,
  onProgress: (progress: number, message: string) => void,
): Promise<ExtractedDocument> {
  const worker = await createOcrWorker(onProgress);
  const ocr = await recognizeImage(worker, file);
  await worker.terminate();
  const warnings = ocr.confidence < 70 ? [`OCR com confiança baixa (${ocr.confidence}%). Revise os lançamentos.`] : [];
  return {
    id: fileHash,
    fileName: file.name,
    fileKind: "image",
    fileHash,
    method: "ocr",
    text: `[PÁGINA 1]\n${ocr.text}`,
    pages: [{ page: 1, text: ocr.text, method: "ocr", confidence: ocr.confidence }],
    warnings,
  };
}

async function renderPageToCanvas(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Não foi possível preparar a página para OCR.");
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  return canvas;
}

async function extractPdf(
  file: File,
  fileHash: string,
  onProgress: (progress: number, message: string) => void,
): Promise<ExtractedDocument> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: ExtractedPage[] = [];
  const warnings: string[] = [];
  let usedOcr = false;
  let ocrWorker: OcrWorker | null = null;
  let currentOcrPage = 1;

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      onProgress(Math.round(((pageNumber - 1) / pdf.numPages) * 100), `Lendo página ${pageNumber} de ${pdf.numPages}`);
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const nativeText = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (nativeText.length >= MIN_NATIVE_TEXT_CHARS) {
        pages.push({ page: pageNumber, text: nativeText, method: "pdf-text" });
      } else {
        usedOcr = true;
        currentOcrPage = pageNumber;
        const canvas = await renderPageToCanvas(page);
        ocrWorker ??= await createOcrWorker((progress, message) => {
          const pageBase = (currentOcrPage - 1) / pdf.numPages;
          onProgress(Math.round((pageBase + (progress / 100) / pdf.numPages) * 100), `${message} · página ${currentOcrPage}`);
        });
        const ocr = await recognizeImage(ocrWorker, canvas);
        pages.push({ page: pageNumber, text: ocr.text, method: "ocr", confidence: ocr.confidence });
        if (ocr.confidence < 70) warnings.push(`Página ${pageNumber}: OCR com confiança baixa (${ocr.confidence}%).`);
      }
      page.cleanup();
    }
  } finally {
    await ocrWorker?.terminate();
  }

  const text = pages.map((page) => `[PÁGINA ${page.page} · ${page.method}]\n${page.text}`).join("\n\n");
  return {
    id: fileHash,
    fileName: file.name,
    fileKind: "pdf",
    fileHash,
    method: usedOcr ? "ocr" : "pdf-text",
    text,
    pages,
    warnings,
  };
}

export async function extractDocument(
  file: File,
  onProgress: (progress: number, message: string) => void,
): Promise<ExtractedDocument> {
  const fileHash = await hashFile(file);
  const kind = getImportFileKind(file);
  if (kind === "image") return extractImage(file, fileHash, onProgress);
  if (kind === "pdf") return extractPdf(file, fileHash, onProgress);
  throw new Error("CSV deve ser processado pelo extrator tabular.");
}
