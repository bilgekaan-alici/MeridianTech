import "server-only";
import { cache } from "react";
import { buildDemoWorkspace, withDemoCollections } from "./demo";
import { isSupabaseConfigured } from "../supabase/config";
import type { Workspace } from "../finance/types";
import { logEvent } from "../log";

const SLOW_MS = 3000;

/**
 * Single entry point for workspace data on the server.
 * - Supabase configured + signed-in user with an organization → real data (RLS-scoped).
 * - Otherwise → the fictional demo workspace, always flagged isDemo.
 */
export const getWorkspace = cache(async (): Promise<Workspace> => {
  const today = new Date().toISOString().slice(0, 10);
  if (isSupabaseConfigured()) {
    const { loadSupabaseWorkspace } = await import("./supabase-loader");
    const start = performance.now(), ws = await loadSupabaseWorkspace(today), ms = Math.round(performance.now() - start);
    if (ws && ms > SLOW_MS) logEvent("warn", "slow_load", { ms, transactions: ws.transactions.length, invoices: ws.invoices.length });
    if (ws) return ws;
  }
  return withDemoCollections(buildDemoWorkspace(today));
});
