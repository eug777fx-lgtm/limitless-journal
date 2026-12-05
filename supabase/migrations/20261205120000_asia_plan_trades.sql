-- Asia Plan v1 trade log (owner only).
-- New table, nothing existing is changed. Rows are visible and writable only by their
-- owner, and only while that owner is the admin account (public.is_admin()).
-- Verdicts, sizing and stats are computed in the app from these inputs (src/v3/asiaPlan.js).

create table if not exists public.asia_plan_trades (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  plan_version    text not null default 'asia-plan-v1',
  kind            text not null default 'trade' check (kind in ('trade', 'skipped')),

  night           date not null,          -- New York date of the 6:00 PM reopen
  entry_time      text,                   -- HH:MM New York
  exit_time       text,                   -- HH:MM New York
  direction       text check (direction in ('long', 'short')),

  leg_high        numeric,
  leg_low         numeric,
  atr             numeric,                -- 5 minute ATR noted at prep
  pullback        numeric,                -- extreme since price touched 0.705
  leg_after_open  boolean,
  entry_type      text check (entry_type in ('ifvg5', 'ifvg1', 'limit', 'other')),
  ifvg_closed     boolean,
  room_ok         boolean,
  opposing_level  numeric,
  sweep           text check (sweep in ('pre_asia', 'ny', 'none')),
  news_night      boolean,
  stop_moved      boolean,
  breakeven       boolean,

  entry           numeric,
  stop            numeric,
  target          numeric,
  contracts       integer,
  outcome         text check (outcome in ('win', 'loss', 'manual', 'open')),
  exit_price      numeric,

  narrative       text,
  reason          text,
  skip_reason     text,
  notes           text,
  shots           text[] not null default '{}'
);

create index if not exists asia_plan_trades_user_night on public.asia_plan_trades (user_id, night desc);

alter table public.asia_plan_trades enable row level security;

drop policy if exists asia_plan_trades_owner on public.asia_plan_trades;
create policy asia_plan_trades_owner on public.asia_plan_trades
  for all to authenticated
  using (user_id = auth.uid() and public.is_admin())
  with check (user_id = auth.uid() and public.is_admin());

revoke all on public.asia_plan_trades from anon;

create or replace function public.asia_plan_trades_touch() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists asia_plan_trades_touch on public.asia_plan_trades;
create trigger asia_plan_trades_touch before update on public.asia_plan_trades
  for each row execute function public.asia_plan_trades_touch();
