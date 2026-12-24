import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { seal } from "../../scripts/backup/core.mjs";
import { backupFiles, checkSet, restoreFiles, supabaseStorage } from "../../scripts/backup/files.mjs";
import { direct, newUser, owner, records } from "./helpers";

/**
 * The storage half of the backup against the real Supabase Storage of the test project. It runs with the rights of one signed-in
 * company, not with a service key, so it proves the connection and the round trip of the bytes, not a backup of a whole project.
 */
test("uploaded files go through the real storage, into an encrypted backup and back, byte for byte", async ({ page }) => {
  const user = await owner(page, "backup", "Yedek Deneme A.Ş."), sb = records(user), password = randomBytes(18).toString("base64url");
  const org = (await sb.from("organizations").select("id").single()).data!.id as string, sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const as = (token: string) => supabaseStorage({ url: process.env.E2E_SUPABASE_URL!, key: process.env.E2E_SUPABASE_ANON_KEY!, token });
  const storage = as(user.token!), bytes = Buffer.concat([Buffer.from("Fatura No;Müşteri\nY-1;Işık Çelik\n"), randomBytes(200_000)]), path = `${org}/imports/${sha(bytes)}.csv`;

  expect(await storage.get(path)).toBeNull(); // a missing file is told apart from a refused one
  await storage.put(path, bytes, "text/csv");
  expect(sha((await storage.get(path))!)).toBe(sha(bytes));
  await expect(storage.put(path, Buffer.from("other"), "text/csv")).rejects.toThrow(/storage answered/); // never overwritten
  expect(sha((await storage.get(path))!)).toBe(sha(bytes));

  const dir = mkdtempSync(join(tmpdir(), "mrdn-live-"));
  try {
    const row = { organization_id: org, storage_path: path, sha256: sha(bytes), size_bytes: bytes.length, mime_type: "text/csv" }, rows = JSON.stringify([row]);
    const backup = { format: 1, takenAt: new Date().toISOString(), tables: [{ schema: "public", name: "imported_files", columns: [], count: 1, rows, md5: createHash("md5").update(rows).digest("hex") }] };
    const databaseFile = join(dir, `meridian-${new Date().toISOString().replace(/[:.]/g, "-")}.mbk`);
    writeFileSync(databaseFile, seal(backup, password));
    expect(await backupFiles({ databaseFile, backup, password, storage })).toEqual({ files: 1, bytes: bytes.length, problems: [] });
    expect(checkSet(databaseFile, password)).toMatchObject({ files: 1, problems: [], damaged: [], companies: [{ org, records: 1, files: 1 }] });
    // Files cannot be deleted by a user, so the copy goes to a second place of the same company.
    const place = (p: string) => p.replace("/imports/", "/restored/");
    const second = { get: (p: string) => storage.get(place(p)), put: (p: string, b: Buffer, type: string) => storage.put(place(p), b, type) };
    expect(await restoreFiles({ databaseFile, password, storage: second })).toEqual({ written: 1, there: 0, problems: [] });
    expect(sha((await storage.get(place(path)))!)).toBe(sha(bytes));
    expect(await restoreFiles({ databaseFile, password, storage: second })).toMatchObject({ written: 0, there: 1 });
  } finally { rmSync(dir, { recursive: true }); }

  // Another company can neither read the file nor write next to it.
  const stranger = as((await (await direct(await newUser("stranger"))).auth.getSession()).data.session!.access_token);
  expect(await stranger.get(path)).toBeNull();
  await expect(stranger.put(`${org}/imports/x.csv`, Buffer.from("x"), "text/csv")).rejects.toThrow(/storage answered/);
});
