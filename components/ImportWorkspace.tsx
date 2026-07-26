"use client";

import { ChangeEvent, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, FileSearch, FileSpreadsheet, LoaderCircle, ShieldCheck, Trash2, Upload } from "lucide-react";
import type { FinanceEntry } from "@/lib/types";
import { validateFile, validateFileSignature } from "@/lib/security";
import { saveImportChunk } from "@/lib/fault-tolerance";
import { parseCsvFile } from "@/lib/importer/csv";
import { extractDocument, getImportFileKind, hashFile } from "@/lib/importer/extract-client";
import type { ImportJob, InterpretedImport } from "@/lib/importer/types";
import { supabase } from "@/lib/supabase";

type InterpretationSummary = {
  fileName: string;
  officialTotal?: number | null;
  identifiedSubtotal?: number | null;
  difference?: number | null;
  warnings: string[];
};

type Props = {
  importPreview: Array<Partial<FinanceEntry>>;
  setImportPreview: React.Dispatch<React.SetStateAction<Array<Partial<FinanceEntry>>>>;
  confirmImport: () => void;
  today: string;
  onToast: (message: string, type: "success" | "danger" | "info" | "neutral") => void;
};

function jobLabel(job: ImportJob) {
  if (job.status === "ready") return "Pronto para revisão";
  if (job.status === "warning") return "Concluído com ressalvas";
  if (job.status === "error") return "Falha";
  return job.message;
}

export function ImportWorkspace({ importPreview, setImportPreview, confirmImport, today, onToast }: Props) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [summaries, setSummaries] = useState<InterpretationSummary[]>([]);
  const [processing, setProcessing] = useState(false);
  const processedHashes = useRef(new Set<string>());

  const totals = useMemo(() => ({
    entries: importPreview.length,
    amount: importPreview.reduce((sum, entry) => sum + Number(entry.amount ?? 0), 0),
    review: importPreview.filter((entry) => entry.dataQuality !== "completo").length,
  }), [importPreview]);

  function updateJob(id: string, patch: Partial<ImportJob>) {
    setJobs((current) => current.map((job) => job.id === id ? { ...job, ...patch } : job));
  }

  async function interpretDocument(fileName: string, fileHash: string, text: string) {
    const { data } = await supabase.auth.getSession();
    const response = await fetch("/api/import/interpret", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(data.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {}),
      },
      body: JSON.stringify({ fileName, fileHash, text }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não foi possível interpretar o documento.");
    return result as InterpretedImport & { identifiedSubtotal?: number; difference?: number | null };
  }

  async function processFile(file: File, job: ImportJob) {
    let claimedHash: string | null = null;
    try {
      updateJob(job.id, { status: "extracting", progress: 2, message: "Validando arquivo" });
      const validation = validateFile(file);
      if (!validation.valid) throw new Error(validation.error);
      const signatureValidation = await validateFileSignature(file);
      if (!signatureValidation.valid) throw new Error(signatureValidation.error);
      const fileHash = await hashFile(file);
      if (processedHashes.current.has(fileHash)) {
        throw new Error("Este arquivo já foi adicionado nesta sessão.");
      }
      processedHashes.current.add(fileHash);
      claimedHash = fileHash;

      if (job.fileKind === "csv") {
        const parsed = await parseCsvFile(file, today);
        const entries = parsed.entries.map((entry) => ({ ...entry, source: file.name }));
        setImportPreview((current) => {
          const next = [...current, ...entries];
          saveImportChunk(next);
          return next;
        });
        updateJob(job.id, {
          id: fileHash,
          status: parsed.warnings.length ? "warning" : "ready",
          progress: 100,
          message: `${entries.length} lançamentos encontrados`,
          method: "csv",
          warnings: parsed.warnings,
        });
        return;
      }

      const document = await extractDocument(file, (progress, message) => {
        updateJob(job.id, { status: "extracting", progress: Math.max(3, Math.min(82, progress * 0.82)), message });
      });
      updateJob(job.id, {
        status: "interpreting",
        progress: 86,
        message: "DeepSeek está estruturando os lançamentos",
        method: document.method,
        extractedCharacters: document.text.length,
        warnings: document.warnings,
      });
      const interpreted = await interpretDocument(file.name, document.fileHash, document.text);
      const entries: Array<Partial<FinanceEntry>> = interpreted.entries.map((entry) => ({
        title: entry.title,
        amount: entry.amount,
        kind: entry.kind ?? "expense",
        dueDate: entry.dueDate || interpreted.dueDate || today,
        purchaseDate: entry.purchaseDate || undefined,
        category: entry.category || "Outros",
        account: entry.account || interpreted.issuer || "Importado",
        status: entry.kind === "income" ? "a_receber_confirmado" : "a_pagar",
        paidBy: "me",
        installment: entry.installmentNumber && entry.installmentTotal
          ? `${entry.installmentNumber}/${entry.installmentTotal}`
          : undefined,
        installmentNumber: entry.installmentNumber || undefined,
        installmentTotal: entry.installmentTotal || undefined,
        transactionType: entry.transactionType || undefined,
        invoiceMonth: interpreted.referenceMonth || undefined,
        source: file.name,
        note: [
          entry.sourcePage ? `Página ${entry.sourcePage}` : "",
          entry.confidence != null ? `Confiança da IA: ${Math.round(entry.confidence * 100)}%` : "",
          ...(entry.warnings ?? []),
        ].filter(Boolean).join(" · "),
        dataQuality: entry.confidence != null && entry.confidence < 0.8 ? "parcial" : "completo",
        isOfficial: true,
        origin: document.fileKind === "pdf" ? "pdf" : "image",
      }));
      const warnings = [...document.warnings, ...interpreted.warnings];
      if (interpreted.difference != null && Math.abs(interpreted.difference) >= 0.01) {
        warnings.push(`Diferença de R$ ${Math.abs(interpreted.difference).toFixed(2).replace(".", ",")} entre o total oficial e o identificado.`);
      }
      setImportPreview((current) => {
        const next = [...current, ...entries];
        saveImportChunk(next);
        return next;
      });
      setSummaries((current) => [...current, {
        fileName: file.name,
        officialTotal: interpreted.officialTotal,
        identifiedSubtotal: interpreted.identifiedSubtotal,
        difference: interpreted.difference,
        warnings,
      }]);
      updateJob(job.id, {
        id: document.fileHash,
        status: warnings.length ? "warning" : "ready",
        progress: 100,
        message: `${entries.length} lançamentos encontrados`,
        warnings,
      });
    } catch (error) {
      if (claimedHash) processedHashes.current.delete(claimedHash);
      updateJob(job.id, {
        status: "error",
        progress: 100,
        message: "Não foi possível processar",
        error: error instanceof Error ? error.message : "Erro inesperado.",
      });
    }
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || processing) return;
    const newJobs = files.map((file) => ({
      id: crypto.randomUUID(),
      fileName: file.name,
      fileKind: getImportFileKind(file),
      status: "queued" as const,
      progress: 0,
      message: "Na fila",
      warnings: [],
    }));
    setJobs((current) => [...newJobs, ...current]);
    setProcessing(true);
    for (let index = 0; index < files.length; index++) {
      await processFile(files[index], newJobs[index]);
    }
    setProcessing(false);
    onToast("Processamento concluído. Revise os lançamentos antes de confirmar.", "info");
  }

  return (
    <>
      <section className="decision-hero compact-hero">
        <div>
          <span className="eyebrow"><FileSearch size={16} /> Importação inteligente</span>
          <h2>Do arquivo ao lançamento, com conferência antes de salvar.</h2>
          <p>CSV é lido diretamente. PDFs e imagens são convertidos em texto no seu navegador e somente o texto extraído segue para o DeepSeek.</p>
        </div>
        <label className="upload-button" aria-disabled={processing}>
          {processing ? <LoaderCircle className="spin" size={22} /> : <Upload size={22} />}
          <span>{processing ? "Processando…" : "Selecionar arquivos"}</span>
          <small>CSV, PDF, PNG ou JPG · até 10 MB</small>
          <input disabled={processing} type="file" multiple accept=".csv,.pdf,.png,.jpg,.jpeg" onChange={handleFiles} />
        </label>
      </section>

      {jobs.length > 0 && (
        <section className="panel import-pipeline-panel">
          <div className="panel-heading"><div><span>Pipeline</span><h3>Processamento dos arquivos</h3></div><FileSpreadsheet size={20} /></div>
          <div className="import-job-list">
            {jobs.map((job) => (
              <div className={`import-job import-job-${job.status}`} key={job.id}>
                <div className="import-job-top">
                  <div><strong>{job.fileName}</strong><small>{job.method ? `${job.method} · ` : ""}{jobLabel(job)}</small></div>
                  <span>{Math.round(job.progress)}%</span>
                </div>
                <div className="import-progress"><span style={{ width: `${job.progress}%` }} /></div>
                {job.error && <p className="import-error"><AlertTriangle size={14} />{job.error}</p>}
                {job.warnings.map((warning, index) => <p className="import-warning" key={index}><AlertTriangle size={14} />{warning}</p>)}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="import-metrics">
        <article><span>Lançamentos</span><strong>{totals.entries}</strong></article>
        <article><span>Total identificado</span><strong>{new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(totals.amount)}</strong></article>
        <article><span>Precisam de atenção</span><strong>{totals.review}</strong></article>
      </section>

      {summaries.map((summary) => (
        <section className="panel import-reconciliation" key={summary.fileName}>
          <div><span>Conciliação</span><h3>{summary.fileName}</h3></div>
          <div className="reconciliation-values">
            <span>Oficial <strong>{summary.officialTotal == null ? "Não identificado" : `R$ ${summary.officialTotal.toFixed(2).replace(".", ",")}`}</strong></span>
            <span>Itens <strong>{summary.identifiedSubtotal == null ? "—" : `R$ ${summary.identifiedSubtotal.toFixed(2).replace(".", ",")}`}</strong></span>
            <span>Diferença <strong>{summary.difference == null ? "—" : `R$ ${summary.difference.toFixed(2).replace(".", ",")}`}</strong></span>
          </div>
        </section>
      ))}

      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading">
            <div><span>Pré-visualização</span><h3>Revise antes de importar</h3></div>
            {importPreview.length > 0 && <button className="primary-button compact" onClick={confirmImport}><Check size={16} />Confirmar {importPreview.length}</button>}
          </div>
          {importPreview.length ? (
            <div className="import-table-wrap">
              <table className="data-table">
                <thead><tr><th>Descrição</th><th>Data</th><th>Tipo</th><th>Categoria</th><th>Valor</th><th /></tr></thead>
                <tbody>{importPreview.map((entry, index) => (
                  <tr key={`${entry.source}-${index}`}>
                    <td><input value={entry.title ?? ""} onChange={(event) => setImportPreview((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, title: event.target.value } : row))} /><small>{entry.source}{entry.note ? ` · ${entry.note}` : ""}</small></td>
                    <td><input type="date" value={entry.dueDate ?? today} onChange={(event) => setImportPreview((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, dueDate: event.target.value } : row))} /></td>
                    <td><select value={entry.kind ?? "expense"} onChange={(event) => setImportPreview((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, kind: event.target.value as FinanceEntry["kind"] } : row))}><option value="expense">Despesa</option><option value="income">Entrada</option></select></td>
                    <td><input value={entry.category ?? "Outros"} onChange={(event) => setImportPreview((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, category: event.target.value } : row))} /></td>
                    <td><input type="number" step="0.01" value={entry.amount ?? 0} onChange={(event) => setImportPreview((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, amount: Number(event.target.value) } : row))} /></td>
                    <td><button className="icon-button danger-icon" onClick={() => setImportPreview((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={16} /></button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <div className="empty-state"><FileSpreadsheet size={24} /><strong>Nenhum lançamento em revisão</strong><span>Envie uma fatura, imagem ou CSV para começar.</span></div>}
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Privacidade</span><h3>O que sai do seu dispositivo</h3></div><ShieldCheck size={20} /></div>
          <div className="privacy-note"><ShieldCheck size={18}/><div><strong>Arquivos permanecem no navegador</strong><span>CSV, PDF e imagens não são enviados ao DeepSeek. Somente o texto extraído é enviado para interpretação.</span></div></div>
          <div className="privacy-note"><Check size={18}/><div><strong>Confirmação obrigatória</strong><span>Nenhum lançamento entra nas suas finanças antes da revisão e confirmação.</span></div></div>
        </article>
      </section>
    </>
  );
}
