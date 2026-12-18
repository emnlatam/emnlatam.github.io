-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- MUSIC is Business, parte 2: contexto del caso, visible para AMBOS equipos (mib_briefs sigue siendo
-- la información privada de cada rol). Ejecutar una vez en Supabase → SQL Editor, después de musicisbusiness.sql.

create table if not exists public.mib_cases (
  exercise text not null references public.mib_exercises(id) on delete cascade,
  round int not null check (round in (1, 2)),
  title text,
  context text,
  primary key (exercise, round)
);
alter table public.mib_cases enable row level security;
drop policy if exists "mib_cases_staff" on public.mib_cases;
create policy "mib_cases_staff" on public.mib_cases for all to authenticated
  using (public.emn_is_staff()) with check (public.emn_is_staff());

insert into public.mib_cases (exercise, round, title, context) values
  ('m1-sello-banda', 1, 'Caso 1: Indie Record Label VS Emerging Artist',
   'Una artista independiente con 20K seguidores y dos singles publicados está preparando el lanzamiento de su primer EP de 4 canciones.

Un sello independiente especializado en artistas emergentes está interesado en invertir en el marketing y la promoción del EP. Ambas partes deberán negociar las condiciones del acuerdo.

Cada equipo recibirá únicamente la información correspondiente a su rol, sin conocer las prioridades de la otra parte.'),
  ('m1-sello-banda', 2, 'Caso 2: Major Label VS Established Band',
   'Una banda de pop de 4 integrantes, con dos álbumes publicados de manera independiente y una audiencia consolidada en Latinoamérica, está preparando el lanzamiento de su tercer álbum de 10 canciones.

Una major label está interesada en firmar con la banda y expandir su presencia internacional.

Cada equipo va a recibir únicamente la información correspondiente a su rol, para que puedan negociar sin conocer las prioridades de la otra parte.')
on conflict (exercise, round) do update set title = excluded.title, context = excluded.context;

-- El alumno recibe también el título y el contexto del caso activo (los mismos para Sello y Banda).
create or replace function public.mib_mi_practica(p_ex text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_round int; v_a public.mib_assignments; v_role text; v_num int; v_b public.mib_briefs; v_c public.mib_cases;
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
  select * into v_c from public.mib_cases where exercise = p_ex and round = v_round;
  return jsonb_build_object(
    'sorteado', true, 'num', v_num, 'pair', v_a.pair, 'round', v_round, 'role', v_role,
    'case_title', v_c.title, 'case_context', v_c.context,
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

notify pgrst, 'reload schema';
