/**
 * npm run backup  -- <folder>      writes meridian-<time>.mbk, and the uploaded files when the storage settings are given
 * npm run backup:check -- <file>   opens everything of that backup and verifies it, without a database
 * npm run backup:restore -- <file> into a NEW, empty database that has the migrations, then the files into its storage
 * npm run backup:prune -- <folder> [delete]   says which old backups are past their time; removes them only with "delete"
 *
 * Read from the environment, never from the command line: DATABASE_URL, BACKUP_PASSWORD, for Supabase BACKUP_CA_FILE (the
 * project's certificate: dashboard → Database → SSL), and for uploaded files BACKUP_STORAGE_URL and BACKUP_STORAGE_KEY (the
 * project's address and its secret key). Prints counts only, no records. Exit code 2: written, but something is missing in it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { check, dump, restore, seal, unseal } from "./core.mjs";
import { backupFiles, checkSet, hasFiles, prune, restoreFiles, supabaseStorage } from "./files.mjs";

const [command, target, option] = process.argv.slice(2), { DATABASE_URL, BACKUP_PASSWORD, BACKUP_CA_FILE, BACKUP_STORAGE_URL, BACKUP_STORAGE_KEY } = process.env;
const storage = () => (BACKUP_STORAGE_URL && BACKUP_STORAGE_KEY ? supabaseStorage({ url: BACKUP_STORAGE_URL, key: BACKUP_STORAGE_KEY }) : null);
const say = (problems) => Object.entries(problems.reduce((m, p) => ({ ...m, [p.kind]: (m[p.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${k}: ${n}`).join(", ");
/** A file without a record is told, but the backup of the records' files is still complete. */
const incomplete = (problems) => problems.some((p) => p.kind !== "no_record");

async function connected(work) {
  if (!DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(DATABASE_URL).hostname);
  // Off this computer the connection is always encrypted and the server's certificate is checked.
  const client = new pg.Client({ connectionString: DATABASE_URL, ssl: local ? false : { rejectUnauthorized: true, ...(BACKUP_CA_FILE ? { ca: readFileSync(BACKUP_CA_FILE, "utf8") } : {}) } });
  await client.connect();
  try { return await work(async (sql, params) => (await client.query(sql, params)).rows); } finally { await client.end(); }
}

try {
  if (!target || !["backup", "check", "restore", "prune"].includes(command)) throw new Error("use: backup <folder> | check <file> | restore <file> | prune <folder> [delete]");
  if (command === "backup") {
    const from = storage();
    const { data, stored } = await connected(async (query) => ({ data: await dump(query), stored: from ? (await query("select name from storage.objects where bucket_id = 'financial-documents'")).map((r) => r.name) : [] }));
    const file = resolve(target, `meridian-${data.takenAt.replace(/[:.]/g, "-")}.mbk`), bytes = seal(data, BACKUP_PASSWORD);
    mkdirSync(target, { recursive: true });
    if (existsSync(file)) throw new Error("the file exists already");
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    // Read back from the disk: a backup that cannot be opened is not one.
    const seen = check(unseal(readFileSync(file), BACKUP_PASSWORD));
    if (seen.damaged.length) throw new Error("the written file does not match");
    console.log(`written and opened again: ${file}\n${seen.tables} tables, ${seen.rows} rows, ${bytes.length} bytes.`);
    if (!from) console.log("Uploaded files are NOT in it: BACKUP_STORAGE_URL and BACKUP_STORAGE_KEY are not set.");
    else {
      const f = await backupFiles({ databaseFile: file, backup: data, password: BACKUP_PASSWORD, storage: from, extra: stored }), again = checkSet(file, BACKUP_PASSWORD);
      console.log(`files: ${again.files} opened again, ${f.bytes} bytes${f.problems.length ? `. Look at: ${say(f.problems)}` : ""}`);
      if (incomplete(again.problems)) process.exitCode = 2;
    }
  } else if (command === "prune") {
    const r = prune(resolve(target), BACKUP_PASSWORD, { remove: option === "delete" });
    console.log(`${r.removed ? "removed" : "would remove"}: ${r.drop.length} backups, ${r.blobs} files. Kept: ${r.keep.length}${r.removed || !(r.drop.length + r.blobs) ? "" : '. Add "delete" to remove them'}`);
  } else {
    const file = resolve(target), seen = checkSet(file, BACKUP_PASSWORD);
    if (seen.damaged.length) throw new Error(`damaged: ${seen.damaged.join(", ")}`);
    const files = seen.files === null ? "no uploaded files in this backup" : `${seen.files} files, ${seen.companies.length} companies, ${seen.companies.filter((c) => c.files === c.records).length} of them complete${seen.problems.length ? `. Look at: ${say(seen.problems)}` : ""}`;
    if (command === "check") { console.log(`${incomplete(seen.problems) ? "incomplete" : "good"}: taken ${seen.takenAt}, ${seen.tables} tables, ${seen.rows} rows, ${files}`); if (incomplete(seen.problems)) process.exitCode = 2; }
    else {
      if (seen.problems.some((p) => p.kind === "damaged_in_backup")) throw new Error("files in this backup are damaged: nothing was restored");
      const to = storage();
      if (hasFiles(file) && !to) throw new Error("this backup has uploaded files: set BACKUP_STORAGE_URL and BACKUP_STORAGE_KEY of the new project first");
      const r = await connected((query) => restore(query, unseal(readFileSync(file), BACKUP_PASSWORD)));
      console.log(`restored and compared: ${r.tables} tables, ${r.rows} rows`);
      if (to && hasFiles(file)) { const f = await restoreFiles({ databaseFile: file, password: BACKUP_PASSWORD, storage: to }); console.log(`files restored and read again: ${f.written}, already there: ${f.there}`); if (incomplete(f.problems)) process.exitCode = 2; }
    }
  }
} catch (e) {
  // A database address holds a password: never print it.
  console.error(`failed: ${String(e.message).replace(/postgres(ql)?:\/\/\S+/g, "[address]")}`);
  process.exitCode = 1;
}
