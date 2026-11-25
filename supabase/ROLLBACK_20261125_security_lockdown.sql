-- Undo 20261125120000_security_lockdown.sql (restores the old, open rules).
-- Only use if something breaks after the lockdown. Run in Supabase SQL Editor.
begin;
drop policy if exists app_settings_read on public.app_settings;
drop policy if exists app_settings_admin_write on public.app_settings;
create policy "Allow all access to app_settings" on public.app_settings for all using (true) with check (true);
grant insert, update, delete on public.app_settings to anon;
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy "Users can view own profile" on public.profiles for select using (true);
drop trigger if exists profiles_guard on public.profiles;
drop policy if exists invites_admin on public.invites;
create policy "Anyone can view invites" on public.invites for select using (true);
create policy "Anyone can insert invites" on public.invites for insert with check (true);
create policy "Anyone can update invites" on public.invites for update using (true);
drop policy if exists tickets_insert_own on public.support_tickets;
drop policy if exists tickets_select_own_or_admin on public.support_tickets;
drop policy if exists tickets_admin_update on public.support_tickets;
drop policy if exists charts_insert_own on storage.objects;
drop policy if exists charts_select_own on storage.objects;
drop policy if exists charts_update_own on storage.objects;
drop policy if exists charts_delete_own on storage.objects;
create policy "Users can upload their own charts" on storage.objects for insert with check (bucket_id = 'trade-charts');
create policy "Users can view all charts" on storage.objects for select using (bucket_id = 'trade-charts');
create policy "Users can update their own charts" on storage.objects for update using (bucket_id = 'trade-charts');
create policy "Users can delete their own charts" on storage.objects for delete using (bucket_id = 'trade-charts');
update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'trade-charts';
commit;
notify pgrst, 'reload schema';
