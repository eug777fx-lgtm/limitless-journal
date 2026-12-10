-- Rollback for 20261210120000_limitless_os_phase1.sql. Removes the LIMITLESS OS Phase 1 tables
-- and everything in them. Export your data from the OS page first: this cannot be undone.
drop table if exists public.os_account_events;
drop table if exists public.os_prop_costs;
drop table if exists public.os_payouts;
drop table if exists public.os_prop_accounts;
drop table if exists public.os_money;
drop table if exists public.os_balances;
drop table if exists public.os_settings;
drop table if exists public.os_audit;
drop function if exists public.os_touch();
drop function if exists public.os_audit_row();
drop function if exists public.os_account_history();
