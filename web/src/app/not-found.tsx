import { ButtonLink } from "@/components/ui";
import { getDict } from "@/lib/i18n/server";

export default async function NotFound() {
  const { t } = await getDict();
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-start justify-center gap-4 px-6">
      <h1 className="font-display text-3xl">{t.ux.notFound}</h1>
      <p className="text-muted">{t.ux.notFoundHelp}</p>
      <ButtonLink href="/app">{t.nav.dashboard}</ButtonLink>
    </main>
  );
}
