// EMN — postulante-recordatorio Edge Function
//
// Recordatorio automático del MISMO DÍA de la audición de un postulante.
// La llama pg_cron cada hora (job "postulante-recordatorio"). Busca audiciones de postulantes de hoy (hora Lima)
// que empiezan en las próximas 4 horas y aún no tienen recordatorio, y envía el correo (Resend, como
// mock-audition-email). Una audición reservada hace menos de 2 horas no recibe recordatorio (ya tiene la
// confirmación fresca). Cada audición recibe como máximo un recordatorio (mock_slots.recordatorio_enviado).
//
// Sin sesión (verify_jwt = false): no recibe datos y solo envía lo que toca, así que llamarla de más no duplica nada.
// Deploy:  supabase functions deploy postulante-recordatorio --project-ref gpoddvcrsdkpgfmyniqu --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const hora12 = (t: number) => { const h = Math.floor(t / 60) % 24, m = t % 60; return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
const PE = 5;                 // Lima = UTC-5 fijo
const VENTANA_H = 4;          // se avisa cuando faltan 4 h o menos
const FRESCA_MIN = 120;       // reservas de hace menos de 2 h no reciben recordatorio

Deno.serve(async () => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM');
  if (!key || !from) return json({ ok: false, error: 'faltan RESEND_API_KEY / MAIL_FROM' });
  const reply = Deno.env.get('MAIL_REPLY_TO') || 'admisiones@emnlatam.com';

  const now = Date.now();
  const hoy = new Date(now - PE * 3600e3).toISOString().slice(0, 10);
  const { data: slots, error } = await admin.from('mock_slots')
    .select('id, fecha, hora, minuto, duracion, alumno_id, created_at').eq('fecha', hoy).eq('recordatorio_enviado', false);
  if (error) return json({ ok: false, error: error.message });

  const { data: cfg } = await admin.from('mock_config').select('link_postulantes').eq('id', 1).maybeSingle();
  const { data: fe } = await admin.from('mock_fechas').select('link').eq('fecha', hoy).maybeSingle();
  const out: unknown[] = [];

  for (const s of slots || []) {
    const t0 = s.hora * 60 + (s.minuto || 0), dur = s.duracion || 30;
    const [y, m, d] = String(s.fecha).split('-').map(Number);
    const inicioMs = Date.UTC(y, m - 1, d, s.hora + PE, s.minuto || 0);
    const faltan = (inicioMs - now) / 60e3;
    if (faltan <= 0 || faltan > VENTANA_H * 60) continue;

    const { data: al } = await admin.from('alumnos').select('nombre, correo, postulante, reserva_token').eq('id', s.alumno_id).maybeSingle();
    if (!al?.postulante || !al.correo) continue;
    if ((now - new Date(s.created_at).getTime()) / 60e3 < FRESCA_MIN) {   // recién reservada: no molestar
      await admin.from('mock_slots').update({ recordatorio_enviado: true }).eq('id', s.id);
      out.push({ id: s.id, skip: 'reserva reciente' }); continue;
    }
    const link = fe?.link || cfg?.link_postulantes;
    if (!link || !/^https?:\/\//i.test(link)) { out.push({ id: s.id, error: 'sin link' }); continue; }

    const nombre = String(al.nombre).trim().split(/\s+/)[0];
    const inicio = hora12(t0), fin = hora12(t0 + dur);
    const cambiar = al.reserva_token ? `https://emnlatam.com/simulacro?r=${al.reserva_token}` : null;
    const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f5f6;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:10px;overflow:hidden;border:1px solid #d8dbdf">
    <div style="background:#c8102e;color:#fff;padding:18px 24px;font-size:18px;font-weight:700">Hoy es tu audición con EMN</div>
    <div style="padding:24px;line-height:1.55;font-size:15px">
      <p style="margin:0 0 14px">Hola ${esc(nombre)},</p>
      <p style="margin:0 0 14px">Te recordamos que <strong>hoy</strong> es tu audición virtual con el director Daniel Dávila:</p>
      <div style="background:#fce9eb;border-radius:8px;padding:14px 16px;margin:0 0 18px">
        <div style="font-size:17px;font-weight:700">${inicio} – ${fin} <span style="color:#4b5563;font-size:14px;font-weight:400">(hora de Perú)</span></div>
        <div style="font-size:14px;color:#4b5563;margin-top:2px">${dur} minutos · en inglés · Google Meet</div>
      </div>
      <p style="margin:0 0 18px"><a href="${esc(link)}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:6px">Entrar a la llamada</a></p>
      <p style="margin:0 0 6px"><strong>Antes de entrar:</strong></p>
      <ul style="margin:0 0 14px;padding-left:20px">
        <li>Conéctate unos minutos antes de tu hora; pasada tu hora no podremos evaluarte.</li>
        <li>Ten tu instrumento afinado y tu pieza preparada lista.</li>
        <li>Prueba cámara y audio, y busca un lugar tranquilo.</li>
      </ul>
      <p style="margin:0 0 14px">Toda la información: <a href="https://emnlatam.com/simulacro" style="color:#c8102e">emnlatam.com/simulacro</a>.${cambiar ? ` Si no puedes asistir, cambia tu horario con <a href="${cambiar}" style="color:#c8102e">tu link personal</a>.` : ''}</p>
      <p style="margin:0">¡Mucho éxito!<br>Maria Gracia Bustamante<br>Secretaria | EMN</p>
    </div>
  </div>
</div></body></html>`;
    const text = `Hola ${nombre},\n\nTe recordamos que hoy es tu audición virtual con el director Daniel Dávila: ${inicio} – ${fin} (hora de Perú), ${dur} minutos, en inglés, por Google Meet.\n\nEntrar a la llamada: ${link}\n\nAntes de entrar: conéctate unos minutos antes (pasada tu hora no podremos evaluarte), ten tu instrumento afinado y tu pieza lista, y prueba cámara y audio.\n\nInformación: https://emnlatam.com/simulacro${cambiar ? `\nCambiar tu horario: ${cambiar}` : ''}\n\n¡Mucho éxito!\nMaria Gracia Bustamante\nSecretaria | EMN`;

    const addr = (from.match(/<([^>]+)>/)?.[1] || from).trim();
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `Maria Gracia Bustamante <${addr}>`, to: [al.correo], reply_to: reply,
        subject: `Hoy es tu audición con EMN: ${inicio} (hora de Perú)`, html, text }),
    });
    if (!r.ok) { out.push({ id: s.id, error: `Resend ${r.status}` }); continue; }
    await admin.from('mock_slots').update({ recordatorio_enviado: true }).eq('id', s.id);
    out.push({ id: s.id, enviado: al.correo });
  }
  return json({ ok: true, hoy, resultados: out });
});
