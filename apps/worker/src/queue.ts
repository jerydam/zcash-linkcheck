import type { Db, Pool } from "./db.ts";

export interface Job {
  id: number;
  kind: "scan" | "deliver";
  ref: string;
  attempts: number;
  max_attempts: number;
}

export async function enqueue(db: Db | Pool, kind: Job["kind"], ref: string, maxAttempts: number): Promise<void> {
  await db.query("insert into jobs (kind, ref, max_attempts) values ($1, $2, $3) on conflict (kind, ref) do nothing", [kind, ref, maxAttempts]);
}

/** Takes one job. SKIP LOCKED means two workers never take the same one, and an expired lease lets a crashed worker's job run again. */
export async function claim(pool: Pool, leaseSeconds: number): Promise<Job | null> {
  const { rows } = await pool.query<Job>(
    `update jobs set status = 'running', attempts = attempts + 1, lease_until = now() + make_interval(secs => $1)
     where id = (
       select id from jobs
       where status in ('queued', 'running') and run_at <= now() and (status = 'queued' or lease_until < now())
       order by run_at, id limit 1 for update skip locked
     )
     returning id, kind, ref, attempts, max_attempts`,
    [leaseSeconds],
  );
  return rows[0] ?? null;
}

/** True while this worker still holds the job. A worker that lost its lease must not write results. */
export async function holds(db: Db, job: Job): Promise<boolean> {
  const { rowCount } = await db.query("select 1 from jobs where id = $1 and attempts = $2 and status = 'running' for update", [job.id, job.attempts]);
  return rowCount === 1;
}

export const finish = (db: Db | Pool, job: Job): Promise<unknown> =>
  db.query("update jobs set status = 'done', lease_until = null where id = $1 and attempts = $2", [job.id, job.attempts]);

/** Tries again later, or gives up. Returns true when it gave up. */
export async function retry(db: Db | Pool, job: Job, error: string, delaySeconds: number): Promise<boolean> {
  const dead = job.attempts >= job.max_attempts;
  await db.query(
    "update jobs set status = $3, last_error = $4, lease_until = null, run_at = now() + make_interval(secs => $5) where id = $1 and attempts = $2",
    [job.id, job.attempts, dead ? "dead" : "queued", error.slice(0, 500), delaySeconds],
  );
  return dead;
}
