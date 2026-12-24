/**
 * TypeScript types of the database, read from the catalog of a real Postgres that ran every migration (`query(sql)` → rows).
 * Same shape as Supabase's own generator, so supabase-js understands it. One deliberate difference: arguments of functions
 * accept null, because Postgres accepts it there.
 */
const NUMBER = new Set(["int2", "int4", "int8", "float4", "float8", "numeric", "oid"]), JSON_TYPES = new Set(["json", "jsonb"]);
const key = (s) => (/^[A-Za-z_$][\w$]*$/.test(s) ? s : JSON.stringify(s));

export async function readSchema(query) {
  const columns = await query(`select c.relname as t, a.attname as name, ty.typname as type, not a.attnotnull as nullable, (a.atthasdef or a.attidentity <> '') as has_default, (a.attgenerated <> '' or a.attidentity = 'a') as fixed
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_type ty on ty.oid = a.atttypid where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped order by 1, 2`);
  const views = await query("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')");
  if (views.length) throw new Error(`views are not supported yet: ${views.map((v) => v.relname).join(", ")}`);
  const relations = await query(`select k.conname as name, c.relname as t, f.relname as ref,
      (select json_agg(a.attname order by x.n) from unnest(k.conkey) with ordinality x(att, n) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.att)::text as cols,
      (select json_agg(a.attname order by x.n) from unnest(k.confkey) with ordinality x(att, n) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.att)::text as refcols,
      exists (select 1 from pg_constraint u where u.conrelid = k.conrelid and u.contype in ('p', 'u') and u.conkey @> k.conkey and u.conkey <@ k.conkey) as one
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class f on f.oid = k.confrelid
    where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and f.relnamespace = 'public'::regnamespace order by k.conname`);
  const enums = await query("select t.typname as name, json_agg(e.enumlabel order by e.enumsortorder)::text as labels from pg_type t join pg_enum e on e.enumtypid = t.oid where t.typnamespace = 'public'::regnamespace group by 1 order by 1");
  const functions = await query(`select p.proname as name, p.pronargdefaults as defaults, p.proretset as many, r.typname as returns, r.typtype as kind, rc.relname as returns_table,
      coalesce((select json_agg(json_build_object('name', coalesce(p.proargnames[x.n], ''), 'mode', coalesce(p.proargmodes[x.n]::text, 'i'), 'type', t.typname) order by x.n)
        from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality x(ty, n) join pg_type t on t.oid = x.ty), '[]')::text as args
    from pg_proc p join pg_type r on r.oid = p.prorettype left join pg_class rc on rc.oid = r.typrelid and r.typrelid <> 0
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and r.typname not in ('trigger', 'event_trigger')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') order by p.proname`);
  const twice = functions.filter((f, i) => functions[i + 1]?.name === f.name);
  if (twice.length) throw new Error(`functions with one name and different arguments are not supported yet: ${twice.map((f) => f.name).join(", ")}`);
  return { columns, relations, enums: enums.map((e) => ({ ...e, labels: JSON.parse(e.labels) })), functions: functions.map((f) => ({ ...f, args: JSON.parse(f.args) })) };
}

export function typesOf(schema) {
  const enums = new Set(schema.enums.map((e) => e.name));
  const ts = (t) => t.startsWith("_") ? `${/[ |]/.test(ts(t.slice(1))) ? `(${ts(t.slice(1))})` : ts(t.slice(1))}[]`
    : NUMBER.has(t) ? "number" : t === "bool" ? "boolean" : JSON_TYPES.has(t) ? "Json" : t === "void" ? "undefined" : t === "record" ? "Record<string, unknown>" : enums.has(t) ? `Database["public"]["Enums"]["${t}"]` : "string";
  const out = [
    "// Written by `npm run db:types` from supabase/migrations. Do not edit: the test test/db/types.test.ts compares it with the migrations.", "",
    "export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]", "", "export type Database = {", "  public: {", "    Tables: {"];
  for (const t of [...new Set(schema.columns.map((c) => c.t))]) {
    const cols = schema.columns.filter((c) => c.t === t), nul = (c) => (c.nullable ? " | null" : ""), of = (c) => (!c.nullable && ts(c.type) === "Json" ? "NonNullable<Json>" : ts(c.type));
    out.push(`      ${key(t)}: {`, "        Row: {", ...cols.map((c) => `          ${key(c.name)}: ${of(c)}${nul(c)}`), "        }", "        ComputedFields: never",
      "        Insert: {", ...cols.map((c) => c.fixed ? `          ${key(c.name)}?: never` : `          ${key(c.name)}${c.nullable || c.has_default ? "?" : ""}: ${of(c)}${nul(c)}`), "        }",
      "        Update: {", ...cols.map((c) => c.fixed ? `          ${key(c.name)}?: never` : `          ${key(c.name)}?: ${of(c)}${nul(c)}`), "        }");
    const rel = schema.relations.filter((r) => r.t === t), list = (json) => `[${JSON.parse(json).map((x) => JSON.stringify(x)).join(", ")}]`;
    out.push(...(rel.length ? ["        Relationships: [", ...rel.map((r) => `          { foreignKeyName: "${r.name}"; columns: ${list(r.cols)}; isOneToOne: ${r.one}; referencedRelation: "${r.ref}"; referencedColumns: ${list(r.refcols)} },`), "        ]"] : ["        Relationships: []"]), "      }");
  }
  out.push("    }", "    Views: { [_ in never]: never }", "    Functions: {");
  for (const f of schema.functions) {
    const given = f.args.filter((a) => "iv b".includes(a.mode)), columns = f.args.filter((a) => a.mode === "t" || a.mode === "o"), first = given.length - f.defaults;
    const args = given.length ? `{ ${given.map((a, i) => ({ ...a, optional: i >= first })).sort((a, b) => (a.name < b.name ? -1 : 1)).map((a) => `${key(a.name)}${a.optional ? "?" : ""}: ${ts(a.type)} | null`).join("; ")} }` : "Record<PropertyKey, never>";
    const one = columns.length ? `{ ${columns.sort((a, b) => (a.name < b.name ? -1 : 1)).map((a) => `${key(a.name)}: ${ts(a.type)}`).join("; ")} }` : f.returns_table ? `Database["public"]["Tables"]["${f.returns_table}"]["Row"]` : ts(f.returns);
    out.push(`      ${key(f.name)}: { Args: ${args}; Returns: ${one}${f.many ? "[]" : ""} }`);
  }
  out.push("    }", "    Enums: {", ...schema.enums.map((e) => `      ${key(e.name)}: ${e.labels.map((l) => JSON.stringify(l)).join(" | ")}`), "    }", "    CompositeTypes: { [_ in never]: never }", "  }", "}", "",
    'export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"]',
    'export type TablesInsert<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Insert"]',
    'export type TablesUpdate<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Update"]',
    'export type Enums<T extends keyof Database["public"]["Enums"]> = Database["public"]["Enums"][T]', "");
  return out.join("\n");
}
