"use client";
import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { passwordStrength } from "@/lib/account/password";
import type { Dict } from "@/lib/i18n/dictionaries";

const TONE = { weak: ["w-1/3", "bg-neg"], medium: ["w-2/3", "bg-warn"], strong: ["w-full", "bg-pos"] } as const;

/** A password field with a show/hide button and, for a new password, a strength hint. The value is never changed or trimmed. */
export function PasswordInput({ t, label, name, value, onChange, autoComplete, minLength, strength, className }: {
  t: Dict; label: string; name?: string; value: string; onChange: (v: string) => void; autoComplete: "current-password" | "new-password"; minLength?: number; strength?: boolean; className: string;
}) {
  const id = useId(), a = t.account;
  const [shown, setShown] = useState(false);
  const s = strength ? passwordStrength(value) : null;
  return (
    <div className="text-sm">
      <label htmlFor={id} className="text-muted">{label}</label>
      <div className="relative">
        <input id={id} name={name} type={shown ? "text" : "password"} required minLength={minLength} autoComplete={autoComplete} spellCheck={false} autoCapitalize="none" autoCorrect="off"
          value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={strength ? `${id}-s` : undefined} className={`${className} pr-10`} />
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-controls={id} aria-label={a.show.replace("{field}", label)} title={a.show.replace("{field}", label)}
          className="absolute inset-y-0 right-0 mt-1 flex w-10 items-center justify-center text-muted hover:text-ink">{shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}</button>
      </div>
      {strength && (
        <div id={`${id}-s`} aria-live="polite" className="mt-1 min-h-5 text-xs text-muted">
          {s ? <><span aria-hidden className="mb-1 block h-1 rounded bg-line"><span className={`block h-1 rounded ${TONE[s].join(" ")}`} /></span>{a.strength}: {a.strengths[s]}</> : value ? a.tooShort : null}
        </div>
      )}
    </div>
  );
}
