-- LIMITLESS OS, Phase 1: prop firm accounts, account history, evaluation spending, payouts,
-- money (income, expenses, expected payments), balances, settings and an audit log.
-- New tables only, nothing existing is changed. Every row is readable and writable only by its
-- owner, and only while that owner is the admin account (public.is_admin()). Signed out visitors
-- get nothing. Every insert, update and delete on these tables is copied into os_audit, which
-- cannot be edited or deleted through the API.

-- ── Settings (one row per owner) ─────────────────────────────────────────
create table if not exists public.os_settings (
  user_id            uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  base_currency      text not null default 'AWG' check (base_currency in ('AWG', 'USD')),
  usd_to_awg         numeric not null default 1.79 check (usd_to_awg > 0),
  allocations        jsonb not null default '{}'::jsonb,   -- percent per bucket: savings, trading, business, personal, emergency
  payout_goal_gross  numeric default 2000,
  payout_share       numeric default 1570,
  reinvest_plan      numeric default 500,
  updated_at         timestamptz not null default now()
);

-- ── Prop firm accounts ───────────────────────────────────────────────────
create table if not exists public.os_prop_accounts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  firm               text not null,
  label              text,                    -- internal name; keep full account numbers out
  size               numeric,
  phases             integer not null default 1 check (phases in (1, 2)),
  status             text not null default 'purchased' check (status in ('purchased','evaluation','phase1_passed','phase2_passed','funded','payout_eligible','payout_requested','payout_received','failed','breached','inactive')),
  purchased_on       date,
  activated_on       date,
  start_balance      numeric,
  profit_target      numeric,
  daily_dd           numeric,
  max_dd             numeric,
  dd_type            text check (dd_type in ('static', 'trailing', 'eod_trailing')),
  dd_floor           numeric,                 -- the firm's current floor when it trails
  balance            numeric,
  equity             numeric,
  consistency_rule   text,
  min_days           integer,
  days_traded        integer,
  payout_rules       text,
  payout_eligible_on date,
  failure_category   text check (failure_category in ('rule_break','over_risk','revenge','overtrading','conditions','drawdown','losing_streak','other')),
  failure_cause      text check (failure_cause in ('execution', 'strategy', 'unclear')),
  failure_note       text,
  closed_on          date,
  notes              text
);
create index if not exists os_prop_accounts_user on public.os_prop_accounts (user_id, purchased_on desc);

-- History: every status and balance change is kept, so a failed account never loses its past
create table if not exists public.os_account_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id  uuid not null references public.os_prop_accounts (id) on delete cascade,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('status', 'balance', 'note')),
  from_status text,
  to_status   text,
  balance     numeric,
  equity      numeric,
  note        text
);
create index if not exists os_account_events_account on public.os_account_events (account_id, at);

-- ── Evaluation spending (every purchase, reset and fee) ──────────────────
create table if not exists public.os_prop_costs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  account_id     uuid references public.os_prop_accounts (id) on delete set null,
  firm           text not null,
  account_size   numeric,
  kind           text not null check (kind in ('evaluation', 'reset', 'activation', 'data', 'platform', 'other')),
  amount         numeric not null check (amount >= 0),   -- what was actually paid
  currency       text not null default 'USD' check (currency in ('USD', 'AWG')),
  list_price     numeric,
  discount_code  text,
  paid_on        date not null,
  payment_method text,                                   -- e.g. "Visa", never a card number
  note           text
);
create index if not exists os_prop_costs_user on public.os_prop_costs (user_id, paid_on desc);

-- ── Payouts (requested is not received) ──────────────────────────────────
create table if not exists public.os_payouts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  account_id      uuid references public.os_prop_accounts (id) on delete set null,
  firm            text not null,
  status          text not null default 'requested' check (status in ('requested', 'approved', 'received', 'denied', 'cancelled')),
  requested_on    date,
  gross           numeric,
  split_pct       numeric,
  fees            numeric,
  received_on     date,
  received_amount numeric,                               -- what actually arrived in the bank
  currency        text not null default 'USD' check (currency in ('USD', 'AWG')),
  note            text
);

-- ── Money: income, expenses, expected and planned payments ───────────────
create table if not exists public.os_money (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  flow         text not null check (flow in ('in', 'out')),
  category     text not null,
  amount       numeric check (amount is null or amount >= 0),   -- empty until the amount is known
  currency     text not null default 'AWG' check (currency in ('AWG', 'USD')),
  status       text not null default 'expected' check (status in ('expected', 'invoiced', 'partial', 'received', 'overdue', 'cancelled')),
  worth        text check (worth in ('essential', 'useful', 'waste')),   -- for money out: was it worth it
  recurring    text check (recurring in ('monthly', 'yearly')),          -- subscriptions and other repeating costs
  paid_amount  numeric,
  counterparty text,
  project      text,
  due_on       date,
  settled_on   date,
  note         text
);
create index if not exists os_money_user on public.os_money (user_id, (coalesce(settled_on, due_on)) desc);

-- ── Balances: dated snapshots of cash, savings and other accounts ────────
create table if not exists public.os_balances (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  account    text not null check (account in ('cash', 'savings', 'emergency', 'business')),
  amount     numeric not null,
  currency   text not null default 'AWG' check (currency in ('AWG', 'USD')),
  as_of      date not null default current_date,
  note       text
);

-- ── Audit log ────────────────────────────────────────────────────────────
create table if not exists public.os_audit (
  id         bigserial primary key,
  user_id    uuid not null,
  at         timestamptz not null default now(),
  table_name text not null,
  row_id     text,
  action     text not null,
  before     jsonb,
  after      jsonb
);
create index if not exists os_audit_user_at on public.os_audit (user_id, at desc);

-- ── Row level security: owner only, admin only ───────────────────────────
do $$
declare t text;
begin
  foreach t in array array['os_settings','os_prop_accounts','os_account_events','os_prop_costs','os_payouts','os_money','os_balances'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = auth.uid() and public.is_admin()) with check (user_id = auth.uid() and public.is_admin())', t || '_owner', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

alter table public.os_audit enable row level security;
drop policy if exists os_audit_read on public.os_audit;
create policy os_audit_read on public.os_audit for select to authenticated using (user_id = auth.uid() and public.is_admin());
revoke all on public.os_audit from anon;
revoke insert, update, delete, truncate on public.os_audit from authenticated;
revoke truncate on public.os_settings, public.os_prop_accounts, public.os_account_events, public.os_prop_costs, public.os_payouts, public.os_money, public.os_balances from authenticated;

-- ── Triggers: updated_at, audit copy, account history ────────────────────
create or replace function public.os_touch() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); return new; end $$;

create or replace function public.os_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare src jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.os_audit (user_id, table_name, row_id, action, before, after)
  values ((src ->> 'user_id')::uuid, tg_table_name, coalesce(src ->> 'id', src ->> 'user_id'), tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

create or replace function public.os_account_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.os_account_events (user_id, account_id, kind, to_status, balance, equity, note)
    values (new.user_id, new.id, 'status', new.status, new.balance, new.equity, 'Account added');
  else
    if new.status is distinct from old.status then
      insert into public.os_account_events (user_id, account_id, kind, from_status, to_status, balance, equity)
      values (new.user_id, new.id, 'status', old.status, new.status, new.balance, new.equity);
    elsif new.balance is distinct from old.balance or new.equity is distinct from old.equity then
      insert into public.os_account_events (user_id, account_id, kind, balance, equity)
      values (new.user_id, new.id, 'balance', new.balance, new.equity);
    end if;
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['os_settings','os_prop_accounts','os_prop_costs','os_payouts','os_money'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.os_touch()', t || '_touch', t);
  end loop;
  foreach t in array array['os_settings','os_prop_accounts','os_account_events','os_prop_costs','os_payouts','os_money','os_balances'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.os_audit_row()', t || '_audit', t);
  end loop;
end $$;

drop trigger if exists os_prop_accounts_history on public.os_prop_accounts;
create trigger os_prop_accounts_history after insert or update on public.os_prop_accounts
  for each row execute function public.os_account_history();

revoke execute on function public.os_audit_row() from public, anon, authenticated;
revoke execute on function public.os_account_history() from public, anon, authenticated;
