import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";

/** Stands in for the Resend API and keeps what was "sent". */
export interface Mail {
  to: string[];
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  key?: string;
}
const listen = (server: http.Server, port: number): Promise<number> =>
  new Promise((r) => server.listen(port, "127.0.0.1", () => r((server.address() as AddressInfo).port)));
const readBody = async (req: http.IncomingMessage): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const c of req) parts.push(c as Buffer);
  return Buffer.concat(parts).toString("utf8");
};

export async function startMail(port = 0): Promise<{ url: string; sent: Mail[]; failNext: number[]; close(): void }> {
  const sent: Mail[] = [];
  const failNext: number[] = [];
  const server = http.createServer((req, res) => {
    void readBody(req).then((body) => {
      if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(sent));
      const status = failNext.shift();
      if (status) return res.writeHead(status).end("{}");
      const mail = { ...(JSON.parse(body) as Mail), key: String(req.headers["idempotency-key"] ?? "") };
      // Like Resend, a repeated key does not send again.
      if (!mail.key || !sent.some((m) => m.key === mail.key)) sent.push(mail);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: randomUUID() }));
    });
  });
  const p = await listen(server, port);
  return { url: `http://127.0.0.1:${p}`, sent, failNext, close: () => void server.close() };
}

/**
 * Stands in for Supabase Auth, for the calls the website makes: ask for a magic link, verify it, refresh, read the user and
 * sign out. Tokens are only as strong as local development needs.
 */
export async function startAuth(databaseUrl: string, mail: { sent: Mail[] }, siteUrl: string, port = 0): Promise<{ url: string; close(): Promise<void> }> {
  const db = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  db.on("error", () => {});
  const links = new Map<string, string>();
  const refresh = new Map<string, string>();
  const signedOut = new Set<string>();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const user = (id: string, email: string) => ({
    id,
    aud: "authenticated",
    role: "authenticated",
    email,
    app_metadata: {},
    user_metadata: {},
    created_at: new Date().toISOString(),
  });
  const session = (id: string, email: string) => {
    const now = Math.floor(Date.now() / 1000);
    const sid = randomUUID();
    const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, email, role: "authenticated", session_id: sid, iat: now, exp: now + 3600 })}.${randomBytes(32).toString("base64url")}`;
    const r = randomBytes(16).toString("hex");
    refresh.set(r, id);
    issued.add(token);
    return { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: r, user: user(id, email) };
  };
  const issued = new Set<string>();
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const fail = (status: number, code: string) => send(status, { code: status, error_code: code, msg: code });
    void (async () => {
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname.replace(/^\/auth\/v1/, "");
      const body = req.method === "POST" ? (JSON.parse((await readBody(req)) || "{}") as Record<string, string>) : {};
      const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const claims = () =>
        issued.has(bearer) && !signedOut.has(bearer) ? (JSON.parse(Buffer.from(bearer.split(".")[1]!, "base64url").toString()) as { sub: string }) : null;
      if (path === "/otp") {
        const email = String(body["email"]).toLowerCase();
        const hash = randomBytes(28).toString("hex");
        links.set(hash, email);
        const link = `${siteUrl}/auth/confirm?token_hash=${hash}&type=email`;
        mail.sent.push({ to: [email], subject: "Your sign-in link", text: `Sign in: ${link}`, html: "" });
        return send(200, {});
      }
      if (path === "/verify") {
        const email = links.get(String(body["token_hash"]));
        if (!email) return fail(403, "otp_expired");
        links.delete(String(body["token_hash"]));
        const { rows } = await db.query<{ id: string }>(
          "insert into auth.users (email) values ($1) on conflict (email) do update set email = excluded.email returning id",
          [email],
        );
        return send(200, session(rows[0]!.id, email));
      }
      if (path === "/token") {
        const id = refresh.get(String(body["refresh_token"]));
        const u = id ? await db.query<{ email: string }>("select email from auth.users where id = $1", [id]) : null;
        if (!id || !u?.rows[0]) return fail(400, "refresh_token_not_found");
        refresh.delete(String(body["refresh_token"]));
        return send(200, session(id, u.rows[0].email));
      }
      if (path === "/user") {
        const c = claims();
        const u = c ? await db.query<{ email: string }>("select email from auth.users where id = $1", [c.sub]) : null;
        return u?.rows[0] && c ? send(200, user(c.sub, u.rows[0].email)) : fail(403, "bad_jwt");
      }
      if (path === "/logout") {
        signedOut.add(bearer);
        return void res.writeHead(204).end();
      }
      fail(404, "not_found");
    })().catch((e: Error) => fail(500, e.message));
  });
  const p = await listen(server, port);
  return {
    url: `http://127.0.0.1:${p}`,
    close: async () => {
      server.close();
      await db.end();
    },
  };
}
