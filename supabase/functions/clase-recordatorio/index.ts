/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 */
// EMN — clase-recordatorio Edge Function
//
// Correo "Mañana es tu clase" para las clases de cursos de 1 clase al mes (alumnos.clases_mes[curso] = 1; no Mock Audition).
// Sale desde admisiones, firmado por Maria Gracia (bloque de firma copiado de Zoho), a las 10:00 a. m. de la hora DEL ALUMNO
// (alumnos.datos.zona, que sale de la Ciudad de su ficha en Comunidad; sin ciudad = Lima) del día anterior a la clase.
// Va al alumno, con copia al profesor del curso y al padre/madre si hay Supervisión de padres.
//
// MODO (tabla recordatorios_config): 'prueba' = TODO va solo a prueba_a, con aviso de a quién iría; 'real' = destinatarios reales.
// Cada (clase, modo) se envía una sola vez (tabla recordatorios_clase).
//
// Lo llama pg_cron cada hora con el header x-cron-key = recordatorios_config.cron_key (verify_jwt = false).
// POST {} -> revisa todo | { clase_id, forzar: true } -> manda ya ese recordatorio (en modo prueba solo a prueba_a).
// Secrets: correo por Zoho (ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, ZOHO_ACCOUNT_ID [, ZOHO_DOMAIN])
// o, si no están, Resend (RESEND_API_KEY, MAIL_FROM).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const LOGO = 'https://emnlatam.com/assets/img/emn-miniatura.png';
const MOCK = 'Mock Audition';
const HORA_ENVIO = 10;   // hora local del alumno

// Firma de Maria Gracia: mismo contenido que la firma guardada en Zoho (admisiones). El logo va desde la web.
const FIRMA = `<div style="margin-top:14px"><div><b>Maria Gracia Bustamante</b></div>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:small;color:#000">Secretaria | Escuela de Música y Negocios (EMN)</div>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:small"><a href="mailto:admisiones@emnperu.com" style="color:#000">admisiones@emnperu.com</a></div>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:small;color:#000">(+51) 986 658 866</div>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:small"><a href="https://academy.emnlatam.com/">https://academy.emnlatam.com/</a></div>
<div><img src="${LOGO}" alt="EMN logo miniatura" width="150" height="150" style="display:block;border:0"></div></div>`;

// ---- Zoho / Resend ----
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
async function enviar(to: string[], cc: string[], subject: string, html: string): Promise<string> {
  if (zohoOk()) {
    const tk = await zToken();
    const body: Record<string, unknown> = { fromAddress: 'Maria Gracia Bustamante <admisiones@emnlatam.com>', toAddress: to.join(','), subject, content: html, mailFormat: 'html' };
    if (cc.length) body.ccAddress = cc.join(',');
    const r = await fetch(`https://mail.${ZDOM()}/api/accounts/${Deno.env.get('ZOHO_ACCOUNT_ID')}/messages`, {
      method: 'POST', headers: { Authorization: `Zoho-oauthtoken ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Zoho ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
    return 'zoho';
  }
  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM');
  if (!key || !from) throw new Error('Correo sin configurar (faltan ZOHO_* o RESEND_API_KEY / MAIL_FROM).');
  const addr = (from.match(/<([^>]+)>/)?.[1] || from).trim();
  const payload: Record<string, unknown> = { from: `Maria Gracia Bustamante <${addr}>`, to, subject, html, reply_to: Deno.env.get('MAIL_REPLY_TO') || 'admisiones@emnlatam.com' };
  if (cc.length) payload.cc = cc;
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return 'resend';
}

// ---- tiempo ----
const LIMA_UTC = -5;   // Lima no cambia de horario
const instante = (fecha: string, hora: string) => { const [y, m, d] = fecha.split('-').map(Number), [hh, mm] = hora.split(':').map(Number); return Date.UTC(y, m - 1, d, hh - LIMA_UTC, mm); };
const parts = (ms: number, tz: string) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
  .formatToParts(new Date(ms)).map((x) => [x.type, x.value])) as Record<string, string>;
const diaLocal = (ms: number, tz: string) => { const p = parts(ms, tz); return Date.UTC(+p.year, +p.month - 1, +p.day) / 86400000; };   // días desde 1970 de la fecha local
const horaLocal = (ms: number, tz: string) => +parts(ms, tz).hour;
const validaTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: cfg } = await admin.from('recordatorios_config').select('modo, prueba_a, cron_key').eq('id', 1).maybeSingle();
  if (!cfg?.cron_key || req.headers.get('x-cron-key') !== cfg.cron_key) return json({ error: 'No autorizado' }, 401);
  let body: any = {}; try { body = await req.json(); } catch { /* sin cuerpo */ }

  const modo: 'prueba' | 'real' = cfg?.modo === 'real' ? 'real' : 'prueba';
  const pruebaA = String(cfg?.prueba_a || '').trim();
  if (modo === 'prueba' && !pruebaA) return json({ error: 'Modo prueba sin correo: llena recordatorios_config.prueba_a.' }, 500);

  const ahora = Date.now();
  let q = admin.from('clases').select('id, alumno_id, curso, fecha, hora, link');
  if (body.clase_id) q = q.eq('id', body.clase_id);
  else {
    const dia = (n: number) => new Date(ahora + n * 86400000).toISOString().slice(0, 10);
    q = q.gte('fecha', dia(-1)).lte('fecha', dia(3));   // margen por husos horarios
  }
  const { data: clases, error: qe } = await q;
  if (qe) return json({ error: qe.message }, 500);

  const [{ data: alumnos }, { data: profes }, { data: meets }] = await Promise.all([
    admin.from('alumnos').select('id, nombre, correo, activo, postulante, cursos, clases_mes, profes_curso, datos'),
    admin.from('profesores').select('nombre, correo'),
    admin.from('cursos_meet').select('curso, link'),
  ]);
  const alMap = new Map((alumnos || []).map((a: any) => [a.id, a]));
  const meetDe = new Map((meets || []).map((m: any) => [m.curso, m.link]));

  const out: any[] = [];
  for (const c of clases || []) {
    const a: any = alMap.get(c.alumno_id);
    if (!a || a.activo === false || c.curso === MOCK) continue;
    if (!body.forzar && a.clases_mes?.[c.curso] !== 1) continue;          // solo cursos de 1 clase al mes
    const tz = typeof a.datos?.zona === 'string' && validaTz(a.datos.zona) ? a.datos.zona : 'America/Lima';
    const ms = instante(String(c.fecha), String(c.hora).slice(0, 8));
    if (!body.forzar) {
      if (ms - ahora < 2 * 3600e3) continue;                                  // ya es muy tarde o ya pasó
      if (diaLocal(ms, tz) !== diaLocal(ahora, tz) + 1) continue;             // la clase debe ser mañana (en la hora del alumno)
      if (horaLocal(ahora, tz) < HORA_ENVIO) continue;                        // aún no son las 10 a. m. del alumno
    }
    // Reservar (clase, modo): si ya existe, no se repite.
    const { error: ie } = await admin.from('recordatorios_clase').insert({ clase_id: c.id, modo });
    if (ie) { if (!body.forzar) continue; await admin.from('recordatorios_clase').delete().eq('clase_id', c.id).eq('modo', modo); await admin.from('recordatorios_clase').insert({ clase_id: c.id, modo }); }

    const ciudad = a.datos?.ciudad || 'Lima';
    const fechaTxt = new Intl.DateTimeFormat('es', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(ms));
    const horaTxt = new Intl.DateTimeFormat('es', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms)).replace(/ | /g, ' ');
    const profNombre = a.profes_curso?.[c.curso] || '';
    const profCorreo = (profes || []).find((p: any) => p.nombre === profNombre)?.correo || '';
    const link = String(c.link || meetDe.get(c.curso) || '').trim();
    const padre = a.datos?.supervision_padres === true ? String(a.datos?.correo_padre || '').trim() : '';
    const nombre = String(a.nombre).trim().split(/\s+/)[0];

    const reales = { to: [a.correo].filter(Boolean), cc: [profCorreo, padre].filter(Boolean) };
    if (!reales.to.length) { await admin.from('recordatorios_clase').delete().eq('clase_id', c.id).eq('modo', modo); out.push({ clase: c.id, error: 'alumno sin correo' }); continue; }

    const cuerpo = `<div style="font-family: Verdana, Arial, Helvetica, sans-serif; font-size: 10pt">
<div>Hola ${esc(nombre)},</div><br>
<div>Te recordamos que <b>mañana, ${esc(fechaTxt)}, a las ${esc(horaTxt)} (hora de ${esc(ciudad)})</b>, tienes tu clase de <b>${esc(c.curso)}</b>${profNombre ? ` con ${esc(profNombre.replace(/[:\s]+$/, ''))}` : ''}.</div>
${link ? `<br><div>Enlace de la clase: <a href="${esc(link)}">${esc(link)}</a></div>` : ''}<br>
<div>¡Nos vemos mañana!</div>${FIRMA}</div>`;
    const aviso = modo === 'prueba'
      ? `<div style="font-family:Arial,sans-serif;font-size:12px;background:#fff7d6;border:1px solid #e0c200;padding:8px 10px;margin-bottom:14px"><b>PRUEBA.</b> En modo real este correo iría a: ${esc(reales.to.join(', '))}${reales.cc.length ? ` · con copia a: ${esc(reales.cc.join(', '))}` : ''}.</div>` : '';
    const subject = `${modo === 'prueba' ? '[PRUEBA] ' : ''}Mañana es tu clase de ${c.curso} · EMN`;
    try {
      const via = await enviar(modo === 'prueba' ? [pruebaA] : reales.to, modo === 'prueba' ? [] : reales.cc, subject, aviso + cuerpo);
      await admin.from('recordatorios_clase').update({ destinatarios: modo === 'prueba' ? `PRUEBA→${pruebaA} (real: ${reales.to.concat(reales.cc).join(', ')})` : reales.to.concat(reales.cc).join(', ') }).eq('clase_id', c.id).eq('modo', modo);
      out.push({ clase: c.id, alumno: a.nombre, curso: c.curso, via, modo });
    } catch (e) {
      console.error('clase-recordatorio', e);
      await admin.from('recordatorios_clase').delete().eq('clase_id', c.id).eq('modo', modo);   // se reintenta en la próxima hora
      out.push({ clase: c.id, alumno: a.nombre, error: String((e as Error).message || e) });
    }
  }
  return json({ ok: true, modo, enviados: out });
});
