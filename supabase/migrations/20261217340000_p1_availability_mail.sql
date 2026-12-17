-- 월요일 09:00 '가능 날짜 갱신' 메일(관리자가 켠 경우에만, 기본 꺼짐). 1분마다 도는 예약 작업이 월요일 09~12시에 아직 안 보낸 사람에게만 보낸다.
create table if not exists public.availability_mail_log (
  consultant_id uuid not null references public.consultants(id) on delete cascade,
  week date not null,
  sent_at timestamptz not null default now(),
  primary key (consultant_id, week)
);
alter table public.availability_mail_log enable row level security;
revoke all on public.availability_mail_log from anon, authenticated;

create or replace function public.availability_mail_targets(p_secret text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private as $$
declare v_now timestamp := now() at time zone 'Asia/Seoul'; v_week date := date_trunc('week', now() at time zone 'Asia/Seoul')::date;
begin
  perform private.check_cron(p_secret);
  if coalesce((select value from public.app_settings where key = 'availability_mail'), 'off') <> 'on' then return '[]'::jsonb; end if;
  if extract(isodow from v_now) <> 1 or v_now::time < time '09:00' or v_now::time >= time '12:00' then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'week', v_week))
    from public.consultants c
    where coalesce(c.active, true) and coalesce(c.source, 'team') <> 'company' and c.profile_id is not null
      and c.email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
      and not exists (select 1 from public.availability_mail_log l where l.consultant_id = c.id and l.week = v_week)), '[]'::jsonb);
end $$;

create or replace function public.availability_mail_mark(p_secret text, p_ids uuid[]) returns integer
language plpgsql security definer set search_path = pg_catalog, public, private as $$
declare v_count integer;
begin
  perform private.check_cron(p_secret);
  insert into public.availability_mail_log(consultant_id, week)
  select unnest(p_ids), date_trunc('week', now() at time zone 'Asia/Seoul')::date
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.availability_mail_targets(text) from public;
revoke all on function public.availability_mail_mark(text, uuid[]) from public;
grant execute on function public.availability_mail_targets(text) to anon;
grant execute on function public.availability_mail_mark(text, uuid[]) to anon;
