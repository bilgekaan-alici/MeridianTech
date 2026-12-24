import "server-only";
import { cache } from "react";
import type { Workspace } from "../finance/types";
import type { SavedExpectation } from "../finance/scorecard";
import type { ForecastRun } from "../finance/accuracy";
import { addDays } from "../finance/dates";
import { FORECAST_METHOD } from "../finance/provenance";
import { fetchAll } from "./fetch-all";
import type { ScenarioAssumptions } from "../finance/twin";
import type { ExtractedInvoice, ExtractionIssue } from "../documents/types";

/**
 * Reads persisted analyses (risk register, scenarios, forecast snapshots,
 * reconciliation proposals) through the user-scoped client — RLS applies.
 * The demo workspace has nothing persisted and returns empty results.
 */
async function client(ws: Workspace) {
  if (ws.organization.isDemo) return null;
  const { supabaseServer } = await import("../supabase/server");
  return supabaseServer();
}

export interface RiskEventRow {
  id: string; fingerprint: string; ruleKey: string; titleKey: string | null; titleParams: Record<string, string | number>; title: string;
  severity: "low" | "medium" | "high" | "critical"; status: "open" | "acknowledged" | "mitigated" | "dismissed";
  detectedAt: string; lastSeenAt: string; resolvedAt: string | null; reviewedAt: string | null; reviewNote: string | null; evidenceCount: number;
  /** Decisions and comments, newest first, and how many versions of the finding are kept. Empty before migration 030. */
  notes: { kind: "decision" | "comment"; status: string | null; body: string | null; at: string; author: string | null }[]; versions: number;
}
export interface RiskRegister { lastScan: { id: string; createdAt: string; asOf: string; riskCount: number; score: number; engine: string } | null; events: RiskEventRow[] }

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const loadRiskRegister = cache(async (ws: Workspace): Promise<RiskRegister> => {
  const sb = await client(ws);
  if (!sb) return { lastScan: null, events: [] };
  const org = ws.organization.id;
  const [scan, ev] = await Promise.all([
    sb.from("risk_scans").select("id,created_at,as_of,risk_count,score,engine_version").eq("organization_id", org).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    sb.from("risk_events").select("id,fingerprint,rule_key,title_key,title_params,title,severity,status,detected_at,last_seen_at,resolved_at,reviewed_at,review_note,evidence_records(count)").eq("organization_id", org).order("last_seen_at", { ascending: false }).limit(500),
  ]);
  if (scan.error || ev.error) throw new Error("risk_register_load_failed");
  const [notes, versions] = await Promise.all([
    sb.from("risk_notes").select("risk_event_id,kind,status,body,created_at,users(full_name,email)").eq("organization_id", org).order("created_at", { ascending: false }).limit(500),
    sb.from("risk_events").select("id,risk_findings(count)").eq("organization_id", org).order("last_seen_at", { ascending: false }).limit(500),
  ]);
  const old = (e: { code?: string } | null) => e?.code === "PGRST205" || e?.code === "PGRST200"; // tables of migration 030 are not there yet
  if ((notes.error && !old(notes.error)) || (versions.error && !old(versions.error))) throw new Error("risk_register_load_failed");
  const kept = new Map(((versions.data ?? []) as Row[]).map((r) => [r.id, r.risk_findings?.[0]?.count ?? 0]));
  return {
    lastScan: scan.data ? { id: scan.data.id, createdAt: scan.data.created_at, asOf: scan.data.as_of, riskCount: scan.data.risk_count, score: scan.data.score, engine: scan.data.engine_version } : null,
    events: (ev.data as Row[]).map((r) => ({
      id: r.id, fingerprint: r.fingerprint, ruleKey: r.rule_key, titleKey: r.title_key, titleParams: r.title_params ?? {}, title: r.title, severity: r.severity, status: r.status,
      detectedAt: r.detected_at, lastSeenAt: r.last_seen_at, resolvedAt: r.resolved_at, reviewedAt: r.reviewed_at, reviewNote: r.review_note, evidenceCount: r.evidence_records?.[0]?.count ?? 0, versions: kept.get(r.id) ?? 0,
      notes: ((notes.data ?? []) as Row[]).filter((x) => x.risk_event_id === r.id).map((x) => ({ kind: x.kind, status: x.status, body: x.body, at: x.created_at, author: x.users?.full_name || x.users?.email || null })),
    })),
  };
});

export interface StoredEvidence { id: string; sourceTable: string; sourceId: string; label: string | null; detail: string | null; method: string; createdAt: string }
export async function loadEvidenceFor(ws: Workspace, riskEventId: string): Promise<StoredEvidence[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("evidence_records").select("id,source_table,source_id,label,detail,calculation_method,created_at").eq("organization_id", ws.organization.id).eq("risk_event_id", riskEventId).order("created_at");
  if (error) throw new Error("evidence_load_failed");
  return data.map((r) => ({ id: r.id, sourceTable: r.source_table, sourceId: r.source_id, label: r.label, detail: r.detail, method: r.calculation_method, createdAt: r.created_at }));
}

export interface SavedScenario { id: string; name: string; assumptions: ScenarioAssumptions; updatedAt: string; summary: Record<string, unknown> | null }
export async function loadScenarios(ws: Workspace): Promise<SavedScenario[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("financial_scenarios").select("id,name,assumptions,result_summary,updated_at").eq("organization_id", ws.organization.id).order("updated_at", { ascending: false }).limit(50);
  if (error) throw new Error("scenarios_load_failed");
  return data.map((r) => ({ id: r.id, name: r.name, assumptions: r.assumptions as unknown as ScenarioAssumptions, updatedAt: r.updated_at, summary: r.result_summary as SavedScenario["summary"] }));
}

export interface ForecastSnapshot { id: string; label: string | null; asOf: string; createdAt: string; openingMinor: number; inputs: Record<string, unknown>; evidenceCount: number; weeks: { periodStart: string; predictedNetMinor: number; predictedBalanceMinor: number }[] }
export async function loadForecastSnapshots(ws: Workspace): Promise<ForecastSnapshot[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("financial_forecasts").select("id,label,as_of,created_at,opening_balance_minor,inputs,evidence_records(count),forecast_predictions(period_start,predicted_net_minor,predicted_balance_minor)")
    .eq("organization_id", ws.organization.id).not("as_of", "is", null).order("created_at", { ascending: false }).limit(12);
  if (error) throw new Error("forecasts_load_failed");
  type P = { period_start: string; predicted_net_minor: number; predicted_balance_minor: number };
  return data.map((r) => ({
    id: r.id, label: r.label, asOf: r.as_of, createdAt: r.created_at, openingMinor: Number(r.opening_balance_minor ?? 0),
    inputs: (r.inputs ?? {}) as Record<string, unknown>, evidenceCount: Number((r.evidence_records as unknown as { count: number }[] | null)?.[0]?.count ?? 0),
    weeks: ((r.forecast_predictions ?? []) as P[]).map((p) => ({ periodStart: p.period_start, predictedNetMinor: Number(p.predicted_net_minor), predictedBalanceMinor: Number(p.predicted_balance_minor) })).sort((a, b) => a.periodStart.localeCompare(b.periodStart)),
  }));
}

/** Saved forecasts of about the last year with their method, for measuring errors. Only those in the current base currency can be compared. */
export async function loadForecastRuns(ws: Workspace): Promise<ForecastRun[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("financial_forecasts").select("id,as_of,method,forecast_predictions(period_start,predicted_net_minor)")
    .eq("organization_id", ws.organization.id).eq("base_currency", ws.organization.baseCurrency).not("as_of", "is", null).order("as_of", { ascending: false }).limit(120);
  if (error) throw new Error("forecasts_load_failed");
  return data.map((r) => ({ id: r.id, asOf: r.as_of, method: r.method ?? "?", weeks: ((r.forecast_predictions ?? []) as { period_start: string; predicted_net_minor: number }[]).map((p) => ({ periodStart: p.period_start, predictedNetMinor: Number(p.predicted_net_minor) })) }));
}

/** The day of the newest saved forecast made with the current method. */
export async function lastForecastDay(ws: Workspace): Promise<string | null> {
  const sb = await client(ws);
  if (!sb) return null;
  const { data, error } = await sb.from("financial_forecasts").select("as_of").eq("organization_id", ws.organization.id).eq("method", FORECAST_METHOD).not("as_of", "is", null).order("as_of", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("forecasts_load_failed");
  return data?.as_of ?? null;
}

/** Days of uploads and of opened results in the last two months. The second list is empty before migration 029. */
export async function loadActivity(ws: Workspace): Promise<{ uploads: string[]; opened: string[] }> {
  const sb = await client(ws);
  if (!sb) return { uploads: [], opened: [] };
  const since = addDays(ws.asOf, -63), org = ws.organization.id;
  const [f, a] = await Promise.all([
    sb.from("imported_files").select("created_at").eq("organization_id", org).neq("status", "failed").gte("created_at", since).limit(1000),
    sb.from("activity_days").select("day").eq("organization_id", org).gte("day", since).limit(1000),
  ]);
  return { uploads: (f.data ?? []).map((x) => (x.created_at as string).slice(0, 10)), opened: (a.data ?? []).map((x) => x.day as string) };
}

/** What a saved forecast expected of each invoice. Empty for forecasts saved before migration 028. */
export async function loadExpectations(ws: Workspace, forecastId: string): Promise<SavedExpectation[]> {
  const sb = ws.collections ? await client(ws) : null;
  if (!sb) return [];
  const rows = await fetchAll<{ invoice_id: string; expected_on: string | null; amount_minor: number; currency: string; basis: string }>((from, to) =>
    sb.from("forecast_invoice_expectations").select("invoice_id,expected_on,amount_minor,currency,basis", { count: "exact" }).eq("organization_id", ws.organization.id).eq("forecast_id", forecastId).order("id").range(from, to));
  return rows.map((r) => ({ invoiceId: r.invoice_id, expectedOn: r.expected_on, amountMinor: Number(r.amount_minor), currency: r.currency as SavedExpectation["currency"], basis: r.basis as SavedExpectation["basis"] }));
}

export interface MatchRow {
  id: string; transactionId: string; invoiceId: string; amountMinor: number; currency: string; action: "create_payment" | "link_payment";
  score: number | null; reasons: { code: string; points: number; params?: Record<string, string | number> }[]; group: string | null;
  status: "proposed" | "approved" | "rejected" | "reversed"; proposedBy: "engine" | "user"; createdAt: string; decidedAt: string | null; note: string | null;
}
export async function loadMatches(ws: Workspace): Promise<MatchRow[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("reconciliation_matches").select("id,transaction_id,invoice_id,amount_minor,currency,action,score,reasons,status,proposed_by,created_at,decided_at,decision_note")
    .eq("organization_id", ws.organization.id).order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error("matches_load_failed");
  return data.map((r) => ({ r, why: r.reasons as { items?: MatchRow["reasons"]; group?: string | null } | null })).map(({ r, why }) => ({
    id: r.id, transactionId: r.transaction_id, invoiceId: r.invoice_id, amountMinor: Number(r.amount_minor), currency: r.currency, action: r.action as MatchRow["action"],
    score: r.score === null ? null : Number(r.score), reasons: why?.items ?? [], group: why?.group ?? null, status: r.status as MatchRow["status"], proposedBy: r.proposed_by as MatchRow["proposedBy"],
    createdAt: r.created_at, decidedAt: r.decided_at, note: r.decision_note,
  }));
}

// ------------------------------------------------------------------ documents

const DOC_BUCKET = "financial-documents";

export interface ExtractionRow {
  id: string; status: "needs_review" | "confirmed" | "rejected" | "failed" | "voided"; format: string; parserVersion: string; number: string | null;
  createdAt: string; decidedAt: string | null; note: string | null; suggestedKind: "receivable" | "payable" | null; suggestionBasis: "tax_id" | "name" | null;
  confirmedKind: "receivable" | "payable" | null; invoiceId: string | null; issues: ExtractionIssue[]; extracted: ExtractedInvoice;
  file: { id: string; name: string; path: string; size: number; sha256: string };
}
type XRow = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const mapExtraction = (r: XRow): ExtractionRow => ({
  id: r.id, status: r.status, format: r.format, parserVersion: r.parser_version, number: r.document_number, createdAt: r.created_at, decidedAt: r.decided_at, note: r.decision_note,
  suggestedKind: r.suggested_kind, suggestionBasis: r.suggestion_basis, confirmedKind: r.confirmed_kind, invoiceId: r.invoice_id, issues: r.issues ?? [], extracted: r.extracted,
  file: { id: r.imported_files?.id, name: r.imported_files?.original_name, path: r.imported_files?.storage_path, size: Number(r.imported_files?.size_bytes ?? 0), sha256: r.imported_files?.sha256 },
});
const X_COLS = "id,status,format,parser_version,document_number,created_at,decided_at,decision_note,suggested_kind,suggestion_basis,confirmed_kind,invoice_id,issues,extracted,imported_files(id,original_name,storage_path,size_bytes,sha256)";

export async function loadExtractions(ws: Workspace): Promise<ExtractionRow[]> {
  const sb = await client(ws);
  if (!sb) return [];
  const { data, error } = await sb.from("document_extractions").select(X_COLS).eq("organization_id", ws.organization.id).order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error("documents_load_failed");
  return (data as XRow[]).map(mapExtraction);
}

/** One extraction with its original file: display text (embedded binaries elided) and a 60-second signed download URL. */
export async function loadExtraction(ws: Workspace, id: string): Promise<{ row: ExtractionRow; original: string | null; downloadUrl: string | null } | null> {
  const sb = await client(ws);
  if (!sb || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await sb.from("document_extractions").select(X_COLS).eq("organization_id", ws.organization.id).eq("id", id).maybeSingle();
  if (error) throw new Error("document_load_failed");
  if (!data) return null;
  const row = mapExtraction(data as XRow);
  let original: string | null = null, downloadUrl: string | null = null;
  if (row.file.path) {
    const [dl, signed] = await Promise.all([
      // PDF and images are shown by /api/documents/[id]/preview
      /\.xml$/i.test(row.file.path) ? sb.storage.from(DOC_BUCKET).download(row.file.path) : { data: null },
      sb.storage.from(DOC_BUCKET).createSignedUrl(row.file.path, 60, { download: row.file.name }),
    ]);
    if (dl.data) {
      original = (await dl.data.text())
        .replace(/(<(?:\w+:)?EmbeddedDocumentBinaryObject[^>]*>)([\s\S]*?)(<\/(?:\w+:)?EmbeddedDocumentBinaryObject>)/g, (_m, a: string, b: string, c: string) => `${a}[${b.length} base64 characters omitted]${c}`)
        .replace(/>\s*</g, ">\n<")
        .slice(0, 300_000);
    }
    downloadUrl = signed.data?.signedUrl ?? null;
  }
  return { row, original, downloadUrl };
}

/** Company tax ID (VKN/TCKN) used to tell sales from purchases in e-invoices. */
export async function loadOrgTaxId(ws: Workspace): Promise<string | null> {
  const sb = await client(ws);
  if (!sb) return null;
  const { data } = await sb.from("organizations").select("tax_id").eq("id", ws.organization.id).maybeSingle();
  return (data?.tax_id as string | null) ?? null;
}
