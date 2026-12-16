-- 2026-12-15: recordatorio por correo el día anterior a las clases de cursos de 1 clase al mes.
-- recordatorios_clase: un renglón por (clase, modo) ya enviado, para no repetir. modo = 'prueba' | 'real'.
create table if not exists public.recordatorios_clase (
  clase_id uuid not null references public.clases(id) on delete cascade,
  modo text not null check (modo in ('prueba','real')),
  enviado_at timestamptz not null default now(),
  destinatarios text,
  primary key (clase_id, modo)
);
alter table public.recordatorios_clase enable row level security;   -- sin políticas: solo la función (service role)
-- recordatorios_config: una sola fila. modo 'prueba' = todo va a prueba_a; 'real' = alumno + copia profesor y padres.
create table if not exists public.recordatorios_config (
  id int primary key default 1 check (id = 1),
  modo text not null default 'prueba' check (modo in ('prueba','real')),
  prueba_a text
);
alter table public.recordatorios_config enable row level security;
insert into public.recordatorios_config (id, modo) values (1, 'prueba') on conflict (id) do nothing;
