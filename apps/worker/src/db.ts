import pg from "pg";

export type Pool = pg.Pool;
export type Db = Pick<pg.PoolClient, "query">;

pg.types.setTypeParser(20, Number); // bigint ids stay far below 2^53

/** Hosting forms often want one line, with \n where the line breaks were. */
export const pem = (value: string): string => value.trim().replace(/^"|"$/g, "").replaceAll("\\n", "\n");

export function createPool(url: string, max = 5): Pool {
  const local = /@(?:127\.0\.0\.1|localhost)[:/]/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    max,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 30_000,
    ...(local || /[?&]sslmode=/.test(url)
      ? {}
      : { ssl: { rejectUnauthorized: true, ...(process.env["DATABASE_CA"] ? { ca: pem(process.env["DATABASE_CA"]) } : {}) } }),
  });
  // An idle connection that drops must not take the process down.
  pool.on("error", (e) => console.error(`database: ${e.message}`));
  return pool;
}

export async function tx<T>(pool: Pool, fn: (db: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Runs queries as a signed-in person, so row-level security limits them to that person's rows. */
export const asUser = <T>(pool: Pool, userId: string, fn: (db: Db) => Promise<T>): Promise<T> =>
  tx(pool, async (db) => {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await db.query("set local role authenticated");
    return fn(db);
  });

/** Counts one use of `key` in the current window. False once the limit is passed. */
export async function allow(db: Db | Pool, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { rows } = await db.query<{ count: number }>(
    `insert into rate_limits (key, window_start) values ($1, to_timestamp(floor(extract(epoch from now()) / $2::int) * $2::int))
     on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count`,
    [key, windowSeconds],
  );
  return rows[0]!.count <= limit;
}
