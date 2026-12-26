import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const root = join(import.meta.dirname, "..");

export const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** A real, throwaway Postgres with the Supabase stand-in and our migrations applied. */
export async function startPostgres(port?: number): Promise<{ url: string; stop(): Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), "zlc-pg-"));
  const p = port ?? (await freePort());
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, "data"),
    user: "postgres",
    password: "postgres",
    port: p,
    persistent: false,
    // Throwaway data: skip the disk syncs.
    postgresFlags: ["-c", "fsync=off", "-c", "listen_addresses=127.0.0.1"],
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();
  const url = `postgres://postgres:postgres@127.0.0.1:${p}/postgres`;
  const c = new pg.Client(url);
  await c.connect();
  await c.query(readFileSync(join(root, "test/auth-shim.sql"), "utf8"));
  const migrations = join(root, "supabase/migrations");
  for (const f of readdirSync(migrations).sort()) await c.query(readFileSync(join(migrations, f), "utf8"));
  await c.end();
  return {
    url,
    stop: async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
