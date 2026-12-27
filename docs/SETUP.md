# Setup

`pnpm dev` needs none of this. These steps put the service online. Only the first three points of step 1 are done. The steps
for Supabase, Resend, Vercel and Koyeb have only been tested against local stand-ins, so test each part as you go.

## 1. GitHub

1. Done: the public repo `jerydam/zcash-linkcheck`. If the name or owner changes, change `homepage` in
   [packages/core/src/config.ts](../packages/core/src/config.ts), the address in `README.md` and the `uses:` line in
   `docs/examples/zcash-linkcheck.yml`, then run `pnpm build:bundles`.
2. Done: **Settings > Code security > Private vulnerability reporting** is on.
3. Done: CI passes. It also builds the worker's container and checks that it starts as a normal user. No scan has run in the
   container yet; step 4 covers that.
4. Tag a release, so that people can pin the Action.

## 2. Supabase: database and sign-in

1. Create a project. Use a region near the website and the worker.
2. Apply the migration: `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
3. `DATABASE_URL`: **Connect > Transaction pooler**. Keep it on the server; it has full access.
4. `DATABASE_CA`: download the certificate under **Database settings > SSL** and use its text.
5. `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`: **Settings > API keys**. No secret or `service_role` key is used.
6. **Authentication > URL configuration**: set the site URL to `SITE_URL`.
7. **Authentication > Email templates**: in both **Magic link** and **Confirm signup**, use this link:

   ```html
   <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Sign in</a>
   ```

8. **Authentication > SMTP settings**: enter Resend's SMTP details. Supabase's own mailer is only for testing.
9. **Authentication > Rate limits**: raise the limits. All sign-ins come from the website's servers, so Supabase sees few
   addresses. The website has its own limits: 10 links per visitor and 5 per email address an hour.

## 3. Resend: email

1. Verify your sending domain, with SPF, DKIM and DMARC.
2. `RESEND_API_KEY`: a key with sending access only. `ALERT_FROM`: a sender on that domain.

## 4. Koyeb: worker

1. Create a service from the repo with `apps/worker/Dockerfile` and the repo root as build context.
2. Set `DATABASE_URL`, `DATABASE_CA`, `SITE_URL`, `RESEND_API_KEY`, `ALERT_FROM`.
3. Health check: HTTP on port 8000, path `/healthz`.
4. Use exactly **one instance** with at least 1 GB of memory, and turn off scaling to zero. A second instance would break the
   limit of one request a second per site.
5. Scan a site that needs JavaScript. If the log shows that Chromium can't start its sandbox, read the trade-off in
   [SECURITY.md](SECURITY.md) before you set `ZLC_CHROMIUM_NO_SANDBOX=1`.

## 5. Vercel: website

1. Import the repo with `apps/web` as root directory, and allow files outside it.
2. Set `DATABASE_URL`, `DATABASE_CA`, `SITE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `IP_HASH_SECRET`
   (`openssl rand -base64 32`).
3. On another host, set `CLIENT_IP_HEADER` to a header that your proxy overwrites. Otherwise all visitors share one limit, or
   can get around it.

## 6. npm (optional)

Run `pnpm build:bundles`, then `pnpm publish` in `packages/cli`.

## Look after it

- **Upgrades:** when an upgrade is announced, scheduled or active, change [rules/upgrades.json](../rules/upgrades.json) and add
  the source. Tests fail for an entry without one. Deploying the worker then checks all watched targets again.
- **Next date:** the vote on pausing the Sapling pool closes on 5 January 2027. The entry stays `proposed` until a block is set.
- **Opt-out requests:** add the host, `github.com/owner` or `github.com/owner/repo`, in lower case. Subdomains are included.

  ```sql
  insert into opt_outs (target) values ('example.com');
  ```

- **Privacy page:** it names Supabase, Resend, Vercel and Koyeb. Change `apps/web/lib/messages.ts` if you use others.
