-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Práctica diaria: revisión del profesor y resultado en texto (2026-12-07). Va después de practica-respuestas.sql.
-- resultado: 'bien' / 'mal' (lo pone el profesor al revisar) o 'no' (no lo hizo). null = hecho, sin revisar.
-- El audio y el ejercicio se borran un día después de revisados, o a los 30 días (función practica-limpiar).
-- La fila con el resultado se queda: es el historial que se descarga.

alter table public.practica_hechos
  add column if not exists resultado text check (resultado in ('bien','mal','no')),
  add column if not exists revisado_en timestamptz;

-- El alumno no puede ponerse nota.
drop policy if exists practica_hechos_crear on public.practica_hechos;
create policy practica_hechos_crear on public.practica_hechos for insert to authenticated
  with check (student_id = auth.uid()
    and resultado is null and revisado_en is null
    and fecha <= current_date + 1
    and fecha >= date_trunc('week', (now() - interval '8 hours') at time zone 'UTC')::date
    and (audio_path is null or audio_path like auth.uid()::text || '/%'));

-- Revisar: admin o el profesor del alumno, y solo esas dos columnas.
revoke update on public.practica_hechos from authenticated, anon;
grant update (resultado, revisado_en) on public.practica_hechos to authenticated;
create policy practica_hechos_revisar on public.practica_hechos for update to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())))
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));

-- Cada lunes deja escrito lo que no se hizo en las semanas cerradas, para que el historial no dependa
-- de que el modo siga encendido.
create or replace function public.practica_cerrar_semana()
returns int language sql security definer set search_path = public as $$
  with nuevas as (
    insert into practica_hechos (student_id, fecha, modo, area, nivel, resultado)
    select c.student_id, d::date, m.modo, a.area,
           case a.area when 'melodia' then c.nivel_melodia when 'ritmo' then c.nivel_ritmo else c.nivel_armonia end, 'no'
    from practica_config c
    cross join lateral (values ('lectura', c.desde_lectura), ('audio', c.desde_audio)) m(modo, desde)
    cross join lateral generate_series(m.desde::timestamp,
        date_trunc('week', now() at time zone 'America/Lima') - interval '1 day', interval '1 day') d
    cross join (values ('melodia'), ('ritmo'), ('armonia')) a(area)
    where m.desde is not null and extract(isodow from d) < 7   -- domingo no hay ejercicios
      and (extract(isodow from d) < 6 or d >= date '2026-12-12')   -- el sábado cuenta desde el 12-12-2026
    on conflict do nothing
    returning 1)
  select count(*)::int from nuevas;
$$;
revoke all on function public.practica_cerrar_semana() from public, anon, authenticated;

select cron.unschedule('practica-cerrar-semana') where exists (select 1 from cron.job where jobname = 'practica-cerrar-semana');
select cron.schedule('practica-cerrar-semana', '17 13 * * 1', $cron$ select public.practica_cerrar_semana(); $cron$);
