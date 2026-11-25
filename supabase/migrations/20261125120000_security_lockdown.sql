-- ═══════════════════════════════════════════════════════════════════════════
--  Security lockdown (Nov 25 2026 audit). Approved by Eugene and APPLIED Nov 25 2026.
--  Paste into Supabase → SQL Editor and run once. Safe to re-run.
--
--  Fixes:
--   1. app_settings: anyone (even signed out) could rewrite it (paywall, banner).
--      → everyone can read it, only the admin can change it.
--   2. profiles: anyone could read every trader's name and phone.
--      → traders read their own row, the admin reads all. Traders can no longer
--        change their own status (unban themselves) or the admin's private notes.
--   3. invites: anyone could create, edit and list invite codes.
--      → admin only; sign up checks and uses a code through two small functions.
--   4. support_tickets: had no rules at all, so the support form always failed.
--      → traders send and read their own tickets, the admin reads and answers all.
--   5. trade-charts storage: anyone could list, replace or delete every chart.
--      → traders upload, change and delete only their own files; listing is off;
--        public chart links keep working; images only, 10 MB max.
--   6. Hygiene: no TRUNCATE for API roles, has_active_subscription not callable
--      signed out, member_count() for the Network page.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- 1. app_settings ------------------------------------------------------------
drop policy if exists "Allow all access to app_settings" on public.app_settings;
drop policy if exists app_settings_read on public.app_settings;
drop policy if exists app_settings_admin_write on public.app_settings;
create policy app_settings_read on public.app_settings for select using (true);
create policy app_settings_admin_write on public.app_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke insert, update, delete on public.app_settings from anon;

-- 2. profiles ----------------------------------------------------------------
drop policy if exists "Users can view own profile" on public.profiles;
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles for select
  using ((select auth.uid()) = id or public.is_admin());

-- Traders may edit their own profile, but not their status or the admin's notes.
-- The server (service role), the admin and trusted functions (claim_invite) may.
create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'service_role'
     or public.is_admin()
     or current_setting('ltj.trusted', true) = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status is not null and new.status not in ('pending', 'waitlist') then
      new.status := 'pending';
    end if;
    new.notes := null;
    return new;
  end if;
  if new.status is distinct from old.status
     and not (coalesce(old.status, 'pending') = 'pending' and new.status = 'waitlist') then
    new.status := old.status;
  end if;
  new.notes := old.notes;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.profiles_guard();

-- Network page member count without exposing profiles
create or replace function public.member_count()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.profiles where status = 'approved'
$$;
revoke all on function public.member_count() from public, anon;
grant execute on function public.member_count() to authenticated;

-- 3. invites -----------------------------------------------------------------
drop policy if exists "Anyone can view invites" on public.invites;
drop policy if exists "Anyone can insert invites" on public.invites;
drop policy if exists "Anyone can update invites" on public.invites;
drop policy if exists invites_admin on public.invites;
create policy invites_admin on public.invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.invite_valid(p_code text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invites where code = p_code and used_at is null)
$$;
revoke all on function public.invite_valid(text) from public;
grant execute on function public.invite_valid(text) to anon, authenticated;

create or replace function public.claim_invite(p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return false; end if;
  update public.invites set used_at = now(), used_by = uid where code = p_code and used_at is null;
  if not found then return false; end if;
  perform set_config('ltj.trusted', 'on', true);
  update public.profiles set status = 'approved'
    where id = uid and coalesce(status, 'pending') in ('pending', 'waitlist');
  perform set_config('ltj.trusted', 'off', true);
  return true;
end $$;
revoke all on function public.claim_invite(text) from public, anon;
grant execute on function public.claim_invite(text) to authenticated;

-- 4. support_tickets ---------------------------------------------------------
drop policy if exists tickets_insert_own on public.support_tickets;
drop policy if exists tickets_select_own_or_admin on public.support_tickets;
drop policy if exists tickets_admin_update on public.support_tickets;
create policy tickets_insert_own on public.support_tickets for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy tickets_select_own_or_admin on public.support_tickets for select to authenticated
  using ((select auth.uid()) = user_id or public.is_admin());
create policy tickets_admin_update on public.support_tickets for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 5. trade-charts storage ----------------------------------------------------
-- File names start with the owner's id: <user id>_<time>_<n>.<ext>
drop policy if exists "Users can upload their own charts" on storage.objects;
drop policy if exists "Users can view all charts" on storage.objects;
drop policy if exists "Users can update their own charts" on storage.objects;
drop policy if exists "Users can delete their own charts" on storage.objects;
drop policy if exists "Public read trade charts" on storage.objects;
drop policy if exists charts_insert_own on storage.objects;
drop policy if exists charts_select_own on storage.objects;
drop policy if exists charts_update_own on storage.objects;
drop policy if exists charts_delete_own on storage.objects;
create policy charts_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'trade-charts' and split_part(name, '_', 1) = (select auth.uid())::text);
create policy charts_select_own on storage.objects for select to authenticated
  using (bucket_id = 'trade-charts' and (split_part(name, '_', 1) = (select auth.uid())::text or public.is_admin()));
create policy charts_update_own on storage.objects for update to authenticated
  using (bucket_id = 'trade-charts' and split_part(name, '_', 1) = (select auth.uid())::text)
  with check (bucket_id = 'trade-charts' and split_part(name, '_', 1) = (select auth.uid())::text);
create policy charts_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'trade-charts' and (split_part(name, '_', 1) = (select auth.uid())::text or public.is_admin()));
-- the bucket stays public so existing chart links keep working
update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
 where id = 'trade-charts';

-- 6. hygiene -------------------------------------------------------------------
revoke truncate on all tables in schema public from anon, authenticated;
revoke execute on function public.has_active_subscription(uuid) from public, anon;
grant execute on function public.has_active_subscription(uuid) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Check after running (should list the new policies only):
-- select tablename, policyname, cmd from pg_policies
--  where tablename in ('app_settings','profiles','invites','support_tickets','objects') order by 1, 2;
