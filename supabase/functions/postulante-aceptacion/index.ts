/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// EMN — postulante-aceptacion Edge Function
//
// Botón "Enviar correo de aceptación" (Comunidad > Alumnos, tarjeta de un postulante). Solo admin/profesor.
// 1) Crea el link personal de reserva del postulante (alumnos.reserva_token) si no lo tiene y empieza su plazo
//    (alumnos.invitado_at = ahora; los días salen de mock_config.dias_ventana).
// 2) Envía el correo de aceptación (filtro 2) desde admisiones, firmado por Maria Gracia, con su link personal.
// 3) Guarda alumnos.aceptacion_enviada_at.
//
// Usa los mismos secrets que mock-audition-email (RESEND_API_KEY, MAIL_FROM, MAIL_REPLY_TO).
// Deploy:  supabase functions deploy postulante-aceptacion --project-ref gpoddvcrsdkpgfmyniqu
//
// POST { alumno_id } -> { ok: true, link } | { ok: false, error }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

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
  if (me?.role !== 'admin' && me?.role !== 'professor') return json({ error: 'Not allowed' }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const { data: al } = await admin.from('alumnos').select('id, nombre, correo, reserva_token').eq('id', body.alumno_id).maybeSingle();
  if (!al) return json({ ok: false, error: 'No encontré a ese postulante.' });
  if (!al.correo) return json({ ok: false, error: `${al.nombre} no tiene correo guardado: agrégalo con Editar.` });

  const key = Deno.env.get('RESEND_API_KEY');
  const mailFrom = Deno.env.get('MAIL_FROM') || '';
  if (!key || !mailFrom) return json({ ok: false, error: 'El correo no está configurado (faltan los secrets RESEND_API_KEY / MAIL_FROM).' });
  // Remitente: el mismo buzón verificado de MAIL_FROM, con el nombre de Maria Gracia.
  const addr = (mailFrom.match(/<([^>]+)>/)?.[1] || mailFrom).trim();
  const from = `Maria Gracia Bustamante <${addr}>`;
  const replyTo = Deno.env.get('MAIL_REPLY_TO') || 'admisiones@emnlatam.com';

  const token = al.reserva_token || crypto.randomUUID();
  const { data: cfg } = await admin.from('mock_config').select('dias_ventana').eq('id', 1).maybeSingle();
  const dias = cfg?.dias_ventana ?? 8;
  const upd = await admin.from('alumnos').update({ reserva_token: token, invitado_at: new Date().toISOString() }).eq('id', al.id);
  if (upd.error) return json({ ok: false, error: 'No se pudo crear el link: ' + upd.error.message });
  const link = `https://emnlatam.com/simulacro?r=${token}`;

  const nombre = esc(String(al.nombre).trim().split(/\s+/)[0]);
  const a = (href: string, txt: string) => `<a href="${href}" style="color:#c8102e;font-weight:600">${txt}</a>`;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:620px;margin:0 auto;padding:24px;font-size:15px;line-height:1.6">
<p>Hola ${nombre},</p>
<p>¡Buenas noticias! Revisamos tu perfil y has sido aceptado para continuar con tu aplicación y tener como maestros a exalumnos y alumnos becados de Berklee desde Boston.</p>
<p>El siguiente paso es una audición virtual con el director Daniel Dávila. Dura 30 minutos, por Google Meet, y es igual a una audición de Berklee. Únicamente la entrevista es en inglés:</p>
<ul style="padding-left:20px">
<li><strong>Pieza preparada:</strong> una pieza de al menos 3 minutos que muestre lo mejor de tu técnica de instrumento.</li>
<li><strong>Lectura a primera vista:</strong> ejercicios de fáciles a difíciles. ${a('https://emnlatam.com/sight-melody', 'Practica aquí')}</li>
<li><strong>Ear training:</strong> repetición y reconocimiento de melodía, ritmo y armonía. ${a('https://emnlatam.com/sight-melody', 'Practica aquí')}</li>
<li><strong>Improvisación</strong> sobre una pista de ${a('https://emnlatam.com/improvisation-lab', 'aquí')}</li>
<li><strong>Entrevista:</strong> tu historia, tus metas y por qué quieres estudiar música. ${a('https://emnlatam.com/interview-prep', 'Practica aquí')}</li>
</ul>
<p>Aquí tienes toda la información de tu audición, cómo prepararte y las preguntas frecuentes: ${a('https://emnlatam.com/simulacro', 'emnlatam.com/simulacro')}</p>
<p><strong>¿Por qué es necesario?</strong><br>Esta audición nos ayuda a definir el costo de tu programa según qué tan cerca o lejos estás del nivel necesario para ingresar y, potencialmente, ganar una beca. Con ella sabremos exactamente en qué nivel estás en cada área y armaremos tu camino según eso: qué trabajar primero, con qué clases y a qué ritmo. Así no pierdes tiempo en lo que ya dominas y llegas a tu audición, y a la posibilidad de una beca, con lo que realmente te evalúan bien trabajado.</p>
<p style="margin:22px 0 6px"><a href="${link}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:6px">Elige tu horario aquí</a></p>
<p style="margin:0 0 14px;font-size:13.5px;color:#4b5563">Tu reserva tiene que hacerse dentro de los próximos ${dias} días. Al reservar te llega la confirmación con el link de la llamada. Con ese mismo link puedes cambiar tu horario.</p>
<p>Saludos,<br>Maria Gracia Bustamante<br>Secretaria | EMN</p>
</div></body></html>`;
  const text = `Hola ${String(al.nombre).trim().split(/\s+/)[0]},

¡Buenas noticias! Revisamos tu perfil y has sido aceptado para continuar con tu aplicación y tener como maestros a exalumnos y alumnos becados de Berklee desde Boston.

El siguiente paso es una audición virtual con el director Daniel Dávila. Dura 30 minutos, por Google Meet, y es igual a una audición de Berklee. Únicamente la entrevista es en inglés:

- Pieza preparada: una pieza de al menos 3 minutos que muestre lo mejor de tu técnica de instrumento.
- Lectura a primera vista: ejercicios de fáciles a difíciles. Practica aquí: https://emnlatam.com/sight-melody
- Ear training: repetición y reconocimiento de melodía, ritmo y armonía. Practica aquí: https://emnlatam.com/sight-melody
- Improvisación sobre una pista de aquí: https://emnlatam.com/improvisation-lab
- Entrevista: tu historia, tus metas y por qué quieres estudiar música. Practica aquí: https://emnlatam.com/interview-prep

Toda la información de tu audición: https://emnlatam.com/simulacro

¿Por qué es necesario?
Esta audición nos ayuda a definir el costo de tu programa según qué tan cerca o lejos estás del nivel necesario para ingresar y, potencialmente, ganar una beca. Con ella sabremos exactamente en qué nivel estás en cada área y armaremos tu camino según eso: qué trabajar primero, con qué clases y a qué ritmo. Así no pierdes tiempo en lo que ya dominas y llegas a tu audición, y a la posibilidad de una beca, con lo que realmente te evalúan bien trabajado.

Elige tu horario aquí (tu reserva tiene que hacerse dentro de los próximos ${dias} días): ${link}
Al reservar te llega la confirmación con el link de la llamada. Con ese mismo link puedes cambiar tu horario.

Saludos,
Maria Gracia Bustamante
Secretaria | EMN`;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [al.correo], reply_to: replyTo, bcc: [replyTo],   // copia a admisiones para tener el registro
      subject: 'EMN: ¡Fuiste aceptado para continuar con tu aplicación!', html, text,
    }),
  });
  if (!r.ok) return json({ ok: false, error: `Resend ${r.status}: ${(await r.text()).slice(0, 300)}` });

  await admin.from('alumnos').update({ aceptacion_enviada_at: new Date().toISOString() }).eq('id', al.id);
  return json({ ok: true, link });
});
