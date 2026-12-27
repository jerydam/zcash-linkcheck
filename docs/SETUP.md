# Setup

`pnpm dev` needs none of this. These steps put the service online. Only the first three points of step 1 are done. The steps
for Supabase, Resend, Vercel and Render have only been tested against local stand-ins, so test each part as you go.

## 1. GitHub

1. Done: the public repo `jerydam/zcash-linkcheck`. If the name or owner changes, change `homepage` in
   [packages/core/src/config.ts](../packages/core/src/config.ts), the address in `README.md` and the `uses:` line in
   `docs/examples/zcash-linkcheck.yml`, then run `pnpm build:bundles`.
2. Done: **Settings > Code security > Private vulnerability reporting** is on.
3. Done: CI passes. It also builds the worker's container and checks that it starts as a normal user. No scan has run in the
   container yet; step 4 covers that.
4. Tag a release, so that people can pin the Action.

## 2. Supabase: database and sign-in

1. Create a project. Use West EU (Ireland), `eu-west-1`. The website runs in Dublin
   ([vercel.json](../apps/web/vercel.json)) and the worker in Frankfurt.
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

### Or share a database with another app

A free Supabase account has room for two projects. To use a project that another app already has, don't run the migration. It would
change the other app's tables. Instead:

1. Run the output of `node scripts/shared-schema.ts` in the **SQL editor**. It creates the schema `linkcheck` and a role that can
   use nothing else.
2. Give the role a password there: `alter role linkcheck_app login password '...'`.
3. `DATABASE_URL`: the transaction pooler address, with `linkcheck_app.<project-ref>` as user name and that password.
4. Leave `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` empty. Accounts stay off, because both apps would share their users, and
   deleting an account here would also delete it there. Scans, reports and the API work.

## 3. Resend: email

1. Verify your sending domain, with SPF, DKIM and DMARC.
2. `RESEND_API_KEY`: a key with sending access only. `ALERT_FROM`: a sender on that domain.

## 4. Render: worker

[render.yaml](../render.yaml) describes the service: Frankfurt, the free plan, health check on `/healthz`, and a new deploy only
after CI passes.

1. In Render, choose **New > Blueprint** and pick this repo.
2. Fill in `DATABASE_URL`, `DATABASE_CA` and `SITE_URL`. Leave `RESEND_API_KEY` and `ALERT_FROM` empty until step 3 is done; scans
   and webhooks work without them.
3. Use the service's address as `WORKER_URL` on the website.

What the free plan means:

- The worker sleeps after 15 minutes without visitors. The website wakes it for every new scan and once a day, so a scan can take
  a minute or two longer to start, and alerts can be up to a day late.
- It has 512 MB of memory. One scan with Chromium used about 430 MB on simple pages, so Chromium is off. Pages that need
  JavaScript are listed as not checked.

For always-on scans with Chromium, use plan `1c-2g` (25 dollars a month in December 2026) and delete the `ZLC_CHROMIUM` lines. If the log
then shows that Chromium can't start its sandbox, read the trade-off in [SECURITY.md](SECURITY.md) before you set
`ZLC_CHROMIUM_NO_SANDBOX=1`. Keep one instance on any plan: a second one would break the limit of one request a second per site.

## 5. Vercel: website

1. Import the repo with `apps/web` as root directory, and allow files outside it.
2. Set `DATABASE_URL`, `DATABASE_CA`, `SITE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `WORKER_URL`.
   Create `IP_HASH_SECRET` and `CRON_SECRET` with `openssl rand -base64 32`, a different value for each.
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

- **Privacy page:** it names Supabase, Resend, Vercel and Render. Change `apps/web/lib/messages.ts` if you use others.
