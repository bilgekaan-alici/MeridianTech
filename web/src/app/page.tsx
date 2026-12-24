import Link from "next/link";
import { ArrowRight, ClipboardCheck, Handshake, Lock, Network, PhoneCall, Waves } from "lucide-react";
import { getDict } from "@/lib/i18n/server";
import { LocaleSwitch } from "@/components/shell";

export default async function Landing() {
  const { t, locale } = await getDict();
  const tr = locale === "tr";
  const pillars = [
    [PhoneCall, tr ? "Bugün kimi arayacaksın" : "Whom to call today", tr ? "Geciken faturaları tutara, gecikmeye ve müşterinin geçmişine göre sıralar. Sıranın nedeni yanında yazar." : "Ranks overdue invoices by amount, delay and the customer's history. The reason for the order is written next to it."],
    [Handshake, tr ? "Verilen sözün takibi" : "Promises, followed up", tr ? "“Cuma öderim” diyen müşteriyi kaydet. Para gelmezse söz listende yeniden belirir." : "Record “I will pay on Friday”. If the money does not arrive, the promise is back on your list."],
    [Waves, tr ? "13 haftalık nakit" : "13 weeks of cash", tr ? "Açık faturalar, alışılmış gecikmeler ve düzenli ödemelerle hesaplanır. Geçmiş kısaysa bunu açıkça söyler." : "Calculated from open invoices, usual delays and regular payments. It says so plainly when the history is short."],
    [Network, tr ? "Her rakamın kaynağı" : "Where each figure comes from", tr ? "Tahminin ve risklerin dayandığı faturaları ve banka satırlarını gör." : "See the invoices and bank lines behind the forecast and the risks."],
    [ClipboardCheck, tr ? "Tahmin ne kadar tuttu" : "How close the forecast came", tr ? "Kayıtlı tahminler gerçekleşenle karşılaştırılır. Hata payı yeterli veri olmadan gösterilmez." : "Saved forecasts are compared with what happened. No error figure is shown without enough data."],
    [Lock, tr ? "Karar sende" : "You decide", tr ? "Hatırlatma sen onaylamadan gitmez. MeridianTech para hareket ettirmez, banka şifresi istemez." : "No reminder leaves without your approval. MeridianTech never moves money and never asks for a bank password."],
  ] as const;
  const faq = tr ? [
    ["Muhasebe programımın yerine mi geçer?", "Hayır. Programından aldığın fatura listesini okur. Fatura kesmez, defter tutmaz."],
    ["Bankama bağlanıyor mu?", "Hayır. Ekstre dosyanı yüklersin. Canlı banka bağlantısı lisanslı bir kuruluş gerektirir ve bugün yok."],
    ["Yapay zekâ ne yapıyor?", "İstersen hesaplanmış rakamları cümleye döker. Bakiye hesaplamaz, mesaj göndermez, para hareket ettirmez. Kapalı başlar."],
    ["KVKK ya da güvenlik belgeniz var mı?", "Hayır, böyle bir belgemiz yok. Verinin nerede durduğunu ve kime gittiğini “Güven ve veri” sayfasında yazıyoruz."],
    ["Ücreti ne kadar?", "Henüz fiyat yok. İlk şirketlerle birlikte belirlenecek. Kart bilgisi istemiyoruz."],
  ] : [
    ["Does it replace my accounting program?", "No. It reads the invoice list exported from it. It does not issue invoices or keep books."],
    ["Does it connect to my bank?", "No. You upload a statement file. A live bank connection needs a licensed institution and does not exist today."],
    ["What does the AI do?", "If you want, it puts calculated figures into words. It does not calculate balances, send messages or move money. It starts switched off."],
    ["Do you have a KVKK, GDPR or security certificate?", "No. Where data is kept and who receives it is written on the “Trust & data” page."],
    ["What does it cost?", "There is no price yet. It will be agreed with the first companies. We do not ask for a card."],
  ];
  return (
    <div className="bg-[#070c18] text-[#ece7dc]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <span className="display text-xl tracking-[0.02em] text-[#d4b67a]">MeridianTech</span>
        <div className="flex items-center gap-4 text-sm">
          <Link href="/sign-in" className="text-[#a7afc0] hover:text-white">{t.auth.signIn}</Link>
          <LocaleSwitch locale={locale} />
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-4 pb-20 pt-16 sm:px-6 sm:pt-24">
        <p className="text-xs uppercase tracking-[0.25em] text-[#d4b67a]">{tr ? "Vadeli satan küçük işletmeler için tahsilat ve nakit takibi" : "Collections and cash for small businesses that sell on credit"}</p>
        <h1 className="display mt-5 max-w-3xl text-4xl leading-[1.1] sm:text-6xl">{t.landing.hero}</h1>
        <p className="mt-6 max-w-2xl text-lg text-[#a7afc0]">{t.landing.sub}</p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Link href="/sign-up" className="inline-flex items-center gap-2 rounded-md bg-[#d4b67a] px-5 py-2.5 font-medium text-[#0b1324] hover:opacity-90">{t.landing.start} <ArrowRight size={16} /></Link>
          <Link href="/try" className="rounded-md border border-[#d4b67a] px-5 py-2.5 text-[#d4b67a] hover:bg-white/5">{tr ? "Kendi dosyanla dene" : "Try it with your own file"}</Link>
          <Link href="/app" className="rounded-md border border-white/15 px-5 py-2.5 hover:bg-white/5">{t.landing.explore}</Link>
        </div>
        <p className="mt-3 text-sm text-[#8e97ab]">{tr ? "Denemek için üyelik gerekmez. Dosyan bilgisayarından çıkmaz." : "No account needed to try. Your file does not leave your computer."}</p>
      </section>

      <section className="border-y border-white/10 bg-[#0b1324]">
        <div className="mx-auto grid grid-cols-1 max-w-6xl gap-10 px-4 py-16 sm:px-6 md:grid-cols-2">
          <div>
            <h2 className="display text-3xl">{tr ? "Fatura listesi parayı getirmiyor" : "An invoice list does not bring the money in"}</h2>
            <p className="mt-4 text-[#a7afc0]">{tr ? "Muhasebe programın kimin borçlu olduğunu gösterir. Bugün kimi arayacağını, ne söz verdiğini ve o para gelmezse ay sonunda ne kalacağını göstermeyebilir." : "Your accounting program shows who owes you. It may not show whom to call today, what they promised, and what is left at the end of the month if the money does not come."}</p>
          </div>
          <ul className="space-y-3 text-sm text-[#cfd5e1]">
            {(tr ? ["1. Fatura listeni ve ekstreni yükle", "2. Listedeki müşteriyi ara, ne dediğini kaydet", "3. Sözün tutulup tutulmadığını gör", "4. Nakdinin 13 haftada nereye gittiğine bak"] : ["1. Upload your invoice list and statement", "2. Call the customer on the list and record what they say", "3. See whether the promise was kept", "4. Look at where your cash goes over 13 weeks"]).map((x) => <li key={x} className="border-l-2 border-[#d4b67a] pl-3">{x}</li>)}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-3">
          {pillars.map(([Icon, title, body]) => (
            <div key={title} className="bg-[#0b1324] p-6">
              <Icon size={20} className="text-[#d4b67a]" />
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-[#a7afc0]">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-white/10 bg-[#0b1324]">
        <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
          <h2 className="display text-3xl">{tr ? "Sık sorulanlar" : "Questions"}</h2>
          <dl className="mt-6 divide-y divide-white/10">
            {faq.map(([q, a]) => <div key={q} className="py-4"><dt className="font-medium">{q}</dt><dd className="mt-1 text-sm text-[#a7afc0]">{a}</dd></div>)}
          </dl>
        </div>
      </section>
      <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-[#8e97ab] sm:px-6">
        © {new Date().getFullYear()} MeridianTech · <Link href="/app/trust" className="underline">{t.nav.trust}</Link> · {tr ? "MeridianTech bir banka veya yatırım danışmanı değildir." : "MeridianTech is not a bank or investment adviser."}
      </footer>
    </div>
  );
}
