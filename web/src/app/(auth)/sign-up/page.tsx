import Link from "next/link";
import { getDict } from "@/lib/i18n/server";
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { AuthForm } from "../auth-form";
import { safeNext } from "@/lib/security/next-path";

export default async function SignUp({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ t }, sp] = await Promise.all([getDict(), searchParams]);
  const next = safeNext(sp.next);
  return (
    <>
      <h1 className="display mb-5 text-2xl">{t.auth.signUp}</h1>
      <AuthForm mode="sign-up" t={t} configured={isSupabaseConfigured()} url={SUPABASE_URL} anon={SUPABASE_ANON_KEY} next={next} />
      <p className="mt-5 text-xs text-muted">{t.auth.haveAccount} <Link href={next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in"} className="text-gold underline">{t.auth.signIn}</Link></p>
    </>
  );
}
