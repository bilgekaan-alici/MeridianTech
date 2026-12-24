/**
 * Backup and restore of the database's records, independent of how the database is reached (`query(sql, params)` → rows).
 * Rows travel as the text the database wrote, so large whole numbers and dates are never rounded on the way.
 * Not included: the tables' structure (supabase/migrations builds it), uploaded files (Supabase Storage), and settings of the project.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

const FORMAT = 1, MAGIC = Buffer.from("MRDNBK01");
/** People's sign-in data. Without it restored companies would have members who cannot sign in. */
const AUTH = ["users", "identities", "mfa_factors"];
/** Short-lived counters and logs of the server's own work. */
const SKIP = ["private.rate_limits", "private.job_runs"];
const q = (name) => `"${String(name).replaceAll('"', '""')}"`;
const full = (t) => `${q(t.schema)}.${q(t.name)}`;
const md5 = (s) => createHash("md5").update(s, "utf8").digest("hex");
export const label = (t) => `${t.schema}.${t.name}`;

/** Every table to keep, with the columns that can be written. */
async function tables(query) {
  const rows = await query(`select n.nspname as schema, c.relname as name, array_to_json(array_agg(a.attname::text order by a.attnum))::text as columns
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
    where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname = any($1)))
    group by 1, 2 order by 1, 2`, [AUTH]);
  return rows.map((r) => ({ schema: r.schema, name: r.name, columns: JSON.parse(r.columns) })).filter((t) => !SKIP.includes(label(t)));
}

const read = async (query, t) => {
  const cols = t.columns.map(q).join(", ");
  const [r] = await query(`select count(*)::int as n, coalesce(json_agg(x order by x::text), '[]')::text as rows from (select ${cols} from ${full(t)}) x`);
  return { count: r.n, rows: r.rows };
};

/** All records as they were at one moment. */
export async function dump(query, now = new Date()) {
  await query("begin isolation level repeatable read read only");
  try {
    const out = [];
    for (const t of await tables(query)) { const { count, rows } = await read(query, t); out.push({ ...t, count, md5: md5(rows), rows }); }
    return { format: FORMAT, takenAt: now.toISOString(), tables: out };
  } finally {
    await query("rollback");
  }
}

/**
 * Puts a backup into a database that has the migrations but no company yet, in one transaction: either everything is there, or nothing.
 * A database with companies is refused, so this can never overwrite live records. Afterwards every table is read again and compared.
 */
export async function restore(query, backup) {
  if (backup.format !== FORMAT) throw new Error("unknown backup format");
  const [{ n }] = await query("select (select count(*) from public.organizations)::int + (select count(*) from auth.users)::int as n");
  if (n) throw new Error("the target already has companies or users: restore only into a new, empty database");
  const here = new Map((await tables(query)).map((t) => [label(t), t]));
  const missing = backup.tables.filter((t) => !here.has(label(t)) || t.columns.some((c) => !here.get(label(t)).columns.includes(c)));
  if (missing.length) throw new Error(`the target lacks: ${missing.map(label).join(", ")}. Apply the same or newer migrations first`);
  await query("begin");
  try {
    await query("set local session_replication_role = replica"); // the audit and check triggers already ran for these records
    // Rows the migrations put there themselves (roles, limits) come from the backup instead.
    const own = backup.tables.filter((t) => t.schema !== "auth");
    for (const t of own) await query(`delete from ${full(t)}`);
    for (const t of backup.tables) {
      const cols = t.columns.map(q).join(", ");
      await query(`insert into ${full(t)} (${cols}) overriding system value select ${cols} from json_populate_recordset(null::${full(t)}, $1::json)`, [t.rows]);
    }
    for (const t of own) {
      const seqs = await query(`select a.attname as col, pg_get_serial_sequence($1, a.attname) as seq from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and pg_get_serial_sequence($1, a.attname) is not null`, [full(t)]);
      for (const s of seqs) await query(`select setval($1::regclass, coalesce((select max(${q(s.col)}) from ${full(t)}), 0) + 1, false)`, [s.seq]);
    }
    const wrong = [];
    for (const t of backup.tables) { const r = await read(query, t); if (r.count !== t.count || md5(r.rows) !== t.md5) wrong.push(label(t)); }
    if (wrong.length) throw new Error(`differs after restoring: ${wrong.join(", ")}`);
    await query("commit");
  } catch (e) {
    await query("rollback");
    throw e;
  }
  return { tables: backup.tables.length, rows: backup.tables.reduce((s, t) => s + t.count, 0) };
}

const key = (password, salt) => scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 });
const strong = (p) => { if (typeof p !== "string" || p.length < 16) throw new Error("BACKUP_PASSWORD needs at least 16 characters"); return p; };

/** AES-256-GCM: without the password the file cannot be read, and any change to it is noticed. */
export function seal(backup, password) {
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(strong(password), salt), iv);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(backup), "utf8"))), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function unseal(file, password) {
  if (file.length < 52 || !file.subarray(0, 8).equals(MAGIC)) throw new Error("this is not a MeridianTech backup file");
  const d = createDecipheriv("aes-256-gcm", key(strong(password), file.subarray(8, 24)), file.subarray(24, 36));
  d.setAAD(MAGIC); d.setAuthTag(file.subarray(36, 52));
  try { return JSON.parse(gunzipSync(Buffer.concat([d.update(file.subarray(52)), d.final()])).toString("utf8")); }
  catch { throw new Error("wrong password, or the file is damaged"); }
}

/** Counts per table, and whether each table's rows still match the sum taken when the backup was made. */
export function check(backup) {
  const damaged = backup.tables.filter((t) => md5(t.rows) !== t.md5).map(label);
  return { takenAt: backup.takenAt, tables: backup.tables.length, rows: backup.tables.reduce((s, t) => s + t.count, 0), damaged };
}
