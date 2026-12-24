/**
 * The uploaded files, next to the database's backup. In one folder:
 *   meridian-<time>.mbk        the records (core.mjs)
 *   meridian-<time>.files.mbk  the list: every file's path, size and SHA-256, and which database backup it belongs to
 *   files/<name>.mbf           each file once, encrypted, shared by all backups in the folder (an uploaded file never changes)
 * A blob's name is made with the password, so that nobody can test whether a document they know is in the backup.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { check, seal, unseal } from "./core.mjs";

const BUCKET = "financial-documents", MAGIC = Buffer.from("MRDNFL01"), FORMAT = 1;
const SET = /^meridian-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.mbk$/, BLOB = /^[0-9a-f]{64}\.mbf$/;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const strong = (p) => { if (typeof p !== "string" || p.length < 16) throw new Error("BACKUP_PASSWORD needs at least 16 characters"); return p; };

/** Keys are slow to derive on purpose, so each salt's key is kept for the run. */
export function vault(password) {
  strong(password);
  const keys = new Map(), derive = (salt) => { const id = salt.toString("hex"); if (!keys.has(id)) keys.set(id, scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 })); return keys.get(id); };
  const mine = randomBytes(16);
  return {
    name: (sha256) => `${createHmac("sha256", derive(Buffer.from("meridian-names-1"))).update(sha256).digest("hex")}.mbf`,
    seal: (bytes) => { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", derive(mine), iv); c.setAAD(MAGIC); const body = Buffer.concat([c.update(bytes), c.final()]); return Buffer.concat([MAGIC, mine, iv, c.getAuthTag(), body]); },
    open: (file) => {
      if (file.length < 52 || !file.subarray(0, 8).equals(MAGIC)) throw new Error("not a backup of a file");
      const d = createDecipheriv("aes-256-gcm", derive(file.subarray(8, 24)), file.subarray(24, 36));
      d.setAAD(MAGIC); d.setAuthTag(file.subarray(36, 52));
      return Buffer.concat([d.update(file.subarray(52)), d.final()]);
    },
  };
}

/** Supabase Storage over its own web interface. `token` is the same as `key` for a service key. */
export function supabaseStorage({ url, key, token = key }) {
  const base = new URL(url), local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !local) throw new Error("the storage address must start with https://");
  const at = (path) => new URL(`/storage/v1/object/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`, base);
  const headers = { apikey: key, authorization: `Bearer ${token}` };
  return {
    /** null: the file is not there. */
    async get(path) {
      const r = await fetch(at(path), { headers, signal: AbortSignal.timeout(60_000) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      const why = await r.json().catch(() => ({}));
      if (r.status === 404 || why.error === "not_found" || String(why.statusCode) === "404") return null;
      throw new Error(`storage answered ${r.status} when reading a file`);
    },
    async put(path, bytes, type) {
      const r = await fetch(at(path), { method: "POST", headers: { ...headers, "content-type": type, "x-upsert": "false" }, body: bytes, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`storage answered ${r.status} when writing a file`);
    },
  };
}

/** What the records in a backup say about files: every row of imported_files with a path. */
const expected = (backup) => {
  const t = backup.tables.find((x) => x.schema === "public" && x.name === "imported_files");
  return JSON.parse(t?.rows ?? "[]").filter((r) => r.storage_path).map((r) => ({ org: r.organization_id, path: r.storage_path, sha256: r.sha256, size: Number(r.size_bytes), type: r.mime_type }));
};
const setOf = (file) => { const m = SET.exec(basename(file)); if (!m) throw new Error("the name of the backup file was changed: meridian-<time>.mbk is expected"); return m[1]; };
const listFile = (file) => file.replace(/\.mbk$/, ".files.mbk");
export const hasFiles = (file) => existsSync(listFile(file));

/**
 * Copies every file that the records in `backup` name. The records were read first and a file is stored before its record, so
 * nothing can be named that was not there yet. A file that is missing, or is not what its record says, is listed as such.
 */
export async function backupFiles({ databaseFile, backup, password, storage, extra = [] }) {
  setOf(databaseFile);
  const dir = join(resolve(databaseFile, ".."), "files"), v = vault(password), files = [], problems = [];
  mkdirSync(dir, { recursive: true });
  const named = new Set(), work = expected(backup);
  for (const e of work) named.add(e.path);
  for (const path of extra) if (!named.has(path)) problems.push({ kind: "no_record", org: path.split("/")[0], path }); // kept out: nothing in the application leads to it
  for (const e of work) {
    if (e.path.split("/")[0] !== e.org) { problems.push({ kind: "wrong_company", org: e.org, path: e.path }); continue; }
    const blob = v.name(e.sha256), at = join(dir, blob);
    let bytes = null;
    if (existsSync(at)) { try { bytes = v.open(readFileSync(at)); if (sha(bytes) !== e.sha256) bytes = null; } catch { bytes = null; } }
    if (!bytes) {
      bytes = await storage.get(e.path);
      if (!bytes) { problems.push({ kind: "missing", org: e.org, path: e.path }); continue; }
      if (sha(bytes) !== e.sha256) { problems.push({ kind: "not_what_the_record_says", org: e.org, path: e.path }); continue; }
      writeFileSync(`${at}.part`, v.seal(bytes), { mode: 0o600 });
      renameSync(`${at}.part`, at); // a run that stops half-way leaves no half file under the final name
    }
    files.push({ ...e, size: bytes.length, blob });
  }
  const list = { format: FORMAT, takenAt: backup.takenAt, database: { name: basename(databaseFile), sha256: sha(readFileSync(databaseFile)) }, files, problems };
  writeFileSync(listFile(databaseFile), seal(list, password), { flag: "wx", mode: 0o600 });
  return { files: files.length, bytes: files.reduce((s, f) => s + f.size, 0), problems };
}

/** Opens everything of one backup from the disk and compares: the database file, the list, each file, and each company's records with its files. */
/** @returns {{ takenAt: string, tables: number, rows: number, damaged: string[], files: number | null, problems: { kind: string, org: string, path: string }[], companies: { org: string, records: number, files: number }[] }} */
export function checkSet(databaseFile, password) {
  setOf(databaseFile);
  const raw = readFileSync(databaseFile), backup = unseal(raw, password), db = check(backup), result = { ...db, files: null, problems: [], companies: [] };
  if (!hasFiles(databaseFile)) return result;
  const list = unseal(readFileSync(listFile(databaseFile)), password), v = vault(password), dir = join(resolve(databaseFile, ".."), "files");
  if (list.format !== FORMAT) throw new Error("unknown format of the file list");
  if (list.database.sha256 !== sha(raw)) throw new Error("the list of files belongs to another database backup");
  const good = new Map();
  for (const f of list.files) {
    try { const b = v.open(readFileSync(join(dir, f.blob))); if (sha(b) !== f.sha256 || b.length !== f.size) throw new Error(); good.set(f.path, f); }
    catch { result.problems.push({ kind: "damaged_in_backup", org: f.org, path: f.path }); }
  }
  result.problems.push(...list.problems);
  const known = new Set(result.problems.map((p) => p.path)), per = new Map();
  for (const e of expected(backup)) {
    const c = per.get(e.org) ?? { org: e.org, records: 0, files: 0 }, g = good.get(e.path);
    c.records++; if (g && g.sha256 === e.sha256) c.files++; else if (!known.has(e.path)) result.problems.push({ kind: "missing", org: e.org, path: e.path });
    per.set(e.org, c);
  }
  return { ...result, files: good.size, companies: [...per.values()] };
}

/** Puts the files back at the same paths and reads each one again. Run after the records were restored. */
export async function restoreFiles({ databaseFile, password, storage }) {
  const list = unseal(readFileSync(listFile(databaseFile)), password), v = vault(password), dir = join(resolve(databaseFile, ".."), "files");
  let written = 0, there = 0;
  for (const f of list.files) {
    const bytes = v.open(readFileSync(join(dir, f.blob)));
    if (sha(bytes) !== f.sha256) throw new Error("a file in the backup is damaged");
    const now = await storage.get(f.path);
    if (now) { if (sha(now) !== f.sha256) throw new Error("another file is already at a path of this backup: nothing was overwritten"); there++; continue; }
    await storage.put(f.path, bytes, f.type);
    const back = await storage.get(f.path);
    if (!back || sha(back) !== f.sha256) throw new Error("a file differs after restoring");
    written++;
  }
  return { written, there, problems: list.problems };
}

/** Which backups to keep: the newest of each of the last 7 days, 4 weeks and 6 months that have one, and always the newest three. */
/** @param {string[]} names @returns {{ keep: string[], drop: string[] }} */
export function retention(names, { days = 7, weeks = 4, months = 6, newest = 3 } = {}) {
  const sets = names.filter((n) => SET.test(n)).sort().reverse(), keep = new Set(sets.slice(0, newest));
  const day = (n) => n.slice(9, 19), monday = (n) => { const d = new Date(`${day(n)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  for (const [of, limit] of [[day, days], [monday, weeks], [(n) => n.slice(9, 16), months]]) {
    const seen = new Set();
    for (const n of sets) { const k = of(n); if (!seen.has(k) && seen.size < limit) { seen.add(k); keep.add(n); } }
  }
  return { keep: sets.filter((n) => keep.has(n)), drop: sets.filter((n) => !keep.has(n)) };
}

/**
 * Removes backups that are past their time, and files that no kept backup names. Without `remove` it only says what it would do.
 * Refuses when any kept backup cannot be opened: then the old ones may be the only good ones. Touches only names of its own form.
 */
export function prune(folder, password, { remove = false } = {}) {
  const all = readdirSync(folder), { keep, drop } = retention(all), dir = join(folder, "files"), used = new Set();
  for (const n of keep) {
    const r = checkSet(join(folder, n), password);
    if (r.damaged.length || r.problems.some((p) => p.kind === "damaged_in_backup")) throw new Error(`${n} is damaged: nothing was removed`);
    if (hasFiles(join(folder, n))) for (const f of unseal(readFileSync(listFile(join(folder, n))), password).files) used.add(f.blob);
  }
  const blobs = existsSync(dir) ? readdirSync(dir).filter((n) => BLOB.test(n) && !used.has(n)) : [];
  if (remove) {
    for (const n of drop) for (const f of [listFile(join(folder, n)), join(folder, n)]) if (existsSync(f)) unlinkSync(f);
    for (const b of blobs) unlinkSync(join(dir, b));
  }
  return { keep, drop, blobs: blobs.length, removed: remove };
}
