import { NextResponse } from "next/server";
import { sameSitePath } from "@/lib/security/next-path";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * Landing of the links in verification and password-reset mails: exchanges the code for a session. A link that is
 * used, expired or opened in another browser (the code only works where it was requested) goes to sign-in with an explanation.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (code && isSupabaseConfigured()) {
    const { supabaseServer } = await import("@/lib/supabase/server");
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(sameSitePath(url.searchParams.get("next")) ?? "/app", url.origin));
  }
  return NextResponse.redirect(new URL("/sign-in?link=failed", url.origin));
}
