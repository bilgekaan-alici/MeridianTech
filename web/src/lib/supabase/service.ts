import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

/**
 * Bypasses row-level security. Only for the payment webhook, which has no signed-in user and proves its origin with
 * a signature. lib/billing/billing.test.ts fails when any other file imports this.
 */
export const supabaseService = () =>
  createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
