-- © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
-- Proprietary software, not open source. See /LICENSE.txt.

-- SingSync, Improv Lab: un PNG o PDF por sala. Requiere collaba-pistas.sql.
-- Leer: alumno y profesor de la sala. Subir y borrar: solo rol 'profesor' (incluye al admin que creó la sala).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('collaba-hojas', 'collaba-hojas', false, 26214400, array['image/png', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 26214400, allowed_mime_types = array['image/png', 'application/pdf'];

drop policy if exists "collaba_hojas_leer" on storage.objects;
create policy "collaba_hojas_leer" on storage.objects for select to authenticated
  using (bucket_id = 'collaba-hojas' and public.collaba_puede(public.collaba_clase_de_path(name)));

drop policy if exists "collaba_hojas_subir" on storage.objects;
create policy "collaba_hojas_subir" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'collaba-hojas'
    and name ~ '^[0-9a-f-]{36}/[^/]+$'
    and public.collaba_puede(public.collaba_clase_de_path(name))
    and public.collaba_rol(public.collaba_clase_de_path(name)) = 'profesor'
  );

drop policy if exists "collaba_hojas_borrar" on storage.objects;
create policy "collaba_hojas_borrar" on storage.objects for delete to authenticated
  using (
    bucket_id = 'collaba-hojas'
    and public.collaba_puede(public.collaba_clase_de_path(name))
    and public.collaba_rol(public.collaba_clase_de_path(name)) = 'profesor'
  );
