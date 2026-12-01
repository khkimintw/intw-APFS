alter table public.companies
  add column ir_material_due_at timestamptz,
  add column ir_rehearsal_at timestamptz;

grant select (ir_material_due_at, ir_rehearsal_at), update (ir_material_due_at, ir_rehearsal_at)
on public.companies to authenticated;

create function public.ir_material_company_ids()
returns table (company_id uuid)
language sql
security invoker
stable
set search_path = ''
as $$
  select distinct c.id
  from storage.objects o
  join public.companies c on c.id::text = split_part(o.name, '/', 1)
  where (select private.current_app_role()) in ('host'::public.app_role,'admin'::public.app_role)
    and o.bucket_id = 'company-documents'
    and split_part(o.name, '/', 2) = 'ir_materials'
    and split_part(o.name, '/', 3) <> '';
$$;
revoke all on function public.ir_material_company_ids() from public, anon;
grant execute on function public.ir_material_company_ids() to authenticated;
