// EMN — postulante-invite
// Al reservar su mock audition, el postulante queda registrado como estudiante
// (students: nombre, correo, rol student) y Supabase le envía la invitación
// para crear su contraseña. Se identifica con su reserva_token; el correo y el
// nombre salen de la tabla alumnos, nunca del navegador.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const token = body?.token;
  if (!token || typeof token !== 'string') return json({ error: 'token is required' }, 400);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: al } = await admin.from('alumnos').select('nombre, correo, invitado_at').eq('reserva_token', token).maybeSingle();
  if (!al || !al.invitado_at || !al.correo) return json({ error: 'Invalid token' }, 404);
  const email = String(al.correo).trim().toLowerCase();

  const { data: existing } = await admin.from('students').select('id').ilike('email', email).maybeSingle();
  if (existing) return json({ ok: true, already: true });

  const { data: invited, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: al.nombre || null },
    redirectTo: 'https://emnlatam.com/emn-login',
  });
  if (invErr) return json({ error: `Invite failed: ${invErr.message}` }, 400);

  const { error: insErr } = await admin.from('students').insert({
    id: invited.user.id, email, full_name: al.nombre || null, role: 'student', status: 'pending',
  });
  if (insErr) return json({ error: `Could not save student row: ${insErr.message}` }, 400);

  return json({ ok: true, invited: true });
});
