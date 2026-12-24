import "server-only";
import { cookies } from "next/headers";
import { isSupabaseConfigured } from "./config";

/**
 * True when the browser sent a Supabase auth cookie. Used only to decide whether to show account
 * controls (sign out, change password); every data request is still checked by Supabase itself.
 */
export async function hasSessionCookie(): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  return (await cookies()).getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}
