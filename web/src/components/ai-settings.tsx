"use client";
import { useActionState } from "react";
import { setAiProcessing } from "@/lib/actions/account";
import type { Dict } from "@/lib/i18n/dictionaries";

export function AiSwitch({ t, enabled }: { t: Dict; enabled: boolean }) {
  const [state, action, pending] = useActionState(setAiProcessing, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="enabled" value={String(!enabled)} />
      <button disabled={pending} className={enabled ? "rounded border border-line px-3 py-1.5 text-sm disabled:opacity-50" : "rounded bg-gold px-3 py-1.5 text-sm font-medium text-navy disabled:opacity-50"}>{enabled ? t.ai.turnOff : t.ai.turnOn}</button>
      {state && !state.ok && <span role="alert" className="text-xs text-neg">{t.ai.failed}</span>}
    </form>
  );
}
