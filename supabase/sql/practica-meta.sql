-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Meta de horas por semana de cada alumno (2026-12-07). La fija el admin o su profesor.
-- Una fila por cambio: vale desde ese lunes en adelante. Sin fila, la meta es 5 h.
create table if not exists public.practica_meta (
  student_id uuid not null references public.students(id) on delete cascade,
  desde date not null check (extract(isodow from desde) = 1),
  horas smallint not null check (horas between 1 and 20),
  primary key (student_id, desde)
);
alter table public.practica_meta enable row level security;

create policy practica_meta_ver on public.practica_meta for select to authenticated
  using (student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));
create policy practica_meta_crear on public.practica_meta for insert to authenticated
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));
create policy practica_meta_cambiar on public.practica_meta for update to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())))
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids())));
