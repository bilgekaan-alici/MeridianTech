// Local stand-ins for the signed-in browser tests. Nothing here leaves this computer.
//  - An SMTP server that keeps every mail in memory. GET /mails?to=<address> returns them.
//  - A STUB of Ollama, not a language model: it repeats a fact from the prompt and adds one invented number,
//    which the application must remove.
import { createServer as http } from "node:http";
import { createServer as tcp } from "node:net";

const HTTP_PORT = 3213, SMTP_PORT = 3214;
const mails = [];

const word = (s) => s.replace(/=\?utf-8\?([qb])\?([^?]*)\?=\s*/gi, (_, e, v) => e.toLowerCase() === "b" ? Buffer.from(v, "base64").toString() : qp(v.replace(/_/g, " ")));
const qp = (s) => Buffer.from(s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
function plain(raw) {
  for (const part of raw.split(/\r\n--[^\r\n]+\r\n/)) {
    const i = part.indexOf("\r\n\r\n"), head = part.slice(0, i), body = part.slice(i + 4);
    if (!/content-type:\s*text\/plain/i.test(head)) continue;
    return /encoding:\s*base64/i.test(head) ? Buffer.from(body, "base64").toString() : /quoted-printable/i.test(head) ? qp(body) : body;
  }
  return "";
}

tcp((s) => {
  let data = false, buf = "", to = "";
  s.write("220 stub\r\n");
  s.on("error", () => {});
  s.on("data", (d) => {
    buf += d.toString("latin1");
    for (;;) {
      if (data) {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        const raw = buf.slice(0, end);
        const head = raw.slice(0, raw.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ");
        mails.push({ to, subject: word(/^Subject: (.*)$/m.exec(head)?.[1] ?? ""), replyTo: /^Reply-To: (.*)$/m.exec(head)?.[1] ?? null, text: plain(raw) });
        buf = buf.slice(end + 5); data = false; s.write("250 queued\r\n");
        continue;
      }
      const i = buf.indexOf("\r\n");
      if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^RCPT/i.test(line)) to = /<([^>]*)>/.exec(line)?.[1] ?? "";
      if (/^DATA/i.test(line)) { data = true; s.write("354 go\r\n"); } else if (/^QUIT/i.test(line)) s.end("221 bye\r\n"); else s.write("250 ok\r\n");
    }
  });
}).listen(SMTP_PORT, "127.0.0.1");

http((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/mails") return json(200, mails.filter((m) => m.to === url.searchParams.get("to")));
  if (url.pathname.startsWith("/markets/")) {
    const at = new Date().toISOString();
    if (url.pathname.includes("coinlore")) return json(200, { data: [{ symbol: "BTC", name: "Bitcoin", price_usd: "40000.00", percent_change_24h: "-2.50" }], info: { time: Math.floor(Date.now() / 1000) } });
    if (url.pathname.endsWith("XAU")) return json(200, { price: 3110.34768, currency: "USD", updatedAt: at });
    if (url.pathname.endsWith("XAG")) return json(503, {}); // silver fails, so metals must say so instead of showing half a table
    return json(200, [["2026-12-17", 40], ["2026-12-18", 50]].flatMap(([date, rate]) => [{ date, base: "USD", quote: "TRY", rate }, { date, base: "USD", quote: "EUR", rate: 0.8 }]));
  }
  if (url.pathname !== "/api/chat" || req.method !== "POST") return json(404, { error: "not found" });
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const q = JSON.parse(body), prompt = q.messages.at(-1).content;
    if (prompt.includes("MODEL-YOK")) return json(404, { error: `model '${q.model}' not found` });
    // The opening of a reminder: a usable text in Turkish, one with an invented number in English.
    if (q.format?.properties?.opening) return json(200, { model: q.model, message: { role: "assistant", content: JSON.stringify({ opening: /Turkish/.test(q.messages[0].content) ? "Ödemenizi henüz göremedik, kontrol etmenizi rica ederiz." : "You owe us 987654 and must pay right now." }) }, done: true, done_reason: "stop", prompt_eval_count: 50, eval_count: 10 });
    const [, id, text] = /^(F\d+) \[\w+\] (.*)$/m.exec(prompt) ?? [];
    const narrative = { canAnswer: true, summary: { text, facts: [id] }, findings: [{ text: "Uydurma rakam: 987654321", facts: [id] }], recommendations: [], assumptions: [], missingData: [] };
    json(200, { model: q.model, message: { role: "assistant", content: JSON.stringify(narrative) }, done: true, done_reason: "stop", prompt_eval_count: 100, eval_count: 20 });
  });
}).listen(HTTP_PORT, "127.0.0.1");
