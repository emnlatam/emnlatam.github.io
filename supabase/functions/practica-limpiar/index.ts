/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// Práctica diaria: borra la grabación (y el ejercicio guardado) un día después de que el profesor la
// marca Bien o Mal, o a los 30 días si nadie la revisó.
// Idempotente y sin parámetros: solo toca lo vencido, así que no necesita sesión (la llama pg_cron cada día).
// La fila con el resultado se conserva: es el historial, y de ahí salen los badges y los fallos.
// Deploy: supabase functions deploy practica-limpiar --no-verify-jwt --project-ref gpoddvcrsdkpgfmyniqu
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

const DIA = 86400000;

Deno.serve(async () => {
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const bucket = sb.storage.from('practica-respuestas');
  const limite = new Date(Date.now() - 30 * DIA).toISOString().slice(0, 10);     // sin revisar: 30 días
  const revisado = new Date(Date.now() - DIA).toISOString();                     // revisado: 1 día para deshacer

  // 1. lo revisado
  const { data: rows, error } = await sb.from('practica_hechos').select('student_id,fecha,modo,area,audio_path')
    .lt('revisado_en', revisado).not('seed', 'is', null).limit(1000);
  if (error) return json({ ok: false, error: error.message }, 500);
  let borradas = 0;
  const paths = (rows ?? []).map((r) => r.audio_path).filter(Boolean) as string[];
  if (paths.length) {
    const { error: e1 } = await bucket.remove(paths);
    if (e1) return json({ ok: false, error: e1.message }, 500);
    borradas += paths.length;
  }
  for (const r of rows ?? []) {
    await sb.from('practica_hechos').update({ audio_path: null, seed: null })
      .eq('student_id', r.student_id).eq('fecha', r.fecha).eq('modo', r.modo).eq('area', r.area);
  }

  // 2. lo vencido (incluye archivos sueltos que no llegaron a registrarse)
  const { data: dirs, error: e2 } = await bucket.list('', { limit: 1000 });
  if (e2) return json({ ok: false, error: e2.message }, 500);
  for (const dir of dirs ?? []) {
    const { data: files } = await bucket.list(dir.name, { limit: 1000 });
    // el nombre empieza con la fecha del ejercicio (AAAA-MM-DD)
    const old = (files ?? []).filter((f) => f.name.slice(0, 10) < limite).map((f) => `${dir.name}/${f.name}`);
    if (!old.length) continue;
    const { error: e3 } = await bucket.remove(old);
    if (!e3) borradas += old.length;
  }
  const { error: e4 } = await sb.from('practica_hechos').update({ audio_path: null, seed: null }).lt('fecha', limite).not('seed', 'is', null);
  if (e4) return json({ ok: false, error: e4.message }, 500);
  return json({ ok: true, limite, borradas });
});
