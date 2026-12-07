-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- SingSync · Link instantáneo (misma idea que "crear una reunión ahora" de Google Meet).
-- Solo el admin crea la sala (desde Mi Aula, flechita junto a SingSync). Quien la crea entra solo, con rol 'profesor';
-- quien abra el link (con cuenta EMN iniciada) entra como 'alumno'. La sala dura 12 h y luego se cierra y sus archivos se borran.
-- Reutiliza todo lo de collaba.sql / collaba-pistas.sql: el id de la sala instantánea viaja como ?clase=<id>, así que
-- collaba_acceso (y con él el bucket y el canal en tiempo real) la reconoce sin tocar nada más.
-- Requiere collaba.sql.

create table if not exists public.singsync_instantaneas (
  id uuid primary key default gen_random_uuid(),
  creador uuid not null references auth.users(id) on delete cascade,
  creado timestamptz not null default now()
);
alter table public.singsync_instantaneas enable row level security;   -- sin políticas: solo se toca por las funciones de abajo

create or replace function public.singsync_crear_instantanea()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.students where id = auth.uid() and role = 'admin') then
    raise exception 'solo el admin puede crear un link instantáneo';
  end if;
  insert into public.singsync_instantaneas (creador) values (auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.singsync_crear_instantanea() from public, anon;
grant execute on function public.singsync_crear_instantanea() to authenticated;

-- collaba_acceso: igual que antes, con una rama nueva al principio para las salas instantáneas.
create or replace function public.collaba_acceso(p_clase uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  em text;
  v_cl public.clases;
  v_al public.alumnos;
  v_in public.singsync_instantaneas;
  v_prof text;
  v_rol text;
  v_ini timestamptz;
begin
  if uid is null then return jsonb_build_object('ok', false, 'motivo', 'sin_sesion'); end if;

  select * into v_in from public.singsync_instantaneas where id = p_clase;
  if found then
    if now() > v_in.creado + interval '12 hours' then
      return jsonb_build_object('ok', false, 'motivo', 'cerrada', 'hasta', v_in.creado + interval '12 hours', 'curso', 'Link instantáneo');
    end if;
    return jsonb_build_object(
      'ok', true, 'rol', case when v_in.creador = uid then 'profesor' else 'alumno' end, 'curso', 'Link instantáneo',
      'alumno', 'Invitado', 'profesor', coalesce((select full_name from public.students where id = v_in.creador), 'Admin'),
      'inicio', v_in.creado, 'desde', v_in.creado, 'hasta', v_in.creado + interval '12 hours', 'instantanea', true);
  end if;

  select * into v_cl from public.clases where id = p_clase;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'no_autorizado'); end if;
  select * into v_al from public.alumnos where id = v_cl.alumno_id;
  select email into em from public.students where id = uid;

  -- Los nombres de Airtable traen ":" al final.
  v_prof := nullif(btrim(rtrim(btrim(coalesce(v_al.profes_curso ->> v_cl.curso, '')), ':')), '');

  if v_al.student_id = uid
     or (em is not null and nullif(btrim(v_al.correo), '') is not null
         and lower(btrim(v_al.correo)) = lower(btrim(em))) then
    v_rol := 'alumno';
  elsif v_prof is not null and em is not null and exists (
      select 1 from public.profesores p
       where lower(btrim(p.correo)) = lower(btrim(em))
         and lower(btrim(rtrim(btrim(p.nombre), ':'))) = lower(v_prof)) then
    v_rol := 'profesor';
  end if;

  if v_rol is null then return jsonb_build_object('ok', false, 'motivo', 'no_autorizado'); end if;

  v_ini := (v_cl.fecha + v_cl.hora) at time zone 'America/Lima';

  if now() < v_ini - interval '12 hours' then
    return jsonb_build_object('ok', false, 'motivo', 'aun_no', 'desde', v_ini - interval '12 hours', 'curso', v_cl.curso);
  end if;
  if now() > v_ini + interval '12 hours' then
    return jsonb_build_object('ok', false, 'motivo', 'cerrada', 'hasta', v_ini + interval '12 hours', 'curso', v_cl.curso);
  end if;

  return jsonb_build_object(
    'ok', true, 'rol', v_rol, 'curso', v_cl.curso,
    'alumno', v_al.nombre, 'profesor', coalesce(v_prof, ''),
    'inicio', v_ini, 'desde', v_ini - interval '12 hours', 'hasta', v_ini + interval '12 hours');
end;
$$;
revoke all on function public.collaba_acceso(uuid) from public, anon;
grant execute on function public.collaba_acceso(uuid) to authenticated;

-- Botón "Cerrar sala" (solo quien la creó): atrasa "creado" y así acceso, archivos y limpieza la ven cerrada.
create or replace function public.singsync_cerrar_instantanea(p_sala uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.singsync_instantaneas
     set creado = now() - interval '12 hours 1 minute'
   where id = p_sala and creador = auth.uid() and now() <= creado + interval '12 hours';
  return found;
end;
$$;
revoke all on function public.singsync_cerrar_instantanea(uuid) from public, anon;
grant execute on function public.singsync_cerrar_instantanea(uuid) to authenticated;
