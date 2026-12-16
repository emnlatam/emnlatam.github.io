-- © 2026 EMN — Escuela de Música y Negocios. All rights reserved.
-- Presupuestos guardados de /invoices (incluyen la ganancia): solo admin.
create table if not exists public.presupuestos (
  nombre text primary key,
  fecha date not null default current_date,
  datos jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.presupuestos enable row level security;
drop policy if exists presupuestos_admin on public.presupuestos;
create policy presupuestos_admin on public.presupuestos for all to authenticated
  using (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'))
  with check (exists (select 1 from public.students s where s.id = auth.uid() and s.role = 'admin'));
