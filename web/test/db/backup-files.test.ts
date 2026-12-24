/** Uploaded files and records together: backed up through the real command, put back into an empty database and an empty storage, and compared. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSet, prune, retention, supabaseStorage, vault } from "../../scripts/backup/files.mjs";
import { ORG_A, ORG_B, seed } from "./fixtures";
import { TestDb } from "./harness";

const PASSWORD = "only-for-this-test-0123", KEY = "test-storage-key", sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** Answers like Supabase Storage: 400 with "not_found" for a missing file, no overwriting, and only with the key. */
class Storage {
  files = new Map<string, { bytes: Buffer; type: string }>(); server!: Server; url = "";
  async start() {
    this.server = createServer((q, r) => {
      const path = decodeURIComponent(q.url!).replace("/storage/v1/object/financial-documents/", ""), chunks: Buffer[] = [];
      const answer = (code: number, body: string | Buffer) => { r.writeHead(code); r.end(body); };
      q.on("data", (c) => chunks.push(c)).on("end", () => {
        if (q.headers.apikey !== KEY || q.headers.authorization !== `Bearer ${KEY}`) return answer(403, "{}");
        const f = this.files.get(path);
        if (q.method === "GET") return f ? answer(200, f.bytes) : answer(400, JSON.stringify({ statusCode: "404", error: "not_found" }));
        if (f) return answer(400, JSON.stringify({ statusCode: "409", error: "Duplicate" }));
        this.files.set(path, { bytes: Buffer.concat(chunks), type: q.headers["content-type"]! });
        answer(200, "{}");
      });
    });
    await new Promise<void>((ok) => this.server.listen(0, "127.0.0.1", ok));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
}
const run = async (db: TestDb | null, store: Storage | null, ...args: string[]) => {
  const server = db && new PGLiteSocketServer({ db: db.pg, port: 0, host: "127.0.0.1" });
  let port = 0;
  if (server) { server.addEventListener("listening", (e) => { port = (e as CustomEvent<{ port: number }>).detail.port; }); await server.start(); }
  const env = { ...process.env, BACKUP_PASSWORD: PASSWORD, DATABASE_URL: `postgres://postgres:secretword@127.0.0.1:${port}/postgres`, BACKUP_STORAGE_URL: store?.url ?? "", BACKUP_STORAGE_KEY: store ? KEY : "" };
  try { return { code: 0, ...(await promisify(execFile)(process.execPath, [resolve(__dirname, "../../scripts/backup/cli.mjs"), ...args], { env })) }; }
  catch (e) { return e as { code: number; stdout: string; stderr: string }; }
  finally { await server?.stop(); }
};

let source: TestDb, from: Storage, dir: string, file: string;
const invoice = Buffer.from("<Invoice>Işık Çelik A.Ş.</Invoice>"), binary = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256));
const add = async (org: string, path: string, bytes: Buffer, stored: Buffer | null = bytes) => {
  await source.admin("insert into imported_files (organization_id, storage_path, original_name, mime_type, size_bytes, sha256) values ($1, $2, 'x', 'application/xml', $3, $4)", [org, path, bytes.length, sha(bytes)]);
  if (stored) from.files.set(path, { bytes: stored, type: "application/xml" });
};
beforeAll(async () => {
  source = await TestDb.create();
  await seed(source);
  await source.admin("delete from document_extractions"); await source.admin("update invoices set imported_file_id = null"); await source.admin("update transactions set imported_file_id = null"); await source.admin("delete from imported_files"); await source.admin("delete from storage.objects");
  from = await new Storage().start();
  await add(ORG_A, `${ORG_A}/documents/${sha(invoice)}.xml`, invoice);
  await add(ORG_A, `${ORG_A}/imports/ekstre aralık.xlsx`, binary); // a space and a Turkish letter in the path
  await add(ORG_B, `${ORG_B}/documents/${sha(invoice)}.xml`, invoice); // two companies with the same bytes
  dir = mkdtempSync(join(tmpdir(), "mrdn-files-"));
}, 60_000);
afterAll(async () => { from.server.close(); await source.close(); rmSync(dir, { recursive: true }); });

describe("uploaded files", () => {
  it("are backed up with the records, encrypted, each content once", async () => {
    const r = await run(source, from, "backup", dir);
    expect(r).toMatchObject({ code: 0, stdout: expect.stringContaining("files: 3 opened again") });
    file = join(dir, readdirSync(dir).find((n) => /Z\.mbk$/.test(n))!);
    const blobs = readdirSync(join(dir, "files"));
    expect(blobs).toHaveLength(2);
    for (const b of blobs) { expect(b).not.toContain(sha(invoice)); expect(readFileSync(join(dir, "files", b)).includes(Buffer.from("Invoice"))).toBe(false); }
    expect(checkSet(file, PASSWORD)).toMatchObject({ files: 3, problems: [], damaged: [], companies: expect.arrayContaining([{ org: ORG_A, records: 2, files: 2 }, { org: ORG_B, records: 1, files: 1 }]) });
    expect((await run(null, null, "check", file)).stdout).toMatch(/^good: .*3 files, 2 companies, 2 of them complete/);
  }, 60_000);

  it("come back at the same paths with the same bytes, into an empty project", async () => {
    const target = await TestDb.create(), to = await new Storage().start();
    try {
      expect(await run(target, null, "restore", file)).toMatchObject({ code: 1, stderr: expect.stringContaining("set BACKUP_STORAGE_URL") });
      expect(await target.admin("select 1 from organizations")).toEqual([]); // refused before anything was written
      expect(await run(target, to, "restore", file)).toMatchObject({ code: 0, stdout: expect.stringContaining("files restored and read again: 3, already there: 0") });
      expect([...to.files].sort()).toEqual([...from.files].sort());
      const rows = await target.admin<{ storage_path: string; sha256: string }>("select storage_path, sha256 from imported_files");
      expect(rows).toHaveLength(3);
      for (const r of rows) expect(sha(to.files.get(r.storage_path)!.bytes)).toBe(r.sha256);
    } finally { to.server.close(); await target.close(); }
  }, 60_000);

  it("a second backup copies only what is new, and says what is missing, swapped, without a record or in another company's folder", async () => {
    const lost = Buffer.from("lost"), swapped = Buffer.from("right"), foreign = Buffer.from("foreign");
    await add(ORG_A, `${ORG_A}/imports/lost.csv`, lost, null);
    await add(ORG_A, `${ORG_A}/imports/swapped.csv`, swapped, Buffer.from("wrong"));
    await source.admin("alter table imported_files drop constraint imported_files_path_in_org"); // the database refuses such a row; the backup must not trust it to
    await add(ORG_B, `${ORG_A}/imports/foreign.csv`, foreign);
    await source.admin("insert into storage.objects (bucket_id, name) values ('financial-documents', $1)", [`${ORG_B}/imports/nobody.csv`]);
    const second = mkdtempSync(join(tmpdir(), "mrdn-files-"));
    try {
      const r = await run(source, from, "backup", second);
      expect(r.code).toBe(2);
      for (const k of ["missing: 1", "not_what_the_record_says: 1", "no_record: 1", "wrong_company: 1"]) expect(r.stdout).toContain(k);
      const f = join(second, readdirSync(second).find((n) => /Z\.mbk$/.test(n))!);
      expect(await run(null, null, "check", f)).toMatchObject({ code: 2, stdout: expect.stringMatching(/^incomplete: .*3 files, 2 companies, 0 of them complete/) });
    } finally { rmSync(second, { recursive: true }); }
  }, 60_000);

  it("a damaged or removed copy, and a list of another backup, are noticed", () => {
    const at = join(dir, "files", readdirSync(join(dir, "files"))[0]), good = readFileSync(at), bad = Buffer.from(good);
    bad[bad.length - 1] ^= 1; writeFileSync(at, bad);
    expect(checkSet(file, PASSWORD).problems[0].kind).toBe("damaged_in_backup");
    writeFileSync(at, good);
    expect(checkSet(file, PASSWORD).problems).toEqual([]);
    const list = file.replace(/\.mbk$/, ".files.mbk"), other = join(dir, "meridian-2020-01-01T00-00-00-000Z.mbk");
    copyFileSync(file, other); copyFileSync(list, other.replace(/\.mbk$/, ".files.mbk"));
    expect(checkSet(other, PASSWORD).files).toBe(3); // the same database file under another name still fits
    writeFileSync(other, Buffer.concat([readFileSync(file)]).map((b, i) => (i === 60 ? b ^ 1 : b)));
    expect(() => checkSet(other, PASSWORD)).toThrow();
    rmSync(other); rmSync(other.replace(/\.mbk$/, ".files.mbk"));
    expect(() => vault("short")).toThrow("16 characters");
    expect(() => supabaseStorage({ url: "http://example.test", key: "x" })).toThrow("https://");
  });
});

describe("how long backups are kept", () => {
  const name = (d: string, h = "03") => `meridian-${d}T${h}-00-00-000Z.mbk`;
  it("7 days, 4 weeks, 6 months, and always the newest three", () => {
    const daily = Array.from({ length: 400 }, (_, i) => name(new Date(Date.UTC(2026, 11, 22) - i * 86_400_000).toISOString().slice(0, 10)));
    const { keep, drop } = retention([...daily, "notes.txt", "meridian-old.mbk"]);
    expect(keep.length + drop.length).toBe(400);
    expect(keep.slice(0, 7)).toEqual(daily.slice(0, 7));
    expect(new Set(keep.map((n) => n.slice(9, 16)))).toEqual(new Set(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]));
    expect(keep.length).toBeLessThanOrEqual(17);
    const sameDay = [name("2026-01-01", "01"), name("2026-01-01", "02"), name("2026-01-01", "03")];
    expect(retention(sameDay).drop).toEqual([]);
  });

  it("removing: first only says it, never touches other files, and refuses when a kept backup is damaged", () => {
    const folder = mkdtempSync(join(tmpdir(), "mrdn-prune-"));
    try {
      mkdirSync(join(folder, "files"));
      for (let i = 0; i < 8; i++) copyFileSync(file, join(folder, name("2026-01-05", `0${i}`)));
      writeFileSync(join(folder, "files", `${"a".repeat(64)}.mbf`), "old"); writeFileSync(join(folder, "files", "my-notes.txt"), "keep"); writeFileSync(join(folder, "notes.txt"), "keep");
      expect(prune(folder, PASSWORD)).toMatchObject({ blobs: 1, removed: false });
      expect(readdirSync(folder)).toHaveLength(10);
      const broken = join(folder, name("2026-01-05", "07")), good = readFileSync(broken);
      writeFileSync(broken, good.map((b, i) => (i === 99 ? b ^ 1 : b)));
      expect(() => prune(folder, PASSWORD, { remove: true })).toThrow();
      expect(readdirSync(folder)).toHaveLength(10);
      writeFileSync(broken, good);
      expect(prune(folder, PASSWORD, { remove: true }).drop).toHaveLength(5);
      expect(readdirSync(folder).sort()).toEqual(["files", ...["05", "06", "07"].map((h) => name("2026-01-05", h)), "notes.txt"]);
      expect(readdirSync(join(folder, "files"))).toEqual(["my-notes.txt"]);
    } finally { rmSync(folder, { recursive: true }); }
  });
});
