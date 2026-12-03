-- 각 계정이 자기 표시 이름만 바꿀 수 있게 한다. 역할·승인·소속은 관리자만 바꾼다(RLS 정책 그대로).
create or replace function public.update_own_profile(p_display_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := btrim(coalesce(p_display_name, ''));
begin
  if auth.uid() is null then raise exception 'login required' using errcode = '42501'; end if;
  if length(v) < 1 or length(v) > 100 then raise exception 'invalid display name' using errcode = '23514'; end if;
  update public.profiles set display_name = v where id = auth.uid();
  if not found then raise exception 'profile not found' using errcode = '42501'; end if;
end $$;
revoke all on function public.update_own_profile(text) from public, anon;
grant execute on function public.update_own_profile(text) to authenticated;
