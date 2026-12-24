import { NextResponse } from "next/server";
import { llmConfig } from "@/lib/ai/provider";
import { mlHealth } from "@/lib/ml/client";
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "waiting": nothing has run yet. "unchecked": set up, but asking would cost money. */
type State = "ok" | "off" | "down" | "waiting" | "unchecked";
interface Health { status: "ok" | "degraded" | "down"; checks: { signIn: State; database: State; rates: State; jobs: State; ai: State; ml: State } }

const get = (url: string, init: RequestInit = {}) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(2500) });

async function signIn(): Promise<State> {
  if (!isSupabaseConfigured()) return "off";
  try { return (await get(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_ANON_KEY } })).ok ? "ok" : "down"; } catch { return "down"; }
}

/** Asks the database itself how its scheduled work is doing. The function is missing before migration 029; the database still answered. */
async function database(): Promise<Pick<Health["checks"], "database" | "rates" | "jobs">> {
  if (!isSupabaseConfigured()) return { database: "off", rates: "off", jobs: "off" };
  try {
    const r = await get(`${SUPABASE_URL}/rest/v1/rpc/system_health`, { method: "POST", headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: "{}" });
    if (r.status === 404) return { database: "ok", rates: "off", jobs: "off" };
    if (!r.ok) return { database: "down", rates: "off", jobs: "off" };
    const x = await r.json(), one = (v: unknown): State => (v === "ok" || v === "down" || v === "waiting" ? v : "off");
    return { database: "ok", rates: one(x.rates), jobs: one(x.jobs) };
  } catch {
    return { database: "down", rates: "off", jobs: "off" };
  }
}

async function ai(): Promise<State> {
  const c = llmConfig();
  if (!c) return "off";
  if (c.provider !== "ollama") return "unchecked";
  try { return (await get(`${c.baseUrl}/api/tags`)).ok ? "ok" : "down"; } catch { return "down"; }
}

// Anyone can call this address, so the checks behind it run at most once in 15 seconds.
let last: { at: number; health: Promise<Health> } | null = null;
async function check(): Promise<Health> {
  const [s, db, a, ml] = await Promise.all([signIn(), database(), ai(), mlHealth()]);
  const checks = { signIn: s, ...db, ai: a, ml: ml.state };
  return { status: s === "down" || db.database === "down" ? "down" : [db.rates, db.jobs, a, ml.state].includes("down") ? "degraded" : "ok", checks };
}

/** For uptime monitors. 503 only when the app cannot work; an optional service that is down is "degraded". No versions or error texts. */
export async function GET() {
  if (!last || Date.now() - last.at > 15_000) last = { at: Date.now(), health: check() };
  const health = await last.health;
  return NextResponse.json(health, { status: health.status === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
