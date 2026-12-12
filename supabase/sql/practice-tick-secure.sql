-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- El tiempo de práctica solo se guarda con practice_tick y nunca más rápido que el reloj real.

-- Hasta dónde está "pagado" el reloj de cada alumno (una fila para las dos apps).
-- Sin políticas: nadie la lee ni la escribe desde la web; solo practice_tick.
create table if not exists public.practice_clock (
  student_id uuid primary key references public.students(id) on delete cascade,
  paid_until timestamptz not null
);
alter table public.practice_clock enable row level security;
revoke all on public.practice_clock from anon, authenticated;

create or replace function public.practice_tick(p_tool text, p_date date, p_secs int, p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_from timestamptz;
  v_secs int;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  if p_tool not in ('sight-melody','interview-prep') then raise exception 'Herramienta no valida'; end if;
  if p_secs is null or p_secs < 1 or p_secs > 60 then raise exception 'Segundos fuera de rango'; end if;
  if p_date is null or p_date < current_date - 1 or p_date > current_date + 1 then raise exception 'Fecha fuera de rango'; end if;

  if not exists (select 1 from public.app_sessions where student_id = uid and tool = p_tool and token = p_token) then
    return false;
  end if;

  -- Margen de 5 min hacia atrás para envíos atrasados (internet caído) y 15 s hacia adelante por desfases.
  insert into public.practice_clock (student_id, paid_until) values (uid, now() - interval '5 minutes')
  on conflict (student_id) do nothing;
  select greatest(paid_until, now() - interval '5 minutes') into v_from
  from public.practice_clock where student_id = uid for update;
  v_secs := least(p_secs, floor(extract(epoch from now() + interval '15 seconds' - v_from))::int);
  if v_secs < 1 then return true; end if;   -- más rápido que el reloj: no se suma

  insert into public.practice_activity (student_id, tool, activity_date, seconds, updated_at)
  values (uid, p_tool, p_date, v_secs, now())
  on conflict (student_id, tool, activity_date)
  do update set seconds = public.practice_activity.seconds + excluded.seconds, updated_at = now();
  update public.practice_clock set paid_until = v_from + make_interval(secs => v_secs) where student_id = uid;
  return true;
end;
$$;
revoke all on function public.practice_tick(text, date, int, text) from public, anon;
grant execute on function public.practice_tick(text, date, int, text) to authenticated;

-- Escritura directa en practice_activity: solo admin (antes el alumno podía editar sus propias filas).
drop policy if exists practice_activity_insert on public.practice_activity;
create policy practice_activity_insert on public.practice_activity for insert to authenticated
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'));
drop policy if exists practice_activity_update on public.practice_activity;
create policy practice_activity_update on public.practice_activity for update to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'))
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'));
drop policy if exists practice_activity_delete on public.practice_activity;
create policy practice_activity_delete on public.practice_activity for delete to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'));
