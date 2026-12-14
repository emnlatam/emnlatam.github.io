/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// EMN — enviar-profe Edge Function
//
// Botón "Enviar al profe" (Comunidad > Alumnos > Editar, junto a cada clase). Solo admin.
// Envía por correo la ficha guardada del alumno (preguntas y respuestas) al profesor elegido para esa clase.
// Solo se envía con ese clic, nunca al guardar. No van datos de dinero ni los comentarios internos.
// Guarda la fecha en alumnos.datos._enviado_profe[curso].
//
// Secrets: RESEND_API_KEY, MAIL_FROM, MAIL_REPLY_TO.
// Deploy:  supabase functions deploy enviar-profe --project-ref gpoddvcrsdkpgfmyniqu
//
// POST { alumno_id, curso, profesor } -> { ok: true, correo, enviado } | { ok: false, error }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// Mismos nombres que _data/alumnos_campos.yml (sin costo, estado de pago ni comentarios).
const CAMPOS: [string, string][] = [
  ['instrumento', 'Instrumento'], ['edad', 'Edad'], ['pais', 'País'],
  ['fecha_aplicacion', 'Fecha de postulación a Berklee'], ['modalidad', 'Modalidad de aplicación'],
  ['anos_musica', 'Años tocando música'], ['academia', 'Academia de educación musical'],
  ['teoria', 'Nivel de teoría musical'], ['lectura', 'Nivel de lectura a primera vista'],
  ['improvisacion', 'Nivel de improvisación'], ['ingles', 'Nivel de inglés'], ['bgp', 'BGP'],
  ['video', 'Video de performance'], ['inicio', 'Fecha de inicio'], ['fin', 'Fecha de fin'],
];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'Missing Authorization header' }, 401);
  const url = Deno.env.get('SUPABASE_URL')!;
  const callerClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: userErr } = await callerClient.auth.getUser();
  if (userErr || !user) return json({ error: 'Invalid session' }, 401);
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: me } = await admin.from('students').select('role').eq('id', user.id).maybeSingle();
  if (me?.role !== 'admin') return json({ error: 'Not allowed' }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const curso = String(body.curso || '').trim(), profesor = String(body.profesor || '').trim();
  if (!curso || !profesor) return json({ ok: false, error: 'Elige el profesor de esa clase.' });
  const { data: al } = await admin.from('alumnos').select('id, nombre, correo, whatsapp, datos, clases_mes').eq('id', body.alumno_id).maybeSingle();
  if (!al) return json({ ok: false, error: 'No encontré a ese alumno.' });
  const { data: profs } = await admin.from('profesores').select('nombre, correo').eq('nombre', profesor).limit(1);
  const prof = profs?.[0];
  if (!prof?.correo) return json({ ok: false, error: `${profesor} no tiene correo guardado en Profesores.` });

  const key = Deno.env.get('RESEND_API_KEY');
  const mailFrom = Deno.env.get('MAIL_FROM') || '';
  if (!key || !mailFrom) return json({ ok: false, error: 'El correo no está configurado (faltan los secrets RESEND_API_KEY / MAIL_FROM).' });
  const from = `EMN <${(mailFrom.match(/<([^>]+)>/)?.[1] || mailFrom).trim()}>`;
  const replyTo = Deno.env.get('MAIL_REPLY_TO') || 'admisiones@emnlatam.com';

  const datos = al.datos || {};
  const porMes = al.clases_mes?.[curso];
  const filas: [string, string][] = [
    ['Alumno', al.nombre], ['Clase', curso], ['Clases por mes', porMes ? String(porMes) : ''],
    ['Correo del alumno', al.correo], ['Celular / WhatsApp', al.whatsapp],
    ...CAMPOS.map(([k, label]) => [label, datos[k]] as [string, string]),
  ].map(([l, v]) => [l, String(v ?? '').trim()] as [string, string]).filter(([, v]) => v);

  const valor = (v: string) => /^https?:\/\/\S+$/.test(v) ? `<a href="${esc(v)}" style="color:#c8102e">${esc(v)}</a>` : esc(v).replace(/\n/g, '<br>');
  const saludo = String(prof.nombre).trim().split(/\s+/)[0];
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:620px;margin:0 auto;padding:24px;font-size:15px;line-height:1.6">
<p>Hola ${esc(saludo)},</p>
<p>Te comparto la información de <strong>${esc(al.nombre)}</strong>, que tendrá contigo la clase de <strong>${esc(curso)}</strong>.</p>
<table style="border-collapse:collapse;width:100%">
${filas.map(([l, v]) => `<tr><td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;color:#4b5563;width:42%;vertical-align:top">${esc(l)}</td><td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-weight:600;vertical-align:top">${valor(v)}</td></tr>`).join('\n')}
</table>
<p>Saludos,<br>EMN</p>
</div></body></html>`;
  const text = `Hola ${saludo},\n\nTe comparto la información de ${al.nombre}, que tendrá contigo la clase de ${curso}.\n\n${filas.map(([l, v]) => `${l}: ${v}`).join('\n')}\n\nSaludos,\nEMN`;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [prof.correo], reply_to: replyTo, bcc: [replyTo], subject: `EMN: información de ${al.nombre} (${curso})`, html, text }),
  });
  if (!r.ok) return json({ ok: false, error: `Resend ${r.status}: ${(await r.text()).slice(0, 300)}` });

  const enviado = { profesor, at: new Date().toISOString() };
  await admin.from('alumnos').update({ datos: { ...datos, _enviado_profe: { ...(datos._enviado_profe || {}), [curso]: enviado } } }).eq('id', al.id);
  return json({ ok: true, correo: prof.correo, enviado });
});
