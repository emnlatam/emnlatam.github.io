-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Actividad step 3 (applied 2026-11-28): compact closed months into practice_monthly, read through practice_range().
-- Requires public.emn_mis_alumnos_ids() (practice-activity-scope.sql) and the pg_cron extension.
-- Applied versions: practice_monthly_compaction + compact_practice_drop_temp_first (the function below is the final one).

create table if not exists public.practice_monthly (
  student_id uuid not null references public.students(id) on delete cascade,
  month date not null,                 -- first day of the month
  days jsonb not null,                 -- {"sight-melody":[s1..s31], "interview-prep":[s1..s31]} seconds per day
  primary key (student_id, month),
  check (month = date_trunc('month', month)::date)
);
alter table public.practice_monthly enable row level security;

-- read-only for users (same visibility as practice_activity); written only by compact_practice()
create policy practice_monthly_select on public.practice_monthly
  for select to authenticated
  using (
    student_id = auth.uid()
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or student_id in (select unnest(public.emn_mis_alumnos_ids()))
  );

-- Folds the daily rows of every month BEFORE the month of p_before into practice_monthly, then deletes them.
-- Idempotent; merges with an existing monthly row.
create or replace function public.compact_practice(p_before date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cut date := date_trunc('month', p_before)::date;
  n_months int; n_deleted int;
begin
  drop table if exists _cp_src;
  create temp table _cp_src on commit drop as
    select student_id, date_trunc('month', activity_date)::date as m, tool,
           extract(day from activity_date)::int as d, sum(seconds)::int as s
    from public.practice_activity
    where activity_date < cut
    group by 1,2,3,4;

  insert into _cp_src
    select pm.student_id, pm.month, e.key, a.ord::int, a.val::int
    from public.practice_monthly pm
    join (select distinct student_id, m from _cp_src) t on t.student_id = pm.student_id and t.m = pm.month,
    lateral jsonb_each(pm.days) e,
    lateral jsonb_array_elements_text(e.value) with ordinality a(val, ord)
    where a.val::int > 0;

  with tot as (
    select student_id, m, tool, d, sum(s)::int as s from _cp_src group by 1,2,3,4
  ), arr as (
    select student_id, m, tool,
           (select jsonb_agg(coalesce((select sum(t2.s) from tot t2 where t2.student_id = x.student_id and t2.m = x.m and t2.tool = x.tool and t2.d = g), 0)::int order by g)
              from generate_series(1,31) g) as a
    from (select distinct student_id, m, tool from tot) x
  ), mm as (
    select student_id, m, jsonb_object_agg(tool, a) as days from arr group by 1,2
  )
  insert into public.practice_monthly (student_id, month, days)
  select student_id, m, days from mm
  on conflict (student_id, month) do update set days = excluded.days;
  get diagnostics n_months = row_count;

  delete from public.practice_activity where activity_date < cut;
  get diagnostics n_deleted = row_count;

  return jsonb_build_object('months_written', n_months, 'daily_rows_deleted', n_deleted, 'before', cut);
end;
$$;
revoke all on function public.compact_practice(date) from public, anon, authenticated;

-- Reader: [{s: student_id, t: tool, d: 'YYYY-MM-DD', n: seconds}] merging monthly + daily. One jsonb value (no 1000-row cap).
-- security invoker: RLS decides what each user sees.
create or replace function public.practice_range(p_students uuid[], p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('s', student_id, 't', tool, 'd', d, 'n', n) order by d, student_id, tool), '[]'::jsonb)
  from (
    select student_id, tool, d, sum(n)::int as n from (
      select student_id, tool, activity_date as d, seconds as n
        from public.practice_activity
       where student_id = any(p_students) and activity_date between p_from and p_to
      union all
      select pm.student_id, e.key as tool, (pm.month + (a.ord::int - 1)) as d, a.val::int as n
        from public.practice_monthly pm,
             lateral jsonb_each(pm.days) e,
             lateral jsonb_array_elements_text(e.value) with ordinality a(val, ord)
       where pm.student_id = any(p_students)
         and pm.month between date_trunc('month', p_from)::date and p_to
         and a.val::int > 0
         and (pm.month + (a.ord::int - 1)) between p_from and p_to
    ) u
    group by 1,2,3
    having sum(n) > 0
  ) z;
$$;
revoke all on function public.practice_range(uuid[], date, date) from public, anon;
grant execute on function public.practice_range(uuid[], date, date) to authenticated;

-- 2nd of each month, 05:00 UTC: keep the current and previous month as daily rows, compact everything older.
select cron.schedule('compact-practice', '0 5 2 * *',
  $$select public.compact_practice((date_trunc('month', current_date) - interval '1 month')::date)$$);
