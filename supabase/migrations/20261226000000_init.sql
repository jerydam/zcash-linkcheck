-- zcash-linkcheck schema.
-- Signed-in people can also reach these tables through Supabase's REST API, so grants are as narrow as the policies:
-- they may read their own rows, and write only the few columns named here. Everything else is done by the server.

create table public.scans (
  id uuid primary key default gen_random_uuid(),
  -- Unguessable: 24 random bytes. Whoever has it can read the report.
  public_id text not null unique check (length(public_id) >= 32),
  target text not null check (length(target) <= 2000),
  target_key text not null check (length(target_key) <= 2000),
  target_type text not null check (target_type in ('url', 'github')),
  status text not null default 'queued' check (status in ('queued', 'running', 'complete', 'partial', 'blocked', 'timed_out', 'failed')),
  report jsonb,
  user_id uuid references auth.users (id) on delete cascade,
  monitor_id uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index scans_recent on public.scans (target_key, created_at desc) where user_id is null;
create index scans_monitor on public.scans (monitor_id, created_at desc);
create index scans_user on public.scans (user_id);
create index scans_expiry on public.scans (expires_at);

create table public.saved_reports (
  user_id uuid not null references auth.users (id) on delete cascade,
  scan_id uuid not null references public.scans (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, scan_id)
);
create index saved_reports_scan on public.saved_reports (scan_id);

create table public.monitors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  target text not null check (length(target) <= 2000),
  target_key text not null check (length(target_key) <= 2000),
  target_type text not null check (target_type in ('url', 'github')),
  created_at timestamptz not null default now(),
  next_scan_at timestamptz not null default now(),
  last_scan_id uuid references public.scans (id) on delete set null,
  last_status text,
  -- The last scan that could read the target, and what it found. Failed scans never change these.
  last_success_at timestamptz,
  baseline jsonb,
  alerted_upgrades text[] not null default '{}',
  badge_enabled boolean not null default false,
  badge_id text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  unique (user_id, target_key)
);
create index monitors_due on public.monitors (next_scan_at);
alter table public.scans add constraint scans_monitor_fk foreign key (monitor_id) references public.monitors (id) on delete cascade;
create index monitors_last_scan on public.monitors (last_scan_id);

create table public.alert_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email_enabled boolean not null default true,
  webhook_url text check (length(webhook_url) <= 2000),
  webhook_secret text,
  unsubscribe_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  monitor_id uuid not null references public.monitors (id) on delete cascade,
  -- One alert per scan, so a repeated job can't send it twice.
  dedupe_key text not null unique,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index alerts_user on public.alerts (user_id, created_at desc);
create index alerts_monitor on public.alerts (monitor_id);

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('email', 'webhook')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (alert_id, channel)
);
create index deliveries_user on public.deliveries (user_id, created_at desc);

-- Server-only tables ---------------------------------------------------------------------------------------------------

create table public.jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('scan', 'deliver')),
  ref uuid not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  max_attempts int not null default 3,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  -- Creating the same job twice is a no-op.
  unique (kind, ref)
);
create index jobs_ready on public.jobs (run_at) where status in ('queued', 'running');

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 1,
  primary key (key, window_start)
);

-- Sites whose owners asked not to be scanned. A row covers the host and its subdomains, or "github.com/owner" or "github.com/owner/repo".
create table public.opt_outs (
  target text primary key check (target = lower(target)),
  created_at timestamptz not null default now()
);

create table public.app_state (
  key text primary key,
  value text not null
);

-- Limits that hold however a row is written ----------------------------------------------------------------------------

create function public.check_monitor_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare made int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 7));
  if (select count(*) from public.monitors where user_id = new.user_id) >= 10 then
    raise exception 'monitor_limit' using errcode = 'P0001';
  end if;
  insert into public.rate_limits (key, window_start) values ('monitor:' || new.user_id, date_trunc('day', now()))
    on conflict (key, window_start) do update set count = public.rate_limits.count + 1
    returning count into made;
  if made > 30 then
    raise exception 'monitor_rate' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.check_monitor_limits() from public, anon, authenticated;
create trigger monitor_limits before insert on public.monitors for each row execute function public.check_monitor_limits();

-- Access ---------------------------------------------------------------------------------------------------------------

alter table public.scans enable row level security;
alter table public.saved_reports enable row level security;
alter table public.monitors enable row level security;
alter table public.alert_settings enable row level security;
alter table public.alerts enable row level security;
alter table public.deliveries enable row level security;
alter table public.jobs enable row level security;
alter table public.rate_limits enable row level security;
alter table public.opt_outs enable row level security;
alter table public.app_state enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.scans, public.saved_reports, public.monitors, public.alerts, public.deliveries to authenticated;
grant delete on public.saved_reports, public.monitors to authenticated;
grant insert (user_id, scan_id) on public.saved_reports to authenticated;
grant insert (user_id, target, target_key, target_type) on public.monitors to authenticated;
grant update (badge_enabled) on public.monitors to authenticated;
-- The webhook secret and unsubscribe token are left out on purpose.
grant select (user_id, email_enabled, webhook_url) on public.alert_settings to authenticated;
grant insert (user_id, email_enabled) on public.alert_settings to authenticated;
grant update (email_enabled) on public.alert_settings to authenticated;

create policy own_scans on public.scans for select to authenticated using (user_id = (select auth.uid()));
create policy own_saved on public.saved_reports for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_monitors on public.monitors for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_settings on public.alert_settings for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_alerts on public.alerts for select to authenticated using (user_id = (select auth.uid()));
create policy own_deliveries on public.deliveries for select to authenticated using (user_id = (select auth.uid()));
