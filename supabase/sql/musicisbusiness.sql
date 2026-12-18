-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- MUSIC is Business (/musicisbusinesscourse): curso en vivo de 10 módulos (8 clases por Zoom + 2 entrevistas).
-- Ejecutar una sola vez en Supabase → SQL Editor (proyecto gpoddvcrsdkpgfmyniqu). Requiere cursos.sql (emn_is_staff) y alumnos.sql.
--
-- ACCESO: sin rol nuevo. Cada ficha de `alumnos` tiene `cursos_live` (casillas en Comunidad → editar alumno).
-- Entra quien tenga 'music-is-business' ahí (ligado a su cuenta por student_id o por correo), más admin y profesores.
-- Como el link de Zoom no debe filtrarse, estas tablas SÍ usan RLS (igual que cursos.sql).

alter table public.alumnos add column if not exists cursos_live text[] not null default '{}';

create or replace function public.mib_has_access()
returns boolean language sql stable security definer set search_path = public as $$
  select public.emn_is_staff() or exists(
    select 1 from public.alumnos a
    where 'music-is-business' = any(a.cursos_live) and coalesce(a.activo, true)
      and (a.student_id = auth.uid()
           or lower(btrim(a.correo)) = lower(btrim(coalesce(auth.jwt() ->> 'email', ''))))
  );
$$;

-- Módulos (contenido editable por staff). kind: 'live' = clase por Zoom, 'interview' = entrevista, sin clase.
create table if not exists public.mib_modules (
  n int primary key check (n between 1 and 10),
  title text not null,
  description text,
  kind text not null default 'live' check (kind in ('live', 'interview'))
);

-- Links de Zoom: uno para los módulos 1–8 ('zoom_clases'), uno para el 9 ('zoom_9') y otro para el 10 ('zoom_10').
create table if not exists public.mib_links (
  key text primary key,
  url text
);

-- Botones de Entregables: cada uno con su nombre y su link de Drive.
create table if not exists public.mib_deliverables (
  id uuid primary key default gen_random_uuid(),
  module int not null references public.mib_modules(n) on delete cascade,
  label text not null,
  drive_url text,
  position int not null default 0
);

-- Ejercicios grupales. current_round: 1 = Caso 1, 2 = Caso 2 (los roles se intercambian).
create table if not exists public.mib_exercises (
  id text primary key,
  module int not null references public.mib_modules(n) on delete cascade,
  title text not null,
  intro text,
  current_round int not null default 1 check (current_round in (1, 2)),
  drawn_at timestamptz
);

-- Información de cada caso para cada rol. Cada alumno solo ve la de su propio rol (vía mib_mi_practica).
create table if not exists public.mib_briefs (
  exercise text not null references public.mib_exercises(id) on delete cascade,
  round int not null check (round in (1, 2)),
  role text not null check (role in ('label', 'band')),
  title text,
  body text,
  primary key (exercise, round, role)
);

-- ID fijo de cada participante en el curso (MIB-001, MIB-002…).
create table if not exists public.mib_ids (
  student_id uuid primary key references public.students(id) on delete cascade,
  num int generated always as identity
);

-- Sorteo: role1 = rol en el Caso 1. En el Caso 2 se invierte (label ↔ band). pair = mesa de negociación.
create table if not exists public.mib_assignments (
  exercise text not null references public.mib_exercises(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  pair int not null,
  role1 text not null check (role1 in ('label', 'band')),
  primary key (exercise, student_id)
);

alter table public.mib_modules enable row level security;
alter table public.mib_links enable row level security;
alter table public.mib_deliverables enable row level security;
alter table public.mib_exercises enable row level security;
alter table public.mib_briefs enable row level security;
alter table public.mib_ids enable row level security;
alter table public.mib_assignments enable row level security;

do $$
declare t text;
begin
  foreach t in array array['mib_modules', 'mib_links', 'mib_deliverables', 'mib_exercises'] loop
    execute format('drop policy if exists "%1$s_read" on public.%1$s', t);
    execute format('create policy "%1$s_read" on public.%1$s for select to authenticated using (public.mib_has_access())', t);
    execute format('drop policy if exists "%1$s_staff" on public.%1$s', t);
    execute format('create policy "%1$s_staff" on public.%1$s for all to authenticated using (public.emn_is_staff()) with check (public.emn_is_staff())', t);
  end loop;
  -- Solo staff lee/escribe briefs, ids y sorteo directamente; los alumnos pasan por las funciones de abajo.
  foreach t in array array['mib_briefs', 'mib_ids', 'mib_assignments'] loop
    execute format('drop policy if exists "%1$s_staff" on public.%1$s', t);
    execute format('create policy "%1$s_staff" on public.%1$s for all to authenticated using (public.emn_is_staff()) with check (public.emn_is_staff())', t);
  end loop;
end $$;

-- Sortea a los participantes (alumnos con el curso marcado y cuenta; no admin/profesor): mitad Sello y mitad Banda,
-- en parejas al azar (mesa). Si son impares, la última persona se suma a una mesa como Sello.
create or replace function public.mib_sortear(p_ex text)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.emn_is_staff() then raise exception 'Sin permiso'; end if;
  delete from public.mib_assignments where exercise = p_ex;
  create temp table _mib_p on commit drop as
    select s.id, row_number() over (order by random()) as rn
    from public.students s
    where s.role not in ('admin', 'professor')
      and exists (select 1 from public.alumnos a
                  where 'music-is-business' = any(a.cursos_live) and coalesce(a.activo, true)
                    and (a.student_id = s.id or lower(btrim(a.correo)) = lower(btrim(s.email))));
  select count(*) into n from _mib_p;
  insert into public.mib_ids (student_id) select id from _mib_p on conflict (student_id) do nothing;
  insert into public.mib_assignments (exercise, student_id, pair, role1)
    select p_ex, id,
           case when rn = n and n % 2 = 1 and n > 1 then (n - 1) / 2 else (rn + 1) / 2 end,
           case when rn % 2 = 1 then 'label' else 'band' end
    from _mib_p;
  update public.mib_exercises set current_round = 1, drawn_at = now() where id = p_ex;
  return n;
end $$;

create or replace function public.mib_ronda(p_ex text, p_round int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.emn_is_staff() then raise exception 'Sin permiso'; end if;
  update public.mib_exercises set current_round = p_round where id = p_ex;
end $$;

-- Vista del staff: quién quedó en qué mesa y rol.
create or replace function public.mib_asignaciones(p_ex text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.emn_is_staff() then raise exception 'Sin permiso'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'num', i.num, 'student_id', a.student_id,
      'nombre', coalesce(nullif(s.full_name, ''), s.email), 'pair', a.pair,
      'role1', a.role1, 'role2', case a.role1 when 'label' then 'band' else 'label' end)
      order by a.pair, a.role1)
    from public.mib_assignments a
    join public.students s on s.id = a.student_id
    left join public.mib_ids i on i.student_id = a.student_id
    where a.exercise = p_ex), '[]'::jsonb);
end $$;

-- Vista del alumno: su ID, su mesa, su rol en la ronda actual y SOLO la información de ese rol.
create or replace function public.mib_mi_practica(p_ex text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_round int; v_a public.mib_assignments; v_role text; v_num int; v_b public.mib_briefs;
begin
  if not public.mib_has_access() then raise exception 'Sin acceso'; end if;
  select current_round into v_round from public.mib_exercises where id = p_ex;
  select * into v_a from public.mib_assignments where exercise = p_ex and student_id = uid;
  select num into v_num from public.mib_ids where student_id = uid;
  if v_a.student_id is null then
    return jsonb_build_object('sorteado', false, 'num', v_num, 'round', v_round);
  end if;
  v_role := case when v_round = 1 then v_a.role1 when v_a.role1 = 'label' then 'band' else 'label' end;
  select * into v_b from public.mib_briefs where exercise = p_ex and round = v_round and role = v_role;
  return jsonb_build_object(
    'sorteado', true, 'num', v_num, 'pair', v_a.pair, 'round', v_round, 'role', v_role,
    'title', v_b.title, 'body', v_b.body,
    'mesa', coalesce((select jsonb_agg(jsonb_build_object(
        'nombre', coalesce(nullif(s.full_name, ''), s.email), 'num', i.num,
        'role', case when v_round = 1 then x.role1 when x.role1 = 'label' then 'band' else 'label' end,
        'yo', x.student_id = uid) order by x.role1)
      from public.mib_assignments x
      join public.students s on s.id = x.student_id
      left join public.mib_ids i on i.student_id = x.student_id
      where x.exercise = p_ex and x.pair = v_a.pair), '[]'::jsonb));
end $$;

grant execute on function public.mib_has_access() to authenticated;
grant execute on function public.mib_sortear(text), public.mib_ronda(text, int),
  public.mib_asignaciones(text), public.mib_mi_practica(text) to authenticated;

-- ---- Datos iniciales ----
insert into public.mib_modules (n, title, kind, description) values
  (1, 'Behind the Music: ¿Quién mueve la industria?', 'live', null),
  (2, 'Your Music, Your Money: ¿Quién está cobrando lo que es tuyo?', 'live', null),
  (3, 'Antes de Firmar: Protege tu música y tu carrera', 'live', null),
  (4, 'Del Estudio a Spotify: Lanza tu música al mundo', 'live', null),
  (5, '¿Cómo ser un artista contratable?', 'live', null),
  (6, 'El músico como empresario', 'live', null),
  (7, 'The Business of Live Music', 'live', null),
  (8, 'El futuro de la música y su monetización', 'live', null),
  (9, 'De Berklee a la Industria', 'interview', null),
  (10, 'Industry Unfiltered: Carreras reales, conversaciones reales', 'interview', null)
on conflict (n) do nothing;

insert into public.mib_links (key, url) values ('zoom_clases', null), ('zoom_9', null), ('zoom_10', null)
on conflict (key) do nothing;

-- Módulo 1: Caso 1 → mitad Sello / mitad Banda. Luego (a decisión del profe) pasan al Caso 2 con los roles invertidos.
insert into public.mib_exercises (id, module, title, intro) values
  ('m1-sello-banda', 1, 'Práctica grupal: Label vs. Artista',
   'En parejas, una persona representa al sello discográfico y la otra a la banda, cada una con su propia información del caso. Después los roles se intercambian en el Caso 2.')
on conflict (id) do nothing;

insert into public.mib_briefs (exercise, round, role, title, body) values
  ('m1-sello-banda', 1, 'label', 'Caso 1 · Eres el SELLO', 'Pendiente: información del Caso 1 para el sello (se edita desde la vista admin).'),
  ('m1-sello-banda', 1, 'band',  'Caso 1 · Eres la BANDA', 'Pendiente: información del Caso 1 para la banda (se edita desde la vista admin).'),
  ('m1-sello-banda', 2, 'label', 'Caso 2 · Eres el SELLO', 'Pendiente: información del Caso 2 para el sello (se edita desde la vista admin).'),
  ('m1-sello-banda', 2, 'band',  'Caso 2 · Eres la BANDA', 'Pendiente: información del Caso 2 para la banda (se edita desde la vista admin).')
on conflict (exercise, round, role) do nothing;

-- Refresca la caché de la API para que las tablas nuevas se vean de inmediato.
notify pgrst, 'reload schema';
