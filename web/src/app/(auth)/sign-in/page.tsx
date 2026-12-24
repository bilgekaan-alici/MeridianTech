import Link from "next/link";
import { getDict } from "@/lib/i18n/server";
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { AuthForm } from "../auth-form";
import { safeNext } from "@/lib/security/next-path";

export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string; link?: string }> }) {
  const [{ t }, sp] = await Promise.all([getDict(), searchParams]);
  const next = safeNext(sp.next);
  return (
    <>
      <h1 className="display mb-5 text-2xl">{t.auth.signIn}</h1>
      <AuthForm mode="sign-in" t={t} configured={isSupabaseConfigured()} url={SUPABASE_URL} anon={SUPABASE_ANON_KEY} next={next} notice={sp.link === "failed" ? t.auth.linkFailed : undefined} />
      <p className="mt-5 text-xs text-muted">{t.auth.noAccount} <Link href={next ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up"} className="text-gold underline">{t.auth.signUp}</Link></p>
    </>
  );
}
