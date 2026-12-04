-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Actividad step 1 (applied 2026-11-28): each professor sees only their own students' practice_activity.
-- Requires public.mi_aula_mis_alumnos() (jsonb of {id, nombre}).

create or replace function public.emn_mis_alumnos_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg((e->>'id')::uuid), '{}'::uuid[])
  from jsonb_array_elements(public.mi_aula_mis_alumnos()) e;
$$;
revoke all on function public.emn_mis_alumnos_ids() from public, anon;
grant execute on function public.emn_mis_alumnos_ids() to authenticated;

drop policy if exists practice_activity_propio on public.practice_activity;

create policy practice_activity_select on public.practice_activity
  for select to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids()))
  );

create policy practice_activity_insert on public.practice_activity
  for insert to authenticated
  with check (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
  );

create policy practice_activity_update on public.practice_activity
  for update to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
  )
  with check (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
  );

create policy practice_activity_delete on public.practice_activity
  for delete to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
  );
