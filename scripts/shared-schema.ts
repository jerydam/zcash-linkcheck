// Prints SQL that adds this tool to a Postgres database another app already uses.
//   node scripts/shared-schema.ts > /tmp/linkcheck.sql
// Everything goes into its own schema, owned by a role that can't read the other app's tables. Accounts are left out,
// because a Supabase project has only one set of users. Leave SUPABASE_URL empty on the website to match.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ROLE = "linkcheck_app";
export const SCHEMA = "linkcheck";

export function sharedSql(): string {
  const dir = join(import.meta.dirname, "../supabase/migrations");
  const parts = readdirSync(dir)
    .sort()
    .map((f) => {
      const sql = readFileSync(join(dir, f), "utf8")
        .replace(/ references auth\.users \(id\) on delete cascade/g, "")
        // Rights for signed-in people. The schema isn't reachable for them at all.
        .replace(/^(?:grant|create policy)\b[^;]*;\n/gm, "")
        .replace(/\bpublic\./g, `${SCHEMA}.`)
        .replace(/\bin schema public\b/g, `in schema ${SCHEMA}`);
      if (/\bauth\.|\bpublic\./.test(sql)) throw new Error(`${f} still refers to another schema`);
      return sql;
    });
  return `create role ${ROLE} nologin noinherit;
alter role ${ROLE} set search_path = ${SCHEMA};
grant ${ROLE} to current_user;
create schema ${SCHEMA};
revoke all on schema ${SCHEMA} from public;
${parts.join("\n")}
alter schema ${SCHEMA} owner to ${ROLE};
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = '${SCHEMA}' loop
    execute format('alter table ${SCHEMA}.%I owner to ${ROLE}', t);
  end loop;
end $$;
alter function ${SCHEMA}.check_monitor_limits() owner to ${ROLE};
`;
}
if (import.meta.main) process.stdout.write(sharedSql());
