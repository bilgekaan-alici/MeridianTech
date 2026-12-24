import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { buildCsp, newNonce } from "@/lib/security/csp";
import { needsSecondStep, secondStepOwed } from "@/lib/account/mfa";

/**
 * Runs before every page and API request:
 * 1. Sets a per-request nonce-based Content-Security-Policy. The policy is also put on the request,
 *    because that is where Next.js reads the nonce to stamp its own <script> tags.
 * 2. Refreshes the Supabase session cookie when one exists. Server Components cannot write cookies,
 *    so without this a refreshed token would be lost. Authorization itself stays in RLS and routes.
 */
export async function proxy(req: NextRequest) {
  const nonce = newNonce();
  const csp = buildCsp({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });

  const forward = () => {
    const headers = new Headers(req.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    return NextResponse.next({ request: { headers } });
  };
  let res = forward();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const hasSession = req.cookies.getAll().some((c) => c.name.startsWith("sb-"));
  if (url && anon && hasSession) {
    const sb = createServerClient(url, anon, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = forward();
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    });
    // Validates the token with Supabase Auth and refreshes it when needed.
    const { data: { user } } = await sb.auth.getUser();
    // Two-step verification: a session that still owes its code is sent to /mfa from pages with organization data.
    // Navigation only: the database refuses such a session by itself (migration 020).
    if (user && needsSecondStep(req.nextUrl.pathname)) {
      const { data: { session } } = await sb.auth.getSession();
      if (secondStepOwed(user, session?.access_token)) {
        const to = req.nextUrl.clone();
        to.pathname = "/mfa";
        to.search = "";
        to.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
        const out = NextResponse.redirect(to);
        res.cookies.getAll().forEach((c) => out.cookies.set(c));
        out.headers.set("Content-Security-Policy", csp);
        return out;
      }
    }
  }

  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  matcher: [
    {
      // Pages only: not build assets, public files or /api. The proxy buffers a request body in memory
      // (up to 10 MB) before the route runs, so API routes are left out: they check the session, rate
      // limit and declared size themselves before reading an upload, and need no script nonce.
      // Link prefetches skip the proxy as well.
      source: "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
