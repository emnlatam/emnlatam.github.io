-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Práctica diaria (Mi Aula, 2026-12-07).
-- practica_config: qué modos recibe cada alumno y en qué nivel. desde_lectura / desde_audio = null
--   significa modo apagado; si tiene fecha, los ejercicios se acumulan desde ese día.
-- practica_hechos: un registro por ejercicio terminado. Los pendientes no se guardan: son los días
--   desde la fecha de inicio que todavía no tienen registro.

create table if not exists public.practica_config (
  student_id uuid primary key references public.students(id) on delete cascade,
  desde_lectura date,
  desde_audio date,
  nivel_melodia smallint not null default 1 check (nivel_melodia between 1 and 5),
  nivel_ritmo smallint not null default 1 check (nivel_ritmo between 1 and 5),
  nivel_armonia smallint not null default 1 check (nivel_armonia between 1 and 5),
  updated_at timestamptz not null default now()
);

create table if not exists public.practica_hechos (
  student_id uuid not null references public.students(id) on delete cascade,
  fecha date not null,
  modo text not null check (modo in ('lectura','audio')),
  area text not null check (area in ('melodia','ritmo','armonia')),
  aciertos smallint,
  total smallint,
  hecho_en timestamptz not null default now(),
  primary key (student_id, fecha, modo, area)
);

alter table public.practica_config enable row level security;
alter table public.practica_hechos enable row level security;

-- Ver: el alumno lo suyo, el admin todo, el profesor solo sus alumnos.
create policy practica_config_ver on public.practica_config for select to authenticated
  using (student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));

-- Cambiar modos y niveles: solo admin o el profesor del alumno.
create policy practica_config_crear on public.practica_config for insert to authenticated
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));
create policy practica_config_cambiar on public.practica_config for update to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())))
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));

create policy practica_hechos_ver on public.practica_hechos for select to authenticated
  using (student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));

-- Marcar hecho: solo el propio alumno, nunca días futuros.
create policy practica_hechos_crear on public.practica_hechos for insert to authenticated
  with check (student_id = auth.uid() and fecha <= current_date + 1);
