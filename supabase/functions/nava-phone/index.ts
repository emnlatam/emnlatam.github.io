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
// POST { action: "note_get" }                 -> { text, version, updated_at }   (the shared phone <-> PC note)
// POST { action: "note_set", text, version }  -> { ok, version } | 409 { text, version } if someone saved in between
// POST { action: "todo_add", title }                  -> { ok }   (queued until the PC hub picks it up)
// POST { action: "approvals_get" }                    -> { approvals, seen_at }   (seen_at: last time the hub checked in)
// POST { action: "decide", id, decision, reply? }     -> { ok }   (queued the same way)
// POST { action: "hub_sync", approvals, done: [ids] } -> { inbox: [{ id, kind, payload }] }   (only the hub calls it)
// Tables: public.nava_phone_alerts, _note, _state, _inbox (service role only).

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

  if (body.action === 'note_get' || body.action === 'note_set') {
    const read = () => db.from('nava_phone_note').select('text, version, updated_at').eq('id', 1).single();
    if (body.action === 'note_set') {
      if (typeof body.text !== 'string' || !Number.isInteger(body.version)) return json({ error: 'text and version are required' }, 400);
      const { data, error } = await db.from('nava_phone_note')
        .update({ text: body.text, version: body.version + 1, updated_at: new Date().toISOString() })
        .eq('id', 1).eq('version', body.version).select('version');
      if (error) return json({ error: error.message }, 500);
      if (data?.length) return json({ ok: true, version: data[0].version });
    }
    const { data, error } = await read();
    if (error) return json({ error: error.message }, 500);
    return json(data, body.action === 'note_set' ? 409 : 200);
  }

  if (body.action === 'todo_add' || body.action === 'decide') {
    let kind = 'todo', payload: Record<string, string>;
    if (body.action === 'todo_add') {
      const title = String(body.title || '').trim();
      if (!title) return json({ error: 'title is required' }, 400);
      payload = { title };
    } else {
      const id = String(body.id || '').trim();
      if (!id || !['accept', 'deny'].includes(body.decision)) return json({ error: 'id and decision are required' }, 400);
      kind = 'decision';
      payload = { id, decision: body.decision, reply: String(body.reply || '') };
    }
    const { error } = await db.from('nava_phone_inbox').insert({ kind, payload });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === 'approvals_get') {
    const state = await db.from('nava_phone_state').select('approvals, updated_at').eq('id', 1).single();
    const queued = await db.from('nava_phone_inbox').select('payload').eq('kind', 'decision').is('done_at', null);
    if (state.error || queued.error) return json({ error: (state.error || queued.error)!.message }, 500);
    const answered = new Set((queued.data || []).map((q) => q.payload.id));
    const approvals = (state.data.approvals as any[]).filter((a) => !answered.has(a.id));
    return json({ approvals, seen_at: state.data.updated_at });
  }

  if (body.action === 'hub_sync') {
    if (!Array.isArray(body.approvals) || !Array.isArray(body.done)) return json({ error: 'approvals and done are required' }, 400);
    const now = new Date().toISOString();
    if (body.done.length) {
      const { error } = await db.from('nava_phone_inbox').update({ done_at: now }).in('id', body.done);
      if (error) return json({ error: error.message }, 500);
    }
    const saved = await db.from('nava_phone_state').update({ approvals: body.approvals, updated_at: now }).eq('id', 1);
    if (saved.error) return json({ error: saved.error.message }, 500);
    const { data, error } = await db.from('nava_phone_inbox').select('id, kind, payload').is('done_at', null).order('id').limit(50);
    if (error) return json({ error: error.message }, 500);
    return json({ inbox: data || [] });
  }

  return json({ error: 'Unknown action' }, 400);
});
