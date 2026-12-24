type L = "en" | "tr";
export type SecurityEvent = "password_changed" | "mfa_enabled" | "mfa_disabled" | "recovery_used";

export function invitationMail(l: L, p: { org: string; role: string; link: string; days: number }): { subject: string; text: string } {
  return l === "tr"
    ? { subject: `${p.org} seni MeridianTech'e davet etti`, text: `Merhaba,\n\n${p.org}, MeridianTech çalışma alanına katılman için seni davet etti. Rolün: ${p.role}.\n\nDaveti kabul et:\n${p.link}\n\nBağlantı ${p.days} gün geçerlidir ve yalnızca bu e-posta adresiyle kullanılabilir. Bu daveti beklemiyorsan mesajı yok sayabilirsin.\n\nMeridianTech` }
    : { subject: `${p.org} invited you to MeridianTech`, text: `Hello,\n\n${p.org} invited you to join its workspace on MeridianTech. Your role: ${p.role}.\n\nAccept the invitation:\n${p.link}\n\nThe link is valid for ${p.days} days and works only with this e-mail address. If you were not expecting this, you can ignore the message.\n\nMeridianTech` };
}

const EVENTS: Record<SecurityEvent, Record<L, [string, string]>> = {
  password_changed: { en: ["Your password was changed", "The password of your MeridianTech account was changed"], tr: ["Parolan değiştirildi", "MeridianTech hesabının parolası değiştirildi"] },
  mfa_enabled: { en: ["Two-step verification was turned on", "Two-step verification was turned on for your MeridianTech account"], tr: ["İki adımlı doğrulama açıldı", "MeridianTech hesabında iki adımlı doğrulama açıldı"] },
  mfa_disabled: { en: ["Two-step verification was turned off", "Two-step verification was turned off for your MeridianTech account"], tr: ["İki adımlı doğrulama kapatıldı", "MeridianTech hesabında iki adımlı doğrulama kapatıldı"] },
  recovery_used: { en: ["A recovery code was used", "A recovery code was used to sign in to your MeridianTech account, and two-step verification was turned off"], tr: ["Kurtarma kodu kullanıldı", "MeridianTech hesabına girmek için kurtarma kodu kullanıldı ve iki adımlı doğrulama kapatıldı"] },
};
export function securityMail(l: L, event: SecurityEvent, at: Date): { subject: string; text: string } {
  const [subject, what] = EVENTS[event][l];
  const when = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return { subject, text: l === "tr" ? `${what} (${when}).\n\nBunu sen yaptıysan bir şey yapman gerekmez. Yapmadıysan hemen parolanı sıfırla ve çalışma alanının sahibine haber ver.\n\nMeridianTech` : `${what} (${when}).\n\nIf this was you, there is nothing to do. If not, reset your password now and tell the owner of your workspace.\n\nMeridianTech` };
}
