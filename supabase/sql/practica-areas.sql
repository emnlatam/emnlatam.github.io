-- 2026-12-15: el profesor puede apagar Melodía / Ritmo / Armonía por alumno en la práctica diaria.
-- areas_off = áreas que NO recibe ('melodia','ritmo','armonia'). Vacío = recibe las 3 (valor por defecto).
alter table public.practica_config add column if not exists areas_off text[] not null default '{}';
