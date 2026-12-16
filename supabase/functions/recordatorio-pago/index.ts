/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 */
// EMN — recordatorio-pago: 7 días antes del vencimiento envía al alumno el invoice de su segundo pago.
// Solo si el primer pago está pagado, el segundo sigue pendiente y ya tiene link. Se envía una vez (datos.recordatorio_enviado).
// La llama pg_cron cada día (supabase/sql/recordatorio-pago.sql) con x-cron-key.
// Deploy:  supabase functions deploy recordatorio-pago --no-verify-jwt --project-ref gpoddvcrsdkpgfmyniqu

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dmy = (k: string) => `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}`;
const lima = (dias = 0) => new Date(Date.now() - 5 * 3600000 + dias * 86400000).toISOString().slice(0, 10);

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: cfg } = await admin.from('recordatorios_config').select('cron_key').eq('id', 1).maybeSingle();
  if (!cfg?.cron_key || req.headers.get('x-cron-key') !== cfg.cron_key) return json({ error: 'No autorizado' }, 401);

  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM'), reply = Deno.env.get('MAIL_REPLY_TO');
  if (!key || !from) return json({ error: 'Faltan RESEND_API_KEY / MAIL_FROM' }, 500);

  const { data: filas, error } = await admin.from('invoices').select('id, grupo, seq, monto, moneda, vence, link, datos, pdf_envio')
    .eq('pago', 2).eq('estado', 'pendiente').gte('vence', lima()).lte('vence', lima(7));
  if (error) return json({ error: error.message }, 500);

  const enviados: string[] = [], saltados: string[] = [];
  for (const f of filas || []) {
    const numero = 'EMN-' + String(f.seq).padStart(4, '0');
    const correo = String(f.datos?.alumno?.correo || '').trim();
    if (f.datos?.recordatorio_enviado) continue;
    const { data: p1 } = await admin.from('invoices').select('estado').eq('grupo', f.grupo).eq('pago', 1).maybeSingle();
    if (p1?.estado !== 'pagado' || !/^https:\/\//.test(f.link || '') || !correo) { saltados.push(numero); continue; }

    const pila = String(f.datos?.alumno?.nombre || '').split(' ')[0] || 'alumno';
    const monto = `${f.moneda} ${Number(f.monto).toFixed(2)}`, fecha = dmy(f.vence);
    const intro = 'Esperamos que estés disfrutando tus clases. Te enviamos tu segundo pago (2 de 2) de tu programa en EMN.';
    const moneda = 'Te recomendamos pagar en dólares (USD) para que la tasa de conversión no incremente el monto. El cobro figurará en tu estado de cuenta como AMBRA LIVE PRODUCTIONS.';
    const cierre = 'Si ya realizaste el pago, no necesitas hacer nada. Cualquier duda, responde a este correo o escríbenos por WhatsApp.';
    const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f5f6;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:10px;overflow:hidden;border:1px solid #d8dbdf">
    <div style="background:#c8102e;color:#fff;padding:18px 24px;font-size:18px;font-weight:700">Tu segundo pago</div>
    <div style="padding:24px;line-height:1.55;font-size:15px">
      <p style="margin:0 0 14px">¡Hola ${esc(pila)}!</p>
      <p style="margin:0 0 14px">${intro}</p>
      <p style="margin:0 0 14px"><strong>Monto:</strong> ${esc(monto)}<br><strong>Fecha límite:</strong> ${fecha}</p>
      <p style="margin:22px 0"><a href="${esc(f.link)}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:8px">Pagar ahora</a></p>
      <p style="margin:0 0 14px">${moneda}</p>
      <p style="margin:0 0 14px">${cierre}</p>
      <p style="margin:22px 0 0">Saludos cordiales,</p>
      <p style="margin:14px 0 0"><strong>Maria Gracia Bustamante</strong><br>Secretaria | EMN<br>admisiones@emnlatam.com · (+51) 986 658 866<br>
      <a href="https://emnlatam.com" style="color:#c8102e">emnlatam.com</a></p>
    </div>
  </div>
</div></body></html>`;
    const text = `¡Hola ${pila}!\n\n${intro}\n\nMonto: ${monto}\nFecha límite: ${fecha}\n\nPagar ahora: ${f.link}\n\n${moneda}\n\n${cierre}\n\nSaludos cordiales,\n\nMaria Gracia Bustamante\nSecretaria | EMN\nadmisiones@emnlatam.com · (+51) 986 658 866\nemnlatam.com`;
    const payload: Record<string, unknown> = { from, to: [correo], bcc: ['admisiones@emnlatam.com'], subject: `${pila}, tu segundo pago vence el ${fecha}`, html, text };
    if (f.pdf_envio) payload.attachments = [{ filename: `Invoice-${numero}-Pago-2.pdf`, content: f.pdf_envio }];
    if (reply) payload.reply_to = reply;
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok) { console.error(numero, r.status, await r.text()); saltados.push(numero); continue; }
    await admin.from('invoices').update({ datos: { ...f.datos, recordatorio_enviado: lima() } }).eq('id', f.id);
    enviados.push(numero);
  }
  return json({ ok: true, enviados, saltados });
});
