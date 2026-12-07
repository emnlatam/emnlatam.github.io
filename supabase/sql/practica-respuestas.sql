-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
-- this code or any part of it without written permission is prohibited. See /LICENSE.txt.

-- Práctica diaria: respuestas grabadas y plazo semanal (2026-12-07). Va después de practica-diaria.sql.
-- El ejercicio se guarda como nivel + semilla + clave (con eso Sight Melody lo vuelve a dibujar igual).
-- La grabación va al bucket privado practica-respuestas: <alumno>/<fecha>_<modo>_<area>.<ext>.
-- La función practica-limpiar borra grabación y ejercicio de las semanas anteriores a la pasada.

alter table public.practica_hechos
  add column if not exists nivel smallint,
  add column if not exists seed bigint,
  add column if not exists clef text,
  add column if not exists audio_path text;

-- Plazo: solo se puede marcar un ejercicio de la semana en curso (lunes a domingo).
-- Las 8 horas de margen cubren a quien está al oeste de UTC un domingo por la noche.
drop policy if exists practica_hechos_crear on public.practica_hechos;
create policy practica_hechos_crear on public.practica_hechos for insert to authenticated
  with check (student_id = auth.uid()
    and fecha <= current_date + 1
    and fecha >= date_trunc('week', (now() - interval '8 hours') at time zone 'UTC')::date
    and (audio_path is null or audio_path like auth.uid()::text || '/%'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('practica-respuestas', 'practica-respuestas', false, 5242880, array['audio/webm','audio/mp4','audio/ogg','audio/mpeg'])
on conflict (id) do nothing;

create policy practica_audio_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'practica-respuestas' and (storage.foldername(name))[1] = auth.uid()::text);
create policy practica_audio_reemplazar on storage.objects for update to authenticated
  using (bucket_id = 'practica-respuestas' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'practica-respuestas' and (storage.foldername(name))[1] = auth.uid()::text);
-- Ojo: las reglas de storage.objects no pueden llevar subconsultas, porque chocan (recursión) con la
-- regla de subida de SingSync y rompen todas las subidas. Por eso va en una función.
create or replace function public.practica_puede_oir(p_carpeta text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_carpeta = auth.uid()::text
    or exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin')
    or p_carpeta in (select x::text from unnest(public.emn_mis_alumnos_ids()) x);
$$;
revoke all on function public.practica_puede_oir(text) from public, anon;
grant execute on function public.practica_puede_oir(text) to authenticated;
create policy practica_audio_escuchar on storage.objects for select to authenticated
  using (bucket_id = 'practica-respuestas' and public.practica_puede_oir((storage.foldername(name))[1]));

select cron.unschedule('practica-limpiar') where exists (select 1 from cron.job where jobname = 'practica-limpiar');
select cron.schedule('practica-limpiar', '23 13 * * *', $cron$
  select net.http_post(url := 'https://gpoddvcrsdkpgfmyniqu.supabase.co/functions/v1/practica-limpiar',
                       headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb);
$cron$);
