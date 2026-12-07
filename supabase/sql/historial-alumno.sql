-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Historial del alumno en texto (2026-12-07). Un solo generador para Administrar > Data y para Drive.
-- p_periodo: 'AAAA-MM' (un mes) o 'AAAA' (un año).

-- Alumnos cuyo historial se copia a Drive.
create table if not exists public.historial_drive (student_id uuid primary key references public.students(id) on delete cascade);
alter table public.historial_drive enable row level security;
-- Clave que usa el script de Google para pedir los archivos. Sin políticas: nadie la lee desde la web.
create table if not exists public.historial_clave (clave text primary key);
alter table public.historial_clave enable row level security;
revoke all on public.historial_drive, public.historial_clave from anon, authenticated;
insert into public.historial_clave
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
  where not exists (select 1 from public.historial_clave);

create or replace function public.emn_historial_alumno_id(p_student uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select a.id from students s join alumnos a
    on a.student_id = s.id or lower(btrim(a.correo)) = lower(btrim(s.email))
  where s.id = p_student
  order by (a.student_id = s.id) desc nulls last limit 1;
$$;

-- Meses con algo guardado (para el menú y para la primera copia a Drive).
create or replace function public.emn_historial_meses(p_student uuid)
returns text[] language sql stable security definer set search_path = public as $$
  with al as (select public.emn_historial_alumno_id(p_student) id),
  f(d) as (
    select fecha from practica_hechos where student_id = p_student
    union all select fecha from mock_evaluaciones, al where alumno_id = al.id
    union all select fecha from clases, al where alumno_id = al.id
    union all select activity_date from practice_activity where student_id = p_student
    union all select month from practice_monthly where student_id = p_student
    union all select (now() at time zone 'America/Lima')::date
  )
  select array_agg(m order by m desc)
  from (select distinct to_char(d, 'YYYY-MM') m from f where d <= (now() at time zone 'America/Lima')::date) x;
$$;

create or replace function public.emn_historial_texto(p_student uuid, p_periodo text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  nl constant text := E'\r\n';
  v_al alumnos; v_nombre text; v_out text; v_txt text; r record; e record; d jsonb;
  v_ini date; v_fin date;
  v_hoy date := (now() at time zone 'America/Lima')::date;
begin
  if p_periodo ~ '^\d{4}-\d{2}$' then v_ini := (p_periodo || '-01')::date; v_fin := (v_ini + interval '1 month')::date - 1;
  elsif p_periodo ~ '^\d{4}$' then v_ini := (p_periodo || '-01-01')::date; v_fin := (p_periodo || '-12-31')::date;
  else raise exception 'Periodo no válido';
  end if;
  select * into v_al from alumnos where id = public.emn_historial_alumno_id(p_student);
  select coalesce(v_al.nombre, full_name, 'Alumno') into v_nombre from students where id = p_student;

  v_out := 'EMN · Historial de ' || v_nombre || coalesce(' (' || nullif(v_al.datos->>'instrumento', '') || ')', '') || nl
        || 'Periodo: ' || p_periodo || nl || 'Generado: ' || v_hoy || nl;

  -- práctica diaria
  v_out := v_out || nl || 'PRÁCTICA DIARIA' || nl || '---------------' || nl;
  select 'Total: ' || count(*) || ' · hechos: ' || count(*) filter (where resultado is distinct from 'no')
         || ' · no hechos: ' || count(*) filter (where resultado = 'no')
         || ' · bien: ' || count(*) filter (where resultado = 'bien')
         || ' · mal: ' || count(*) filter (where resultado = 'mal')
    into v_txt from practica_hechos where student_id = p_student and fecha between v_ini and v_fin;
  v_out := v_out || v_txt || nl;
  select string_agg(h.fecha || ' | ' || case h.area when 'melodia' then 'Melodía' when 'ritmo' then 'Ritmo' else 'Armonía' end
           || ' | ' || initcap(h.modo) || ' | Nivel ' || coalesce(h.nivel::text, '-') || ' | '
           || case when h.resultado = 'no' then 'No lo hizo'
                   when h.total is not null then h.aciertos || ' de ' || h.total || ' acordes'
                   when h.resultado = 'bien' then 'Bien' when h.resultado = 'mal' then 'Mal'
                   else 'Hecho (sin revisar)' end, nl order by h.fecha, h.modo, h.area)
    into v_txt from practica_hechos h where h.student_id = p_student and h.fecha between v_ini and v_fin;
  v_out := v_out || coalesce(v_txt || nl, '');

  -- mock audition, completo
  v_out := v_out || nl || 'MOCK AUDITION' || nl || '-------------' || nl;
  if not exists (select 1 from mock_evaluaciones where alumno_id = v_al.id and fecha between v_ini and v_fin) then
    v_out := v_out || 'Sin evaluaciones en este periodo.' || nl;
  end if;
  for r in select * from mock_evaluaciones where alumno_id = v_al.id and fecha between v_ini and v_fin order by fecha loop
    d := coalesce(r.datos, '{}'::jsonb);
    v_out := v_out || nl || '## ' || r.fecha || coalesce(' · Evaluador: ' || nullif(r.evaluador, ''), '') || nl
      || 'Puntajes (sobre 100): Piece ' || coalesce(nullif(r.puntaje_performance, 0)::text, '-')
      || ' | Audio ' || coalesce(nullif(d->>'ear_score', ''), '-')
      || ' | Sight Read ' || coalesce(r.puntaje_sight::text, nullif(d->'sight'->>'score', ''), '-')
      || ' | Improvisation ' || coalesce(nullif(d->>'improv_score', ''), '-')
      || ' | Interview ' || coalesce(nullif(d->>'interview_score', ''), '-') || nl;

    if jsonb_typeof(d->'perf') = 'object' then
      select string_agg(key || ' ' || value, ', ') into v_txt from jsonb_each_text(d->'perf') where value <> '';
      v_out := v_out || coalesce('Performance (criterios): ' || v_txt || nl, '');
    end if;
    for e in select * from (values ('melody', 'Melodía'), ('rhythm', 'Ritmo'), ('harmony', 'Armonía')) x(k, t) loop
      if jsonb_typeof(d->'ear'->e.k->'ex') = 'array' then
        select count(*) filter (where x->>'ok' = 'true') || ' de ' || count(*)
               || coalesce(' (' || string_agg((x->>'c') || case when x->>'ok' = 'true' then ' ✓' else ' ✕' end, ', ') filter (where coalesce(x->>'c', '') <> '') || ')', '')
          into v_txt from jsonb_array_elements(d->'ear'->e.k->'ex') x;
        v_out := v_out || 'Oído · ' || e.t || ': ' || v_txt || coalesce('. ' || nullif(d->'ear'->e.k->>'comments', ''), '') || nl;
      end if;
    end loop;
    if jsonb_typeof(d->'sight'->'ex') = 'array' then
      select string_agg(x->>'c', '; ') into v_txt from jsonb_array_elements(d->'sight'->'ex') x where coalesce(x->>'c', '') <> '';
      v_out := v_out || coalesce('Sight Read: ' || v_txt || nl, '');
    end if;
    v_out := v_out || coalesce('Sight Read (resumen): ' || nullif(d->'sight'->>'summary', '') || nl, '')
      || coalesce('Improvisación (ejercicio): ' || nullif(d->>'improv_ex', '') || nl, '')
      || coalesce('Improvisación: ' || nullif(d->>'improv_summary', '') || nl, '');
    if jsonb_typeof(d->'interview') = 'array' then
      select string_agg('P: ' || coalesce(x->>'q', '') || nl || 'R: ' || replace(coalesce(x->>'c', ''), E'\n', nl || '   '), nl)
        into v_txt from jsonb_array_elements(d->'interview') x where coalesce(x->>'c', '') <> '';
      v_out := v_out || coalesce('Entrevista:' || nl || v_txt || nl, '');
    end if;
    v_out := v_out || coalesce('Fortalezas: ' || nullif(d->>'strengths', '') || nl, '')
      || coalesce('Por mejorar: ' || nullif(d->>'improvements', '') || nl, '');
  end loop;

  -- horas de práctica por mes y herramienta
  v_out := v_out || nl || 'HORAS DE PRÁCTICA EN LAS HERRAMIENTAS' || nl || '-------------------------------------' || nl;
  select string_agg(mes || ' | ' || t || ' | ' || round(seg / 3600.0, 1) || ' h', nl order by mes, t) into v_txt from (
    select left(x->>'d', 7) mes, x->>'t' t, sum((x->>'n')::int) seg
    from jsonb_array_elements(public.practice_range(array[p_student], v_ini, v_fin)) x group by 1, 2) z;
  v_out := v_out || coalesce(v_txt, 'Sin registro.') || nl;

  v_out := v_out || nl || 'CLASES PROGRAMADAS' || nl || '------------------' || nl;
  select string_agg(fecha || ' ' || coalesce(to_char(hora, 'HH24:MI'), '') || ' (hora Lima) | ' || coalesce(curso, ''), nl order by fecha, hora)
    into v_txt from clases where alumno_id = v_al.id and fecha between v_ini and v_fin;
  v_out := v_out || coalesce(v_txt, 'Sin clases en este periodo.') || nl;

  v_out := v_out || nl || 'TAREAS (estado al generar el archivo)' || nl || '-------------------------------------' || nl;
  select string_agg(case when x->>'hecha' = 'true' then '[x] ' else '[ ] ' end || coalesce(nullif(x->>'curso', '') || ': ', '')
           || regexp_replace(coalesce(x->>'texto', ''), '\s+', ' ', 'g'), nl)
    into v_txt from jsonb_array_elements(case when jsonb_typeof(v_al.datos->'_tareas') = 'array' then v_al.datos->'_tareas' else '[]'::jsonb end) x;
  v_out := v_out || coalesce(v_txt, 'Sin tareas.') || nl;
  return v_out;
end $$;

revoke all on function public.emn_historial_alumno_id(uuid), public.emn_historial_meses(uuid), public.emn_historial_texto(uuid, text) from public, anon, authenticated;

-- Administrar > Data (solo admin).
create or replace function public.emn_historial_lista()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from students where id = auth.uid() and role = 'admin') then raise exception 'Sin permiso'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nombre', coalesce(nullif(s.full_name, ''), s.email),
            'meses', to_jsonb(public.emn_historial_meses(s.id)),
            'drive', exists (select 1 from historial_drive d where d.student_id = s.id)) order by lower(coalesce(nullif(s.full_name, ''), s.email)))
          from students s where s.role = 'student'), '[]'::jsonb);
end $$;

create or replace function public.emn_historial(p_student uuid, p_periodo text)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from students where id = auth.uid() and role = 'admin') then raise exception 'Sin permiso'; end if;
  return public.emn_historial_texto(p_student, p_periodo);
end $$;
revoke all on function public.emn_historial_lista(), public.emn_historial(uuid, text) from public, anon;
grant execute on function public.emn_historial_lista(), public.emn_historial(uuid, text) to authenticated;

-- Copia a Drive: la llama el script de Google con la clave. p_todo = todos los meses (primera vez);
-- si no, solo el mes en curso y el anterior, para no reescribir meses viejos que ya se hayan borrado aquí.
create or replace function public.emn_historial_drive(p_clave text, p_todo boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_desde text := to_char((now() at time zone 'America/Lima') - interval '1 month', 'YYYY-MM');
begin
  if not exists (select 1 from historial_clave where clave = p_clave) then raise exception 'Sin permiso'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('alumno', n.nombre, 'archivo', n.nombre || ' ' || m || '.txt',
            'texto', public.emn_historial_texto(n.student_id, m)) order by n.nombre, m)
    from (select d.student_id, coalesce(nullif(s.full_name, ''), s.email) nombre
            from historial_drive d join students s on s.id = d.student_id) n
    cross join lateral unnest(public.emn_historial_meses(n.student_id)) m
    where p_todo or m >= v_desde), '[]'::jsonb);
end $$;
revoke all on function public.emn_historial_drive(text, boolean) from public;
grant execute on function public.emn_historial_drive(text, boolean) to anon, authenticated;

insert into public.historial_drive (student_id) values
  ('c50b70ac-e10c-45ed-9f1b-228a5d513be6'),   -- Albert Azaña
  ('58ae5ce5-3cc3-493b-81ac-436ca5a5f1e0')    -- Santiago Moreno
on conflict do nothing;
