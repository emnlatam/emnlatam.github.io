-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Sala SingSync de un turno de Mock Audition. Requiere singsync-instantaneo.sql y mock-audition.sql.
-- "creado" = hora de inicio del turno, así la sala se puede abrir desde ya y se cierra 12 h después de la audición.
-- El id de la sala vive aquí (tabla sin políticas) y no en mock_slots, que es de lectura pública.

alter table public.singsync_instantaneas
  add column if not exists slot_id uuid unique references public.mock_slots(id) on delete cascade;

create or replace function public.singsync_sala_mock(p_slot uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_ini timestamptz; v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.students where id = auth.uid() and role = 'admin') then
    raise exception 'solo el admin puede crear la sala';
  end if;
  select (fecha + make_time(hora, minuto, 0)) at time zone 'America/Lima' into v_ini from public.mock_slots where id = p_slot;
  if v_ini is null then raise exception 'ese turno ya no existe'; end if;
  insert into public.singsync_instantaneas (creador, creado, slot_id) values (auth.uid(), v_ini, p_slot)
  on conflict (slot_id) do update set creado = excluded.creado
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.singsync_sala_mock(uuid) from public, anon;
grant execute on function public.singsync_sala_mock(uuid) to authenticated;
