-- 인트윈(@intw.co.kr) Google 계정은 가입 즉시 '사용자'로 자동 승인한다.
-- 예전 규칙은 가입 순간 email_confirmed_at을 봤는데, Google 로그인은 그 값이 가입 직후에야 채워져서 늘 '승인 대기'가 됐다.
-- Google이 확인한 이메일인지는 가입 순간에도 있는 raw_user_meta_data.email_verified 로 본다.
create or replace function private.bootstrap_profile() returns trigger
language plpgsql security definer set search_path to 'public', 'auth'
as $function$
declare v_internal_google boolean;
begin
  v_internal_google := lower(split_part(coalesce(new.email,''),'@',2)) = 'intw.co.kr'
    and (new.email_confirmed_at is not null or lower(coalesce(new.raw_user_meta_data->>'email_verified','')) = 'true')
    and (coalesce(new.raw_app_meta_data->>'provider','') = 'google' or coalesce(new.raw_app_meta_data->'providers','[]'::jsonb) ? 'google');
  insert into public.profiles(id, email, display_name, role, user_kind, approved, active)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', split_part(coalesce(new.email,''),'@',1)),
    case when lower(coalesce(new.email,'')) = 'khkim.intw@gmail.com' then 'host'::public.app_role else 'user'::public.app_role end,
    'client', lower(coalesce(new.email,'')) = 'khkim.intw@gmail.com' or v_internal_google, true)
  on conflict (id) do nothing;
  return new;
end;
$function$;

-- 이미 가입해서 승인 대기에 걸린 인트윈 Google 계정을 사용자로 승인.
update public.profiles p set approved = true
  from auth.users u
 where u.id = p.id and not p.approved and p.active and p.role = 'user'
   and lower(split_part(coalesce(u.email,''),'@',2)) = 'intw.co.kr'
   and lower(coalesce(u.raw_user_meta_data->>'email_verified','')) = 'true'
   and (coalesce(u.raw_app_meta_data->>'provider','') = 'google' or coalesce(u.raw_app_meta_data->'providers','[]'::jsonb) ? 'google');
