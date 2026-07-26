"use client";

import dynamic from "next/dynamic";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BellRing,
  CalendarClock,
  Check,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  Database,
  Download,
  FileSpreadsheet,
  Gauge,
  Goal,
  HandCoins,
  History,
  LayoutDashboard,
  ListTodo,
  Menu,
  Plus,
  Pencil,
  ReceiptText,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Upload,
  WalletCards,
  Wifi,
  Cloud,
  CloudOff,
  CloudLightning,
  LogOut,
  RefreshCw,
  X,
} from "lucide-react";
import { initialFinanceState } from "@/lib/seed";
import { brl, commitmentsByMonth, formatDate, getSummary, monthSeries, spendingByCategory, isEntryInPeriod, monthLabel, getSafeToSpend, getRecommendations, getGoalScenarios, getFinancialHealth } from "@/lib/finance";
import { buildInvoiceView } from "@/lib/invoice";
import type { FinanceEntry, FinanceState, ViewKey, DataQuality, EntryStatus, InstallmentEditScope, Card } from "@/lib/types";
import type { Recommendation } from "@/lib/finance";
import { PanelSkeleton, StatCardSkeleton, TableSkeleton, HeroSkeleton } from "@/components/skeleton";
import { logger, type LogCategory, type LogLevel } from "@/lib/logger";
import { sanitizeString, checkRateLimit, RATE_LIMIT } from "@/lib/security";
import { exportCSV, exportJSON, exportFullBackup, createBackup, loadBackupList, restoreFromBackup, importFromJSON, type BackupMeta } from "@/lib/backup";
import { saveFormDraft, loadFormDraft, clearFormDraft, loadImportChunk, clearImportChunk, isOnline, getConnectionStatus, type ConnectionStatus } from "@/lib/fault-tolerance";
import { analytics } from "@/lib/analytics";
import { getMonthClose, saveChecklist, closeMonth, reopenMonth, type MonthClose } from "@/lib/closing";
import { recordAudit, getAuditTrail, getAuditStats, getAllAuditEntries, type AuditEntry } from "@/lib/audit";
import { trashEntry, restoreFromTrash, getTrashItems, getTrashCount, emptyTrash, type TrashItem } from "@/lib/trash";

import { LogViewerPage } from "@/components/LogViewerPage";
import { ToolsPage } from "@/components/ToolsPage";
import { CorrectionCenter } from "@/components/CorrectionCenter";
import { RecoveryDiagnostics } from "@/components/RecoveryDiagnostics";
import { AllEntries } from "@/components/AllEntries";
import { financeCommandService } from "@/lib/storage/finance-command-service";
import { CalculationMemoryModal } from "@/components/CalculationMemoryModal";
import { CalculationAudit } from "@/components/CalculationAudit";
import { ImportWorkspace } from "@/components/ImportWorkspace";
import { supabase } from "@/lib/supabase";
import { SupabaseFinanceRepository } from "@/lib/storage/supabase-repository";
import { LocalStorageRepository } from "@/lib/storage/local-storage-repository";
import { AuthPage } from "@/components/AuthPage";
import { MigrationWizard } from "@/components/MigrationWizard";
import { runMigrations } from "@/lib/storage/migration-runner";

const STORAGE_KEY = "meu-financeiro-v3";
const LEGACY_STORAGE_KEY = "meu-financeiro-v2";
const CHART_COLORS = ["#ff7a18", "#ff9a44", "#ffc174", "#c96a26", "#855031", "#f2c094"];

type ToastType = "success" | "danger" | "info" | "neutral";
interface Toast { id: string; message: string; type: ToastType; onUndo?: () => void; }

const NAV_GROUPS = [
  { label: "Visão financeira", items: [
    { key: "overview" as ViewKey, label: "Visão geral", icon: LayoutDashboard },
    { key: "spending" as ViewKey, label: "Gastos", icon: ReceiptText },
    { key: "receivables" as ViewKey, label: "A receber", icon: HandCoins },
    { key: "cards" as ViewKey, label: "Cartões e parcelas", icon: CreditCard },
    { key: "goal" as ViewKey, label: "Meta R$ 10 mil", icon: Goal },
  ]},
  { label: "Dados", items: [
    { key: "all_entries" as ViewKey, label: "Todos os lançamentos", icon: ClipboardList },
    { key: "imports" as ViewKey, label: "Importar", icon: Upload },
    { key: "corrections" as ViewKey, label: "Corrigir dados", icon: ListTodo },
  ]},
  { label: "Confiabilidade", items: [
    { key: "quality" as ViewKey, label: "Qualidade dos dados", icon: Gauge },
    { key: "calculation_audit" as ViewKey, label: "Auditoria de cálculos", icon: ShieldCheck },
    { key: "tools" as ViewKey, label: "Exportar e backup", icon: Database },
    { key: "logs" as ViewKey, label: "Monitoramento", icon: ListTodo },
    { key: "recovery_diagnostics" as ViewKey, label: "Recuperação", icon: History },
  ]},
];

const PAGE_META: Record<ViewKey, { eyebrow: string; description: string }> = {
  overview: { eyebrow: "Decisão do mês", description: "Saldo, movimentos mais importantes e o que precisa da sua atenção agora." },
  spending: { eyebrow: "Saídas", description: "Para onde o dinheiro foi, quanto ainda falta pagar e quais categorias mais pesam." },
  receivables: { eyebrow: "Entradas", description: "De quem o dinheiro vem, quanto está confirmado e quando deve entrar." },
  cards: { eyebrow: "Compromissos", description: "Faturas atuais, parcelas futuras e impacto mensal das compras já feitas." },
  goal: { eyebrow: "Patrimônio", description: "Progresso da meta, ritmo de aportes e prazo estimado para alcançá-la." },
  imports: { eyebrow: "Entrada de dados", description: "Inclua lançamentos por arquivo e revise tudo antes de confirmar." },
  tools: { eyebrow: "Proteção dos dados", description: "Exporte, crie cópias de segurança ou restaure um backup anterior." },
  logs: { eyebrow: "Saúde técnica", description: "Acompanhe erros, avisos e eventos do funcionamento do aplicativo." },
  quality: { eyebrow: "Confiabilidade", description: "Veja se categorias, faturas e informações estão completas para fechar o mês." },
  corrections: { eyebrow: "Pendências", description: "Encontre dados incompletos ou inconsistentes e corrija cada lançamento." },
  recovery_diagnostics: { eyebrow: "Recuperação", description: "Compare versões, localize itens ausentes e restaure dados com segurança." },
  all_entries: { eyebrow: "Base financeira", description: "Consulte e filtre todos os lançamentos sem resumir ou esconder detalhes." },
  calculation_audit: { eyebrow: "Verificação", description: "Confira as fórmulas e os valores que alimentam os indicadores do aplicativo." },
};

const BOTTOM_NAV = [
  { key: "overview" as ViewKey, label: "Início", icon: LayoutDashboard },
  { key: "spending" as ViewKey, label: "Gastos", icon: ReceiptText },
  { key: "cards" as ViewKey, label: "Cartões", icon: CreditCard },
  { key: "receivables" as ViewKey, label: "Receber", icon: HandCoins },
  { key: "more" as any, label: "Mais", icon: Menu },
];

function classNames(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function statusLabel(entry: FinanceEntry, today: string) {
  if (entry.status === "recebido") return "Recebido";
  if (entry.status === "realizado") return "Pago";
  if (entry.dueDate < today && (entry.status === "a_pagar" || entry.status === "a_receber_confirmado")) return "Atrasado";
  if (entry.status === "projetado" || entry.status === "a_receber_incerto") return "Previsto";
  return "Pendente";
}

function statusClass(entry: FinanceEntry, today: string) {
  if (entry.status === "recebido" || entry.status === "realizado") return "success";
  if (entry.dueDate < today && (entry.status === "a_pagar" || entry.status === "a_receber_confirmado")) return "danger";
  if (entry.status === "projetado" || entry.status === "a_receber_incerto") return "neutral";
  return "warning";
}

function StatCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = "default",
  onClick,
  tooltip,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: any;
  tone?: "default" | "positive" | "warning";
  onClick?: () => void;
  tooltip?: string;
}) {
  return (
    <article 
      className={classNames("stat-card", tone !== "default" && `stat-card-${tone}`, onClick && "stat-card-clickable")}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div className="stat-card-heading">
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span>{title}</span>
          {tooltip && (
            <div className="tooltip-wrap" style={{ position: "relative", display: "inline-flex" }}>
              <span className="tooltip-icon" aria-label={`Informação sobre ${title}`}>?</span>
              <div className="tooltip-pop" role="tooltip">{tooltip}</div>
            </div>
          )}
        </div>
        <div className="stat-icon"><Icon size={18} /></div>
      </div>
      <strong>{value}</strong>
      <small>{subtitle}</small>
    </article>
  );
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: { label: string; onClick: () => void; secondary?: { label: string; onClick: () => void } } }) {
  return (
    <div className="empty-state">
      <Sparkles size={28} />
      <strong>{title}</strong>
      <span>{description}</span>
      {action && (
        <div style={{ display: "flex", gap: "8px", marginTop: "8px", flexWrap: "wrap", justifyContent: "center" }}>
          <button className="primary-button compact" onClick={action.onClick}><Plus size={15} />{action.label}</button>
          {action.secondary && <button className="secondary-button" style={{ height: "32px", fontSize: "12px", padding: "0 12px" }} onClick={action.secondary.onClick}>{action.secondary.label}</button>}
        </div>
      )}
    </div>
  );
}

function ToastContainer({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: string) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-container" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.type}`}>
          <span className="toast-msg">{t.message}</span>
          <div className="toast-actions">
            {t.onUndo && <button className="toast-undo" onClick={() => { t.onUndo!(); dismiss(t.id); }}>Desfazer</button>}
            <button className="toast-close" aria-label="Fechar notificação" onClick={() => dismiss(t.id)}><X size={14} /></button>
          </div>
        </div>
      ))}
    </div>
  );
}export function FinanceDashboard() {
  const [state, setState] = useState<FinanceState>(initialFinanceState);
  const [view, setView] = useState<ViewKey>("overview");
  const [hydrated, setHydrated] = useState(false);
  const [urlInitialized, setUrlInitialized] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [importPreview, setImportPreview] = useState<Array<Partial<FinanceEntry>>>([]);
  const [selectedPeriod, setSelectedPeriod] = useState("");
  const [todayStr, setTodayStr] = useState("2026-07-19");
  const [editingEntry, setEditingEntry] = useState<FinanceEntry | null>(null);
  const [safetyMargin, setSafetyMargin] = useState(100);
  const [safeToSpendModalOpen, setSafeToSpendModalOpen] = useState(false);
  const [calculationMemoryMetric, setCalculationMemoryMetric] = useState<"patrimony" | "reserve" | "receivables" | "safeToSpend" | "expenses" | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("online");
  const [user, setUser] = useState<any>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [showMigrationWizard, setShowMigrationWizard] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"synced" | "syncing" | "pending" | "offline">("synced");
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreJson, setRestoreJson] = useState("");
  const [pageSize, setPageSize] = useState(25);
  const [feedbackModal, setFeedbackModal] = useState<{ action: string; category: string } | null>(null);
  const [historyModalEntry, setHistoryModalEntry] = useState<FinanceEntry | null>(null);
  const pendingDeletes = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const importFileRef = useRef<HTMLInputElement>(null);

  function pushToast(message: string, type: ToastType = "success", onUndo?: () => void, duration = 5000) {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, message, type, onUndo }]);
    setTimeout(() => dismissToast(id), duration);
  }
  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  useEffect(() => {
    const today = new Date().toLocaleDateString("sv-SE");
    setTodayStr(today);
    setSelectedPeriod(today.slice(0, 7));

    // 1. Verificar sessão inicial
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setUser(session.user);
        const repo = new SupabaseFinanceRepository(session.user.id);
        repo.loadState().then((remoteData) => {
          const migrated = runMigrations(remoteData);
          setState(migrated);
          setHydrated(true);
        });
      } else {
        loadLocalData();
      }
    });

    // 2. Ouvir mudanças de autenticação
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (session) {
        setUser(session.user);
        const repo = new SupabaseFinanceRepository(session.user.id);
        const remoteData = await repo.loadState();
        
        // Se o banco remoto estiver vazio mas houver dados locais, ativa o Wizard
        const localRaw = window.localStorage.getItem(STORAGE_KEY);
        if (localRaw) {
          const localParsed = JSON.parse(localRaw) as FinanceState;
          if (remoteData.entries.length === 0 && localParsed.entries.length > 0) {
            setShowMigrationWizard(true);
            return;
          }
        }
        setState(remoteData);
        setHydrated(true);
      } else {
        setUser(null);
        loadLocalData();
      }
    });

    function loadLocalData() {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as FinanceState;
          const migrated = runMigrations(parsed);
          if (migrated !== parsed) {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
          }
          setState(migrated);
        } catch {
          window.localStorage.removeItem(STORAGE_KEY);
        }
      }
      setHydrated(true);
    }

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    async function persist() {
      setSyncStatus("syncing");
      try {
        if (user) {
          const repo = new SupabaseFinanceRepository(user.id);
          await repo.saveState(state);
        } else {
          const repo = new LocalStorageRepository();
          await repo.saveState(state);
        }
        setSyncStatus("synced");
      } catch (err) {
        console.error("Sync error:", err);
        setSyncStatus("pending");
      }
    }
    persist();
  }, [state, hydrated, user]);

  // Track connection status
  useEffect(() => {
    function handleOnline() { setConnectionStatus("online"); pushToast("Conexão restaurada.", "success"); }
    function handleOffline() { setConnectionStatus("offline"); pushToast("Você está offline. As alterações serão salvas localmente.", "neutral"); }
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => { window.removeEventListener("online", handleOnline); window.removeEventListener("offline", handleOffline); };
  }, []);

  // Auto-create backup every 5 minutes
  useEffect(() => {
    if (!hydrated) return;
    const interval = setInterval(() => {
      try { createBackup(state, `Backup automático ${new Date().toLocaleString("pt-BR")}`); } catch { /* silent */ }
    }, 300000);
    return () => clearInterval(interval);
  }, [hydrated, state]);

  // Synchronize state from URL on mount/hydration
  useEffect(() => {
    if (!hydrated) return;
    const params = new URLSearchParams(window.location.search);
    const urlView = params.get("view") as ViewKey;
    const urlPeriod = params.get("period");
    const urlSearch = params.get("search");

    if (urlView && (["overview", "receivables", "cards", "spending", "goal", "imports", "tools", "logs", "quality", "corrections", "recovery_diagnostics", "all_entries", "calculation_audit"] as string[]).includes(urlView)) {
      setView(urlView);
    }
    if (urlPeriod) {
      setSelectedPeriod(urlPeriod);
    }
    if (urlSearch) {
      setSearch(urlSearch);
    }
    setUrlInitialized(true);

    function handlePopState(event: PopStateEvent) {
      if (event.state) {
        const { view: sView, selectedPeriod: sPeriod, search: sSearch } = event.state;
        if (sView) setView(sView);
        if (sPeriod) setSelectedPeriod(sPeriod);
        if (sSearch !== undefined) setSearch(sSearch);
      }
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [hydrated]);

  // Synchronize state to URL on change
  useEffect(() => {
    if (!hydrated || !urlInitialized) return;
    const params = new URLSearchParams(window.location.search);
    const currentView = params.get("view");
    const currentPeriod = params.get("period");
    const currentSearch = params.get("search");

    const changed = currentView !== view || currentPeriod !== selectedPeriod || currentSearch !== search;
    if (changed) {
      const newParams = new URLSearchParams();
      newParams.set("view", view);
      if (selectedPeriod) newParams.set("period", selectedPeriod);
      if (search) newParams.set("search", search);

      const newUrl = `${window.location.pathname}?${newParams.toString()}`;
      if (currentView !== view || currentPeriod !== selectedPeriod) {
        window.history.pushState({ view, selectedPeriod, search }, "", newUrl);
      } else {
        window.history.replaceState({ view, selectedPeriod, search }, "", newUrl);
      }
    }
  }, [view, selectedPeriod, search, hydrated, urlInitialized]);

  // Track page views
  useEffect(() => {
    if (!hydrated) return;
    analytics.pageView(view);
  }, [view, hydrated]);

  const periods = useMemo(() => {
    const months = new Set<string>();
    const todayMonth = todayStr.slice(0, 7);
    months.add(todayMonth);
    state.entries.forEach((e) => {
      months.add(e.dueDate.slice(0, 7));
      if (e.invoiceMonth) months.add(e.invoiceMonth);
    });
    return Array.from(months).sort();
  }, [state.entries, todayStr]);

  const summary = useMemo(() => getSummary(state, selectedPeriod), [state, selectedPeriod]);
  const cashflow = useMemo(() => monthSeries(state.entries), [state.entries]);

  const entriesInPeriod = useMemo(() => {
    return state.entries.filter((e) => isEntryInPeriod(e, selectedPeriod));
  }, [state.entries, selectedPeriod]);

  const commitments = useMemo(() => commitmentsByMonth(state.entries), [state.entries]);

  const entriesFiltered = useMemo(() => {
    const normalized = search.toLowerCase().trim();
    if (!normalized) return entriesInPeriod;
    return entriesInPeriod.filter((entry) => [entry.title, entry.category, entry.source, entry.account].filter(Boolean).join(" ").toLowerCase().includes(normalized));
  }, [search, entriesInPeriod]);

  const currentIncome = useMemo(() => {
    return state.entries
      .filter((entry) => entry.kind === "income" && entry.dueDate.slice(0, 7) === selectedPeriod)
      .reduce((sum, entry) => sum + entry.amount, 0);
  }, [state.entries, selectedPeriod]);

  const currentExpenses = useMemo(() => {
    return state.entries
      .filter((entry) => entry.kind === "expense" && entry.paidBy !== "father" && isEntryInPeriod(entry, selectedPeriod))
      .reduce((sum, entry) => sum + entry.amount, 0);
  }, [state.entries, selectedPeriod]);

  const goalGap = Math.max(0, state.goal - summary.patrimony);
  const safeToSpendData = getSafeToSpend(state, todayStr, safetyMargin);
  const cardsAuditSnapshot = useMemo(() => {
    const unicredView = buildInvoiceView(state, "Unicred", selectedPeriod);
    const nubankView = buildInvoiceView(state, "Nubank", selectedPeriod);
    const futureInstallments = state.entries
      .filter((entry) => entry.kind === "expense" && entry.installment && entry.status !== "realizado")
      .reduce((sum, entry) => sum + entry.amount, 0);

    return {
      cardsSubtotal: unicredView.identifiedSubtotal + nubankView.identifiedSubtotal,
      unicredSubtotal: unicredView.identifiedSubtotal,
      nubankSubtotal: nubankView.identifiedSubtotal,
      futureInstallments,
    };
  }, [state, selectedPeriod]);
  const recommendations = getRecommendations(state, todayStr, safeToSpendData.safeToSpend, safetyMargin);
  const health = getFinancialHealth(state, todayStr, safeToSpendData.safeToSpend);

  function resetData() {
    if (!window.confirm("Restaurar todos os dados iniciais? As alterações feitas neste navegador serão apagadas.")) return;
    setState(initialFinanceState);
    setImportPreview([]);
  }

  function settleEntry(entry: FinanceEntry) {
    if (entry.status === "recebido" || entry.status === "realizado") return;
    analytics.task("settle_entry", { kind: entry.kind, amount: entry.amount });
    try {
      financeCommandService.settleEntry(state, entry.id, setState);
      setFeedbackModal({ action: "Dar baixa", category: "settle" });
    } catch (err: any) {
      pushToast(err.message, "danger");
    }
  }

  function removeEntry(id: string) {
    const entry = state.entries.find((e) => e.id === id);
    if (!entry) return;
    analytics.task("remove_entry", { kind: entry.kind });
    try {
      financeCommandService.removeEntry(state, id, setState);
      const restored = { ...entry };
      const timeout = setTimeout(() => { pendingDeletes.current.delete(id); }, 5000);
      pendingDeletes.current.set(id, timeout);
      pushToast(
        `"${entry.title}" movido para a lixeira.`,
        "danger",
        () => {
          clearTimeout(pendingDeletes.current.get(id));
          pendingDeletes.current.delete(id);
          try {
            financeCommandService.restoreEntry(state, restored, setState);
          } catch (err: any) {
            pushToast(err.message, "danger");
          }
        }
      );
    } catch (err: any) {
      pushToast(err.message, "danger");
    }
  }

  function addEntry(entry: Omit<FinanceEntry, "id"> | Omit<FinanceEntry, "id">[]) {
    const list = Array.isArray(entry) ? entry : [entry];
    const listWithOrigin = list.map(e => ({ ...e, origin: e.origin || "manual" as const }));
    try {
      const created = financeCommandService.createEntries(state, listWithOrigin, setState);
      setEntryModalOpen(false);
      analytics.task("add_entry", { count: created.length });
      pushToast(
        created.length > 1
          ? `${created.length} parcelas adicionadas com sucesso.`
          : `"${created[0].title}" adicionado com sucesso.`,
        "success"
      );
      setFeedbackModal({ action: "Registrar lançamento", category: "add_entry" });
    } catch (err: any) {
      pushToast(err.message, "danger");
    }
  }

  function updateEntry(id: string, updated: Omit<FinanceEntry, "id">, installmentScope: InstallmentEditScope = "single") {
    try {
      const origin = updated.origin || state.entries.find(e => e.id === id)?.origin || ("manual" as const);
      const updatedWithOrigin = { ...updated, origin };
      financeCommandService.updateEntry(state, id, updatedWithOrigin, setState, installmentScope);
      analytics.task("update_entry", { kind: updated.kind });
      pushToast(`Lançamento atualizado.`, "info");
      setEditingEntry(null);
      setFeedbackModal({ action: "Editar lançamento", category: "edit_entry" });
    } catch (err: any) {
      pushToast(err.message, "danger");
    }
  }

  function confirmImport() {
    if (!checkRateLimit("import_confirm", RATE_LIMIT.maxImportsPerMinute)) {
      pushToast("Aguarde um momento antes de confirmar outra importação.", "danger");
      return;
    }
    const entries = importPreview.filter((entry) => entry.title && entry.amount).map((entry) => {
      const kind = entry.kind ?? "expense";
      return {
        title: sanitizeString(entry.title ?? "Lançamento importado"),
        amount: Number(entry.amount ?? 0),
        kind,
        dueDate: normalizeImportedDate(entry.dueDate ?? todayStr, todayStr),
        status: entry.status ?? (kind === "income" ? "a_receber_confirmado" : "a_pagar"),
        category: sanitizeString(entry.category ?? "Outros"),
        account: sanitizeString(entry.account ?? "Importado"),
        paidBy: entry.paidBy ?? "me",
        source: entry.source ? sanitizeString(entry.source) : undefined,
        note: entry.note || "Importado de arquivo; revisar contra a fonte",
        purchaseDate: entry.purchaseDate,
        invoiceMonth: entry.invoiceMonth,
        invoiceId: entry.invoiceId,
        transactionType: entry.transactionType,
        installment: entry.installment,
        installmentNumber: entry.installmentNumber,
        installmentTotal: entry.installmentTotal,
        dataQuality: entry.dataQuality ?? "parcial" as DataQuality,
        isOfficial: entry.isOfficial ?? true,
        origin: entry.origin ?? "csv",
      };
    });
    if (entries.length > RATE_LIMIT.maxEntriesPerImport) {
      pushToast(`Máximo de ${RATE_LIMIT.maxEntriesPerImport} lançamentos por importação.`, "danger");
      return;
    }
    createBackup(state, `Antes da importação de ${entries.length} lançamentos`);
    try {
      financeCommandService.createEntries(state, entries, setState);
      logger.info("import", "Import confirmed", { entries: entries.length });
      analytics.task("confirm_import", { count: entries.length });
      setImportPreview([]);
      clearImportChunk();
      setFeedbackModal({ action: "Importar", category: "import" });
    } catch (err: any) {
      pushToast(err.message, "danger");
    }
  }

  if (!hydrated) {
    return <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh", color: "#8c9199", fontSize: "1.1rem" }}>Carregando...</div>;
  }

  const title = NAV_GROUPS.flatMap((g) => g.items).find((item) => item.key === view)?.label ?? "Visão geral";
  const pageMeta = PAGE_META[view];

  return (
    <div className="app-shell">
      <aside className={classNames("sidebar", mobileNavOpen && "sidebar-open")} aria-label="Navegação principal">
        <div className="brand">
          <div className="brand-mark"><CircleDollarSign size={24} /></div>
          <div><strong>Meu Financeiro</strong><span>decisão antes do gráfico</span></div>
        </div>
        <nav>
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="nav-section-label">{group.label}</div>
              {group.items.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  className={classNames("nav-button", view === key && "nav-button-active")}
                  aria-current={view === key ? "page" : undefined}
                  onClick={() => { setView(key); setMobileNavOpen(false); }}
                >
                  <Icon size={18} /><span>{label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-card">
          <span>Meta principal</span>
          <strong>{brl.format(state.goal)}</strong>
          <div className="mini-progress"><span style={{ width: `${summary.goalProgress}%` }} /></div>
          <small>{summary.goalProgress.toFixed(1).replace(".", ",")}% alcançado</small>
        </div>
        <button className="reset-button" aria-label="Restaurar dados iniciais" onClick={resetData}><RotateCcw size={16} /> Restaurar dados iniciais</button>
      </aside>
      {mobileNavOpen && <button className="sidebar-backdrop" aria-label="Fechar menu" onClick={() => setMobileNavOpen(false)} />}

      <main className="main-content">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Abrir menu" onClick={() => setMobileNavOpen(true)}><Menu /></button>
          <div className="page-heading">
            <span>{pageMeta.eyebrow}</span>
            <h1>{title}</h1>
            <p>{pageMeta.description}</p>
          </div>
          <div className="topbar-actions">
            {/* Supabase Connection State and Auth */}
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginRight: "12px" }}>
              {user ? (
                <>
                  <div 
                    style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", background: "rgba(16,185,129,0.06)", border: "1px solid rgba(16,185,129,0.2)", color: "var(--success)", padding: "6px 12px", borderRadius: "var(--r-sm)" }}
                    title={`Conectado como ${user.email}`}
                  >
                    {syncStatus === "syncing" ? (
                      <RefreshCw size={14} className="spin" />
                    ) : syncStatus === "pending" ? (
                      <CloudLightning size={14} style={{ color: "var(--warning)" }} />
                    ) : (
                      <Cloud size={14} />
                    )}
                    <span style={{ fontWeight: 600 }}>Nuvem ativa</span>
                  </div>
                  <button 
                    className="secondary-button compact" 
                    title="Desconectar da conta"
                    style={{ height: "32px", padding: "0 10px" }}
                    onClick={async () => {
                      await supabase.auth.signOut();
                    }}
                  >
                    <LogOut size={14} />
                  </button>
                </>
              ) : (
                <button 
                  className="secondary-button compact" 
                  style={{ display: "flex", alignItems: "center", gap: "6px", height: "32px", padding: "0 12px" }}
                  onClick={() => setAuthOpen(true)}
                >
                  <CloudOff size={14} />
                  <span>Conectar nuvem</span>
                </button>
              )}
            </div>

            <select
              value={selectedPeriod}
              onChange={(event) => setSelectedPeriod(event.target.value)}
              className="period-select"
            >
              {periods.map((period) => (
                <option key={period} value={period}>
                  {monthLabel(period)}
                </option>
              ))}
            </select>
            <label className="search-box">
              <Search size={17} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar lançamento" />
              {search && (
                <button 
                  className="icon-button" 
                  aria-label="Limpar busca" 
                  onClick={() => setSearch("")} 
                  style={{ background: "transparent", border: 0, padding: 0, cursor: "pointer", color: "var(--muted)" }}
                >
                  <X size={15} />
                </button>
              )}
            </label>
            <button className="primary-button" aria-label="Novo lançamento" onClick={() => setEntryModalOpen(true)}><Plus size={18} /><span>Novo lançamento</span></button>
          </div>
        </header>

        <div className="content-wrap">
          {view === "overview" && (
            <Overview
              state={state}
              cashflow={cashflow}
              currentIncome={currentIncome}
              currentExpenses={currentExpenses}
              settleEntry={settleEntry}
              selectedPeriod={selectedPeriod}
              safeToSpendData={safeToSpendData}
              recommendations={recommendations}
              health={health}
              onOpenSafeToSpendDetails={() => setCalculationMemoryMetric("safeToSpend")}
              safetyMargin={safetyMargin}
              currentClose={getMonthClose(selectedPeriod)}
              onNavigateQuality={() => setView("quality")}
              onNavigateReceivables={() => setView("receivables")}
              onNavigateSpending={() => setView("spending")}
              onNavigateCards={() => setView("cards")}
            />
          )}
          {view === "receivables" && <Receivables entries={entriesFiltered.filter((entry) => entry.kind === "income")} state={state} selectedPeriod={selectedPeriod} settleEntry={settleEntry} removeEntry={removeEntry} onEdit={setEditingEntry} today={todayStr} onAddEntry={() => setEntryModalOpen(true)} updateEntry={updateEntry} setHistoryModalEntry={setHistoryModalEntry} />}
          {view === "cards" && <CardsPage commitments={commitments} state={state} setState={setState} selectedPeriod={selectedPeriod} />}
          {view === "spending" && <SpendingPage settleEntry={settleEntry} removeEntry={removeEntry} onEdit={setEditingEntry} today={todayStr} updateEntry={updateEntry} setHistoryModalEntry={setHistoryModalEntry} state={state} setState={setState} selectedPeriod={selectedPeriod} />}
          {view === "goal" && <GoalPage state={state} summary={summary} goalGap={goalGap} cashflow={cashflow} setState={setState} today={todayStr} />}
          {view === "imports" && (
            <ImportWorkspace
              importPreview={importPreview}
              setImportPreview={setImportPreview}
              confirmImport={confirmImport}
              today={todayStr}
              onToast={pushToast}
            />
          )}
          {view === "tools" && <ToolsPage state={state} setState={setState} pushToast={pushToast} onRestoreModal={() => setRestoreModalOpen(true)} />}
          {view === "logs" && <LogViewerPage />}
          {view === "quality" && <QualityPage state={state} selectedPeriod={selectedPeriod} pushToast={pushToast} />}
          {view === "corrections" && <CorrectionCenter state={state} selectedPeriod={selectedPeriod} entriesInPeriod={entriesFiltered} updateEntry={updateEntry} pushToast={pushToast} setState={setState} />}
          {view === "recovery_diagnostics" && (
            <RecoveryDiagnostics
              state={state}
              setState={setState}
              pushToast={pushToast}
            />
          )}
          {view === "all_entries" && (
            <AllEntries
              state={state}
              setState={setState}
              pushToast={pushToast}
              onEdit={setEditingEntry}
              setHistoryModalEntry={setHistoryModalEntry}
              removeEntry={removeEntry}
              today={todayStr}
            />
          )}
          {view === "calculation_audit" && (
            <CalculationAudit
              state={state}
              selectedPeriod={selectedPeriod}
              today={todayStr}
              safetyMargin={safetyMargin}
              snapshot={{
                patrimony: summary.patrimony,
                reserve: summary.reserve,
                pendingIncome: summary.pendingIncome,
                pendingExpenses: summary.pendingExpenses,
                safeToSpend: safeToSpendData.safeToSpend,
                cardsSubtotal: cardsAuditSnapshot.cardsSubtotal,
                unicredSubtotal: cardsAuditSnapshot.unicredSubtotal,
                nubankSubtotal: cardsAuditSnapshot.nubankSubtotal,
                futureInstallments: cardsAuditSnapshot.futureInstallments,
              }}
            />
          )}
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav className="bottom-nav" aria-label="Navegação mobile">
        {BOTTOM_NAV.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            className={classNames("bottom-nav-item", view === key && "bottom-nav-active")}
            aria-current={view === key ? "page" : undefined}
            onClick={() => {
              if (key === "more") {
                setMobileNavOpen(true);
              } else {
                setView(key);
                setMobileNavOpen(false);
              }
            }}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {entryModalOpen && <EntryModal onClose={() => setEntryModalOpen(false)} onSubmit={addEntry} today={todayStr} />}
      {editingEntry && <EntryModal onClose={() => setEditingEntry(null)} onSubmit={(entry, installmentScope) => { if (!Array.isArray(entry)) updateEntry(editingEntry.id, entry, installmentScope); }} initialEntry={editingEntry} today={todayStr} setHistoryModalEntry={setHistoryModalEntry} />}
      {calculationMemoryMetric && (
        <CalculationMemoryModal
          metric={calculationMemoryMetric}
          state={state}
          selectedPeriod={selectedPeriod}
          onClose={() => setCalculationMemoryMetric(null)}
        />
      )}
      {authOpen && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setAuthOpen(false); }}>
          <AuthPage onAuthSuccess={() => setAuthOpen(false)} />
        </div>
      )}
      {showMigrationWizard && user && (
        <MigrationWizard
          localState={state}
          userId={user.id}
          onComplete={() => { setShowMigrationWizard(false); setHydrated(true); }}
          onClose={() => setShowMigrationWizard(false)}
        />
      )}
      {connectionStatus === "offline" && <div className="offline-banner" role="alert">Você está offline. As alterações são salvas localmente.</div>}
      <ToastContainer toasts={toasts} dismiss={dismissToast} />
      {feedbackModal && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setFeedbackModal(null); }}>
          <div className="modal-card" style={{ maxWidth: "400px" }}>
            <div className="modal-heading">
              <div><span>Feedback rápido</span><h2>{feedbackModal.action}</h2></div>
              <button className="icon-button" onClick={() => setFeedbackModal(null)}><X size={20} /></button>
            </div>
            <div className="entry-form" style={{ gap: "16px", alignItems: "center", textAlign: "center" }}>
              <p style={{ fontSize: "14px", color: "var(--text-2)" }}>Isso foi fácil?</p>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center" }}>
                {["Muito fácil", "Fácil", "Confuso", "Difícil"].map((label) => (
                  <button key={label} className="secondary-button" onClick={() => {
                    analytics.track({ type: "feedback", category: feedbackModal.category, action: feedbackModal.action, metadata: { rating: label } });
                    setFeedbackModal(null);
                  }} style={{ minWidth: "100px" }}>{label}</button>
                ))}
              </div>
              <div className="modal-actions" style={{ borderTop: "none", paddingTop: 0, width: "100%", justifyContent: "center" }}>
                <button className="primary-button compact" onClick={() => setFeedbackModal(null)}>Pular</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {restoreModalOpen && (
        <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setRestoreModalOpen(false); }}>
          <div className="modal-card" style={{ maxWidth: "500px" }}>
            <div className="modal-heading">
              <div><span>Restaurar</span><h2>Restaurar dados de backup</h2></div>
              <button className="icon-button" onClick={() => setRestoreModalOpen(false)}><X size={20} /></button>
            </div>
            <div className="entry-form">
              <p style={{ fontSize: "13px", color: "var(--muted)" }}>Cole o conteúdo JSON de um backup completo ou faça upload do arquivo.</p>
              <textarea
                rows={8}
                value={restoreJson}
                onChange={(e) => setRestoreJson(e.target.value)}
                placeholder='{"exportedAt":"...","state":{"accounts":[...],"entries":[...]}}'
                style={{ fontFamily: "monospace", fontSize: "12px" }}
              />
              <input
                type="file" accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) { setRestoreJson(await file.text()); }
                  e.target.value = "";
                }}
              />
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setRestoreModalOpen(false)}>Cancelar</button>
                <button className="primary-button" onClick={() => {
                  const restored = importFromJSON(restoreJson);
                  if (restored) {
                    createBackup(state, "Antes da restauração");
                    setState(restored);
                    pushToast("Dados restaurados com sucesso.", "success");
                    setRestoreModalOpen(false);
                    setRestoreJson("");
                  } else {
                    pushToast("Arquivo inválido. Verifique o formato.", "danger");
                  }
                }}><Check size={16} />Restaurar</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {historyModalEntry && (
        <EditHistoryModal entry={historyModalEntry} onClose={() => setHistoryModalEntry(null)} />
      )}
    </div>
  );
}

function EditHistoryModal({ entry, onClose }: { entry: FinanceEntry; onClose: () => void }) {
  const [auditHistory, setAuditHistory] = useState<AuditEntry[]>([]);
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAuditHistory(getAuditTrail(entry.id));
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [entry.id, onClose]);

  return (
    <div className="modal-backdrop" ref={backdropRef} role="dialog" aria-modal="true" onClick={(e) => { if (e.target === backdropRef.current) onClose(); }}>
      <div className="modal-card" style={{ maxWidth: "600px" }}>
        <div className="modal-heading">
          <div>
            <span>Histórico de alterações</span>
            <h2>{entry.title}</h2>
          </div>
          <button className="icon-button" onClick={onClose}><X size={20} /></button>
        </div>
        <div className="entry-form" style={{ gap: "12px", maxHeight: "60vh", overflowY: "auto" }}>
          {auditHistory.length === 0 ? (
            <p style={{ fontSize: "13px", color: "var(--muted)", textAlign: "center", padding: "24px" }}>
              Nenhuma alteração registrada para este lançamento.
            </p>
          ) : (
            auditHistory.map((audit) => (
              <div key={audit.id} style={{ padding: "12px", border: "1px solid var(--border)", borderRadius: "var(--r-sm)", fontSize: "12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                  <span className="status-badge" style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase" }}>
                    {audit.action === "created" ? "Criado" : audit.action === "updated" ? "Editado" : audit.action === "deleted" ? "Excluído" : audit.action === "settled" ? "Baixa" : audit.action === "restored" ? "Restaurado" : audit.action === "reopened" ? "Reaberto" : audit.action}
                  </span>
                  <span style={{ color: "var(--muted)", fontSize: "11px" }}>{new Date(audit.timestamp).toLocaleString("pt-BR")}</span>
                </div>
                <div style={{ fontSize: "11px", color: "var(--muted)" }}>v{audit.version}</div>
                {audit.changes.length > 0 && (
                  <div style={{ marginTop: "6px", display: "grid", gap: "4px" }}>
                    {audit.changes.map((c, i) => (
                      <div key={i} style={{ display: "flex", gap: "8px", alignItems: "baseline", fontSize: "11px" }}>
                        <strong style={{ minWidth: "80px", color: "var(--text-2)" }}>{fieldLabel(c.field)}</strong>
                        <span style={{ color: "var(--danger)", textDecoration: "line-through" }}>{String(c.oldValue ?? "vazio")}</span>
                        <span style={{ color: "var(--muted)" }}>→</span>
                        <span style={{ color: "var(--success)" }}>{String(c.newValue ?? "vazio")}</span>
                      </div>
                    ))}
                  </div>
                )}
                {audit.reason && <div style={{ marginTop: "4px", fontStyle: "italic", color: "var(--muted)", fontSize: "11px" }}>Motivo: {audit.reason}</div>}
              </div>
            ))
          )}
          <div className="modal-actions">
            <button className="primary-button" onClick={onClose}>Fechar</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function fieldLabel(field: string): string {
  const map: Record<string, string> = {
    title: "Descrição",
    amount: "Valor",
    dueDate: "Vencimento",
    status: "Status",
    category: "Categoria",
    account: "Conta",
    paidBy: "Pagador",
    source: "Origem",
    note: "Obs.",
    paymentDate: "Data pagamento",
    installment: "Parcela",
    deleted: "Excluído",
    created: "Criação",
  };
  return map[field] ?? field;
}

function Overview({
  state,
  cashflow,
  currentIncome,
  currentExpenses,
  settleEntry,
  selectedPeriod,
  safeToSpendData,
  recommendations,
  health,
  onOpenSafeToSpendDetails,
  safetyMargin,
  currentClose,
  onNavigateQuality,
  onNavigateReceivables,
  onNavigateSpending,
  onNavigateCards,
}: {
  state: FinanceState;
  cashflow: ReturnType<typeof monthSeries>;
  currentIncome: number;
  currentExpenses: number;
  settleEntry: (entry: FinanceEntry) => void;
  selectedPeriod: string;
  safeToSpendData: ReturnType<typeof getSafeToSpend>;
  recommendations: Recommendation[];
  health: ReturnType<typeof getFinancialHealth>;
  onOpenSafeToSpendDetails: () => void;
  safetyMargin: number;
  currentClose?: MonthClose;
  onNavigateQuality?: () => void;
  onNavigateReceivables: () => void;
  onNavigateSpending: () => void;
  onNavigateCards: () => void;
}) {
  const periodEntries = state.entries.filter((entry) => isEntryInPeriod(entry, selectedPeriod));
  const periodIncome = periodEntries.filter((entry) => entry.kind === "income");
  const periodExpenses = periodEntries.filter((entry) => entry.kind === "expense" && entry.paidBy !== "father");
  const receivedIncome = periodIncome.filter((entry) => entry.status === "recebido").reduce((sum, entry) => sum + entry.amount, 0);
  const openIncome = periodIncome.filter((entry) => entry.status !== "recebido").reduce((sum, entry) => sum + entry.amount, 0);
  const paidExpenses = periodExpenses.filter((entry) => entry.status === "realizado").reduce((sum, entry) => sum + entry.amount, 0);
  const openExpenses = periodExpenses.filter((entry) => entry.status !== "realizado").reduce((sum, entry) => sum + entry.amount, 0);
  const incomeSources = [...new Set(periodIncome.map((entry) => entry.source || entry.title))]
    .map((source) => ({ source, amount: periodIncome.filter((entry) => (entry.source || entry.title) === source).reduce((sum, entry) => sum + entry.amount, 0) }))
    .sort((a, b) => b.amount - a.amount);
  const expenseCategories = spendingByCategory(periodExpenses).sort((a, b) => b.value - a.value);
  const topIncomeSource = incomeSources[0];
  const topExpenseCategory = expenseCategories[0];
  const projectedBalance = currentIncome - currentExpenses;
  const upcoming = state.entries
    .filter((entry) => entry.status !== "recebido" && entry.status !== "realizado" && isEntryInPeriod(entry, selectedPeriod))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 6);

  const unicredView = buildInvoiceView(state, "Unicred", selectedPeriod);
  const nubankView = buildInvoiceView(state, "Nubank", selectedPeriod);
  const hasUnicredData = unicredView.identifiedSubtotal > 0;
  const hasNubankData = nubankView.identifiedSubtotal > 0;
  const incomplete = !(hasUnicredData && hasNubankData);
  const pendingCards = [!hasNubankData && "Nubank", !hasUnicredData && "Unicred"].filter(Boolean).join(" e ");
  const operationalCash = state.accounts.filter((account) => account.available).reduce((sum, account) => sum + account.balance, 0);
  const reserveBalance = state.accounts.filter((account) => !account.available).reduce((sum, account) => sum + account.balance, 0);
  const projectedCashAtPeriodEnd = operationalCash + openIncome - openExpenses;
  const cashVariation = openIncome - openExpenses;
  return (
    <>
      <section className="decision-hero flex-col" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "28px 32px" }}>
        <div>
          <span className="eyebrow"><Gauge size={16} /> Decisão financeira de {monthLabel(selectedPeriod)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", flexWrap: "wrap", gap: "20px" }}>
          <div style={{ flex: 1, minWidth: "280px" }}>
            <h2 style={{ fontSize: "14px", fontWeight: 600, color: "var(--muted-2)", margin: 0 }}>Quanto posso gastar com segurança hoje?</h2>
            <strong style={{ fontSize: "38px", fontWeight: 800, color: "var(--text)", display: "block", margin: "6px 0", letterSpacing: "-0.02em" }}>{brl.format(safeToSpendData.safeToSpend)}</strong>
            <p style={{ fontSize: "13px", color: "var(--muted)", margin: 0, lineHeight: "1.4" }}>
              Valor livre seguro até <strong>{formatDate(safeToSpendData.nextIncomeDate)}</strong>, considerando faturas, recebimentos confirmados e margem de segurança de {brl.format(safetyMargin)}.
            </p>
          </div>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button className="primary-button" style={{ height: "42px", padding: "0 18px", fontSize: "13px" }} onClick={onOpenSafeToSpendDetails}>Detalhamento do caixa</button>
            <button className="secondary-button" style={{ height: "42px", padding: "0 18px", fontSize: "13px" }} onClick={onNavigateQuality}>
              <Check size={16} /> {currentClose?.status === "closed" ? "Mês fechado" : "Fechar mês"}
            </button>
          </div>
        </div>
        <div style={{ fontSize: "12px", padding: "8px 12px", background: "rgba(255,255,255,0.03)", borderRadius: "var(--r-sm)", border: "1px solid var(--border)", width: "100%", color: "var(--text-2)" }}>
          💡 <strong>Integrações:</strong> {incomplete
            ? `Lançamentos de cartão identificados para ${pendingCards}, mas subtotal pode estar incompleto. Verifique a página de Cartões.`
            : `Unicred (${unicredView.entries.length} lançamentos, ${brl.format(unicredView.identifiedSubtotal)}) e Nubank (${nubankView.entries.length} lançamentos, ${brl.format(nubankView.identifiedSubtotal)}) identificados no período.`}
        </div>
      </section>

      <section className="stat-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <StatCard
          title="Entradas do período"
          value={brl.format(currentIncome)}
          subtitle={`${brl.format(receivedIncome)} recebidos · ${brl.format(openIncome)} a entrar`}
          icon={ArrowUpRight}
          tone="positive"
          onClick={onNavigateReceivables}
          tooltip="Todos os recebimentos cadastrados no período, separados entre realizados e ainda aguardados."
        />
        <StatCard
          title="Saídas do seu caixa"
          value={brl.format(currentExpenses)}
          subtitle={`${brl.format(paidExpenses)} pagos · ${brl.format(openExpenses)} a pagar`}
          icon={ArrowDownRight}
          tone="warning"
          onClick={onNavigateSpending}
          tooltip="Despesas do período que impactam o seu caixa, sem valores pagos por terceiros."
        />
        <StatCard
          title="Resultado projetado"
          value={brl.format(projectedBalance)}
          subtitle="entradas menos saídas cadastradas"
          icon={Banknote}
          tone={projectedBalance >= 0 ? "positive" : "warning"}
          tooltip="Diferença entre todas as entradas e saídas cadastradas para o período."
        />
        <StatCard
          title="Caixa operacional"
          value={brl.format(operationalCash)}
          subtitle="disponível agora"
          icon={WalletCards}
          tooltip="Soma dos saldos de contas marcadas como disponíveis para uso imediato."
        />
        <StatCard
          title="Reserva"
          value={brl.format(reserveBalance)}
          subtitle="patrimônio protegido"
          icon={ShieldCheck}
          tooltip="Soma das contas marcadas como reserva e não consideradas no caixa operacional."
        />
      </section>

      <section className="dashboard-grid" style={{ gridTemplateColumns: "1.4fr 1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Ponte de caixa</span><h3>Como o período afeta seu saldo atual</h3></div><CircleDollarSign size={20} /></div>
          <div style={{ padding: "16px", display: "grid", gap: "8px" }}>
            <div className="cash-bridge-row"><span>Caixa operacional agora</span><strong>{brl.format(operationalCash)}</strong></div>
            <div className="cash-bridge-row positive"><span>(+) Entradas ainda esperadas</span><strong>{brl.format(openIncome)}</strong></div>
            <div className="cash-bridge-row negative"><span>(−) Despesas ainda em aberto</span><strong>{brl.format(openExpenses)}</strong></div>
            <div className="cash-bridge-result"><span>Saldo projetado ao fim do período</span><strong style={{ color: projectedCashAtPeriodEnd >= 0 ? "var(--success)" : "var(--danger)" }}>{brl.format(projectedCashAtPeriodEnd)}</strong></div>
          </div>
          <p className="panel-explainer">Variação esperada do caixa: <strong style={{ color: cashVariation >= 0 ? "var(--success)" : "var(--danger)" }}>{cashVariation >= 0 ? "+" : ""}{brl.format(cashVariation)}</strong>. Faturas futuras fora do período são analisadas em Cartões.</p>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Conciliação rápida</span><h3>Onde está o dinheiro?</h3></div><Database size={20} /></div>
          <div className="rank-list">{state.accounts.map((account) => <div key={account.id}><span>{account.name}<small style={{ display: "block", color: "var(--muted)", marginTop: "2px" }}>{account.available ? "caixa operacional" : "reserva"}</small></span><strong>{brl.format(account.balance)}</strong></div>)}</div>
          <p className="panel-explainer">Confira esses saldos contra o banco antes de fechar o mês. A conciliação detalhada deve ser o próximo passo do módulo de contas.</p>
        </article>
      </section>

      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading"><div><span>Fluxo projetado</span><h3>Entradas, compromissos e saldo mensal</h3></div><span className="soft-badge">Jul/26 — Jan/27</span></div>
          <div className="chart-wrap chart-large">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={cashflow} margin={{ top: 10, right: 10, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="incomeGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#ff7a18" stopOpacity={0.4}/><stop offset="95%" stopColor="#ff7a18" stopOpacity={0}/></linearGradient>
                </defs>
                <CartesianGrid stroke="#2a2d31" vertical={false} />
                <XAxis dataKey="month" stroke="#8c9199" tickLine={false} axisLine={false} />
                <YAxis width={58} stroke="#8c9199" tickLine={false} axisLine={false} tickFormatter={(value) => `R$${value}`} />
                <Tooltip content={<ChartTooltip />} />
                <Area type="monotone" dataKey="income" name="Entradas" stroke="#ff7a18" fill="url(#incomeGradient)" strokeWidth={3} />
                <Line type="monotone" dataKey="expense" name="Compromissos" stroke="#d0d3d8" strokeWidth={2} dot={{ r: 3 }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div style={{ display: "flex", gap: "16px", padding: "4px 16px 0", fontSize: "12px", color: "var(--muted)", flexWrap: "wrap" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><span style={{ width: "12px", height: "3px", background: "#ff7a18", borderRadius: "2px", display: "inline-block" }} />Entradas</span><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><span style={{ width: "12px", height: "3px", background: "#d0d3d8", borderRadius: "2px", display: "inline-block" }} />Compromissos</span></div>
          <div className="chart-note"><TrendingUp size={16} /><span>A projeção usa somente dados cadastrados. Nubank e Unicred já foram importados a partir dos lançamentos visíveis.</span></div>
        </article>

        <article className="panel money-route-panel">
          <div className="panel-heading"><div><span>Leitura rápida</span><h3>O caminho do dinheiro</h3></div><CircleDollarSign size={20} /></div>
          <div className="money-route">
            <button type="button" onClick={onNavigateReceivables}>
              <span>Maior origem</span>
              <strong>{topIncomeSource?.source || "Sem entradas"}</strong>
              <small>{brl.format(topIncomeSource?.amount || 0)}</small>
            </button>
            <div className="money-route-balance">
              <ArrowUpRight size={17} />
              <span>Saldo do período</span>
              <strong>{brl.format(projectedBalance)}</strong>
              <ArrowDownRight size={17} />
            </div>
            <button type="button" onClick={onNavigateSpending}>
              <span>Maior destino</span>
              <strong>{topExpenseCategory?.name || "Sem saídas"}</strong>
              <small>{brl.format(topExpenseCategory?.value || 0)}</small>
            </button>
          </div>
          <p className="panel-explainer">Este resumo mostra apenas os maiores grupos. Abra Entradas ou Gastos para ver todas as origens e destinos.</p>
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="panel">
          <div className="panel-heading"><div><span>Próximos movimentos</span><h3>Agenda financeira</h3></div><CalendarClock size={20} /></div>
          <div className="timeline-list">
            {upcoming.map((entry) => (
              <div className="timeline-item" key={entry.id}>
                <div className={classNames("timeline-icon", entry.kind === "income" ? "income" : "expense")}>{entry.kind === "income" ? <ArrowUpRight size={17} /> : <ArrowDownRight size={17} />}</div>
                <div><strong>{entry.title}</strong><span>{formatDate(entry.dueDate)} · {entry.category}{entry.installment ? ` · ${entry.installment}` : ""}</span></div>
                <div className="timeline-value"><strong>{entry.kind === "income" ? "+" : "−"}{brl.format(entry.amount)}</strong><button onClick={() => settleEntry(entry)} title="Dar baixa"><Check size={15} /></button></div>
              </div>
            ))}
          </div>
        </article>

        <article className="panel">
          <div className="panel-heading"><div><span>Próximas análises</span><h3>Abra o detalhe certo</h3></div><Gauge size={20} /></div>
          <div className="page-shortcuts">
            <button type="button" onClick={onNavigateReceivables}><ArrowUpRight size={18} /><span><strong>Origens das entradas</strong><small>Quem paga e quando entra</small></span></button>
            <button type="button" onClick={onNavigateSpending}><ArrowDownRight size={18} /><span><strong>Destinos das saídas</strong><small>Categorias e lançamentos</small></span></button>
            <button type="button" onClick={onNavigateCards}><CreditCard size={18} /><span><strong>Compromissos futuros</strong><small>Faturas e parcelas</small></span></button>
          </div>
        </article>
      </section>

      <section className="dashboard-grid dashboard-grid-primary" style={{ marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Motor de decisão</span><h3>Recomendações e alertas inteligentes</h3></div><Gauge size={20} /></div>
          {recommendations.length > 0 ? (
            <div className="recommendations-panel">
              {recommendations.map((rec) => (
                <div key={rec.id} className={`recommendation-card rec-${rec.category}`}>
                  <h4>💡 {rec.title}</h4>
                  <p>{rec.subtitle}</p>
                  <div className="data-note">{rec.dataDetails}</div>
                  <div className="action-box">🎯 Ação: {rec.action}</div>
                  <div className="impact-box">✨ Impacto: {rec.expectedImpact}</div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="Nenhuma recomendação no momento" description="Seu fluxo de caixa está equilibrado e sem riscos operacionais detectados. Continue monitorando regularmente." />
          )}
        </article>

        <article className="panel">
          <div className="panel-heading"><div><span>Diagnóstico</span><h3>Saúde financeira</h3></div><ShieldCheck size={20} /></div>
          <div className="health-box">
            <div className="health-header">
              <span className="health-title">Status Geral</span>
              <strong className="health-score" style={{ color: health.score >= 70 ? "var(--success)" : health.score >= 45 ? "var(--warning)" : "var(--danger)" }}>{health.score}/100</strong>
            </div>
            <div className="health-desc" style={{ borderLeftColor: health.score >= 70 ? "var(--success)" : health.score >= 45 ? "var(--warning)" : "var(--danger)" }}>
              <strong>{health.label}:</strong> {health.diagnostico}
            </div>
            <div className="health-dimensions">
              <div className="health-dim-item">
                <div className={`health-dim-dot ${health.liquidez}`} />
                <span>Liquidez</span>
              </div>
              <div className="health-dim-item">
                <div className={`health-dim-dot ${health.comprometimento}`} />
                <span>Comprometimento</span>
              </div>
              <div className="health-dim-item">
                <div className={`health-dim-dot ${health.previsibilidade}`} />
                <span>Previsibilidade</span>
              </div>
              <div className="health-dim-item">
                <div className={`health-dim-dot ${health.acumulacao}`} />
                <span>Meta</span>
              </div>
            </div>
          </div>
        </article>
      </section>
    </>
  );
}

function Receivables({ entries, state, selectedPeriod, settleEntry, removeEntry, onEdit, today, onAddEntry, updateEntry, setHistoryModalEntry }: {
  entries: FinanceEntry[];
  state: FinanceState;
  selectedPeriod: string;
  settleEntry: (entry: FinanceEntry) => void;
  removeEntry: (id: string) => void;
  onEdit: (entry: FinanceEntry) => void;
  today: string;
  onAddEntry: () => void;
  updateEntry?: (id: string, updated: Omit<FinanceEntry, "id">) => void;
  setHistoryModalEntry?: (entry: FinanceEntry) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<"todos" | "aberto" | "recebido" | "atrasado" | "confirmado" | "previsto">("todos");
  const pending = entries.filter((entry) => entry.status !== "recebido");
  const received = entries.filter((entry) => entry.status === "recebido");
  const confirmed = pending.filter((entry) => entry.status === "a_receber_confirmado");
  const forecast = pending.filter((entry) => entry.status === "a_receber_incerto" || entry.status === "projetado");
  const overdue = pending.filter((entry) => entry.dueDate < today);
  const expectedTotal = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const receivedTotal = received.reduce((sum, entry) => sum + entry.amount, 0);
  const openTotal = pending.reduce((sum, entry) => sum + entry.amount, 0);
  const collectionRate = expectedTotal > 0 ? (receivedTotal / expectedTotal) * 100 : 0;
  const previousDate = (() => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const date = new Date(year, month - 2, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  })();
  const previousExpected = state.entries.filter((entry) => entry.kind === "income" && entry.dueDate.slice(0, 7) === previousDate)
    .reduce((sum, entry) => sum + entry.amount, 0);
  const expectedDelta = previousExpected > 0 ? ((expectedTotal - previousExpected) / previousExpected) * 100 : 0;
  const bySource = [...new Set(entries.map((entry) => entry.source || entry.title))]
    .map((source) => {
      const sourceEntries = entries.filter((entry) => (entry.source || entry.title) === source);
      const sourceReceived = sourceEntries.filter((entry) => entry.status === "recebido").reduce((sum, entry) => sum + entry.amount, 0);
      return {
        source,
        amount: sourceEntries.reduce((sum, entry) => sum + entry.amount, 0),
        count: sourceEntries.length,
        nextDate: [...sourceEntries].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]?.dueDate,
        received: sourceReceived,
        confirmed: sourceEntries.filter((entry) => entry.status === "a_receber_confirmado").reduce((sum, entry) => sum + entry.amount, 0),
      };
    })
    .sort((a, b) => b.amount - a.amount);
  const nextReceivables = state.entries
    .filter((entry) => entry.kind === "income" && entry.status !== "recebido" && entry.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 6);
  const next30Incomes = state.entries.filter((entry) => entry.kind === "income" && entry.status !== "recebido" && entry.dueDate >= today && entry.dueDate <= addDays(today, 30));
  const next30Expenses = state.entries.filter((entry) => entry.kind === "expense" && entry.paidBy !== "father" && entry.status !== "realizado" && entry.dueDate >= today && entry.dueDate <= addDays(today, 30));
  const next30Confirmed = next30Incomes.filter((entry) => entry.status === "a_receber_confirmado").reduce((sum, entry) => sum + entry.amount, 0);
  const next30Expected = next30Incomes.reduce((sum, entry) => sum + entry.amount, 0);
  const next30ExpensesTotal = next30Expenses.reduce((sum, entry) => sum + entry.amount, 0);
  const next30ProjectedNet = next30Confirmed - next30ExpensesTotal;
  const recurringIncome = entries.filter((entry) => entry.recurring).reduce((sum, entry) => sum + entry.amount, 0);
  const oneOffIncome = Math.max(0, expectedTotal - recurringIncome);
  const aging = [
    { label: "Atrasados", value: overdue.reduce((sum, entry) => sum + entry.amount, 0), count: overdue.length },
    { label: "Próximos 7 dias", value: pending.filter((entry) => entry.dueDate >= today && entry.dueDate <= addDays(today, 7)).reduce((sum, entry) => sum + entry.amount, 0), count: pending.filter((entry) => entry.dueDate >= today && entry.dueDate <= addDays(today, 7)).length },
    { label: "8 a 30 dias", value: pending.filter((entry) => entry.dueDate > addDays(today, 7) && entry.dueDate <= addDays(today, 30)).reduce((sum, entry) => sum + entry.amount, 0), count: pending.filter((entry) => entry.dueDate > addDays(today, 7) && entry.dueDate <= addDays(today, 30)).length },
  ];
  const history = Array.from({ length: 6 }, (_, index) => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const date = new Date(year, month - 1 - (5 - index), 1);
    const period = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const monthEntries = state.entries.filter((entry) => entry.kind === "income" && entry.dueDate.slice(0, 7) === period);
    return {
      month: monthLabel(period),
      expected: monthEntries.reduce((sum, entry) => sum + entry.amount, 0),
      received: monthEntries.filter((entry) => entry.status === "recebido").reduce((sum, entry) => sum + entry.amount, 0),
    };
  });
  const topSourceShare = expectedTotal > 0 && bySource[0] ? (bySource[0].amount / expectedTotal) * 100 : 0;
  const alerts = [
    overdue.length > 0 ? { tone: "danger", title: "Existem recebimentos atrasados", description: `${brl.format(aging[0].value)} em ${overdue.length} lançamento(s) precisam de acompanhamento.` } : null,
    topSourceShare > 60 ? { tone: "warning", title: "Alta concentração de renda", description: `${bySource[0].source} representa ${topSourceShare.toFixed(0)}% do esperado no período.` } : null,
    forecast.reduce((sum, entry) => sum + entry.amount, 0) > confirmed.reduce((sum, entry) => sum + entry.amount, 0) && pending.length > 0 ? { tone: "info", title: "A maior parte ainda é previsão", description: "Use apenas os valores confirmados para decisões imediatas de caixa." } : null,
    expectedDelta < -10 ? { tone: "warning", title: "Queda contra o mês anterior", description: `O total esperado caiu ${Math.abs(expectedDelta).toFixed(0)}% contra ${monthLabel(previousDate)}.` } : null,
    next30ProjectedNet < 0 ? { tone: "danger", title: "Entradas confirmadas não cobrem os próximos 30 dias", description: `Faltam ${brl.format(Math.abs(next30ProjectedNet))} considerando apenas recebimentos confirmados.` } : null,
  ].filter(Boolean) as Array<{ tone: "danger" | "warning" | "info"; title: string; description: string }>;
  const filteredEntries = entries.filter((entry) => {
    if (statusFilter === "todos") return true;
    if (statusFilter === "aberto") return entry.status !== "recebido";
    if (statusFilter === "recebido") return entry.status === "recebido";
    if (statusFilter === "atrasado") return entry.status !== "recebido" && entry.dueDate < today;
    if (statusFilter === "confirmado") return entry.status === "a_receber_confirmado";
    return entry.status === "a_receber_incerto" || entry.status === "projetado";
  });
  return (
    <>
      <section className="decision-hero flex-col" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "28px 32px", marginBottom: "24px" }}>
        <span className="eyebrow"><HandCoins size={16} /> Fluxo de recebimentos</span>
        <h2 style={{ fontSize: "14px", fontWeight: 600, color: "var(--muted-2)", margin: 0 }}>Quanto estava previsto entrar em {monthLabel(selectedPeriod)}?</h2>
        <strong style={{ fontSize: "38px", fontWeight: 800, color: "var(--text)", display: "block", margin: "6px 0", letterSpacing: "-0.02em" }}>{brl.format(expectedTotal)}</strong>
        <p style={{ fontSize: "13px", color: "var(--muted)", margin: 0, lineHeight: "1.4" }}>
          {brl.format(receivedTotal)} já entrou, {brl.format(openTotal)} continua em aberto, distribuído entre {bySource.length} {bySource.length === 1 ? "origem" : "origens"}.
        </p>
      </section>

      <section className="stat-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <StatCard title="Esperado" value={brl.format(expectedTotal)} subtitle={`${entries.length} lançamentos no período`} icon={HandCoins} tooltip="Soma de todos os recebimentos previstos para o período." />
        <StatCard title="Recebido" value={brl.format(receivedTotal)} subtitle={`${received.length} entradas realizadas`} icon={Check} tone="positive" tooltip="Valores marcados como efetivamente recebidos." />
        <StatCard title="Em aberto" value={brl.format(openTotal)} subtitle={`${pending.length} recebimentos pendentes`} icon={BellRing} tone={openTotal > 0 ? "warning" : "default"} tooltip="Valores esperados que ainda não foram recebidos." />
        <StatCard title="Taxa realizada" value={`${collectionRate.toFixed(0)}%`} subtitle={`${expectedDelta > 0 ? "+" : ""}${expectedDelta.toFixed(0)}% esperado vs. mês anterior`} icon={Gauge} tooltip="Percentual do valor esperado no período que já foi recebido." />
        <StatCard
          title="Confirmado"
          value={brl.format(confirmed.reduce((sum, entry) => sum + entry.amount, 0))}
          subtitle={`${confirmed.length} recebimentos com entrada esperada`}
          icon={Check}
          tone="positive"
          tooltip="Valores em aberto marcados como recebimento confirmado."
        />
        <StatCard
          title="Previsto"
          value={brl.format(forecast.reduce((sum, entry) => sum + entry.amount, 0))}
          subtitle={`${forecast.length} valores ainda incertos`}
          icon={TrendingUp}
          tooltip="Valores projetados ou incertos; não devem ser tratados como dinheiro garantido."
        />
        <StatCard
          title="Em atraso"
          value={brl.format(overdue.reduce((sum, entry) => sum + entry.amount, 0))}
          subtitle={`${overdue.length} ${overdue.length === 1 ? "recebimento vencido" : "recebimentos vencidos"}`}
          icon={BellRing}
          tone={overdue.length ? "warning" : "default"}
          tooltip="Recebimentos cuja data de vencimento é anterior a hoje e que ainda não foram marcados como recebidos."
        />
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1.4fr 1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Leitura do período</span><h3>{collectionRate >= 80 ? "A maior parte das entradas já foi realizada." : "Ainda há dependência de entradas futuras."}</h3></div><TrendingUp size={20} /></div>
          <div style={{ padding: "16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "12px" }}>
            <div className="metric-box"><small>Contra {monthLabel(previousDate)}</small><strong style={{ color: expectedDelta < -10 ? "var(--danger)" : expectedDelta > 10 ? "var(--success)" : "var(--text)" }}>{expectedDelta > 0 ? "+" : ""}{expectedDelta.toFixed(0)}%</strong></div>
            <div className="metric-box"><small>Recebimento confirmado</small><strong>{brl.format(confirmed.reduce((sum, entry) => sum + entry.amount, 0))}</strong></div>
            <div className="metric-box"><small>Maior origem</small><strong>{bySource[0]?.source || "—"}</strong></div>
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Janela de recebimento</span><h3>Quando o dinheiro entra</h3></div><CalendarClock size={20} /></div>
          <div className="rank-list">{aging.map((item) => <div key={item.label}><span>{item.label} <small style={{ color: "var(--muted)" }}>({item.count})</small></span><strong>{brl.format(item.value)}</strong></div>)}</div>
        </article>
      </section>
      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading"><div><span>Origem dos valores</span><h3>De quem o dinheiro vem</h3></div><span className="soft-badge">{bySource.length} {bySource.length === 1 ? "origem" : "origens"}</span></div>
          {bySource.length === 0
            ? <EmptyState title="Nenhum valor aguardando entrada" description="Adicione um recebimento para acompanhar sua origem e previsão." action={{ label: "Adicionar entrada", onClick: onAddEntry }} />
            : <div className="source-breakdown">
                {bySource.map((item) => (
                  <div className="source-breakdown-row" key={item.source}>
                    <div className="source-breakdown-main">
                      <span className="source-avatar">{item.source.slice(0, 1).toUpperCase()}</span>
                      <span><strong>{item.source}</strong><small>{item.count} {item.count === 1 ? "lançamento" : "lançamentos"} · próxima data {item.nextDate ? formatDate(item.nextDate) : "não informada"}</small></span>
                    </div>
                    <div className="source-breakdown-value">
                      <strong>{brl.format(item.amount)}</strong>
                      <small>{item.amount > 0 ? ((item.received / item.amount) * 100).toFixed(0) : 0}% recebido</small>
                    </div>
                    <div className="source-share"><i style={{ width: `${expectedTotal > 0 ? (item.amount / expectedTotal) * 100 : 0}%` }} /></div>
                  </div>
                ))}
              </div>}
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Confiança da entrada</span><h3>Confirmado x previsto</h3></div><ShieldCheck size={20} /></div>
          <div className="status-composition">
            <div><span>Recebido</span><strong>{brl.format(receivedTotal)}</strong><i><b style={{ width: `${expectedTotal > 0 ? (receivedTotal / expectedTotal) * 100 : 0}%` }} /></i></div>
            <div><span>Confirmado e em aberto</span><strong>{brl.format(confirmed.reduce((sum, entry) => sum + entry.amount, 0))}</strong><i><b className="muted-fill" style={{ width: `${expectedTotal > 0 ? (confirmed.reduce((sum, entry) => sum + entry.amount, 0) / expectedTotal) * 100 : 0}%` }} /></i></div>
            <div><span>Previsto ou incerto</span><strong>{brl.format(forecast.reduce((sum, entry) => sum + entry.amount, 0))}</strong><i><b className="muted-fill" style={{ width: `${expectedTotal > 0 ? (forecast.reduce((sum, entry) => sum + entry.amount, 0) / expectedTotal) * 100 : 0}%` }} /></i></div>
          </div>
          <p className="panel-explainer">Recebido é caixa realizado; confirmado é entrada esperada com alta confiança; previsto ainda pode mudar.</p>
        </article>
      </section>
      <section className="dashboard-grid dashboard-grid-primary" style={{ marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Histórico</span><h3>Esperado x recebido</h3></div><span className="soft-badge">6 meses</span></div>
          <div className="chart-wrap chart-large" style={{ height: "260px" }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid stroke="#2a2d31" vertical={false} />
                <XAxis dataKey="month" stroke="#8c9199" tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                <YAxis stroke="#8c9199" tickLine={false} axisLine={false} tickFormatter={(value) => `R$${value}`} tick={{ fontSize: 11 }} />
                <Tooltip content={<ChartTooltip />} />
                <Line type="monotone" dataKey="expected" name="Esperado" stroke="#ff9a44" strokeWidth={2.5} dot={false} />
                <Line type="monotone" dataKey="received" name="Recebido" stroke="#22c55e" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Próximas entradas</span><h3>Calendário de caixa</h3></div><CalendarClock size={20} /></div>
          {nextReceivables.length === 0 ? <EmptyState title="Nenhuma entrada futura" description="Adicione um recebimento para projetar o caixa." action={{ label: "Adicionar entrada", onClick: onAddEntry }} /> : <div className="rank-list">{nextReceivables.map((entry) => <div key={entry.id}><span><strong>{entry.source || entry.title}</strong><small style={{ display: "block", color: "var(--muted)", marginTop: "2px" }}>{formatDate(entry.dueDate)} · {statusLabel(entry, today)}</small></span><strong>{brl.format(entry.amount)}</strong></div>)}</div>}
        </article>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Alertas</span><h3>O que merece atenção</h3></div><BellRing size={20} /></div>
          {alerts.length === 0 ? <EmptyState title="Nenhum alerta relevante" description="As entradas do período estão dentro dos padrões identificados." /> : <div className="quality-issues spending-alerts">{alerts.map((alert) => <div key={alert.title} className={`spending-alert-${alert.tone}`}><span>{alert.tone === "danger" ? "!" : alert.tone === "warning" ? "~" : "i"}</span><p><strong>{alert.title}</strong><br />{alert.description}</p></div>)}</div>}
        </article>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1.4fr 1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Impacto no caixa</span><h3>Os próximos 30 dias fecham positivos?</h3></div><WalletCards size={20} /></div>
          <div style={{ padding: "16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
            <div className="metric-box"><small>Entradas confirmadas</small><strong>{brl.format(next30Confirmed)}</strong></div>
            <div className="metric-box"><small>Entradas esperadas</small><strong>{brl.format(next30Expected)}</strong></div>
            <div className="metric-box"><small>Despesas previstas</small><strong>{brl.format(next30ExpensesTotal)}</strong></div>
            <div className="metric-box"><small>Saldo projetado</small><strong style={{ color: next30ProjectedNet >= 0 ? "var(--success)" : "var(--danger)" }}>{brl.format(next30ProjectedNet)}</strong></div>
          </div>
          <p className="panel-explainer">O saldo usa apenas entradas confirmadas para medir segurança. Entradas previstas aparecem separadas para não superestimar o caixa.</p>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Natureza da renda</span><h3>Recorrente x eventual</h3></div><RotateCcw size={20} /></div>
          <div className="rank-list">
            <div><span>Recorrente</span><strong>{brl.format(recurringIncome)}</strong></div>
            <div><span>Eventual</span><strong>{brl.format(oneOffIncome)}</strong></div>
            <div><span>Dependência recorrente</span><strong>{expectedTotal > 0 ? `${((recurringIncome / expectedTotal) * 100).toFixed(0)}%` : "0%"}</strong></div>
          </div>
          <p className="panel-explainer">Renda recorrente tende a ser mais previsível; renda eventual deve ser tratada com mais cautela no planejamento.</p>
        </article>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Detalhamento</span><h3>Quem paga, quanto e quando</h3></div><div className="receivable-filter" role="group" aria-label="Filtrar recebimentos">{(["todos", "aberto", "recebido", "atrasado", "confirmado", "previsto"] as const).map((filter) => <button key={filter} type="button" className={statusFilter === filter ? "active" : ""} onClick={() => setStatusFilter(filter)}>{filter === "todos" ? "Todos" : filter === "aberto" ? "Em aberto" : filter === "recebido" ? "Recebidos" : filter === "atrasado" ? "Atrasados" : filter === "confirmado" ? "Confirmados" : "Previstos"}</button>)}</div></div>
          {filteredEntries.length === 0
            ? <EmptyState title="Nenhum recebimento registrado neste período" description="Adicione entradas para acompanhar o que está por vir." action={{ label: "Adicionar entrada", onClick: onAddEntry }} />
            : <EntryTable entries={[...filteredEntries].sort((a, b) => a.dueDate.localeCompare(b.dueDate))} settleEntry={settleEntry} removeEntry={removeEntry} onEdit={onEdit} today={today} updateEntry={updateEntry} setHistoryModalEntry={setHistoryModalEntry} />}
        </article>
      </section>
    </>
  );
}

function getStateCards(state: FinanceState): Card[] {
  if (state.cards) return state.cards;
  const names = new Set<string>();
  state.invoices?.forEach((invoice) => names.add(invoice.cardId));
  state.entries
    .filter((entry) => entry.account && (entry.invoiceMonth || entry.installment || entry.transactionType === "invoice_payment"))
    .forEach((entry) => names.add(entry.account!));
  return Array.from(names).map((name, index) => ({
    id: `legacy-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    closingDay: 1,
    dueDay: name.toLowerCase() === "unicred" ? 11 : 10,
    color: index % 2 === 0 ? "#7c3aed" : "#0891b2",
    status: "active" as const,
  }));
}

function cardMatchesEntry(entry: FinanceEntry, card: Card): boolean {
  return entry.cardId === card.id || entry.account?.toLowerCase() === card.name.toLowerCase();
}

function getCardsPeriod(state: FinanceState, selectedPeriod: string): string {
  const availablePeriods = new Set<string>();
  state.invoices?.forEach((invoice) => availablePeriods.add(invoice.referenceMonth));
  state.entries.forEach((entry) => {
    if (entry.invoiceMonth && entry.account) availablePeriods.add(entry.invoiceMonth);
  });

  if (availablePeriods.has(selectedPeriod)) return selectedPeriod;
  return Array.from(availablePeriods).sort().at(-1) || selectedPeriod;
}

function CardsPage({ commitments, state, setState, selectedPeriod }: {
  commitments: Array<{ month: string; value: number }>;
  state: FinanceState;
  setState: React.Dispatch<React.SetStateAction<FinanceState>>;
  selectedPeriod: string;
}) {
  const [showFutureBreakdown, setShowFutureBreakdown] = useState(false);
  const [editingCard, setEditingCard] = useState<Card | null>(null);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const cards = getStateCards(state);
  const activeCards = cards.filter((card) => card.status === "active");
  const cardsPeriod = getCardsPeriod(state, selectedPeriod);
  const cardViews = activeCards.map((card) => ({
    card,
    invoice: buildInvoiceView(state, card.name, cardsPeriod, card.id),
    payment: state.entries.find(
      (entry) =>
        entry.transactionType === "invoice_payment" &&
        (entry.account?.toLowerCase() === card.name.toLowerCase() ||
          entry.title.toLowerCase().includes(card.name.toLowerCase()))
    ),
  }));
  const installments = state.entries
    .filter((entry) => entry.kind === "expense" && entry.installment && entry.status !== "realizado")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const remaining = installments.reduce((sum, entry) => sum + entry.amount, 0);
  const [selectedYear, selectedMonth] = cardsPeriod.split("-").map(Number);
  const nextMonthDate = new Date(selectedYear, selectedMonth, 1);
  const nextMonthPeriod = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, "0")}`;
  const nextMonthCommitted = state.entries
    .filter((entry) => entry.kind === "expense" && entry.paidBy !== "father" && entry.status !== "realizado" && (entry.invoiceMonth || entry.dueDate.slice(0, 7)) === nextMonthPeriod)
    .reduce((sum, entry) => sum + entry.amount, 0);

  const cardsOpen = cardViews.reduce((sum, item) => sum + item.invoice.identifiedSubtotal, 0);
  const importedCount = cardViews.filter((item) => item.invoice.entries.length > 0).length;

  function saveCard(card: Card) {
    setState((current) => {
      const currentCards = getStateCards(current);
      const exists = currentCards.some((item) => item.id === card.id);
      return {
        ...current,
        cards: exists
          ? currentCards.map((item) => item.id === card.id ? card : item)
          : [...currentCards, card],
        updatedAt: new Date().toISOString(),
      };
    });
    setCardModalOpen(false);
    setEditingCard(null);
  }

  function removeCard(card: Card) {
    const linkedEntries = state.entries.filter((entry) => entry.account?.toLowerCase() === card.name.toLowerCase()).length;
    const message = linkedEntries
      ? `Remover ${card.name}? ${linkedEntries} lançamento(s) histórico(s) continuarão preservados.`
      : `Remover o cartão ${card.name}?`;
    if (!window.confirm(message)) return;
    setState((current) => ({
      ...current,
      cards: getStateCards(current).filter((item) => item.id !== card.id),
      updatedAt: new Date().toISOString(),
    }));
  }

  return (
    <>
      <section className="decision-hero flex-col" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "28px 32px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "16px", flexWrap: "wrap" }}>
          <span className="eyebrow"><CreditCard size={16} /> Compromissos atuais e futuros</span>
          <button className="primary-button compact" onClick={() => { setEditingCard(null); setCardModalOpen(true); }}><Plus size={16} />Adicionar cartão</button>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", flexWrap: "wrap", gap: "20px" }}>
          <div style={{ flex: 1, minWidth: "280px" }}>
            <h2 style={{ fontSize: "14px", fontWeight: 600, color: "var(--muted-2)", margin: 0 }}>Quanto está identificado nas faturas de {monthLabel(cardsPeriod)}?</h2>
            <strong style={{ fontSize: "38px", fontWeight: 800, color: "var(--text)", display: "block", margin: "6px 0", letterSpacing: "-0.02em" }}>{brl.format(cardsOpen)}</strong>
            <p style={{ fontSize: "13px", color: "var(--muted)", margin: 0, lineHeight: "1.4" }}>
              Subtotal identificado em {activeCards.length} cartão(ões) ativo(s) — {monthLabel(cardsPeriod)}.
            </p>
            {cardViews.filter((item) => item.payment).map(({ card, payment }) => (
              <p key={card.id} style={{ fontSize: "12px", color: "var(--warning)", margin: "4px 0 0 0" }}>
                Pagamento {card.name} recebido: {brl.format(payment!.amount)} (não contabilizado como gasto)
              </p>
            ))}
          </div>
          <div className="card-stack" style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            {cardViews.map(({ card, invoice }) => {
              const statusLabel = invoice.status === "paid" ? "Paga" : invoice.status === "closed" ? "Fechada" : invoice.status === "partial" ? "Parcial" : "Aberta";
              return (
                <div className="credit-card" key={card.id} style={{ padding: "12px 16px", minWidth: "210px", borderRadius: "var(--r-md)", background: `${card.color || "#7c3aed"}18`, border: `1px solid ${card.color || "#7c3aed"}55` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "12px" }}>
                    <small style={{ color: card.color || "#a78bfa", fontSize: "10px", fontWeight: 700, textTransform: "uppercase" }}>{card.name}{card.lastFour ? ` •••• ${card.lastFour}` : ""}</small>
                    <span style={{ display: "flex", gap: "4px" }}>
                      <button className="icon-button" aria-label={`Editar ${card.name}`} onClick={() => { setEditingCard(card); setCardModalOpen(true); }}><Pencil size={13}/></button>
                      <button className="icon-button danger-icon" aria-label={`Remover ${card.name}`} onClick={() => removeCard(card)}><Trash2 size={13}/></button>
                    </span>
                  </div>
                  <strong style={{ display: "block", fontSize: "17px", margin: "5px 0" }}>{brl.format(invoice.identifiedSubtotal)}</strong>
                  <span style={{ fontSize: "10px", color: "var(--muted)" }}>{statusLabel} · {invoice.entries.length} lançamentos{invoice.officialTotal ? ` · oficial ${brl.format(invoice.officialTotal)}` : ""}</span>
                </div>
              );
            })}
            {activeCards.length === 0 && <EmptyState title="Nenhum cartão cadastrado" description="Adicione seu primeiro cartão para acompanhar faturas e limites." />}
          </div>
        </div>
      </section>

      <section className="stat-grid stat-grid-three">
        <StatCard
          title="Parcelas futuras"
          value={brl.format(remaining)}
          subtitle={`${installments.length} parcelas ainda em aberto`}
          icon={WalletCards}
          tone="warning"
          tooltip="Total de parcelas futuras cadastradas."
          onClick={() => setShowFutureBreakdown(true)}
        />
        <StatCard
          title={`Próximo mês`}
          value={brl.format(nextMonthCommitted)}
          subtitle={`já comprometido em ${monthLabel(nextMonthPeriod)}`}
          icon={CalendarClock}
          tooltip="Despesas e parcelas em aberto já associadas ao próximo mês."
        />
        <StatCard
          title="Cartões identificados"
          value={`${importedCount} de ${activeCards.length}`}
          subtitle={activeCards.length > 0 && importedCount === activeCards.length ? "todos possuem lançamentos" : "há cartão sem lançamentos"}
          icon={FileSpreadsheet}
          tone={importedCount < activeCards.length ? "warning" : "positive"}
          tooltip="Cartões cadastrados com lançamentos identificados no sistema."
        />
      </section>
      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading"><div><span>Calendário futuro</span><h3>Quanto já está comprometido por mês</h3></div></div>
          <div className="chart-wrap chart-large"><ResponsiveContainer width="100%" height="100%"><BarChart data={commitments} margin={{ top: 10, right: 10, left: 4, bottom: 0 }}><CartesianGrid stroke="#2a2d31" vertical={false}/><XAxis dataKey="month" stroke="#8c9199" tickLine={false} axisLine={false}/><YAxis width={58} stroke="#8c9199" tickLine={false} axisLine={false} tickFormatter={(value) => `R$${value}`}/><Tooltip content={<ChartTooltip />} /><Bar dataKey="value" name="Comprometido" fill="#ff7a18" radius={[8,8,0,0]} /></BarChart></ResponsiveContainer></div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Próximos vencimentos</span><h3>Parcelas ainda ativas</h3></div></div>
          {installments.length === 0
            ? <EmptyState title="Nenhuma parcela em aberto" description="As compras parceladas futuras aparecerão aqui." />
            : <div className="compact-list">{installments.slice(0, 10).map((entry) => <div key={entry.id}><span><strong>{entry.title}</strong><small>{formatDate(entry.dueDate)} · {entry.installment} · {entry.account || "Conta não informada"}</small></span><b>{brl.format(entry.amount)}</b></div>)}</div>}
        </article>
      </section>

      {cardModalOpen && (
        <CardModal
          card={editingCard}
          accounts={state.accounts}
          onClose={() => { setCardModalOpen(false); setEditingCard(null); }}
          onSave={saveCard}
        />
      )}

      {showFutureBreakdown && (
        <div className="modal-backdrop" style={{ zIndex: 1000 }} onClick={() => setShowFutureBreakdown(false)}>
          <div className="modal-content" style={{ maxWidth: "500px", width: "90%", padding: "24px" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <div>
                <span style={{ fontSize: "11px", textTransform: "uppercase", color: "var(--muted)", fontWeight: "bold" }}>Memória de Cálculo</span>
                <h3 style={{ margin: "4px 0 0 0", fontSize: "16px" }}>Comprometido Futuro</h3>
              </div>
              <button className="icon-button" onClick={() => setShowFutureBreakdown(false)}><X size={18} /></button>
            </div>
            <p style={{ fontSize: "13px", color: "var(--muted)", marginBottom: "16px" }}>
              Total de parcelas futuras de compras já realizadas. Inclui parcelas de cartão e despesas recorrentes.
            </p>
            <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-sm)", maxHeight: "350px", overflowY: "auto" }}>
              {installments.filter((e) => e.status !== "realizado").slice(0, 30).map((entry) => (
                <div key={entry.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", borderBottom: "1px solid var(--border)", fontSize: "12px" }}>
                  <div>
                    <strong>{entry.title}</strong>
                    <span style={{ display: "block", fontSize: "10px", color: "var(--muted)" }}>
                      {formatDate(entry.dueDate)} · {entry.installment} · {entry.account || "Conta"}
                    </span>
                  </div>
                  <strong style={{ color: "var(--danger)" }}>-{brl.format(entry.amount)}</strong>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", background: "rgba(255,255,255,0.02)", fontWeight: "bold", fontSize: "13px" }}>
                <span>Total Futuro</span>
                <span style={{ color: "var(--danger)" }}>-{brl.format(remaining)}</span>
              </div>
            </div>
            <div style={{ marginTop: "12px", fontSize: "11px", color: "var(--muted)" }}>
              Fórmula: Soma de parcelas futuras de todas as contas (exclui já realizadas/pagas)
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function CardModal({ card, accounts, onClose, onSave }: {
  card: Card | null;
  accounts: FinanceState["accounts"];
  onClose: () => void;
  onSave: (card: Card) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const lastFour = String(form.get("lastFour") || "").replace(/\D/g, "").slice(-4);
    const creditLimitValue = String(form.get("creditLimit") || "").replace(",", ".");
    onSave({
      id: card?.id || `card-${crypto.randomUUID()}`,
      name: sanitizeString(String(form.get("name") || "")).slice(0, 60),
      brand: String(form.get("brand") || "other") as Card["brand"],
      lastFour: lastFour || undefined,
      closingDay: Math.min(31, Math.max(1, Number(form.get("closingDay") || 1))),
      dueDay: Math.min(31, Math.max(1, Number(form.get("dueDay") || 10))),
      creditLimit: creditLimitValue ? Math.max(0, Number(creditLimitValue)) : undefined,
      paymentAccountId: String(form.get("paymentAccountId") || "") || undefined,
      color: String(form.get("color") || "#7c3aed"),
      status: String(form.get("status") || "active") as Card["status"],
    });
  }

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }} onClick={onClose}>
      <div className="modal-content" style={{ maxWidth: "560px", width: "92%", padding: "24px" }} onClick={(event) => event.stopPropagation()}>
        <div className="panel-heading">
          <div><span>Cartão</span><h3>{card ? "Editar cartão" : "Adicionar cartão"}</h3></div>
          <button className="icon-button" aria-label="Fechar" onClick={onClose}><X size={18}/></button>
        </div>
        <form onSubmit={submit} className="card-form-grid">
          <label className="form-field card-form-wide"><span>Nome do cartão</span><input name="name" required maxLength={60} defaultValue={card?.name || ""} placeholder="Ex.: Nubank" /></label>
          <label className="form-field"><span>Bandeira</span><select name="brand" defaultValue={card?.brand || "other"}><option value="mastercard">Mastercard</option><option value="visa">Visa</option><option value="elo">Elo</option><option value="amex">American Express</option><option value="other">Outra</option></select></label>
          <label className="form-field"><span>Últimos 4 dígitos</span><input name="lastFour" inputMode="numeric" pattern="\d{4}" maxLength={4} defaultValue={card?.lastFour || ""} placeholder="1234" /></label>
          <label className="form-field"><span>Dia do fechamento</span><input name="closingDay" type="number" min={1} max={31} required defaultValue={card?.closingDay || 1} /></label>
          <label className="form-field"><span>Dia do vencimento</span><input name="dueDay" type="number" min={1} max={31} required defaultValue={card?.dueDay || 10} /></label>
          <label className="form-field"><span>Limite</span><input name="creditLimit" type="number" min={0} step="0.01" defaultValue={card?.creditLimit ?? ""} placeholder="0,00" /></label>
          <label className="form-field"><span>Conta de pagamento</span><select name="paymentAccountId" defaultValue={card?.paymentAccountId || ""}><option value="">Não vinculada</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
          <label className="form-field"><span>Cor</span><input name="color" type="color" defaultValue={card?.color || "#7c3aed"} /></label>
          <label className="form-field"><span>Status</span><select name="status" defaultValue={card?.status || "active"}><option value="active">Ativo</option><option value="inactive">Inativo</option></select></label>
          <div className="card-form-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancelar</button><button type="submit" className="primary-button"><Save size={16}/>{card ? "Salvar alterações" : "Adicionar cartão"}</button></div>
        </form>
      </div>
    </div>
  );
}

function SpendingPage({ settleEntry, removeEntry, onEdit, today, updateEntry, setHistoryModalEntry, state, setState, selectedPeriod }: {
  settleEntry: (entry: FinanceEntry) => void;
  removeEntry: (id: string) => void;
  onEdit: (entry: FinanceEntry) => void;
  today: string;
  updateEntry?: (id: string, updated: Omit<FinanceEntry, "id">) => void;
  setHistoryModalEntry?: (entry: FinanceEntry) => void;
  state: FinanceState;
  setState: React.Dispatch<React.SetStateAction<FinanceState>>;
  selectedPeriod: string;
}) {
  const [spendingViewMode, setSpendingViewMode] = useState<"compra" | "fatura" | "caixa">("compra");

  const filteredEntries = useMemo(() => {
    if (spendingViewMode === "compra") {
      return state.entries.filter((e) => {
        if (e.kind !== "expense") return false;
        const purchaseMonth = e.purchaseDate ? e.purchaseDate.slice(0, 7) : e.dueDate.slice(0, 7);
        return purchaseMonth === selectedPeriod;
      });
    }
    if (spendingViewMode === "fatura") {
      return state.entries.filter((e) => {
        if (e.kind !== "expense") return false;
        const invMonth = e.invoiceMonth || e.dueDate.slice(0, 7);
        return invMonth === selectedPeriod;
      });
    }
    return state.entries.filter((e) => e.kind === "expense" && e.dueDate.slice(0, 7) === selectedPeriod);
  }, [spendingViewMode, state.entries, selectedPeriod]);

  const ownEntries = filteredEntries.filter((entry) => entry.paidBy !== "father");
  const thirdPartyEntries = filteredEntries.filter((entry) => entry.paidBy === "father");
  const total = ownEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const paidTotal = ownEntries.filter((entry) => entry.status === "realizado").reduce((sum, entry) => sum + entry.amount, 0);
  const pendingTotal = ownEntries.filter((entry) => entry.status !== "realizado").reduce((sum, entry) => sum + entry.amount, 0);
  const paidByFather = thirdPartyEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const sorted = [...spendingByCategory(ownEntries)].sort((a, b) => b.value - a.value);
  const recurringTotal = ownEntries.filter((entry) => entry.recurring).reduce((sum, entry) => sum + entry.amount, 0);
  const installmentTotal = ownEntries.filter((entry) => Boolean(entry.installment)).reduce((sum, entry) => sum + entry.amount, 0);
  const commitmentTotal = ownEntries.filter((entry) => entry.recurring || entry.installment).reduce((sum, entry) => sum + entry.amount, 0);
  const previousPeriod = (() => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const previous = new Date(year, month - 2, 1);
    return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
  })();
  const matchesView = (entry: FinanceEntry, period: string) => {
    if (entry.kind !== "expense") return false;
    if (spendingViewMode === "compra") return (entry.purchaseDate || entry.dueDate).slice(0, 7) === period;
    if (spendingViewMode === "fatura") return (entry.invoiceMonth || entry.dueDate.slice(0, 7)) === period;
    return entry.dueDate.slice(0, 7) === period;
  };
  const previousTotal = state.entries.filter((entry) => matchesView(entry, previousPeriod) && entry.paidBy !== "father")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const delta = previousTotal > 0 ? ((total - previousTotal) / previousTotal) * 100 : 0;
  const daysInPeriod = new Date(Number(selectedPeriod.slice(0, 4)), Number(selectedPeriod.slice(5, 7)), 0).getDate();
  const currentDay = selectedPeriod === today.slice(0, 7) ? Math.max(1, Number(today.slice(8, 10))) : daysInPeriod;
  const dailyAverage = total / currentDay;
  const history = Array.from({ length: 6 }, (_, index) => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const date = new Date(year, month - 1 - (5 - index), 1);
    const period = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const value = state.entries.filter((entry) => matchesView(entry, period) && entry.paidBy !== "father")
      .reduce((sum, entry) => sum + entry.amount, 0);
    return { month: monthLabel(period), value };
  });
  const historicalAverage = history.slice(0, -1).reduce((sum, row) => sum + row.value, 0) / Math.max(history.length - 1, 1);
  const futureCommitments = Array.from({ length: 3 }, (_, index) => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const date = new Date(year, month - 1 + index, 1);
    const period = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const value = state.entries.filter((entry) => matchesView(entry, period) && entry.paidBy !== "father")
      .reduce((sum, entry) => sum + entry.amount, 0);
    return { month: monthLabel(period), value };
  });
  const byAccount = [...new Set(ownEntries.map((entry) => entry.account || "Sem conta informada"))]
    .map((account) => ({ account, amount: ownEntries.filter((entry) => (entry.account || "Sem conta informada") === account).reduce((sum, entry) => sum + entry.amount, 0) }))
    .sort((a, b) => b.amount - a.amount);
  const maxVal = sorted[0]?.value ?? 1;
  const viewLabel = spendingViewMode === "compra" ? "pela data da compra" : spendingViewMode === "fatura" ? "pelo mês da fatura" : "pelo impacto no caixa";
  const modeDescription = spendingViewMode === "compra"
    ? "Mostra o comportamento de consumo: compras feitas no período, mesmo que sejam pagas em uma fatura futura."
    : spendingViewMode === "fatura"
      ? "Mostra o compromisso financeiro: valores agrupados pelo mês da fatura ou vencimento."
      : "Mostra o caixa: despesas com vencimento dentro do período selecionado."
  const topCategory = sorted[0];
  const insight = total === 0
    ? "Não há despesas neste recorte. Tente trocar a visão para compra, fatura ou caixa."
    : delta > 10
      ? `Seus gastos subiram ${delta.toFixed(0)}% contra ${monthLabel(previousPeriod)}.`
      : delta < -10
        ? `Seus gastos caíram ${Math.abs(delta).toFixed(0)}% contra ${monthLabel(previousPeriod)}.`
        : `Seus gastos estão próximos da média de ${monthLabel(previousPeriod)}.`;
  const referencePeriods = Array.from({ length: 3 }, (_, index) => {
    const [year, month] = selectedPeriod.split("-").map(Number);
    const date = new Date(year, month - 2 - index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
  const categoryReference = (category: string) => {
    const values = referencePeriods.map((period) => state.entries
      .filter((entry) => matchesView(entry, period) && entry.paidBy !== "father" && entry.category === category)
      .reduce((sum, entry) => sum + entry.amount, 0));
    return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
  };
  const categoryAnalysis = sorted.map((item) => {
    const reference = categoryReference(item.name);
    const budget = state.budgets?.[item.name] ?? 0;
    const comparison = budget > 0 ? budget : reference;
    const variation = comparison > 0 ? ((item.value - comparison) / comparison) * 100 : 0;
    return { ...item, reference, budget, comparison, variation };
  });
  const estimatedTotal = ownEntries.filter((entry) => entry.dataQuality === "estimado").reduce((sum, entry) => sum + entry.amount, 0);
  const alerts = [
    delta > 10 ? { tone: "danger", title: "Gasto acima do mês anterior", description: `${brl.format(total - previousTotal)} a mais que ${monthLabel(previousPeriod)}.` } : null,
    topCategory && categoryAnalysis[0]?.variation > 20 ? { tone: "warning", title: `${topCategory.name} acima do limite`, description: `${Math.round(categoryAnalysis[0].variation)}% acima de ${categoryAnalysis[0].budget > 0 ? "seu orçamento" : "sua média histórica"}.` } : null,
    pendingTotal > total * 0.7 && total > 0 ? { tone: "warning", title: "Grande parte ainda está em aberto", description: `${brl.format(pendingTotal)} ainda precisa ser pago ou conciliado.` } : null,
    estimatedTotal > 0 ? { tone: "info", title: "Parte dos dados é estimada", description: `${brl.format(estimatedTotal)} depende de confirmação de data ou valor.` } : null,
  ].filter(Boolean) as Array<{ tone: "danger" | "warning" | "info"; title: string; description: string }>;

  return (
    <>
      <section className="decision-hero flex-col" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "28px 32px", marginBottom: "24px" }}>
        <span className="eyebrow"><ReceiptText size={16} /> Análise de gastos</span>
        <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
          <div style={{ flex: 1, minWidth: "280px" }}>
            <h2 style={{ fontSize: "14px", fontWeight: 600, color: "var(--muted-2)", margin: 0 }}>Quanto foi gasto {viewLabel}?</h2>
            <strong style={{ fontSize: "38px", fontWeight: 800, color: "var(--text)", display: "block", margin: "6px 0", letterSpacing: "-0.02em" }}>{brl.format(total)}</strong>
            <p style={{ fontSize: "13px", color: "var(--muted)", margin: 0, lineHeight: "1.4" }}>{modeDescription}</p>
          </div>
          <div className="type-toggle" role="group" aria-label="Modo de visualização" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "2px", height: "36px" }}>
            <button type="button" className={spendingViewMode === "compra" ? "active" : ""} onClick={() => setSpendingViewMode("compra")} style={{ height: "30px", fontSize: "11px" }}>Data da compra</button>
            <button type="button" className={spendingViewMode === "fatura" ? "active" : ""} onClick={() => setSpendingViewMode("fatura")} style={{ height: "30px", fontSize: "11px" }}>Fatura</button>
            <button type="button" className={spendingViewMode === "caixa" ? "active" : ""} onClick={() => setSpendingViewMode("caixa")} style={{ height: "30px", fontSize: "11px" }}>Caixa</button>
          </div>
        </div>
      </section>

      <section className="stat-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <StatCard title="Total gasto" value={brl.format(total)} subtitle={`${ownEntries.length} lançamentos`} icon={ReceiptText} tooltip="Total das despesas próprias no recorte selecionado." />
        <StatCard
          title="Já pago"
          value={brl.format(paidTotal)}
          subtitle={`${ownEntries.filter((entry) => entry.status === "realizado").length} saídas concluídas`}
          icon={Check}
          tooltip="Despesas do período já marcadas como pagas."
        />
        <StatCard
          title="Ainda a pagar"
          value={brl.format(pendingTotal)}
          subtitle={`${ownEntries.filter((entry) => entry.status !== "realizado").length} compromissos em aberto`}
          icon={BellRing}
          tone={pendingTotal > 0 ? "warning" : "default"}
          tooltip="Despesas cadastradas que ainda não foram marcadas como pagas."
        />
        <StatCard
          title="Pago por terceiros"
          value={brl.format(paidByFather)}
          subtitle={`${thirdPartyEntries.length} lançamentos sem impacto no seu caixa`}
          icon={ShieldCheck}
          tooltip="Despesas de custo de vida custeadas pelo seu pai (sem impacto no seu caixa)."
        />
        <StatCard title="Média por dia" value={brl.format(dailyAverage)} subtitle={`${currentDay} dias considerados`} icon={CalendarClock} tooltip="Total gasto dividido pelos dias corridos do período." />
        <StatCard title="Parcelado/recorrente" value={brl.format(commitmentTotal)} subtitle="compromissos identificados" icon={RotateCcw} tooltip="Soma de despesas parceladas ou recorrentes, sem duplicar lançamentos que têm os dois marcadores." />
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "2fr 1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Leitura do período</span><h3>{insight}</h3></div><TrendingUp size={20} /></div>
          <div style={{ padding: "16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "12px" }}>
            <div className="metric-box"><small>Contra {monthLabel(previousPeriod)}</small><strong style={{ color: delta > 10 ? "var(--danger)" : delta < -10 ? "var(--success)" : "var(--text)" }}>{delta > 0 ? "+" : ""}{delta.toFixed(0)}%</strong></div>
            <div className="metric-box"><small>Média dos 5 meses</small><strong>{brl.format(historicalAverage)}</strong></div>
            <div className="metric-box"><small>Maior categoria</small><strong>{topCategory?.name || "—"}</strong></div>
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Natureza do gasto</span><h3>O que é compromisso?</h3></div><ClipboardList size={20} /></div>
          <div className="rank-list">
            <div><span>Recorrente</span><strong>{brl.format(recurringTotal)}</strong></div>
            <div><span>Parcelado</span><strong>{brl.format(installmentTotal)}</strong></div>
            <div><span>Esporádico</span><strong>{brl.format(Math.max(0, total - commitmentTotal))}</strong></div>
          </div>
        </article>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1.4fr 1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Orçamento e referência</span><h3>Quais categorias estão pressionando?</h3></div><span className="soft-badge">limites editáveis</span></div>
          {categoryAnalysis.length === 0 ? <EmptyState title="Sem categorias para analisar" description="Cadastre despesas para criar uma referência de comportamento." /> : (
            <div className="hbar-list">
              {categoryAnalysis.slice(0, 6).map((item, index) => {
                const reference = Math.max(item.comparison, item.value, 1);
                const over = item.comparison > 0 && item.value > item.comparison;
                return <div className="hbar-item" key={`analysis-${item.name}`}>
                  <div className="hbar-header"><span>{item.name}</span><div><strong>{brl.format(item.value)}</strong><span className="hbar-pct">{item.reference > 0 ? `${item.variation > 0 ? "+" : ""}${item.variation.toFixed(0)}%` : "nova"}</span></div></div>
                  <div className="hbar-track"><div className="hbar-fill" style={{ width: `${Math.min(100, (item.value / reference) * 100)}%`, background: over ? "var(--warning)" : CHART_COLORS[index % CHART_COLORS.length] }} /></div>
                  <div className="budget-row"><small>{item.budget > 0 ? `Orçamento: ${brl.format(item.budget)}` : item.reference > 0 ? `Referência: ${brl.format(item.reference)}` : "Sem histórico suficiente"}</small><label><span>Limite</span><input aria-label={`Orçamento de ${item.name}`} className="budget-input" type="number" min="0" step="10" placeholder="—" value={item.budget || ""} onChange={(event) => { const raw = event.target.value; setState((previous) => { const budgets = { ...(previous.budgets ?? {}) }; if (raw === "") delete budgets[item.name]; else budgets[item.name] = Math.max(0, Number(raw)); return { ...previous, budgets }; }); }} /></label></div>
                </div>;
              })}
            </div>
          )}
          <p className="panel-explainer">Defina um limite para substituir a média histórica. Deixe em branco para voltar a usar a referência dos três meses anteriores.</p>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Alertas</span><h3>O que merece atenção</h3></div><BellRing size={20} /></div>
          {alerts.length === 0 ? <EmptyState title="Nenhum alerta relevante" description="O período está dentro dos padrões identificados até agora." /> : (
            <div className="quality-issues spending-alerts">
              {alerts.map((alert) => <div key={alert.title} className={`spending-alert-${alert.tone}`}><span>{alert.tone === "danger" ? "!" : alert.tone === "warning" ? "~" : "i"}</span><p><strong>{alert.title}</strong><br />{alert.description}</p></div>)}
            </div>
          )}
        </article>
      </section>
      <section className="dashboard-grid dashboard-grid-primary" style={{ marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Histórico</span><h3>Evolução dos gastos</h3></div><span className="soft-badge">6 meses</span></div>
          <div className="chart-wrap chart-large" style={{ height: "260px" }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid stroke="#2a2d31" vertical={false} />
                <XAxis dataKey="month" stroke="#8c9199" tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                <YAxis stroke="#8c9199" tickLine={false} axisLine={false} tickFormatter={(value) => `R$${value}`} tick={{ fontSize: 11 }} />
                <Tooltip content={<ChartTooltip />} />
                <Line type="monotone" dataKey="value" name="Gastos" stroke="#ff7a18" strokeWidth={3} dot={{ r: 3, fill: "#ff7a18" }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Próximos períodos</span><h3>Comprometimento</h3></div><CalendarClock size={20} /></div>
          <div className="rank-list">{futureCommitments.map((item) => <div key={item.month}><span>{item.month}</span><strong>{brl.format(item.value)}</strong></div>)}</div>
          <p className="panel-explainer">Inclui lançamentos identificados para a visão selecionada. Use “Fatura” para analisar compromissos de cartão.</p>
        </article>
      </section>
      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading"><div><span>Destino por categoria</span><h3>Onde o dinheiro foi usado</h3></div><span className="soft-badge">{sorted.length} categorias</span></div>
          {sorted.length === 0
            ? <EmptyState title="Nenhuma saída neste recorte" description="Os destinos aparecem aqui assim que houver despesas cadastradas." />
            : <div className="hbar-list">
                {sorted.map((item, index) => (
                  <div className="hbar-item" key={item.name}>
                    <div className="hbar-header">
                      <span>{item.name}</span>
                      <div>
                        <strong>{brl.format(item.value)}</strong>
                        <span className="hbar-pct">({total > 0 ? ((item.value / total) * 100).toFixed(0) : 0}%)</span>
                      </div>
                    </div>
                    <div className="hbar-track">
                      <div className="hbar-fill" style={{ width: `${(item.value / maxVal) * 100}%`, background: CHART_COLORS[index % CHART_COLORS.length] }} />
                    </div>
                  </div>
                ))}
              </div>}
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Meio de pagamento</span><h3>Por onde o dinheiro sai</h3></div><WalletCards size={20} /></div>
          {byAccount.length === 0
            ? <EmptyState title="Sem contas identificadas" description="Informe a conta ou o cartão nos lançamentos para ver esta divisão." />
            : <div className="rank-list">{byAccount.map((item, index) => <div key={item.account}><span><i>{index + 1}</i>{item.account}</span><strong>{brl.format(item.amount)}</strong></div>)}</div>}
          <p className="panel-explainer">Categorias explicam o motivo da saída; contas e cartões mostram por onde ela foi paga.</p>
        </article>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Detalhamento das saídas</span><h3>O que foi pago, por quem e quando</h3></div><span className="soft-badge">{filteredEntries.length} lançamentos</span></div>
          {filteredEntries.length === 0
            ? <EmptyState title="Nenhuma despesa neste recorte" description="Altere o modo de visualização ou cadastre uma nova saída." />
            : <EntryTable entries={[...filteredEntries].sort((a, b) => a.dueDate.localeCompare(b.dueDate))} settleEntry={settleEntry} removeEntry={removeEntry} onEdit={onEdit} today={today} updateEntry={updateEntry} setHistoryModalEntry={setHistoryModalEntry} />}
        </article>
      </section>
    </>
  );
}

function GoalPage({ state, summary, goalGap, cashflow, setState, today }: { state: FinanceState; summary: ReturnType<typeof getSummary>; goalGap: number; cashflow: ReturnType<typeof monthSeries>; setState: React.Dispatch<React.SetStateAction<FinanceState>>; today: string }) {
  const [monthlySaving, setMonthlySaving] = useState(500);
  const months = monthlySaving > 0 ? Math.ceil(goalGap / monthlySaving) : 0;
  const scenarios = getGoalScenarios(state, today);

  function buildScenarioData(rate: number) {
    const rows: Array<{ month: string; value: number }> = [];
    let running = summary.patrimony;
    const [year, month] = today.split("-").map(Number);
    for (let i = 0; i < 25; i++) {
      const d = new Date(year, month - 1 + i, 1);
      const label = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit" }).format(d);
      rows.push({ month: label, value: running });
      if (running >= state.goal) break;
      running = Math.min(state.goal, running + rate);
    }
    return rows;
  }

  const consData = buildScenarioData(scenarios[0]?.savingsRate ?? 100);
  const probData = buildScenarioData(scenarios[1]?.savingsRate ?? 250);
  const otimData = buildScenarioData(scenarios[2]?.savingsRate ?? 400);

  const maxMonths = Math.max(consData.length, probData.length, otimData.length);
  const chartData: Array<{ month: string; conservador?: number; provavel?: number; otimista?: number }> = [];
  for (let i = 0; i < maxMonths; i++) {
    chartData.push({
      month: consData[i]?.month || probData[i]?.month || otimData[i]?.month || "",
      conservador: consData[i]?.value,
      provavel: probData[i]?.value,
      otimista: otimData[i]?.value,
    });
  }

  return (
    <>
      <section className="decision-hero flex-col" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "16px", padding: "28px 32px" }}>
        <span className="eyebrow"><Target size={16} /> Construção de Patrimônio</span>
        <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", flexWrap: "wrap", gap: "20px" }}>
          <div style={{ flex: 1, minWidth: "280px" }}>
            <h2 style={{ fontSize: "14px", fontWeight: 600, color: "var(--muted-2)", margin: 0 }}>Quanto falta para atingir a meta principal?</h2>
            <strong style={{ fontSize: "38px", fontWeight: 800, color: "var(--text)", display: "block", margin: "6px 0", letterSpacing: "-0.02em" }}>{brl.format(goalGap)}</strong>
            <p style={{ fontSize: "13px", color: "var(--muted)", margin: 0, lineHeight: "1.4" }}>
              Faltam {brl.format(goalGap)} para atingir sua meta de {brl.format(state.goal)}. Você já completou {summary.goalProgress.toFixed(1).replace(".", ",")}% do caminho.
            </p>
          </div>
          <div className="goal-number" style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px" }}>
            <small style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 600 }}>Patrimônio atual</small>
            <strong style={{ fontSize: "24px", color: "var(--text)" }}>{brl.format(summary.patrimony)}</strong>
          </div>
        </div>
      </section>
      <section className="dashboard-grid dashboard-grid-primary">
        <article className="panel">
          <div className="panel-heading"><div><span>Trajetória</span><h3>Projeção por cenário até R$ {(state.goal / 1000).toFixed(0)}k</h3></div><span className="soft-badge">3 cenários</span></div>
          <div className="chart-wrap chart-large"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData} margin={{ top: 10, right: 10, left: 4, bottom: 0 }}><defs><linearGradient id="goalGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#f97316" stopOpacity={0.3}/><stop offset="95%" stopColor="#f97316" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#1c1f27" vertical={false}/><XAxis dataKey="month" stroke="#5a5f6d" tickLine={false} axisLine={false} tick={{ fontSize: 11 }}/><YAxis width={58} stroke="#5a5f6d" tickLine={false} axisLine={false} tickFormatter={(v) => `R$${v}`} tick={{ fontSize: 11 }}/><Tooltip content={<ChartTooltip />} /><Line type="monotone" dataKey="otimista" name="Otimista" stroke="#22c55e" strokeWidth={2} dot={false} strokeDasharray="6 3" connectNulls /><Line type="monotone" dataKey="provavel" name="Provável" stroke="#f97316" strokeWidth={2.5} dot={false} connectNulls /><Line type="monotone" dataKey="conservador" name="Conservador" stroke="#ef4444" strokeWidth={2} dot={false} strokeDasharray="3 3" connectNulls /></LineChart></ResponsiveContainer></div>
          <div style={{ display: "flex", gap: "16px", padding: "8px 16px", fontSize: "12px", color: "var(--muted)", flexWrap: "wrap" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><span style={{ width: "12px", height: "3px", background: "#ef4444", borderRadius: "2px", display: "inline-block" }} />Conservador</span><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><span style={{ width: "12px", height: "3px", background: "#f97316", borderRadius: "2px", display: "inline-block" }} />Provável</span><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><span style={{ width: "12px", height: "3px", background: "#22c55e", borderRadius: "2px", display: "inline-block" }} />Otimista</span></div>
          <div className="chart-note"><TrendingUp size={15} /><span>Cada cenário usa uma premissa de aporte mensal diferente. Use o simulador ao lado para ajustar o prazo.</span></div>
        </article>
        <article className="panel simulator-panel">
          <div className="panel-heading"><div><span>Simulador</span><h3>Quanto guardar por mês?</h3></div></div>
          <label className="range-label"><span>Aporte mensal</span><strong>{brl.format(monthlySaving)}</strong></label>
          <input className="range" type="range" min="100" max="2000" step="50" value={monthlySaving} onChange={(event) => setMonthlySaving(Number(event.target.value))} />
          <div className="simulation-result"><small>Prazo aproximado</small><strong>{months} {months === 1 ? "mês" : "meses"}</strong><span>sem considerar rendimento ou mudanças de renda</span></div>
          <label className="goal-input"><span>Editar meta</span><input type="number" min="1" value={state.goal} onChange={(event) => setState((previous) => ({ ...previous, goal: Number(event.target.value) || 0 }))} /></label>
        </article>
      </section>

      <section className="dashboard-grid" style={{ gridTemplateColumns: "1fr", marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Cenários de Alcance</span><h3>Previsão realista para a meta de {brl.format(state.goal)}</h3></div><Target size={20} /></div>
          <div className="scenarios-grid">
            {scenarios.map((sc) => (
              <div key={sc.scenario} className={`scenario-card ${sc.scenario}`}>
                <div className="scenario-header">
                  <span className="scenario-title">{sc.scenario}</span>
                  <span className="scenario-badge">{sc.scenario}</span>
                </div>
                <div className="scenario-value">{sc.targetMonth}</div>
                <div style={{ fontSize: "12px", color: "var(--muted)", fontWeight: 600 }}>
                  Aporte: {brl.format(sc.savingsRate)}/mês ({sc.monthsCount} {sc.monthsCount === 1 ? "mês" : "meses"})
                </div>
                <p className="scenario-desc">{sc.premissa}</p>
              </div>
            ))}
          </div>
        </article>
      </section>
    </>
  );
}

function EntryTable({ entries, settleEntry, removeEntry, onEdit, today, setHistoryModalEntry, updateEntry }: {
  entries: FinanceEntry[];
  settleEntry: (entry: FinanceEntry) => void;
  removeEntry: (id: string) => void;
  onEdit: (entry: FinanceEntry) => void;
  today: string;
  setHistoryModalEntry?: (entry: FinanceEntry) => void;
  updateEntry?: (id: string, updated: Omit<FinanceEntry, "id">) => void;
}) {
  const [page, setPage] = useState(0);
  const [editingCell, setEditingCell] = useState<{ id: string; field: "category" | "status" | "paidBy" } | null>(null);
  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
  const currentPage = Math.min(page, totalPages - 1);
  const paginated = entries.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  if (!entries.length) return <EmptyState title="Nenhum lançamento encontrado" description="Tente remover o filtro de busca ou adicionar um novo lançamento." />;

  function handleInlineUpdate(id: string, field: string, value: string) {
    if (!updateEntry) return;
    const original = entries.find((e) => e.id === id);
    if (!original) return;
    updateEntry(id, { ...original, [field]: value });
    setEditingCell(null);
  }

  const CATEGORIES = ["Alimentação", "Tecnologia/IA", "Educação", "Saúde", "Transporte", "Lazer", "Mercado", "Streaming", "Seguros", "Outros"];

  return (
    <div>
      <div className="table-wrap">
        <table className="data-table" role="table" aria-label="Lista de lançamentos">
          <thead><tr><th scope="col">Descrição</th><th scope="col">Vencimento</th><th scope="col">Categoria</th><th scope="col">Confiança</th><th scope="col">Status</th><th scope="col">Valor</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead>
          <tbody>
            {paginated.map((entry) => (
              <tr key={entry.id}>
                <td><div className="table-title"><span className={classNames("entry-dot", entry.kind)} /><div><strong>{entry.title}</strong><small>{entry.installment ?? entry.source ?? entry.account ?? "Lançamento"}{entry.estimatedDate ? " · data estimada" : ""}</small></div></div></td>
                <td>{formatDate(entry.dueDate)}</td>
                <td>
                  {editingCell?.id === entry.id && editingCell?.field === "category" ? (
                    <select
                      value={entry.category}
                      onChange={(e) => handleInlineUpdate(entry.id, "category", e.target.value)}
                      onBlur={() => setEditingCell(null)}
                      autoFocus
                      style={{ fontSize: "12px", padding: "2px 4px", maxWidth: "120px" }}
                    >
                      {CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                    </select>
                  ) : (
                    <span style={{ cursor: updateEntry ? "pointer" : undefined }} onClick={() => updateEntry && setEditingCell({ id: entry.id, field: "category" })} title="Clique para editar">
                      {entry.category}
                    </span>
                  )}
                </td>
                <td><div style={{ display: "flex", gap: "6px" }}>{entry.dataQuality && <span className={classNames("quality-badge", entry.dataQuality)}>{entry.dataQuality}</span>}{entry.isOfficial && <span className="official-badge">Oficial</span>}</div></td>
                <td>
                  {editingCell?.id === entry.id && editingCell?.field === "status" ? (
                    <select
                      value={entry.status}
                      onChange={(e) => handleInlineUpdate(entry.id, "status", e.target.value)}
                      onBlur={() => setEditingCell(null)}
                      autoFocus
                      style={{ fontSize: "12px", padding: "2px 4px" }}
                    >
                      {entry.kind === "income" ? (
                        <>
                          <option value="a_receber_confirmado">Confirmado</option>
                          <option value="a_receber_incerto">Previsto</option>
                          <option value="recebido">Recebido</option>
                        </>
                      ) : (
                        <>
                          <option value="a_pagar">Pendente</option>
                          <option value="projetado">Previsto</option>
                          <option value="realizado">Pago</option>
                        </>
                      )}
                    </select>
                  ) : (
                    <span className={classNames("status-badge", statusClass(entry, today))} style={{ cursor: updateEntry ? "pointer" : undefined }} onClick={() => updateEntry && setEditingCell({ id: entry.id, field: "status" })} title="Clique para editar">
                      {statusLabel(entry, today)}
                    </span>
                  )}
                </td>
                <td className={entry.kind === "income" ? "positive-text" : "negative-text"}>{entry.kind === "income" ? "+" : "−"}{brl.format(entry.amount)}</td>
                <td>
                  <div className="row-actions">
                    {(entry.status !== "recebido" && entry.status !== "realizado") && <button className="icon-button" aria-label={`Confirmar ${entry.kind === "income" ? "recebimento" : "pagamento"} de ${entry.title}`} onClick={() => settleEntry(entry)}><Check size={16}/></button>}
                    <button className="icon-button" aria-label={`Editar ${entry.title}`} onClick={() => onEdit(entry)}><Pencil size={15}/></button>
                    {setHistoryModalEntry && <button className="icon-button" aria-label={`Histórico de ${entry.title}`} onClick={() => setHistoryModalEntry(entry)}><History size={15}/></button>}
                    <button className="icon-button danger-icon" aria-label={`Excluir ${entry.title}`} onClick={() => removeEntry(entry.id)}><Trash2 size={15}/></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries.length > pageSize && (
        <div className="pagination">
          <span className="pagination-info">{entries.length} lançamentos · Página {currentPage + 1} de {totalPages}</span>
          <button disabled={currentPage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Anterior</button>
          {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
            const start = Math.max(0, Math.min(currentPage - 2, totalPages - 5));
            const p = start + i;
            return <button key={p} className={p === currentPage ? "active" : ""} onClick={() => setPage(p)}>{p + 1}</button>;
          })}
          <button disabled={currentPage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Próximo</button>
        </div>
      )}
    </div>
  );
}

function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1 + months, 1);
  const maxDays = new Date(y, m + months, 0).getDate();
  const targetDay = Math.min(d, maxDays);
  const targetMonth = String(date.getMonth() + 1).padStart(2, "0");
  const targetYear = date.getFullYear();
  return `${targetYear}-${targetMonth}-${String(targetDay).padStart(2, "0")}`;
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + days);
  const targetMonth = String(date.getMonth() + 1).padStart(2, "0");
  const targetYear = date.getFullYear();
  const targetDay = String(date.getDate()).padStart(2, "0");
  return `${targetYear}-${targetMonth}-${targetDay}`;
}

function EntryModal({ onClose, onSubmit, initialEntry, today, setHistoryModalEntry }: {
  onClose: () => void;
  onSubmit: (entry: Omit<FinanceEntry, "id"> | Omit<FinanceEntry, "id">[], installmentScope?: InstallmentEditScope) => void;
  initialEntry?: FinanceEntry;
  today: string;
  setHistoryModalEntry?: (entry: FinanceEntry) => void;
}) {
  const [kind, setKind] = useState<FinanceEntry["kind"]>(initialEntry?.kind ?? "expense");
  const [showAdvanced, setShowAdvanced] = useState(!!initialEntry?.installment || !!initialEntry?.note);
  const [repeatType, setRepeatType] = useState<"single" | "installment" | "recurring">("single");
  const [installmentScope, setInstallmentScope] = useState<InstallmentEditScope>("single");
  const [amount, setAmount] = useState<string>(initialEntry?.amount ? String(initialEntry.amount) : "");
  const [installmentsCount, setInstallmentsCount] = useState(12);
  const [currentInstallment, setCurrentInstallment] = useState(1);
  const [totalAmount, setTotalAmount] = useState<number | "">("");

  const backdropRef = useRef<HTMLDivElement>(null);
  const firstFocusRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstFocusRef.current?.focus();
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Sync Amount and Total Amount logic
  const handleAmountChange = (val: string) => {
    setAmount(val);
    if (repeatType === "installment" && val !== "") {
      const parsed = Number(val);
      if (!isNaN(parsed)) {
        setTotalAmount(Number((parsed * installmentsCount).toFixed(2)));
      }
    }
  };

  const handleTotalAmountChange = (val: number | "") => {
    setTotalAmount(val);
    if (typeof val === "number" && installmentsCount > 0) {
      setAmount(String(Number((val / installmentsCount).toFixed(2))));
    }
  };

  const handleInstallmentsCountChange = (count: number) => {
    setInstallmentsCount(count);
    if (totalAmount && count > 0) {
      setAmount(String(Number((Number(totalAmount) / count).toFixed(2))));
    } else if (amount && count > 0) {
      const parsed = Number(amount);
      if (!isNaN(parsed)) {
        setTotalAmount(Number((parsed * count).toFixed(2)));
      }
    }
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const titleVal = String(form.get("title") || "Novo lançamento");
    const amountVal = Number(amount || 0);
    const dateVal = String(form.get("date") || today);
    const categoryVal = String(form.get("category") || "Outros");
    const sourceVal = kind === "income" ? String(form.get("source") || "") : undefined;
    const accountVal = String(form.get("account") || "Pix / carteira");
    const paidByVal = kind === "expense" ? (String(form.get("paidBy") || "me") as FinanceEntry["paidBy"]) : undefined;
    const noteVal = String(form.get("note") || "") || undefined;

    const baseEntry = {
      title: titleVal,
      amount: amountVal,
      kind,
      category: categoryVal,
      source: sourceVal,
      account: accountVal,
      paidBy: paidByVal,
      note: noteVal,
      dataQuality: initialEntry ? initialEntry.dataQuality : "completo" as DataQuality,
      isOfficial: initialEntry ? initialEntry.isOfficial : true
    };

    if (initialEntry) {
      onSubmit({
        ...baseEntry,
        dueDate: dateVal,
        status: form.get("status") as EntryStatus,
        installment: String(form.get("installment") || "") || undefined
      }, initialEntry.installment ? installmentScope : "single");
      return;
    }

    if (repeatType === "installment") {
      const generated: Omit<FinanceEntry, "id">[] = [];
      for (let i = currentInstallment; i <= installmentsCount; i++) {
        const dueDate = addMonths(dateVal, i - currentInstallment);
        generated.push({
          ...baseEntry,
          title: `${titleVal} ${i}/${installmentsCount}`,
          dueDate,
          installment: `${i}/${installmentsCount}`,
          status: kind === "income" ? "a_receber_confirmado" : "a_pagar"
        });
      }
      onSubmit(generated);
    } else if (repeatType === "recurring") {
      const generated: Omit<FinanceEntry, "id">[] = [];
      const endDate = String(form.get("endDate"));
      const frequency = String(form.get("frequency"));
      
      let currentDate = dateVal;
      let count = 1;
      while (currentDate <= endDate) {
        generated.push({
          ...baseEntry,
          title: `${titleVal} (Recorrente)`,
          dueDate: currentDate,
          note: `Recorrente #${count}. ${baseEntry.note || ""}`.trim(),
          status: kind === "income" ? "a_receber_confirmado" : "a_pagar"
        });
        currentDate = frequency === "weekly" ? addDays(currentDate, 7) : addMonths(currentDate, 1);
        count++;
        if (count > 100) break; // Safety limit
      }
      onSubmit(generated);
    } else {
      onSubmit({
        ...baseEntry,
        dueDate: dateVal,
        status: kind === "income" ? "a_receber_confirmado" : "a_pagar",
        installment: String(form.get("installment") || "") || undefined
      });
    }
  }

  return (
    <div
      className="modal-backdrop"
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => { if (e.target === backdropRef.current) onClose(); }}
    >
      <div className="modal-card">
        <div className="modal-heading">
          <div>
            <span>{initialEntry ? "Editar lançamento" : "Novo lançamento"}</span>
            <h2 id="modal-title">{initialEntry ? "Ajuste os dados conforme necessário" : "Registre antes de esquecer"}</h2>
          </div>
          <div style={{ display: "flex", gap: "6px" }}>
            {initialEntry && setHistoryModalEntry && (
              <button type="button" className="secondary-button" style={{ height: "32px", fontSize: "11px" }} onClick={() => setHistoryModalEntry(initialEntry)}><History size={14} /> Histórico</button>
            )}
            <button ref={firstFocusRef} className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20}/></button>
          </div>
        </div>
        <div className="type-toggle" role="group" aria-label="Tipo de lançamento">
          <button type="button" className={kind === "income" ? "active" : ""} aria-pressed={kind === "income"} onClick={() => setKind("income")}><ArrowUpRight size={17}/>Entrada</button>
          <button type="button" className={kind === "expense" ? "active" : ""} aria-pressed={kind === "expense"} onClick={() => setKind("expense")}><ArrowDownRight size={17}/>Despesa</button>
        </div>
        <form onSubmit={submit} className="entry-form">
          <label htmlFor="field-title">
            <span>Descrição</span>
            <input id="field-title" name="title" required defaultValue={initialEntry?.title} placeholder={kind === "income" ? "Ex.: Pagamento de artigo" : "Ex.: Parcela do notebook"}/>
          </label>
          <div className="form-row">
            <label htmlFor="field-amount">
              <span>{repeatType === "installment" ? "Valor da Parcela (R$)" : "Valor (R$)"}</span>
              <input id="field-amount" name="amount" type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => handleAmountChange(e.target.value)} placeholder="0,00" />
            </label>
            <label htmlFor="field-date">
              <span>Data</span>
              <input id="field-date" name="date" type="date" defaultValue={initialEntry?.dueDate ?? today} required />
            </label>
          </div>
          <div className="form-row">
            <label htmlFor="field-category">
              <span>Categoria</span>
              <input id="field-category" name="category" defaultValue={initialEntry?.category} placeholder={kind === "income" ? "Artigos" : "Tecnologia"}/>
            </label>
            <label htmlFor="field-account">
              <span>{kind === "income" ? "Pagador/origem" : "Conta/cartão"}</span>
              <input id="field-account" name={kind === "income" ? "source" : "account"} defaultValue={kind === "income" ? (initialEntry?.source ?? "") : (initialEntry?.account ?? "")} placeholder={kind === "income" ? "Ex.: Cliente" : "Ex.: Nubank"}/>
            </label>
          </div>
          {initialEntry && (
            <label htmlFor="field-status">
              <span>Status</span>
              <select id="field-status" name="status" defaultValue={initialEntry.status}>
                {kind === "income" ? (
                  <>
                    <option value="a_receber_confirmado">Pendente / Confirmado</option>
                    <option value="a_receber_incerto">Previsto / Incerto</option>
                    <option value="recebido">Recebido</option>
                  </>
                ) : (
                  <>
                    <option value="a_pagar">Pendente</option>
                    <option value="projetado">Previsto</option>
                    <option value="realizado">Pago</option>
                  </>
                )}
              </select>
            </label>
          )}

          {/* Repeat Options (only on create mode) */}
          {!initialEntry && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--muted)" }}>Repetição</span>
              <div className="type-toggle" role="group" aria-label="Tipo de repetição" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "2px", height: "36px" }}>
                <button type="button" className={repeatType === "single" ? "active" : ""} onClick={() => setRepeatType("single")} style={{ height: "30px", fontSize: "11px" }}>Único</button>
                <button type="button" className={repeatType === "installment" ? "active" : ""} onClick={() => setRepeatType("installment")} style={{ height: "30px", fontSize: "11px" }}>Parcelado</button>
                <button type="button" className={repeatType === "recurring" ? "active" : ""} onClick={() => setRepeatType("recurring")} style={{ height: "30px", fontSize: "11px" }}>Recorrente</button>
              </div>
            </div>
          )}

          {/* Collapsible Installments Inputs */}
          {repeatType === "installment" && !initialEntry && (
            <div className="form-advanced-section" style={{ display: "grid", gap: "var(--sp-3)", padding: "var(--sp-4)", border: "1px solid var(--border)", background: "rgba(255,255,255,0.02)", borderRadius: "var(--r-md)", marginTop: "8px" }}>
              <div className="form-row">
                <label htmlFor="field-installments-count">
                  <span>Qtd de parcelas</span>
                  <input 
                    id="field-installments-count" 
                    type="number" 
                    min="2" 
                    max="72" 
                    value={installmentsCount} 
                    onChange={(e) => handleInstallmentsCountChange(Number(e.target.value))} 
                  />
                </label>
                <label htmlFor="field-current-installment">
                  <span>Parcela atual</span>
                  <input 
                    id="field-current-installment" 
                    type="number" 
                    min="1" 
                    max={installmentsCount} 
                    value={currentInstallment} 
                    onChange={(e) => setCurrentInstallment(Number(e.target.value))} 
                  />
                </label>
              </div>
              <div className="form-row">
                <label htmlFor="field-total-amount">
                  <span>Valor total da compra (R$)</span>
                  <input 
                    id="field-total-amount" 
                    type="number" 
                    step="0.01" 
                    placeholder="Valor total" 
                    value={totalAmount} 
                    onChange={(e) => handleTotalAmountChange(e.target.value === "" ? "" : Number(e.target.value))} 
                  />
                </label>
              </div>
            </div>
          )}

          {/* Collapsible Recurring Inputs */}
          {repeatType === "recurring" && !initialEntry && (
            <div className="form-advanced-section" style={{ display: "grid", gap: "var(--sp-3)", padding: "var(--sp-4)", border: "1px solid var(--border)", background: "rgba(255,255,255,0.02)", borderRadius: "var(--r-md)", marginTop: "8px" }}>
              <div className="form-row">
                <label htmlFor="field-frequency">
                  <span>Frequência</span>
                  <select id="field-frequency" name="frequency" defaultValue="monthly">
                    <option value="monthly">Mensal</option>
                    <option value="weekly">Semanal</option>
                  </select>
                </label>
                <label htmlFor="field-end-date">
                  <span>Data final limite</span>
                  <input id="field-end-date" name="endDate" type="date" required defaultValue={addMonths(today, 6)} />
                </label>
              </div>
            </div>
          )}

          {/* Protected month warning */}
          {initialEntry && (() => {
            const period = initialEntry.dueDate.slice(0, 7);
            const mc = getMonthClose(period);
            if (mc.status !== "closed") return null;
            return (
              <div style={{ padding: "10px 12px", background: "rgba(255,183,74,0.1)", border: "1px solid rgba(255,183,74,0.3)", borderRadius: "var(--r-sm)", fontSize: "12px", color: "var(--warning)" }}>
                <strong>⚠ Mês fechado:</strong> {monthLabel(period)} já foi fechado. Alterações podem modificar o saldo final e os relatórios do período.
              </div>
            );
          })()}

          {/* Origin section for editing */}
          {initialEntry && (
            <div className="form-advanced-section" style={{ display: "grid", gap: "var(--sp-3)", padding: "var(--sp-4)", border: "1px solid var(--border)", background: "rgba(255,255,255,0.02)", borderRadius: "var(--r-md)", marginTop: "4px" }}>
              <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--muted)", textTransform: "uppercase" }}>Origem do dado</span>
              <div style={{ display: "grid", gap: "6px", fontSize: "12px", color: "var(--text-2)" }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Fonte</span><strong>{initialEntry.source ?? "Manual"}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Qualidade</span><strong>{initialEntry.dataQuality ?? "completo"}</strong></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span>Oficial</span><strong>{initialEntry.isOfficial ? "Sim" : "Não"}</strong></div>
                {initialEntry.estimatedDate && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Data estimada</span><strong>Sim</strong></div>}
                {initialEntry.installment && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Parcela</span><strong>{initialEntry.installment}</strong></div>}
              </div>
            </div>
          )}

          {/* Installment scope editing */}
          {initialEntry && initialEntry.installment && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--muted)" }}>Alcance da edição</span>
              <div className="type-toggle" role="group" aria-label="Alcance da edição" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border)", borderRadius: "var(--r-md)", padding: "2px", height: "36px" }}>
                <button type="button" className={installmentScope === "single" ? "active" : ""} onClick={() => setInstallmentScope("single")} style={{ height: "30px", fontSize: "11px" }}>Apenas esta</button>
                <button type="button" className={installmentScope === "current_and_next" ? "active" : ""} onClick={() => setInstallmentScope("current_and_next")} style={{ height: "30px", fontSize: "11px" }}>Esta e próximas</button>
                <button type="button" className={installmentScope === "all" ? "active" : ""} onClick={() => setInstallmentScope("all")} style={{ height: "30px", fontSize: "11px" }}>Toda compra</button>
              </div>
            </div>
          )}

          {/* Advanced section toggle */}
          <button
            type="button"
            className="form-advanced-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <span>{showAdvanced ? "Menos opções" : "Mais opções"}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ transform: showAdvanced ? "rotate(180deg)" : "none", transition: "transform 160ms" }}><path d="M19.5 8.25l-7.5 7.5-7.5-7.5"/></svg>
          </button>
          {showAdvanced && (
            <div className="form-advanced-section">
              {kind === "expense" && (
                <label htmlFor="field-paidby">
                  <span>Quem paga?</span>
                  <select id="field-paidby" name="paidBy" defaultValue={initialEntry?.paidBy ?? "me"}>
                    <option value="me">Eu</option>
                    <option value="father">Meu pai</option>
                    <option value="shared">Compartilhado</option>
                    <option value="reimbursable">Aguardando reembolso</option>
                  </select>
                </label>
              )}
              {initialEntry && (
                <label htmlFor="field-installment">
                  <span>Parcela / recorrência</span>
                  <input id="field-installment" name="installment" defaultValue={initialEntry?.installment} placeholder="Ex.: 2/6 ou mensal"/>
                </label>
              )}
              <label htmlFor="field-note">
                <span>Observação</span>
                <textarea id="field-note" name="note" defaultValue={initialEntry?.note} rows={2} placeholder="Opcional"/>
              </label>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Cancelar</button>
            <button className="primary-button" type="submit">
              {initialEntry ? <Check size={17}/> : <Plus size={17}/>}
              <span>{initialEntry ? "Salvar alterações" : "Adicionar"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// LogViewerPage importado de @/components/LogViewerPage
// ToolsPage importado de @/components/ToolsPage

function QualityPage({ state, selectedPeriod, pushToast }: { state: FinanceState; selectedPeriod: string; pushToast: (message: string, type: ToastType) => void }) {
  const [currentClose, setCurrentClose] = useState<MonthClose | null>(null);

  useEffect(() => {
    setCurrentClose(getMonthClose(selectedPeriod));
  }, [selectedPeriod]);

  const refresh = () => {
    setCurrentClose(getMonthClose(selectedPeriod));
  };

  // Financial quality metrics
  const allEntries = state.entries.filter((entry) => isEntryInPeriod(entry, selectedPeriod));
  const unicredEntries = allEntries.filter((e) => e.account?.toLowerCase() === "unicred");
  const nubankEntries = allEntries.filter((e) => e.account?.toLowerCase() === "nubank");
  const invoicesRecognized = (unicredEntries.length > 0 ? 1 : 0) + (nubankEntries.length > 0 ? 1 : 0);
  const invoicesTotal = 2;
  const entriesWithCategory = allEntries.filter((e) => e.category && e.category !== "Outros");
  const entriesWithQuality = allEntries.filter((e) => e.dataQuality === "completo");
  const periodInvoices = Array.isArray(state.invoices) ? state.invoices.filter((invoice) => invoice.referenceMonth === selectedPeriod) : [];
  const invoiceReconciliationRate = periodInvoices.length > 0
    ? periodInvoices.filter((inv) => {
        const subtotal = allEntries
          .filter((e) => e.account?.toLowerCase() === inv.cardId.toLowerCase() && e.invoiceMonth === inv.referenceMonth)
          .reduce((sum, e) => sum + e.amount, 0);
        return inv.officialTotal !== undefined && Math.abs(subtotal - inv.officialTotal) < 0.01;
      }).length / periodInvoices.length
    : 0;

  const invoicesWarning = invoicesRecognized < invoicesTotal;
  const reconciliationWarning = invoiceReconciliationRate < 1;
  const categoriesWarning = entriesWithCategory.length < allEntries.length;
  const completenessRate = entriesWithQuality.length / Math.max(allEntries.length, 1);
  const categoryRate = entriesWithCategory.length / Math.max(allEntries.length, 1);
  const invoiceRecognitionRate = invoicesRecognized / invoicesTotal;
  const qualityScore = Math.round(((completenessRate + categoryRate + invoiceRecognitionRate + invoiceReconciliationRate) / 4) * 100);
  const qualityIssues = [
    invoicesWarning ? `${invoicesTotal - invoicesRecognized} cartão(ões) sem lançamentos reconhecidos` : null,
    reconciliationWarning ? "Há faturas sem total oficial conciliado" : null,
    categoriesWarning ? `${allEntries.length - entriesWithCategory.length} lançamento(s) sem categoria específica` : null,
    entriesWithQuality.length < allEntries.length ? `${allEntries.length - entriesWithQuality.length} lançamento(s) com dados parciais ou estimados` : null,
  ].filter(Boolean) as string[];

  return (
    <>
      <section className="decision-hero compact-hero" style={{ marginBottom: "24px" }}>
        <div>
          <span className="eyebrow"><Gauge size={16} /> Confiança nos dados</span>
          <h2 style={{ fontSize: "16px", fontWeight: 600, marginTop: "4px" }}>Os dados estão prontos para fechar {monthLabel(selectedPeriod)}?</h2>
          <p style={{ fontSize: "13px", color: "var(--muted)", marginTop: "4px" }}>
            Índice de confiança de {qualityScore}% · {qualityIssues.length === 0 ? "nenhuma pendência estrutural encontrada" : `${qualityIssues.length} pontos precisam de revisão`}
          </p>
        </div>
        <button className="secondary-button" style={{ fontSize: "11px", padding: "4px 10px" }} onClick={refresh}>Atualizar</button>
      </section>

      <section style={{ marginBottom: "8px" }}>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>Cobertura dos dados financeiros</span>
      </section>
      <section className="dashboard-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <article className="panel" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <span style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 600, textTransform: "uppercase" }}>Dados completos</span>
          <strong style={{ fontSize: "28px", color: completenessRate < 1 ? "var(--warning)" : "var(--success)" }}>{(completenessRate * 100).toFixed(0)}%</strong>
          <small style={{ fontSize: "11px", color: "var(--muted)" }}>{entriesWithQuality.length} de {allEntries.length} lançamentos</small>
        </article>
        <article className="panel" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <span style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 600, textTransform: "uppercase" }}>Categorias definidas</span>
          <strong style={{ fontSize: "28px", color: categoriesWarning ? "var(--warning)" : "var(--success)" }}>{(categoryRate * 100).toFixed(0)}%</strong>
          <small style={{ fontSize: "11px", color: "var(--muted)" }}>{entriesWithCategory.length} de {allEntries.length} lançamentos</small>
        </article>
        <article className="panel" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <span style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 600, textTransform: "uppercase" }}>Faturas conciliadas</span>
          <strong style={{ fontSize: "28px", color: reconciliationWarning ? "var(--warning)" : "var(--success)" }}>{(invoiceReconciliationRate * 100).toFixed(0)}%</strong>
          <small style={{ fontSize: "11px", color: "var(--muted)" }}>{invoicesRecognized} de {invoicesTotal} cartões reconhecidos</small>
        </article>
      </section>

      <section className="dashboard-grid dashboard-grid-primary" style={{ marginTop: "24px" }}>
        <article className="panel">
          <div className="panel-heading"><div><span>Fechamento mensal</span><h3>{currentClose?.period || selectedPeriod}</h3></div></div>
          {currentClose && (
            <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className={`status-badge ${currentClose.status === "closed" ? "success" : currentClose.status === "in_review" ? "warning" : "neutral"}`}>
                  {currentClose.status === "closed" ? "Fechado" : currentClose.status === "in_review" ? "Em revisão" : "Aberto"}
                </span>
                {currentClose.closedAt && <span style={{ fontSize: "11px", color: "var(--muted)" }}>Fechado em {new Date(currentClose.closedAt).toLocaleString("pt-BR")}</span>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "8px" }}>
                {[
                  { key: "invoicesImported" as const, label: "Faturas importadas" },
                  { key: "balancesVerified" as const, label: "Saldos conferidos" },
                  { key: "reconciled" as const, label: "Conciliação realizada" },
                  { key: "savingsRecorded" as const, label: "Aporte registrado" },
                  { key: "spendingReviewed" as const, label: "Gastos revisados" },
                  { key: "alertsReviewed" as const, label: "Alertas revisados" },
                ].map((item) => (
                  <label key={item.key} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer", minHeight: "28px" }}>
                    <input
                      type="checkbox"
                      checked={currentClose.checklist[item.key]}
                      onChange={() => {
                        const updated = { ...currentClose, checklist: { ...currentClose.checklist, [item.key]: !currentClose.checklist[item.key] } };
                        setCurrentClose(updated);
                        saveChecklist(selectedPeriod, updated.checklist);
                      }}
                      disabled={currentClose.status === "closed"}
                    />
                    {item.label}
                  </label>
                ))}
              </div>
              <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                {currentClose.status !== "closed" ? (
                  <button className="primary-button compact" onClick={() => {
                    closeMonth(selectedPeriod);
                    setCurrentClose(getMonthClose(selectedPeriod));
                    analytics.track({ type: "close_month", category: "closing", action: "close", metadata: { period: selectedPeriod } });
                    pushToast("Mês fechado com sucesso.", "success");
                  }}>
                    <Check size={15} />Fechar mês
                  </button>
                ) : (
                  <button className="secondary-button" style={{ fontSize: "11px", padding: "4px 10px" }} onClick={() => {
                    reopenMonth(selectedPeriod);
                    setCurrentClose(getMonthClose(selectedPeriod));
                    pushToast("Mês reaberto.", "info");
                  }}>
                    Reabrir mês
                  </button>
                )}
              </div>
            </div>
          )}
        </article>
        <article className="panel">
          <div className="panel-heading"><div><span>Revisão necessária</span><h3>Pendências encontradas</h3></div><BellRing size={20} /></div>
          {qualityIssues.length === 0 ? (
            <EmptyState title="Dados consistentes" description="As verificações estruturais não encontraram pendências para este fechamento." />
          ) : (
            <div className="quality-issues">
              {qualityIssues.map((issue, index) => <div key={issue}><span>{index + 1}</span><p>{issue}</p></div>)}
            </div>
          )}
          <p className="panel-explainer">Abra “Corrigir dados” para localizar os lançamentos responsáveis por cada pendência.</p>
        </article>
      </section>
    </>
  );
}

// CorrectionCenter importado de @/components/CorrectionCenter

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name: string; value: number; color?: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((item) => <span key={item.name}><i style={{ background: item.color ?? "#ff7a18" }}/>{item.name}: <b>{brl.format(item.value)}</b></span>)}</div>;
}

function normalizeImportedDate(value: string, fallbackDate: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = value.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (!match) return fallbackDate;
  const [, day, month, rawYear] = match;
  const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function SafeToSpendDetailsModal({
  onClose,
  data,
  margin,
  setMargin,
}: {
  onClose: () => void;
  data: ReturnType<typeof getSafeToSpend>;
  margin: number;
  setMargin: (margin: number) => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: "600px" }}>
        <div className="modal-heading">
          <div>
            <span>Detalhamento de Caixa</span>
            <h2>Valor Seguro para Gastar</h2>
          </div>
          <button className="icon-button" onClick={onClose}><X size={20} /></button>
        </div>

        <div className="entry-form" style={{ gap: "20px" }}>
          <p style={{ margin: 0, fontSize: "12px", color: "var(--muted)" }}>
            Projeção calculada considerando entradas e saídas programadas até a próxima renda confirmada em: <strong>{formatDate(data.nextIncomeDate)}</strong>.
          </p>

          <div className="safe-details-grid">
            <div className="safe-details-row plus">
              <span>Saldo em caixa (imediato)</span>
              <strong>{brl.format(data.availableCash)}</strong>
            </div>

            <div className="safe-details-row plus" style={{ flexDirection: "column", alignItems: "stretch", gap: "6px" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>(+) Receitas confirmadas até {formatDate(data.nextIncomeDate)}</span>
                <strong>{brl.format(data.incomesUntilNext)}</strong>
              </div>
              {data.consideredIncomes.length > 0 && (
                <div style={{ paddingLeft: "8px", display: "grid", gap: "4px", borderLeft: "1px solid var(--border)" }}>
                  {data.consideredIncomes.map((inc) => (
                    <div key={inc.id} style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "var(--muted)" }}>
                      <span>· {inc.title} ({formatDate(inc.dueDate)})</span>
                      <span>{brl.format(inc.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="safe-details-row minus" style={{ flexDirection: "column", alignItems: "stretch", gap: "6px" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>(−) Despesas / Compromissos previstos</span>
                <strong>{brl.format(data.expensesUntilNext)}</strong>
              </div>
              {data.consideredExpenses.length > 0 && (
                <div style={{ paddingLeft: "8px", display: "grid", gap: "4px", borderLeft: "1px solid var(--border)" }}>
                  {data.consideredExpenses.map((exp) => (
                    <div key={exp.id} style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "var(--muted)" }}>
                      <span>· {exp.title} ({formatDate(exp.dueDate)})</span>
                      <span>{brl.format(exp.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="safe-details-row margin">
              <span>(−) Margem de segurança configurada</span>
              <strong style={{ color: "var(--warning)" }}>{brl.format(margin)}</strong>
            </div>

            <div className="safe-details-row result">
              <strong>(=) Valor seguro para gastar</strong>
              <strong style={{ color: data.safeToSpend >= 0 ? "var(--success)" : "var(--danger)" }}>{brl.format(data.safeToSpend)}</strong>
            </div>
          </div>

          <div className="margin-slider-box">
            <div className="margin-slider-header">
              <span>Ajustar margem de segurança</span>
              <strong>{brl.format(margin)}</strong>
            </div>
            <input 
              type="range" 
              min="0" 
              max="500" 
              step="20" 
              value={margin} 
              className="range" 
              onChange={(e) => setMargin(Number(e.target.value))} 
            />
            <span className="margin-slider-desc">
              Esta reserva operacional impede que pequenos desvios consumam todo o seu caixa operacional imediato.
            </span>
          </div>

          <div className="modal-actions" style={{ marginTop: "10px" }}>
            <button className="primary-button" onClick={onClose}>Fechar</button>
          </div>
        </div>
      </div>
    </div>
  );
}
