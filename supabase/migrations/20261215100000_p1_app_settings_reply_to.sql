-- 사이트 공통 설정(관리자가 화면에서 바꿈). 첫 항목: 모든 안내 메일의 회신 받을 주소(mail_reply_to).
create table if not exists public.app_settings (
  key text primary key check (key ~ '^[a-z_]{2,60}$'),
  value text check (value is null or char_length(value) <= 500),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon;
grant select, insert, update on public.app_settings to authenticated;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.approved));
drop policy if exists app_settings_admin_write on public.app_settings;
create policy app_settings_admin_write on public.app_settings for insert to authenticated
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists app_settings_admin_update on public.app_settings;
create policy app_settings_admin_update on public.app_settings for update to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
insert into public.app_settings(key, value, updated_by) values ('mail_reply_to', 'sasurae@intw.co.kr', null) on conflict (key) do nothing;
