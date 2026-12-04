-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Actividad step 2 (applied 2026-11-28): one session per app + atomic practice tick.
create table if not exists public.app_sessions (
  student_id uuid not null references public.students(id) on delete cascade,
  tool text not null,
  token text not null,
  updated_at timestamptz not null default now(),
  primary key (student_id, tool)
);
alter table public.app_sessions enable row level security;

create policy app_sessions_propio on public.app_sessions
  for all to authenticated
  using (student_id = auth.uid())
  with check (student_id = auth.uid());

-- Returns false (counts nothing) when p_token is no longer the newest session for this app.
create or replace function public.practice_tick(p_tool text, p_date date, p_secs int, p_token text)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'No autenticado'; end if;
  if p_tool not in ('sight-melody','interview-prep') then raise exception 'Herramienta no valida'; end if;
  if p_secs is null or p_secs < 1 or p_secs > 60 then raise exception 'Segundos fuera de rango'; end if;
  if p_date is null or p_date < current_date - 1 or p_date > current_date + 1 then raise exception 'Fecha fuera de rango'; end if;

  if not exists (select 1 from public.app_sessions where student_id = uid and tool = p_tool and token = p_token) then
    return false;
  end if;

  insert into public.practice_activity (student_id, tool, activity_date, seconds, updated_at)
  values (uid, p_tool, p_date, p_secs, now())
  on conflict (student_id, tool, activity_date)
  do update set seconds = public.practice_activity.seconds + excluded.seconds, updated_at = now();
  return true;
end;
$$;
revoke all on function public.practice_tick(text, date, int, text) from public, anon;
grant execute on function public.practice_tick(text, date, int, text) to authenticated;
