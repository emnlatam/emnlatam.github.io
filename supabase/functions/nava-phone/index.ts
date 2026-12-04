/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// NAVA - nava-phone Edge Function: the channel from NAVA (PC hub) to the Nava Cel phone app.
//
// Auth: header `x-nava-secret` must equal NAVA_NUEVOS_SECRET (same shared secret as alumnos-nuevos; verify_jwt = false).
// POST { action: "push", key, title, body? } -> { ok, duplicate }   (one alarm per key, never two for the same event)
// POST { action: "pull" }                     -> { alerts: [{ id, title, body, created_at }] }  and marks them delivered
// Table: public.nava_phone_alerts (service role only).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = Deno.env.get('NAVA_NUEVOS_SECRET');
  if (!secret || req.headers.get('x-nava-secret') !== secret) return json({ error: 'Forbidden' }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  if (body.action === 'push') {
    const key = String(body.key || '').trim(), title = String(body.title || '').trim();
    if (!key || !title) return json({ error: 'key and title are required' }, 400);
    const { error } = await db.from('nava_phone_alerts').insert({ key, title, body: String(body.body || '') });
    if (error && error.code === '23505') return json({ ok: true, duplicate: true });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, duplicate: false });
  }

  if (body.action === 'pull') {
    const { data, error } = await db.from('nava_phone_alerts').select('id, title, body, created_at')
      .is('delivered_at', null).order('id').limit(20);
    if (error) return json({ error: error.message }, 500);
    const ids = (data || []).map((a) => a.id);
    if (ids.length) {
      const { error: e2 } = await db.from('nava_phone_alerts').update({ delivered_at: new Date().toISOString() }).in('id', ids);
      if (e2) return json({ error: e2.message }, 500);
    }
    return json({ alerts: data || [] });
  }

  return json({ error: 'Unknown action' }, 400);
});
