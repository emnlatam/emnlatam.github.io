-- © 2026 EMN — Escuela de Música y Negocios. All rights reserved.
-- Segundo pago: correo automático 7 días antes del vencimiento (función recordatorio-pago), cada día a las 9:00 de Lima.
alter table public.invoices add column if not exists pdf_envio text;
select cron.schedule('recordatorio-pago', '0 14 * * *', $$
  select net.http_post(url := 'https://gpoddvcrsdkpgfmyniqu.supabase.co/functions/v1/recordatorio-pago',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select cron_key from public.recordatorios_config where id=1)),
    body := '{}'::jsonb);
$$);
