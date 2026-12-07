/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// EMN — mock-audition-email Edge Function
//
// Envía al alumno el correo de confirmación de su slot del Berklee Mock Audition
// (fecha, hora Perú, link de la llamada e instrucciones). La llaman admin/profesor (al agendar) o el propio
// alumno dueño del slot (al reservar él mismo).
//
// Secrets necesarios (una sola vez; la clave sale de resend.com → API Keys, y el dominio debe estar verificado):
//   supabase secrets set RESEND_API_KEY=re_... MAIL_FROM="EMN <admisiones@mail.emnlatam.com>" MAIL_REPLY_TO=admisiones@emnlatam.com --project-ref gpoddvcrsdkpgfmyniqu
//
// Deploy:  supabase functions deploy mock-audition-email --project-ref gpoddvcrsdkpgfmyniqu
//
// POST { slot_id } -> { ok: true } | { ok: false, error }   (los fallos "esperables" vuelven con 200 y ok:false)
// POST { slot_id, token } -> igual, sin sesión: el postulante que reservó con su link personal (/simulacro?r=token).
// POST { action: 'cancel', token } -> el postulante cancela: borra su evento de Google Calendar (la fila la borra la RPC).
//
// Postulantes: además se crea un evento en Google Calendar (emnlatam@gmail.com, calendario principal) con Daniel
// (ddavilaxr@gmail.com) y el postulante como invitados y el link de la llamada, para que suene la alarma de Nava Cel.
// Usa los secrets de google-calendar-sync (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN).
//
// Postulantes: al reservar también se PROGRAMA el correo de recordatorio del mismo día (4 h antes, nunca antes de las
// 7:00 a. m. Lima). Va por Zoho (envío programado desde admisiones@emnlatam.com) si están los secrets ZOHO_CLIENT_ID,
// ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN (scope ZohoMail.messages.ALL), ZOHO_ACCOUNT_ID [, ZOHO_DOMAIN]; si no, por
// Resend con scheduled_at. Se guarda en mock_slots.recordatorio_id / recordatorio_via y se anula al cancelar.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// h:mm con a. m./p. m.; recibe minutos del día (p. ej. 11*60+30)
const DANIEL = 'ddavilaxr@gmail.com';
const p2 = (n: number) => String(n).padStart(2, '0');
// fecha + minutos del día -> "YYYY-MM-DDTHH:MM:00" (hora Lima, va con timeZone aparte)
const local = (fecha: string, t: number) => {
  const [y, m, d] = fecha.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d, 0, t));
  return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())}T${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}:00`;
};
async function gToken(): Promise<string> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID')!, client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
      refresh_token: Deno.env.get('GOOGLE_REFRESH_TOKEN')!, grant_type: 'refresh_token',
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('Google token: ' + JSON.stringify(j).slice(0, 200));
  return j.access_token;
}
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
async function gDelete(id: string) {
  const r = await fetch(`${CAL}/${id}?sendUpdates=none`, { method: 'DELETE', headers: { Authorization: `Bearer ${await gToken()}` } });
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`Google ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ---- Recordatorio programado ----
const ZDOM = () => Deno.env.get('ZOHO_DOMAIN') || 'zoho.com';
const zohoOk = () => ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN', 'ZOHO_ACCOUNT_ID'].every((k) => !!Deno.env.get(k));
async function zToken(): Promise<string> {
  const q = new URLSearchParams({ refresh_token: Deno.env.get('ZOHO_REFRESH_TOKEN')!, client_id: Deno.env.get('ZOHO_CLIENT_ID')!,
    client_secret: Deno.env.get('ZOHO_CLIENT_SECRET')!, grant_type: 'refresh_token' });
  const r = await fetch(`https://accounts.${ZDOM()}/oauth/v2/token?${q}`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(`Zoho token ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token;
}
async function cancelarRecordatorio(id: string, via: string) {
  if (via === 'resend') {
    const r = await fetch(`https://api.resend.com/emails/${id}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}` } });
    if (!r.ok && r.status !== 404) throw new Error(`Resend cancel ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return;
  }
  // Zoho: el programado queda en la carpeta de salida; se busca la carpeta y se borra el mensaje.
  const tk = await zToken(), acc = Deno.env.get('ZOHO_ACCOUNT_ID'), H = { Authorization: `Zoho-oauthtoken ${tk}` };
  const f = await (await fetch(`https://mail.${ZDOM()}/api/accounts/${acc}/folders`, { headers: H })).json();
  const carpetas = (f.data || []).filter((x: any) => /outbox|schedul|programad|salida/i.test(`${x.folderType} ${x.folderName}`));
  for (const c of carpetas) {
    const r = await fetch(`https://mail.${ZDOM()}/api/accounts/${acc}/folders/${c.folderId}/messages/${id}`, { method: 'DELETE', headers: H });
    if (r.ok) return;
  }
  throw new Error('Zoho: no pude borrar el recordatorio programado ' + id);
}

const hora12 = (t: number) => { const h = Math.floor(t / 60) % 24, m = t % 60; return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization') || '';
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }

  // ---- Cancelación del postulante: borrar su evento de Google antes de que la RPC borre el slot ----
  if (body.action === 'cancel') {
    const tk = typeof body.token === 'string' && /^[0-9a-f-]{36}$/i.test(body.token) ? body.token : null;
    if (!tk) return json({ error: 'Not allowed' }, 403);
    const { data: own } = await admin.from('alumnos').select('id').eq('reserva_token', tk).maybeSingle();
    if (!own) return json({ error: 'Not allowed' }, 403);
    const { data: sl } = await admin.from('mock_slots').select('id, google_event_id, recordatorio_id, recordatorio_via').eq('alumno_id', own.id);
    const errs: string[] = [];
    for (const x of sl || []) {
      if (x.google_event_id) {
        try { await gDelete(x.google_event_id); await admin.from('mock_slots').update({ google_event_id: null }).eq('id', x.id); }
        catch (e) { errs.push(String((e as Error).message || e)); }
      }
      if (x.recordatorio_id) {
        try { await cancelarRecordatorio(x.recordatorio_id, x.recordatorio_via); await admin.from('mock_slots').update({ recordatorio_id: null }).eq('id', x.id); }
        catch (e) { errs.push(String((e as Error).message || e)); }
      }
    }
    return json({ ok: !errs.length, errores: errs });
  }

  const { data: slot } = await admin.from('mock_slots').select('*').eq('id', body.slot_id).maybeSingle();
  if (!slot) return json({ ok: false, error: 'No encontré ese slot.' });

  const token = typeof body.token === 'string' && /^[0-9a-f-]{36}$/i.test(body.token) ? body.token : null;
  if (token) {
    // Postulante sin cuenta: el token debe ser el de la persona dueña del slot.
    const { data: own } = await admin.from('alumnos').select('id').eq('reserva_token', token).maybeSingle();
    if (!own || own.id !== slot.alumno_id) return json({ error: 'Not allowed' }, 403);
  } else {
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'Missing Authorization header' }, 401);
    const callerClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !user) return json({ error: 'Invalid session' }, 401);
    const { data: me } = await admin.from('students').select('role').eq('id', user.id).maybeSingle();
    const isStaff = me?.role === 'admin' || me?.role === 'professor';
    if (!isStaff && slot.student_id !== user.id) return json({ error: 'Not allowed' }, 403);
  }

  const { data: al } = await admin.from('alumnos').select('nombre, correo, postulante, reserva_token').eq('id', slot.alumno_id).maybeSingle();
  if (!al?.correo) return json({ ok: false, error: `${al?.nombre || 'El alumno'} no tiene correo guardado: agrégalo en Comunidad.` });

  // Link de la llamada: el de esa fecha; si no hay, el de Mock Audition del Calendario.
  const { data: f } = await admin.from('mock_fechas').select('link').eq('fecha', slot.fecha).maybeSingle();
  let link = f?.link as string | undefined;
  if (!link && al.postulante) {
    const { data: cfg } = await admin.from('mock_config').select('link_postulantes').eq('id', 1).maybeSingle();
    link = cfg?.link_postulantes || undefined;
  }
  if (!link) {
    const { data: m } = await admin.from('cursos_meet').select('link').eq('curso', 'Mock Audition').maybeSingle();
    link = m?.link;
  }
  if (!link || !/^https?:\/\//i.test(link)) return json({ ok: false, error: 'Falta el link de la llamada de esa fecha.' });

  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('MAIL_FROM');
  if (!key || !from) return json({ ok: false, error: 'El correo no está configurado (faltan los secrets RESEND_API_KEY / MAIL_FROM).' });

  const [y, mo, d] = String(slot.fecha).split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const fecha = `${DIAS[dow]} ${d} de ${MESES[mo - 1]} de ${y}`;
  const t0 = slot.hora * 60 + (slot.minuto || 0), dur = slot.duracion || 60;
  const inicio = hora12(t0), fin = hora12(t0 + dur);
  // Postulantes: audición de admisión (30 min, solo la entrevista en inglés), sin cuenta en la web.
  const post = !!al.postulante;
  const titulo = post ? 'Tu audición con EMN' : 'Berklee Mock Audition · EMN';
  const nombreEv = post ? 'audición con EMN' : 'Berklee Mock Audition';
  const prepHtml = post
    ? `Para prepararte: <a href="https://emnlatam.com/sight-melody" style="color:#c8102e">lectura y ear training</a>, <a href="https://emnlatam.com/improvisation-lab" style="color:#c8102e">improvisación</a> y <a href="https://emnlatam.com/interview-prep" style="color:#c8102e">entrevista</a>. Recuerda que la audición dura ${dur} minutos; únicamente la entrevista es en inglés. Toda la información: <a href="https://emnlatam.com/simulacro" style="color:#c8102e">emnlatam.com/simulacro</a>.${al.reserva_token ? ` Para cambiar tu horario usa <a href="https://emnlatam.com/simulacro?r=${al.reserva_token}" style="color:#c8102e">tu link personal</a>.` : ''}`
    : `Encuentra cómo prepararte, qué tener listo y las preguntas frecuentes en <a href="https://emnlatam.com/mock-audition" style="color:#c8102e">emnlatam.com/mock-audition</a> (con tu cuenta).`;
  const prepText = post
    ? `Para prepararte: https://emnlatam.com/sight-melody · https://emnlatam.com/improvisation-lab · https://emnlatam.com/interview-prep (la audición dura ${dur} minutos; únicamente la entrevista es en inglés). Información: https://emnlatam.com/simulacro${al.reserva_token ? `\nCambiar tu horario: https://emnlatam.com/simulacro?r=${al.reserva_token}` : ''}`
    : 'Cómo prepararte: https://emnlatam.com/mock-audition';
  const nombre = esc(al.nombre.split(' ')[0]);
  const safeLink = esc(link);

  // ---- Postulante: evento en Google Calendar con Daniel invitado (alarma de Nava Cel). No frena el correo si falla. ----
  let gcal: string | null = null;
  if (post && !slot.google_event_id) {
    try {
      const nom = String(al.nombre).replace(/:+$/, '').trim();
      const r = await fetch(`${CAL}?sendUpdates=none`, {
        method: 'POST', headers: { Authorization: `Bearer ${await gToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: `Audición EMN — ${nom}`,
          location: link,
          description: `Audición de admisión (postulante), ${dur} min, solo la entrevista en inglés.\nVideollamada: ${link}\nCorreo: ${al.correo}\nEvaluar en https://emnlatam.com/mock-audition`,
          start: { dateTime: local(String(slot.fecha), t0), timeZone: 'America/Lima' },
          end: { dateTime: local(String(slot.fecha), t0 + dur), timeZone: 'America/Lima' },
          attendees: [{ email: DANIEL }, { email: String(al.correo).trim() }],
          reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 60 }, { method: 'popup', minutes: 10 }] },
        }),
      });
      const ev = await r.json();
      if (!r.ok) throw new Error(`Google ${r.status}: ${JSON.stringify(ev).slice(0, 200)}`);
      await admin.from('mock_slots').update({ google_event_id: ev.id }).eq('id', slot.id);
      gcal = ev.id;
    } catch (e) { console.error('google calendar', e); gcal = 'error: ' + String((e as Error).message || e); }
  }

  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f5f6;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:10px;overflow:hidden;border:1px solid #d8dbdf">
    <div style="background:#c8102e;color:#fff;padding:18px 24px;font-size:18px;font-weight:700">${titulo}</div>
    <div style="padding:24px;line-height:1.55;font-size:15px">
      <p style="margin:0 0 14px">Hola ${nombre},</p>
      <p style="margin:0 0 14px">Tu horario de <strong>${nombreEv}</strong> está confirmado:</p>
      <div style="background:#fce9eb;border-radius:8px;padding:14px 16px;margin:0 0 18px">
        <div style="font-size:17px;font-weight:700;text-transform:capitalize">${esc(fecha)}</div>
        <div style="font-size:17px;margin-top:2px">${inicio} – ${fin} <span style="color:#4b5563;font-size:14px">(hora de Perú)</span></div>
      </div>
      <p style="margin:0 0 18px"><a href="${safeLink}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:6px">Entrar a la llamada</a></p>
      <p style="margin:0 0 6px"><strong>Importante:</strong></p>
      <ul style="margin:0 0 14px;padding-left:20px">
        <li>Conéctate unos minutos antes de tu hora.</li>
        <li>Sé puntual: pasada la hora de tu slot (${fin}, hora de Perú) <strong>no podremos evaluarte</strong>.</li>
        <li>Ten tu instrumento afinado, tu partitura y tu backing track listos, y prueba cámara y audio antes de entrar.</li>
      </ul>
      <p style="margin:0 0 14px">${prepHtml}</p>
      <p style="margin:0">¡Nos vemos ahí!<br>Equipo EMN</p>
    </div>
  </div>
</div></body></html>`;
  const text = `Hola ${al.nombre.split(' ')[0]},\n\nTu horario de ${nombreEv} está confirmado:\n${fecha}, ${inicio} – ${fin} (hora de Perú)\n\nLlamada: ${link}\n\nImportante: conéctate unos minutos antes. Pasada la hora de tu slot (${fin}, hora de Perú) no podremos evaluarte.\n\n${prepText}\n\nEquipo EMN`;

  const payload: Record<string, unknown> = {
    from, to: [al.correo], subject: `Tu slot ${post ? 'de tu audición con EMN' : 'del Berklee Mock Audition'}: ${DIAS[dow]} ${d}/${mo}, ${inicio} (hora de Perú)`, html, text,
  };
  const reply = Deno.env.get('MAIL_REPLY_TO');
  if (reply) payload.reply_to = reply;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return json({ ok: false, error: `Resend ${r.status}: ${(await r.text()).slice(0, 300)}` });

  await admin.from('mock_slots').update({ correo_enviado: true }).eq('id', slot.id);

  // ---- Postulante: programar el recordatorio del mismo día ----
  let recordatorio: string | null = null;
  if (post && !slot.recordatorio_id) {
    const envioMin = Math.min(Math.max(t0 - 240, 7 * 60), t0 - 30);              // minutos del día, hora Lima
    const [yy, mm, dd] = String(slot.fecha).split('-').map(Number);
    const envio = new Date(Date.UTC(yy, mm - 1, dd, 5, envioMin));                // Lima = UTC-5
    if (envio.getTime() < Date.now() + 10 * 60e3) recordatorio = 'no: la audición es muy pronto';
    else {
      const nom1 = String(al.nombre).trim().split(/\s+/)[0];
      const cambiar = al.reserva_token ? `https://emnlatam.com/simulacro?r=${al.reserva_token}` : null;
      const rHtml = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111;max-width:560px">
<p>Hola ${esc(nom1)},</p>
<p>Te recordamos que <strong>hoy</strong> es tu audición virtual con el director Daniel Dávila:</p>
<p style="background:#fce9eb;border-radius:8px;padding:14px 16px"><strong style="font-size:17px">${inicio} – ${fin}</strong> <span style="color:#4b5563">(hora de Perú)</span><br><span style="color:#4b5563;font-size:14px">${dur} minutos · solo la entrevista en inglés · Google Meet</span></p>
<p><a href="${safeLink}" style="display:inline-block;background:#c8102e;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:6px">Entrar a la llamada</a></p>
<p style="margin-bottom:4px"><strong>Antes de entrar:</strong></p>
<ul style="padding-left:20px;margin-top:0"><li>Conéctate unos minutos antes de tu hora; pasada tu hora no podremos evaluarte.</li><li>Ten tu instrumento afinado y tu pieza preparada lista.</li><li>Prueba cámara y audio, y busca un lugar tranquilo.</li></ul>
<p>Toda la información: <a href="https://emnlatam.com/simulacro" style="color:#c8102e">emnlatam.com/simulacro</a>.${cambiar ? ` Si no puedes asistir, cambia tu horario con <a href="${cambiar}" style="color:#c8102e">tu link personal</a>.` : ''}</p>
<p>¡Mucho éxito!<br>Maria Gracia Bustamante<br>Secretaria | EMN</p></div>`;
      const rSubject = `Hoy es tu audición con EMN: ${inicio} (hora de Perú)`;
      try {
        let id = '', via = '';
        if (zohoOk()) {
          const tk = await zToken();
          const st = `${p2(mm)}/${p2(dd)}/${yy} ${p2(Math.floor(envioMin / 60))}:${p2(envioMin % 60)}:00`;
          const r = await fetch(`https://mail.${ZDOM()}/api/accounts/${Deno.env.get('ZOHO_ACCOUNT_ID')}/messages`, {
            method: 'POST', headers: { Authorization: `Zoho-oauthtoken ${tk}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fromAddress: 'Maria Gracia Bustamante <admisiones@emnlatam.com>', toAddress: al.correo, subject: rSubject,
              content: rHtml, mailFormat: 'html', isSchedule: true, scheduleType: 6, timeZone: 'America/Lima', scheduleTime: st }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(`Zoho ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
          id = String(j.data?.messageId || ''); via = 'zoho';
        } else {
          const addr = (from.match(/<([^>]+)>/)?.[1] || from).trim();
          const r = await fetch('https://api.resend.com/emails', {
            method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: `Maria Gracia Bustamante <${addr}>`, to: [al.correo], reply_to: reply || 'admisiones@emnlatam.com',
              subject: rSubject, html: rHtml, scheduled_at: envio.toISOString() }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(`Resend ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
          id = String(j.id || ''); via = 'resend';
        }
        await admin.from('mock_slots').update({ recordatorio_id: id, recordatorio_via: via }).eq('id', slot.id);
        recordatorio = `${via} ${envio.toISOString()}`;
      } catch (e) { console.error('recordatorio', e); recordatorio = 'error: ' + String((e as Error).message || e); }
    }
  }
  return json({ ok: true, gcal, recordatorio });
});
