/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// Práctica diaria: borra las grabaciones (y el ejercicio guardado) anteriores a la semana pasada.
// Así quedan siempre la semana en curso y la anterior, para que el profesor alcance a escucharlas.
// Idempotente y sin parámetros: solo toca lo vencido, así que no necesita sesión (la llama pg_cron cada día).
// El registro de "hecho" se conserva: de ahí salen los badges y los fallos.
// Deploy: supabase functions deploy practica-limpiar --no-verify-jwt --project-ref gpoddvcrsdkpgfmyniqu
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

// Lunes de la semana pasada (hora de Lima, UTC-5). Todo lo de fecha anterior se borra.
function corte(): string {
  const d = new Date(Date.now() - 5 * 3600 * 1000);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7);
  return d.toISOString().slice(0, 10);
}

Deno.serve(async () => {
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const bucket = sb.storage.from('practica-respuestas');
  const limite = corte();
  const { data: dirs, error } = await bucket.list('', { limit: 1000 });
  if (error) return json({ ok: false, error: error.message }, 500);

  let borradas = 0;
  for (const dir of dirs ?? []) {
    const { data: files } = await bucket.list(dir.name, { limit: 1000 });
    // el nombre empieza con la fecha del ejercicio (AAAA-MM-DD)
    const paths = (files ?? []).filter((f) => f.name.slice(0, 10) < limite).map((f) => `${dir.name}/${f.name}`);
    if (!paths.length) continue;
    const { error: e2 } = await bucket.remove(paths);
    if (!e2) borradas += paths.length;
  }
  const { error: e3 } = await sb.from('practica_hechos').update({ audio_path: null, seed: null }).lt('fecha', limite).not('seed', 'is', null);
  if (e3) return json({ ok: false, error: e3.message }, 500);
  return json({ ok: true, limite, borradas });
});
