/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// EMN - alumnos-nuevos Edge Function (read-only)
//
// Answers one question for NAVA: which rows of Airtable "Students Info" are not yet on the site (table alumnos)?
// NAVA's hub calls it every few minutes; when there is a new one it asks the Coordinator agent to copy it to the site.
// It never writes anything.
//
// Auth: header `x-nava-secret` must equal the secret NAVA_NUEVOS_SECRET (no user session: verify_jwt = false).
// Uses the same Airtable secrets as airtable-sync (AIRTABLE_TOKEN, AIRTABLE_BASE_ID, AIRTABLE_TABLE).
// Response: { nuevos: [{ id: "recXXXX", nombre: "...", creado: "ISO date", cellValuesByFieldId: {...all fields...} }] }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const NAME_FIELD = 'fldYPJ5judg2cESP3';  // Students Info > Name

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = Deno.env.get('NAVA_NUEVOS_SECRET');
  if (!secret || req.headers.get('x-nava-secret') !== secret) return json({ error: 'Forbidden' }, 403);

  const token = Deno.env.get('AIRTABLE_TOKEN');
  const base = Deno.env.get('AIRTABLE_BASE_ID');
  if (!token || !base) return json({ error: 'Airtable secrets missing' }, 500);
  const table = Deno.env.get('AIRTABLE_TABLE') || 'Students Info';
  const api = `https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}`;

  const records: { id: string; nombre: string; creado: string; cellValuesByFieldId: Record<string, unknown> }[] = [];
  let offset = '';
  do {
    const r = await fetch(`${api}?pageSize=100&returnFieldsByFieldId=true${offset ? `&offset=${offset}` : ''}`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return json({ error: `Airtable ${r.status}: ${(await r.text()).slice(0, 200)}` }, 502);
    const page = await r.json();
    for (const rec of page.records) {
      const nombre = String(rec.fields?.[NAME_FIELD] ?? '').trim();
      if (nombre) records.push({ id: rec.id, nombre, creado: rec.createdTime, cellValuesByFieldId: rec.fields || {} });
    }
    offset = page.offset || '';
  } while (offset);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await admin.from('alumnos').select('airtable_id').not('airtable_id', 'is', null);
  if (error) return json({ error: error.message }, 500);
  const known = new Set((data || []).map((r: { airtable_id: string }) => r.airtable_id));

  return json({ nuevos: records.filter((r) => !known.has(r.id)) });
});
