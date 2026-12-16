/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 */
// EMN — confirmacion-email: envía al alumno el PDF de confirmación de pago generado en /invoices → Finanzas. Solo admin.
// Mismos secrets que mock-audition-report (RESEND_API_KEY, MAIL_FROM, MAIL_REPLY_TO).
// Deploy:  supabase functions deploy confirmacion-email --project-ref gpoddvcrsdkpgfmyniqu
//
// POST { correo, nombre, numero, monto, filename, pdf (base64) } -> { ok: true } | { ok: false, error }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const CALENDLY = 'https://calendly.com/emnperu/30min';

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
  if (me?.role !== 'admin') return json({ error: 'Admins only' }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  const correo = String(body?.correo ?? '').trim();
  const nombre = String(body?.nombre ?? '').trim().slice(0, 120);
  const numero = String(body?.numero ?? '').trim().slice(0, 20);
  const monto = String(body?.monto ?? '').trim().slice(0, 40);
  const pdf = String(body?.pdf ?? '');
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(correo)) return json({ ok: false, error: 'El correo no es válido.' });
  // "JVBERi" = "%PDF-" en base64; tope ~7 MB
  if (!pdf.startsWith('JVBERi') || pdf.length > 10_000_000) return json({ ok: false, error: 'El PDF no es válido o pesa demasiado.' });

  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('MAIL_FROM');
  if (!key || !from) return json({ ok: false, error: 'El correo no está configurado (faltan los secrets RESEND_API_KEY / MAIL_FROM).' });

  const filename = String(body?.filename || 'Confirmacion-EMN.pdf').replace(/[^\w.\-]+/g, '_');
  const pila = nombre.split(' ')[0] || 'alumno';
  const parrafos = [
    `Recibimos tu pago de ${monto} (invoice ${numero}). Tu cupo queda confirmado.`,
    'En el PDF adjunto tienes tu constancia de pago con el detalle de tu programa.',
    'El siguiente paso es reservar la fecha de tu sesión de coordinación y planeación de cursos. ¡Bienvenido a EMN!',
  ];
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f5f6;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:10px;overflow:hidden;border:1px solid #d8dbdf">
    <div style="background:#c8102e;color:#fff;padding:18px 24px;font-size:18px;font-weight:700">Confirmamos tu pago</div>
    <div style="padding:24px;line-height:1.55;font-size:15px">
      <p style="margin:0 0 14px">¡Hola ${esc(pila)}!</p>
      ${parrafos.map((p) => `<p style="margin:0 0 14px">${esc(p)}</p>`).join('')}
      <p style="margin:22px 0 0"><a href="${CALENDLY}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:8px">Reservar mi sesión</a></p>
      <p style="margin:22px 0 0">Saludos cordiales,</p>
      <p style="margin:14px 0 0"><strong>Maria Gracia Bustamante</strong><br>
      Secretaria | EMN<br>
      admisiones@emnlatam.com · (+51) 986 658 866<br>
      <a href="https://emnlatam.com" style="color:#c8102e">emnlatam.com</a></p>
    </div>
  </div>
</div></body></html>`;
  const text = `¡Hola ${pila}!

${parrafos.join('\n\n')}

Reserva tu sesión: ${CALENDLY}

Saludos cordiales,

Maria Gracia Bustamante
Secretaria | EMN
admisiones@emnlatam.com · (+51) 986 658 866
emnlatam.com`;

  const payload: Record<string, unknown> = {
    from, to: [correo], bcc: ['admisiones@emnlatam.com'], subject: `${pila}, confirmamos tu pago (${numero})`, html,
    text,
    attachments: [{ filename, content: pdf }],
  };
  const reply = Deno.env.get('MAIL_REPLY_TO');
  if (reply) payload.reply_to = reply;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return json({ ok: false, error: `Resend ${r.status}: ${(await r.text()).slice(0, 300)}` });
  return json({ ok: true });
});
