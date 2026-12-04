-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Berklee Mock Audition (/mock-audition): el último domingo de cada mes, 4 slots de 1 hora
-- (11–12, 12–1, 1–2 y 2–3 hora Perú). Admin/profesor agendan; los alumnos con cuenta ven los slots
-- y los nombres del mes siguiente. Escritura solo staff (public.emn_is_staff(), definida en cursos.sql).

-- Link de la llamada de cada fecha (solo staff: a los alumnos les llega por correo).
create table if not exists public.mock_fechas (
  fecha date primary key,
  link text
);
-- Horas extra (hora Perú). En el último domingo se suman a las fijas 11-14; en otra fecha la vuelven
-- una sesión extra (se agregan desde Administrar > Mock Audition). 2026-12-03.
alter table public.mock_fechas add column if not exists horas smallint[];

create table if not exists public.mock_slots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  fecha date not null,
  hora smallint not null check (hora between 0 and 23),                -- hora de inicio, hora Perú (fijas 11-14 + extras)
  alumno_id uuid not null references public.alumnos(id) on delete cascade,
  nombre text not null,                                                -- copia del nombre: los alumnos ven los slots sin acceder a la ficha (ni al correo)
  student_id uuid references public.students(id) on delete set null,   -- cuenta de la app del alumno, para resaltar "su" slot
  correo_enviado boolean not null default false,
  unique (fecha, hora),
  unique (fecha, alumno_id)
);
create index if not exists mock_slots_fecha_idx on public.mock_slots (fecha);

alter table public.mock_fechas enable row level security;
alter table public.mock_slots enable row level security;

drop policy if exists "mock_fechas_staff" on public.mock_fechas;
create policy "mock_fechas_staff" on public.mock_fechas for all to authenticated
  using (public.emn_is_staff()) with check (public.emn_is_staff());
drop policy if exists "mock_slots_staff" on public.mock_slots;
create policy "mock_slots_staff" on public.mock_slots for all to authenticated
  using (public.emn_is_staff()) with check (public.emn_is_staff());
-- Cualquier persona con cuenta puede ver los slots (solo nombres, nada de correos).
drop policy if exists "mock_slots_ver" on public.mock_slots;
create policy "mock_slots_ver" on public.mock_slots for select to authenticated using (true);

-- ---------------------------------------------------------------------------------------------
-- Reserva por el propio alumno. Los alumnos no escriben en mock_slots: pasan por estas funciones,
-- que solo dejan reservar un slot LIBRE de la sesión del MES SIGUIENTE (hora de Lima).
-- La cuenta se liga a su ficha de `alumnos` por student_id o, si no está ligada, por correo.
-- ---------------------------------------------------------------------------------------------
create or replace function public.mock_reservar(p_fecha date, p_hora smallint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  hoy date := (now() at time zone 'America/Lima')::date;
  fin_sig date;
  dom_sig date;
  v_al public.alumnos;
  v_mail text;
  v_id uuid;
begin
  if uid is null then raise exception 'Inicia sesión para reservar.'; end if;

  fin_sig := (date_trunc('month', hoy::timestamp) + interval '2 months' - interval '1 day')::date;
  dom_sig := fin_sig - extract(dow from fin_sig)::int;
  if p_fecha is distinct from dom_sig then raise exception 'Solo puedes reservar la sesión del mes siguiente.'; end if;
  if p_hora is null or p_hora not between 11 and 14 then raise exception 'Ese horario no es válido.'; end if;

  select * into v_al from public.alumnos where student_id = uid limit 1;
  if v_al.id is null then
    select email into v_mail from auth.users where id = uid;
    select * into v_al from public.alumnos where v_mail is not null and lower(btrim(correo)) = lower(btrim(v_mail)) limit 1;
    if v_al.id is not null then update public.alumnos set student_id = uid where id = v_al.id; end if;
  end if;
  if v_al.id is null then
    raise exception 'Tu cuenta todavía no está vinculada a tu ficha de alumno. Escríbenos a admisiones@emnlatam.com.';
  end if;
  if v_al.activo is false then raise exception 'Tu ficha de alumno no está activa. Escríbenos a admisiones@emnlatam.com.'; end if;

  if exists (select 1 from public.mock_slots where fecha = p_fecha and alumno_id = v_al.id) then
    raise exception 'Ya tienes un horario reservado para esa fecha. Cancélalo si quieres elegir otro.';
  end if;

  begin
    insert into public.mock_slots (fecha, hora, alumno_id, nombre, student_id)
    values (p_fecha, p_hora, v_al.id, v_al.nombre, uid)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Ese horario ya fue tomado. Elige otro.';
  end;

  return jsonb_build_object('id', v_id);
end;
$$;

-- Cancelar la propia reserva (para liberar el slot o elegir otro). Solo fechas futuras.
create or replace function public.mock_cancelar(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare hoy date := (now() at time zone 'America/Lima')::date;
begin
  delete from public.mock_slots where id = p_id and student_id = auth.uid() and fecha > hoy;
  if not found then raise exception 'No encontré esa reserva.'; end if;
end;
$$;

revoke all on function public.mock_reservar(date, smallint) from public, anon;
revoke all on function public.mock_cancelar(uuid) from public, anon;
grant execute on function public.mock_reservar(date, smallint) to authenticated;
grant execute on function public.mock_cancelar(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Mock Audition Evaluation Report (/mock-audition-test). Una evaluación por alumno y día; "datos"
-- guarda todos los puntajes y textos para regenerar el PDF. Solo staff.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.mock_evaluaciones (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  fecha date not null,
  alumno_id uuid not null references public.alumnos(id) on delete cascade,
  alumno_nombre text not null,
  instrumento text,
  evaluador text not null,
  evaluador_id uuid references public.students(id) on delete set null,
  puntaje_performance numeric(6,2),
  puntaje_sight numeric(6,2),
  datos jsonb not null default '{}'::jsonb,
  pdf_path text,                 -- archivo en el bucket "mock-reports"
  enviado_at timestamptz,        -- cuándo se envió el PDF al alumno
  unique (alumno_id, fecha)
);
alter table public.mock_evaluaciones enable row level security;
drop policy if exists "mock_evaluaciones_staff" on public.mock_evaluaciones;
create policy "mock_evaluaciones_staff" on public.mock_evaluaciones for all to authenticated
  using (public.emn_is_staff()) with check (public.emn_is_staff());

-- Bucket privado con los PDF de los reportes.
insert into storage.buckets (id, name, public) values ('mock-reports', 'mock-reports', false)
  on conflict (id) do nothing;
drop policy if exists "mock_reports_staff" on storage.objects;
create policy "mock_reports_staff" on storage.objects for all to authenticated
  using (bucket_id = 'mock-reports' and public.emn_is_staff())
  with check (bucket_id = 'mock-reports' and public.emn_is_staff());

-- 2026-12-03: horas extra -> el check de mock_slots.hora pasa a 0-23 en tablas ya creadas.
alter table public.mock_slots drop constraint if exists mock_slots_hora_check;
alter table public.mock_slots add constraint mock_slots_hora_check check (hora between 0 and 23);

-- 2026-12-03: turnos de 30 min para postulantes. Las horas extra (mock_fechas.horas) se parten en dos
-- turnos (hh:00 y hh:30). Las horas fijas siguen siendo de 60 min.
alter table public.mock_slots add column if not exists minuto smallint not null default 0 check (minuto in (0, 30));
alter table public.mock_slots add column if not exists duracion smallint not null default 60 check (duracion in (30, 60));
alter table public.mock_slots drop constraint if exists mock_slots_fecha_hora_key;
alter table public.mock_slots drop constraint if exists mock_slots_fecha_hora_minuto_key;
alter table public.mock_slots add constraint mock_slots_fecha_hora_minuto_key unique (fecha, hora, minuto);

-- 2026-12-03: horario general para postulantes (mock_config), link personal (alumnos.reserva_token,
-- invitado_at) y funciones postulante_turnos / postulante_reservar / postulante_cancelar (anon) sobre
-- mock_turnos_libres(desde, hasta). Ventana: 8 días desde la invitación (mock_config.dias_ventana; antes 10). Aplicado como migración
-- "mock_postulantes_reserva" en el proyecto EMN.
-- 2026-12-03: postulante_preview() (solo staff) = lo que ve un postulante invitado hoy; /simulacro?preview=1.

-- 2026-12-03: recordatorio del mismo día
-- alter table mock_slots add column recordatorio_enviado boolean not null default false;
-- cron "postulante-recordatorio" (0 * * * *) -> net.http_post a functions/v1/postulante-recordatorio (verify_jwt false)
-- mock_slots.google_event_id: evento Google Calendar del postulante (mock-audition-email)
-- 2026-12-03 (después): SIN cron. El recordatorio se programa al reservar en mock-audition-email (Zoho programado o Resend scheduled_at);
--   columnas mock_slots.recordatorio_id / recordatorio_via; cron postulante-recordatorio eliminado; recordatorio_enviado ya no se usa.
-- 2026-12-03: mock_dias_postulantes(fecha pk, horas smallint[]) = horario de ese día para postulantes (reemplaza al general; {} = cerrado). mock_turnos_libres lo usa.

-- 2026-12-03: horario general por día de la semana (migración mock_config_horas_por_dia_semana).
-- mock_config.horas_dow jsonb {"1".."7" (isodow) -> [horas]}. Orden en mock_turnos_libres:
-- día puntual (mock_dias_postulantes) > día de la semana (horas_dow) > horas_semana / horas_finde; + mock_fechas.
alter table public.mock_config add column if not exists horas_dow jsonb not null default '{}'::jsonb;
