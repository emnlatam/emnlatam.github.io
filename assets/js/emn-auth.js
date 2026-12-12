/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
try{ console.info('%c© 2026 Escuela de Música y Negocios (EMN). All rights reserved.%c This code is proprietary. Copying, cloning or reusing it without written permission is prohibited — see https://emnlatam.com/LICENSE.txt', 'font-weight:bold;color:#c8102e', ''); }catch(e){}
// Shared Supabase client + optional sign-in for EMN pages.
// Own Supabase project, separate from AMBRA's — separate URL, separate anon
// key, separate database. Never mix these two.
//
// Pages that use this must load the Supabase JS library first:
//   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
//   <script src="/assets/js/emn-auth.js?v={{ site.time | date: '%s' }}"></script>
// (the ?v= cache-busts it the same way emn.css already does — without it,
// browsers can keep serving a stale cached copy after this file changes.)
//
// There's no self-signup anywhere — the only way to get an account is being
// invited by an Admin. Sign-in itself is optional everywhere: this file
// never redirects anyone, it just exposes `emnSession` / `emnStudentProfile`
// (both null when signed out) after `emnInit()` resolves.

const EMN_SUPABASE_URL = 'https://gpoddvcrsdkpgfmyniqu.supabase.co';
const EMN_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdwb2RkdmNyc2RrcGdmbXluaXF1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk0Nzc3MzksImV4cCI6MjEwNTA1MzczOX0.N9XvN4xdln5GFlTcpv3nE3iThH7Jfoym23HPp97_fxc';

// Email links (password reset, invite) land on whichever page Supabase's "Site
// URL" points to whenever the requested redirect isn't on the project's
// Redirect URLs allow-list — often the home page. Forward them to the login
// page, the only one that knows how to finish the flow, before anything here
// swallows the tokens in the URL.
const emnAuthHash = new URLSearchParams(location.hash.slice(1));
const emnForwardToLogin = ['recovery', 'invite'].includes(emnAuthHash.get('type'))
  && emnAuthHash.get('access_token')
  && !location.pathname.startsWith('/emn-login');
if(emnForwardToLogin) location.replace('/emn-login' + location.hash);

// Embedded mode: /administrar shows the admin pages inside itself (as views, no
// page change). In an iframe with ?embed=1 the site header and "volver" links
// are hidden, and internal links ask the parent page to switch view instead.
const emnEmbedded = window.top !== window && new URLSearchParams(location.search).get('embed') === '1';
if(emnEmbedded){
  document.documentElement.classList.add('is-embed');
  const st = document.createElement('style');
  st.textContent = '.is-embed .emn-header, .is-embed a.back{ display:none !important; } .is-embed body{ min-height:0; }';
  document.head.appendChild(st);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if(!a || a.target === '_blank' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const u = new URL(a.href, location.href);
    if(u.origin !== location.origin) return;
    e.preventDefault();
    u.searchParams.delete('embed');
    window.parent.postMessage({ emnGo: u.pathname + u.search }, location.origin);
  });
}

const emnSupabase = window.supabase.createClient(
  EMN_SUPABASE_URL, EMN_SUPABASE_ANON_KEY,
  emnForwardToLogin ? { auth: { detectSessionInUrl: false } } : undefined
);

let emnSession = null;
let emnStudentProfile = null; // row from `students` — null until signed in AND loaded
let emnRealProfile = null;    // the real `students` row (differs from emnStudentProfile only while an admin is "viewing as" another role)

// Admin-only "Ver como": the header dropdown lets an admin browse the site with the views and limits of another role.
// It only changes the role (and a fixed test name) the pages see in emnStudentProfile; the data is still read with the admin's own permissions.
const EMN_VIEWAS_KEY = 'emn.viewas';
// Fixed accounts used for the test views: Albert Azaña (student) and Nicole La Rosa (professor).
const EMN_VIEWAS_IDS = { professor: 'c0309222-09a8-4b17-8a4f-5fb8b9899b85', student: 'c50b70ac-e10c-45ed-9f1b-228a5d513be6' };
let emnViewTarget = null;   // the account being viewed (set only while an admin is in a test view)
function emnViewSession(sess){ return (sess && emnViewTarget) ? { ...sess, user: { ...sess.user, id: emnViewTarget.id, email: emnViewTarget.email, user_metadata: { ...(sess.user.user_metadata || {}) } } } : sess; }
const EMN_VIEWAS_ID_KEY = 'emn.viewas.id';
function emnViewAsIdGet(){ try{ return localStorage.getItem(EMN_VIEWAS_ID_KEY) || null; }catch(e){ return null; } }
function emnViewAsGet(){ try{ const v = localStorage.getItem(EMN_VIEWAS_KEY); return v === 'professor' || v === 'student' ? v : null; }catch(e){ return null; } }

async function emnLoadSession(){
  const { data } = await emnSupabase.auth.getSession();
  emnSession = data.session || null;
  emnStudentProfile = null; emnRealProfile = null; emnViewTarget = null;
  if(emnSession){
    const { data: profile } = await emnSupabase.from('students').select('*').eq('id', emnSession.user.id).maybeSingle();
    emnRealProfile = profile || null;
    emnStudentProfile = profile || null;
    const va = emnViewAsGet();
    if(profile && profile.role === 'admin' && va){
      const wantId = emnViewAsIdGet();
      let { data: tgt } = await emnSupabase.from('students').select('*').eq('id', wantId || EMN_VIEWAS_IDS[va]).maybeSingle();
      if(!tgt || tgt.role !== va) ({ data: tgt } = await emnSupabase.from('students').select('*').eq('id', EMN_VIEWAS_IDS[va]).maybeSingle());
      if(tgt){ emnViewTarget = tgt; emnStudentProfile = { ...tgt, _viewAs: va }; emnSession = emnViewSession(emnSession); }
    } else if(va){ try{ localStorage.removeItem(EMN_VIEWAS_KEY); }catch(e){} }   // only admins can view as another role
  }
  return emnSession;
}

emnSupabase.auth.onAuthStateChange((_event, session) => {
  emnSession = emnViewSession(session);
  if(!session){ emnStudentProfile = null; emnRealProfile = null; }
});

// Drops a "Log in" link (signed out) or a "Mi cuenta / Cerrar sesión"
// dropdown (signed in) into the shared `.emn-nav` header — only present on
// the marketing pages (Home, Practice Lab, Feedback, etc.), not the
// `.emn-tool` pages. Built by hand for the same reason as the other
// dropdowns in this file: it's injected after the shared caret-toggle
// script has already wired up whatever `.emn-nav__item`s existed at load.
function emnInjectAuthLink(st){
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;

  if(!st.in){
    const authLink = document.createElement('a');
    authLink.setAttribute('data-emn-inj', '');
    authLink.className = 'emn-nav__link';
    authLink.href = '/emn-login';
    authLink.textContent = document.documentElement.lang === 'en' ? 'Log in' : 'Iniciar sesión';
    nav.appendChild(authLink);
    return;
  }

  const item = document.createElement('div');
  item.className = 'emn-nav__item emn-nav__item--user';
  item.setAttribute('data-emn-inj', '');
  const displayName = emnEsc(st.name);
  item.innerHTML = `
    <a href="#" class="emn-nav__link emn-nav__link--user">${displayName}</a>
    <button class="emn-nav__caret" aria-label="Abrir menú de cuenta" aria-expanded="false">&#9662;</button>
    <div class="emn-nav__dropdown">
      <a href="#" class="emn-nav__dropdown-item" id="emn-my-account-link">Mi cuenta</a>
      <a href="#" class="emn-nav__dropdown-item" id="emn-logout-link">Cerrar sesión</a>
    </div>
  `;
  nav.appendChild(item);

  const caret = item.querySelector('.emn-nav__caret');
  const label = item.querySelector('.emn-nav__link');
  const toggle = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const isOpen = item.classList.contains('is-open');
    document.querySelectorAll('.emn-nav__item').forEach((i) => i.classList.remove('is-open'));
    item.classList.toggle('is-open', !isOpen);
    caret.setAttribute('aria-expanded', String(!isOpen));
  };
  caret.addEventListener('click', toggle);
  label.addEventListener('click', toggle);
  document.addEventListener('click', (e) => {
    if(!item.contains(e.target)) item.classList.remove('is-open');
  });

  item.querySelector('#emn-my-account-link').addEventListener('click', (e) => {
    e.preventDefault();
    item.classList.remove('is-open');
    emnOpenAccountModal();
  });
  item.querySelector('#emn-logout-link').addEventListener('click', async (e) => {
    e.preventDefault();
    item.classList.remove('is-open');
    const ok = await emnConfirm('¿Cerrar sesión?');
    if(ok){ await emnSupabase.auth.signOut(); location.reload(); }
  });
}

/* ============================= IN-PAGE MODALS =============================
   Self-contained (styles + markup injected via JS) so every EMN page gets
   these for free just by loading this file — no per-layout CSS/HTML needed. */

function emnEnsureModalStyles(){
  if(document.getElementById('emn-modal-styles')) return;
  const style = document.createElement('style');
  style.id = 'emn-modal-styles';
  style.textContent = `
    .emn-modal-overlay{ position:fixed; inset:0; background:rgba(20,18,16,.45); display:flex; align-items:center; justify-content:center; z-index:9999; padding:20px; }
    .emn-modal-box{ background:#fff; border-radius:14px; padding:24px 26px; width:100%; max-width:380px; box-shadow:0 24px 60px rgba(0,0,0,.25); font-family:'Inter', system-ui, sans-serif; }
    .emn-modal-box h3{ font-size:17px; margin:0 0 16px; color:#1A1A1A; }
    .emn-modal-field{ margin-bottom:12px; }
    .emn-modal-field label{ display:block; font-size:11px; font-weight:600; color:#666; margin-bottom:4px; }
    .emn-modal-field input, .emn-modal-field select{ width:100%; padding:9px 10px; border:1px solid #D9D6D1; border-radius:7px; font-size:13.5px; box-sizing:border-box; font-family:inherit; }
    .emn-modal-field input:disabled{ color:#999; background:#F5F4F2; }
    .emn-modal-avatar-row{ display:flex; align-items:center; gap:12px; margin-bottom:16px; }
    .emn-modal-avatar{ width:52px; height:52px; border-radius:50%; background:#C8102E; color:#fff; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:16px; overflow:hidden; flex-shrink:0; }
    .emn-modal-avatar img{ width:100%; height:100%; object-fit:cover; }
    .emn-modal-msg{ font-size:12px; margin:8px 0 0; display:none; }
    .emn-modal-actions{ display:flex; justify-content:flex-end; gap:10px; margin-top:18px; }
    .emn-modal-btn-primary{ border:none; background:#C8102E; color:#fff; font-weight:600; font-size:13px; padding:9px 16px; border-radius:8px; cursor:pointer; font-family:inherit; }
    .emn-modal-btn-primary:hover{ background:#9C0C24; }
    .emn-modal-btn-primary:disabled{ opacity:.6; cursor:default; }
    .emn-modal-btn-ghost{ border:1px solid #D9D6D1; background:none; color:#555; font-weight:600; font-size:13px; padding:9px 16px; border-radius:8px; cursor:pointer; font-family:inherit; }
    .emn-modal-btn-ghost:hover{ border-color:#C8102E; color:#C8102E; }
    .emn-modal-sep{ border:none; border-top:1px solid #EEE; margin:16px 0; }
  `;
  document.head.appendChild(style);
}

// Pop up shown when someone who isn't signed in presses a students-only button.
function emnShowStudentsOnly(){
  emnEnsureModalStyles();
  const overlay = document.createElement('div');
  overlay.className = 'emn-modal-overlay';
  overlay.innerHTML = `
    <div class="emn-modal-box">
      <h3>Exclusivo para alumnos EMN</h3>
      <div class="emn-modal-actions">
        <button type="button" class="emn-modal-btn-primary">Entendido</button>
      </div>
    </div>`;
  const close = () => overlay.remove();
  overlay.querySelector('button').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if(e.target === overlay) close(); });
  document.body.appendChild(overlay);
}

const emnEsc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

// In-page replacement for window.confirm() — returns a Promise<boolean>.
// House rule: every popup on this site is one of these in-page modals, never
// the browser's native alert()/confirm()/prompt().
function emnConfirm(message, { yesLabel = document.documentElement.lang === 'en' ? 'Yes' : 'Sí', noLabel = document.documentElement.lang === 'en' ? 'Cancel' : 'Cancelar' } = {}){
  emnEnsureModalStyles();
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'emn-modal-overlay';
    overlay.innerHTML = `
      <div class="emn-modal-box" role="dialog" aria-modal="true">
        <h3>${emnEsc(message)}</h3>
        <div class="emn-modal-actions">
          <button type="button" class="emn-modal-btn-ghost" id="emn-confirm-no">${emnEsc(noLabel)}</button>
          <button type="button" class="emn-modal-btn-primary" id="emn-confirm-yes">${emnEsc(yesLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const onKey = (e) => { if(e.key === 'Escape') cleanup(false); };
    const cleanup = (result) => { document.removeEventListener('keydown', onKey); document.body.removeChild(overlay); resolve(result); };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#emn-confirm-yes').addEventListener('click', () => cleanup(true));
    overlay.querySelector('#emn-confirm-no').addEventListener('click', () => cleanup(false));
    overlay.addEventListener('click', (e) => { if(e.target === overlay) cleanup(false); });
    overlay.querySelector('#emn-confirm-yes').focus();
  });
}

// In-page replacement for window.alert() — resolves when dismissed.
function emnAlert(message, { okLabel = document.documentElement.lang === 'en' ? 'Got it' : 'Entendido' } = {}){
  emnEnsureModalStyles();
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'emn-modal-overlay';
    overlay.innerHTML = `
      <div class="emn-modal-box" role="alertdialog" aria-modal="true">
        <h3>${emnEsc(message)}</h3>
        <div class="emn-modal-actions">
          <button type="button" class="emn-modal-btn-primary" id="emn-alert-ok">${emnEsc(okLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const onKey = (e) => { if(e.key === 'Escape' || e.key === 'Enter') cleanup(); };
    const cleanup = () => { document.removeEventListener('keydown', onKey); document.body.removeChild(overlay); resolve(); };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#emn-alert-ok').addEventListener('click', cleanup);
    overlay.addEventListener('click', (e) => { if(e.target === overlay) cleanup(); });
    overlay.querySelector('#emn-alert-ok').focus();
  });
}

// "Mi cuenta" modal — change display name, upload a profile photo (stored
// in the `avatars` Storage bucket), and set a new password. Needs
// `students.avatar_url` (text column) and a public `avatars` bucket to
// exist — see the SQL given alongside this feature.
// Time zones for class hours (classes are stored in Lima time). Lima and Boston first, then US + LatAm.
const EMN_TZS = [
  ['America/Lima','Lima (Perú)'], ['America/New_York','Boston / Nueva York (EE. UU. Este)'],
  ['America/Chicago','Chicago (EE. UU. Centro)'], ['America/Denver','Denver (EE. UU. Montaña)'], ['America/Phoenix','Phoenix (Arizona)'],
  ['America/Los_Angeles','Los Ángeles (EE. UU. Pacífico)'], ['America/Puerto_Rico','Puerto Rico'],
  ['America/Bogota','Bogotá (Colombia)'], ['America/Guayaquil','Quito (Ecuador)'], ['America/Mexico_City','Ciudad de México'],
  ['America/Panama','Panamá'], ['America/Costa_Rica','Costa Rica'], ['America/Guatemala','Guatemala'], ['America/Santo_Domingo','Santo Domingo'],
  ['America/Havana','La Habana (Cuba)'], ['America/Caracas','Caracas (Venezuela)'], ['America/La_Paz','La Paz (Bolivia)'],
  ['America/Santiago','Santiago (Chile)'], ['America/Argentina/Buenos_Aires','Buenos Aires (Argentina)'], ['America/Montevideo','Montevideo (Uruguay)'],
  ['America/Asuncion','Asunción (Paraguay)'], ['America/Sao_Paulo','São Paulo (Brasil)']
];
// Saved once per account (auth user_metadata, follows the person across devices); Lima by default.
function emnGetTz(){
  const v = emnSession?.user?.user_metadata?.timezone;
  return EMN_TZS.some(z => z[0] === v) ? v : 'America/Lima';
}

function emnOpenAccountModal(){
  if(emnStudentProfile?._viewAs){ emnAlert('Estás viendo la web como ' + (emnStudentProfile.full_name || 'otra cuenta') + '. Vuelve a Admin (menú de rol a la izquierda del header) para editar tu cuenta.'); return; }
  emnEnsureModalStyles();
  const profile = emnRealProfile || emnStudentProfile || {};
  const overlay = document.createElement('div');
  overlay.className = 'emn-modal-overlay';
  const initials = (profile.full_name || emnSession.user.email || '?').trim().charAt(0).toUpperCase();
  overlay.innerHTML = `
    <div class="emn-modal-box">
      <h3>Mi cuenta</h3>
      <div class="emn-modal-avatar-row">
        <div class="emn-modal-avatar" id="emn-account-avatar">${profile.avatar_url ? `<img src="${profile.avatar_url}">` : initials}</div>
        <input type="file" accept="image/*" id="emn-account-photo-input">
      </div>
      <div class="emn-modal-field"><label>Nombre</label><input type="text" id="emn-account-name" value="${(profile.full_name || '').replace(/"/g, '&quot;')}"></div>
      <div class="emn-modal-field"><label>Correo</label><input type="email" value="${emnSession.user.email}" disabled></div>
      <div class="emn-modal-field"><label>Zona horaria (para ver las horas de tus clases)</label><select id="emn-account-tz">${EMN_TZS.map(z => `<option value="${z[0]}"${z[0] === emnGetTz() ? ' selected' : ''}>${z[1]}</option>`).join('')}</select></div>
      <div class="emn-modal-field"><label>Nueva contraseña</label><input type="password" id="emn-account-password" placeholder="Dejar en blanco para no cambiar" autocomplete="new-password" minlength="6"></div>
      <p class="emn-modal-msg" id="emn-account-msg"></p>
      <hr class="emn-modal-sep">
      <div class="emn-modal-actions">
        <button type="button" class="emn-modal-btn-ghost" id="emn-account-cancel">Cerrar</button>
        <button type="button" class="emn-modal-btn-primary" id="emn-account-save">Guardar cambios</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => document.body.removeChild(overlay);
  overlay.querySelector('#emn-account-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if(e.target === overlay) close(); });

  let pendingFile = null;
  overlay.querySelector('#emn-account-photo-input').addEventListener('change', (e) => {
    pendingFile = e.target.files[0] || null;
    if(pendingFile){
      const reader = new FileReader();
      reader.onload = () => { overlay.querySelector('#emn-account-avatar').innerHTML = `<img src="${reader.result}">`; };
      reader.readAsDataURL(pendingFile);
    }
  });

  overlay.querySelector('#emn-account-save').addEventListener('click', async () => {
    const btn = overlay.querySelector('#emn-account-save');
    const msg = overlay.querySelector('#emn-account-msg');
    const newName = overlay.querySelector('#emn-account-name').value.trim();
    const newPassword = overlay.querySelector('#emn-account-password').value;
    msg.style.display = 'none';

    btn.disabled = true;
    btn.textContent = 'Guardando…';

    try {
      let avatarUrl = profile.avatar_url || null;
      if(pendingFile){
        const ext = pendingFile.name.split('.').pop();
        const path = `${emnSession.user.id}/avatar.${ext}`;
        const { error: uploadError } = await emnSupabase.storage.from('avatars').upload(path, pendingFile, { upsert: true });
        if(uploadError) throw uploadError;
        const { data: pub } = emnSupabase.storage.from('avatars').getPublicUrl(path);
        avatarUrl = pub.publicUrl + '?t=' + Date.now();
      }

      const { error: updateError } = await emnSupabase.from('students')
        .update({ full_name: newName, avatar_url: avatarUrl })
        .eq('id', emnSession.user.id);
      if(updateError) throw updateError;

      const newTz = overlay.querySelector('#emn-account-tz').value;
      if(newTz !== emnGetTz()){
        const { error: tzError } = await emnSupabase.auth.updateUser({ data: { timezone: newTz } });
        if(tzError) throw tzError;
      }

      if(newPassword){
        if(newPassword.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
        const { error: pwError } = await emnSupabase.auth.updateUser({ password: newPassword });
        if(pwError) throw pwError;
      }

      emnRealProfile = { ...profile, full_name: newName, avatar_url: avatarUrl };
      emnStudentProfile = emnStudentProfile?._viewAs ? emnStudentProfile : emnRealProfile;
      msg.textContent = 'Cambios guardados ✓';
      msg.style.color = '#1E8E5A';
      msg.style.display = 'block';
      setTimeout(() => { close(); location.reload(); }, 900);
    } catch(err){
      console.error(err);
      msg.textContent = err.message || 'No se pudo guardar.';
      msg.style.color = '#C8102E';
      msg.style.display = 'block';
      btn.disabled = false;
      btn.textContent = 'Guardar cambios';
    }
  });
}

// "Administrar" tab (Mi Aula header only) — Admin and Professor only.
// Students never see this tab at all. Built by hand (not the shared
// caret-toggle script those other dropdowns use) because it's injected
// after that script has already wired up whatever `.emn-nav__item`s
// existed at page load.
function emnInjectAdminMenu(st){
  if(st.role !== 'admin') return;
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  const item = document.createElement('div');
  item.setAttribute('data-emn-inj', '');
  item.className = 'emn-nav__item';
  const path = location.pathname.replace(/\/$/, '');
  const active = ['/administrar', '/comunidad', '/calendario', '/actividad', '/usuarios', '/postulaciones', '/mock-admin', '/invoices', '/data'].includes(path);
  const opciones = [['comunidad', 'Comunidad'], ['calendario', 'Calendario'], ['actividad', 'Actividad'], ['usuarios', 'Usuarios'], ['mock-admin', 'Mock Audition'], ['invoices', 'Invoices'], ['data', 'Data']];
  item.innerHTML = `<a href="/administrar" class="emn-nav__link${active ? ' is-active' : ''}">Administrar</a>
    <button type="button" class="emn-nav__caret" aria-label="Abrir submenú de Administrar" aria-expanded="false">&#9662;</button>
    <div class="emn-nav__dropdown">${opciones.map(([v, l]) => `<a href="/administrar#${v}" class="emn-nav__dropdown-item${path === '/' + v ? ' is-active' : ''}">${l}</a>`).join('')}</div>`;
  // Click on the arrow (touch screens and keyboard); on phones the header script handles it first.
  const caret = item.querySelector('.emn-nav__caret');
  const set = (o) => { item.classList.toggle('is-open', o); caret.setAttribute('aria-expanded', String(o)); };
  caret.addEventListener('click', (e) => { e.stopPropagation(); set(!item.classList.contains('is-open')); });
  document.addEventListener('click', (e) => { if(!item.contains(e.target) || e.target.closest('a')) set(false); });
  nav.appendChild(item);
}

// Admin-only role dropdown (Admin / Profesor / Estudiante), first item of the nav. Reloads the page in the chosen role.
// (Picking a specific professor is done from the dropdown inside Mi Aula.)
function emnInjectViewAs(st){
  if(!st.admin) return;
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  const cur = st.role === 'professor' || st.role === 'student' ? st.role : 'admin';
  const w = document.createElement('label');
  w.setAttribute('data-emn-inj', '');
  w.className = 'emn-viewas' + (cur !== 'admin' ? ' is-on' : '');
  w.innerHTML = '<select aria-label="Ver la web como otro rol">' +
    [['admin', 'Admin'], ['professor', 'Profesor'], ['student', 'Estudiante']].map(([v, l]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  w.querySelector('select').addEventListener('change', (e) => {
    try{ localStorage.removeItem(EMN_VIEWAS_ID_KEY); if(e.target.value === 'admin') localStorage.removeItem(EMN_VIEWAS_KEY); else localStorage.setItem(EMN_VIEWAS_KEY, e.target.value); }catch(err){}
    location.reload();
  });
  nav.prepend(w);   // far left of the nav, right before Practice Lab
}

// Phones: the Administrar sections open as their own pages; this puts a bar at the top to go back to the Administrar menu.
const EMN_ADMIN_PAGES = ['/comunidad', '/calendario', '/actividad', '/usuarios', '/invoices', '/data'];
function emnInjectAdminBack(){
  if(!matchMedia('(max-width:640px)').matches) return;
  if(new URLSearchParams(location.search).has('embed')) return;
  if(!EMN_ADMIN_PAGES.includes(location.pathname.replace(/\/$/, ''))) return;
  if(emnStudentProfile?.role !== 'admin' || document.getElementById('emn-admin-back')) return;
  const bar = document.createElement('a');
  bar.id = 'emn-admin-back'; bar.href = '/administrar'; bar.textContent = '‹ Administrar';
  bar.style.cssText = 'position:sticky;top:64px;z-index:10;display:block;padding:12px 16px;background:#fff;border-bottom:2px solid var(--red,#C8102E);color:var(--red,#C8102E);font:700 16px var(--font-body,system-ui,sans-serif);text-decoration:none';
  const h = document.querySelector('.emn-header');
  if(h) h.after(bar); else document.body.prepend(bar);
}

// Signed-in people get "Interview Prep" in the Practice Lab dropdown split
// into two sub-items: Practice (the public tool) and Questions (their own
// saved answers). Signed-out visitors keep the single link from
// _includes/emn-header.html, straight to /interview-prep.
function emnSplitInterviewLink(st){
  if(!st.in) return;
  const link = document.querySelector('.emn-nav [data-emn-interview]');
  if(!link) return;
  const path = location.pathname.replace(/\/$/, '');
  link.outerHTML = `
    <span class="emn-nav__dropdown-label">Interview Prep</span>
    <a href="/interview-prep" class="emn-nav__dropdown-item emn-nav__dropdown-item--sub ${path === '/interview-prep' ? 'is-active' : ''}">Practice</a>
    <a href="/clases-interview-prep" class="emn-nav__dropdown-item emn-nav__dropdown-item--sub ${path === '/clases-interview-prep' ? 'is-active' : ''}">Questions</a>
  `;
}

// "Ask BerkliBot" tab: visible to everyone, sits right after Mi Aula (this runs right after emnInjectCareerMenu).
// The page itself shows a sign-in prompt to visitors; the chat is for signed-in students.
function emnInjectAskBerklee(st){
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  const path = location.pathname.replace(/\/$/, '');
  // Admins only for now (also an admin in "Estudiante" mode, the demo student): everyone else sees "Pronto".
  if(st.role !== 'admin' && !(st.admin && st.role === 'student')){
    const s = document.createElement('span');
    s.setAttribute('data-emn-inj', '');
    s.className = 'emn-nav__link emn-nav__link--soon';
    s.innerHTML = 'Ask Berkli Bot <span class="soon">' + (document.documentElement.lang === 'en' ? 'Soon' : 'Pronto') + '</span>';
    nav.appendChild(s);
    return;
  }
  const a = document.createElement('a');
  a.setAttribute('data-emn-inj', '');
  a.className = 'emn-nav__link' + (path === '/ask-berklee' || path === '/berkli-bot' ? ' is-active' : '');
  a.href = '/ask-berklee';
  a.textContent = 'Ask Berkli Bot';
  nav.appendChild(a);
}

// "Mi Aula" tab: a plain link to /mi-aula (the hub with the Career Progress and
// Mock Audition buttons) — any signed-in person, never a signed-out visitor.
// A red button that never moves: always the last tab before the user button, in both headers.
const EMN_AULA_PATHS = ['/mi-aula', '/mi-aula-anterior', '/singsync', '/career', '/career-progress', '/mock-audition'];
function emnInjectCareerMenu(st){
  if(!st.in) return;
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  const path = location.pathname.replace(/\/$/, '');
  const a = document.createElement('a');
  a.setAttribute('data-emn-inj', '');
  a.className = 'emn-nav__link emn-nav__link--cta emn-nav__link--aula';   // red button, always just left of the user button
  a.href = '/mi-aula';
  a.textContent = 'Mi Aula';
  nav.appendChild(a);
}

// "+ Cursos" tab: only in the Mi Aula header, right after Ask BerkliBot.
function emnInjectCursosTab(){
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  const path = location.pathname.replace(/\/$/, '');
  const a = document.createElement('a');
  a.setAttribute('data-emn-inj', '');
  a.className = 'emn-nav__link' + (path === '/cursos' ? ' is-active' : '');
  a.href = '/cursos';
  a.textContent = '+ Cursos';
  nav.appendChild(a);
}

// The Mi Aula header (Practice Lab / Ask BerkliBot / + Cursos / Administrar, then the red Mi Aula button) replaces the
// public one once someone opens Mi Aula, and stays while they move between those tabs (a
// sessionStorage flag). Clicking the EMN logo goes back to the public header.
const EMN_AULA_KEY = 'emn.aula';
function emnAulaMode(st){
  if(!st.in) return false;
  const path = location.pathname.replace(/\/$/, '');
  try{
    if(EMN_AULA_PATHS.includes(path)) sessionStorage.setItem(EMN_AULA_KEY, '1');
    return sessionStorage.getItem(EMN_AULA_KEY) === '1';
  }catch(e){ return EMN_AULA_PATHS.includes(path); }
}

// Click outside a floating panel closes it — everywhere on the site:
//  - native <dialog> panels (clicking the dimmed backdrop, i.e. outside the box; a <dialog data-keep-open> opts out), and
//  - the page-made overlays that use `.overlay.open` (clicking the dimmed area).
// (emnConfirm / emnAlert / the account modal already do this themselves.)
document.addEventListener('click', (e) => {
  const t = e.target;
  if(t instanceof HTMLDialogElement && t.open){
    const r = t.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if(!inside && !t.hasAttribute('data-keep-open')) t.close();   // data-keep-open: only its own X closes it
  } else if(t.classList?.contains('overlay') && t.classList.contains('open')){
    t.classList.remove('open');
  }
});

// The injected tabs (Mi Aula, Administrar, account/login link) depend on the session,
// which loads asynchronously — drawing them only then made the tabs vanish and pop back
// on every page change. So the last-known state is cached in localStorage and the tabs
// are drawn from it as soon as the page's DOM exists; once the real session loads the
// nav is only touched if something actually differs.
const EMN_NAV_KEY = 'emn.nav';
let emnNavDrawn = null;   // JSON of the state currently drawn

function emnNavFromLive(){ return { in: !!emnSession, role: emnStudentProfile?.role || null, name: emnStudentProfile?.full_name || emnSession?.user?.email || '', admin: emnRealProfile?.role === 'admin' }; }
function emnNavFromCache(){
  try{
    const v = JSON.parse(localStorage.getItem(EMN_NAV_KEY));
    if(v && typeof v === 'object') return { in: !!v.in, role: v.role || null, name: String(v.name || ''), admin: !!v.admin };
  }catch(e){}
  return null;
}
function emnNavSave(st){ try{ localStorage.setItem(EMN_NAV_KEY, JSON.stringify(st)); }catch(e){} }

function emnRenderNav(st){
  if(st.admin && st.role === 'student') st = { ...st, name: 'Dany Zare' };   // "Estudiante" mode = demo student (emn-demo.js)
  const aula = emnAulaMode(st);
  const key = JSON.stringify({ ...st, aula });
  if(key === emnNavDrawn) return;
  const nav = document.querySelector('.emn-nav');
  if(!nav) return;
  nav.querySelectorAll('[data-emn-inj]').forEach((n) => n.remove());
  // phones: signed in -> the user's name sits in the header bar (Practice Lab moves into the hamburger panel)
  document.documentElement.classList.toggle('emn-in', !!st.in);
  document.querySelectorAll('.emn-m-name').forEach((n) => { n.textContent = st.in ? (st.name || '') : ''; });
  // Static tabs that depend on the mode / session.
  nav.querySelectorAll('a[href="/mentores"], a[href="/nosotros"]').forEach((a) => { a.style.display = aula ? 'none' : ''; });
  nav.querySelectorAll('.emn-nav__dropdown a[href="/feedback"]').forEach((a) => { a.style.display = st.in ? 'none' : ''; });
  const cursos = nav.querySelector('.emn-nav__link--cta:not([data-emn-inj])');
  if(cursos) cursos.hidden = true;   // replaced by Mi Aula (+ Cursos lives inside the Mi Aula header)
  if(aula){
    emnInjectAskBerklee(st);
    emnInjectCursosTab();
    emnInjectAdminMenu(st);
  } else {
    emnInjectAskBerklee(st);
  }
  emnInjectCareerMenu(st);
  document.querySelectorAll('.emn-logo').forEach((l) => {
    if(l.dataset.emnAula) return;
    l.dataset.emnAula = '1';
    l.addEventListener('click', () => { try{ sessionStorage.removeItem(EMN_AULA_KEY); }catch(e){} });
  });
  emnInjectViewAs(st);
  emnInjectAuthLink(st);
  emnNavDrawn = key;
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', () => {
    if(!emnNavDrawn) emnRenderNav(emnNavFromCache() || { in: false, role: null, name: '' });
  });
}

async function emnInit(){
  await emnLoadSession();
  const live = emnNavFromLive();
  const cached = emnNavFromCache();
  // Drawn as signed-in from the cache but the session is gone: the split Interview Prep
  // links can't be un-split in place, so reload once with the corrected cache.
  if(emnNavDrawn && cached && cached.in && !live.in){ emnNavSave(live); location.reload(); return; }
  emnRenderNav(live);
  emnNavSave(live);
  emnInjectAdminBack();
}

/* ============================= PRACTICE TIME HEARTBEAT =============================
   Used by sight-melody.html and interview-prep.html only. Call
   emnStartHeartbeat('sight-melody' | 'interview-prep') once, after emnInit()
   resolves and only if emnSession exists — it no-ops silently for signed-out
   visitors, which is what makes sign-in optional there too: the tool works
   the same either way, it just doesn't log time when nobody's signed in.

   "Active" = the tab is visible AND the student has interacted (click, key,
   pointer move, touch) within the last INACTIVITY_LIMIT — so time isn't
   still counting while they've tabbed away or stepped away from the
   keyboard. Counts every second on screen (#emn-crono) and saves every
   HEARTBEAT_SECONDS (and on pause/close) to today's row with ONE atomic call: rpc practice_tick (insert ... on conflict
   do update seconds = seconds + n), no read before write.

   ONE SESSION PER APP: opening the app writes a random token to app_sessions
   (student_id, tool); the newest session owns it. practice_tick only counts
   when the token still matches, so an older tab/device stops counting, shows
   a full-screen notice and offers "Usar aquí" to take the session back. */
/* Practice time for one or more students between two dates (YYYY-MM-DD, inclusive), merging the
   compacted months (practice_monthly) with the daily rows (practice_activity) in the database.
   Returns [{student_id, tool, activity_date, seconds}] — same shape the pages used to read from the table.
   One rpc call, so the 1000-row response cap no longer applies. */
async function emnPracticeRange(studentIds, from, to){
  const { data, error } = await emnSupabase.rpc('practice_range', { p_students: studentIds, p_from: from, p_to: to });
  if(error){ console.error('practice_range', error); return []; }
  return (data || []).map(r => ({ student_id: r.s, tool: r.t, activity_date: r.d, seconds: r.n }));
}

const HEARTBEAT_SECONDS = 30;
const INACTIVITY_LIMIT_MS = 60000;

/* Barra roja inferior: tiempo de práctica de la SEMANA (lunes a domingo, las dos apps), no de la sesión. */
function emnTimeBar(sid, who){
  const dayKey = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const monday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d); };
  const box = document.createElement('div');
  box.id = 'emn-crono';
  box.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:20;pointer-events:none;background:#C8102E;color:#fff;text-align:center;padding:10px 12px calc(10px + env(safe-area-inset-bottom));font:600 15px/1.3 system-ui,sans-serif;font-variant-numeric:tabular-nums';
  document.body.appendChild(box);
  document.body.style.paddingBottom = 'calc(44px + env(safe-area-inset-bottom))';   // que la barra no tape el final de la página
  const bar = { total: 0, week: monday(), meta: 4, ready: false, extra: 0, on: true };
  bar.draw = (extra = bar.extra, on = bar.on) => {
    bar.extra = extra; bar.on = on;
    if(bar.week !== monday()) bar.load();   // lunes nuevo: vuelve a cero
    const t = bar.total + extra, h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
    box.textContent = (on ? '⏱ ' : '⏸ ') + (who ? who + ' · ' : '') +
      (bar.ready ? (h ? h + ' h ' : '') + m + ' min' : '…') + ' trabajados · Meta: ' + bar.meta + ' h' + (on || who ? '' : ' · en pausa');
  };
  bar.load = async () => {
    const week = monday(), before = bar.total;
    if(week !== bar.week){ bar.week = week; bar.total = 0; }
    const [rows, metas] = await Promise.all([
      emnSupabase.rpc('practice_range', { p_students: [sid], p_from: week, p_to: dayKey(new Date(Date.now() + 86400000)) }),
      emnSupabase.from('practica_meta').select('desde,horas').eq('student_id', sid).lte('desde', week).order('desde', { ascending: false }).limit(1)
    ]);
    if(metas.data && metas.data[0]) bar.meta = metas.data[0].horas;
    if(rows.error){ console.error('emnTimeBar', rows.error); return; }
    // si mientras tanto se guardó tiempo nuevo, se conserva la cuenta local
    if(!bar.ready || bar.total === before || week !== bar.week) bar.total = (rows.data || []).reduce((n, r) => n + r.n, 0);
    bar.ready = true; bar.draw();
  };
  bar.draw();
  bar.load();
  return bar;
}

function emnStartHeartbeat(tool){
  if(!emnSession) return;
  // Abierta dentro de SingSync (sala o espacio personal) es parte de la clase: no suma tiempo ni muestra la barra.
  const q = new URLSearchParams(location.search);
  if(window.top !== window && (q.has('room') || q.has('solo') || q.has('embed'))) return;
  // Admin o profesor con un alumno elegido en Mi Aula: ven el tiempo de ese alumno, sin sumar nada.
  const va = emnStudentProfile?._viewAs;
  if(va === 'professor' || (!va && emnRealProfile?.role !== 'student')){
    let m = null; try{ m = JSON.parse(localStorage.getItem('emn.mira')); }catch(e){}
    if(m && m.by === emnSession.user.id) emnTimeBar(m.id, m.name || 'Alumno');
    return;
  }
  if(va){   // admin viendo como alumno: ve su tiempo, pero no suma nada
    if(emnStudentProfile._viewAs === 'student') emnTimeBar(emnSession.user.id, emnStudentProfile.full_name || 'Alumno');
    return;
  }
  if(emnRealProfile?.role !== 'student') return;   // solo cuentas de alumno suman tiempo (admin y profesor no)
  const token = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
  let lastInteraction = Date.now();
  let claimed = false;   // this session holds the token
  let locked = false;    // another session took over
  ['click','keydown','pointermove','touchstart','emn-activity'].forEach(evt => {
    document.addEventListener(evt, () => { lastInteraction = Date.now(); }, { passive: true });
  });

  async function claim(){
    const { error } = await emnSupabase.from('app_sessions').upsert(
      { student_id: emnSession.user.id, tool, token, updated_at: new Date().toISOString() },
      { onConflict: 'student_id,tool' }
    );
    if(error){ console.error('emnStartHeartbeat: could not claim session', error); return false; }
    claimed = true; locked = false;
    return true;
  }

  function showLock(){
    if(locked) return;
    locked = true;
    let ov = document.getElementById('emn-session-lock');
    if(!ov){
      ov = document.createElement('div');
      ov.id = 'emn-session-lock';
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(20,20,24,.82);display:flex;align-items:center;justify-content:center;padding:20px;font-family:inherit';
      ov.innerHTML = '<div style="background:#fff;color:#1a1a1a;max-width:420px;width:100%;border-radius:14px;padding:28px 24px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.4)">'
        + '<div style="font-size:20px;font-weight:700;margin-bottom:10px">Abriste esta app en otro dispositivo o pesta\u00f1a</div>'
        + '<div style="font-size:15px;line-height:1.5;color:#555;margin-bottom:20px">Esta sesi\u00f3n se cerr\u00f3 y ya no cuenta tiempo de pr\u00e1ctica. Solo una sesi\u00f3n por app puede estar activa.</div>'
        + '<button type="button" id="emn-session-lock-btn" style="background:#C8102E;color:#fff;border:0;border-radius:10px;padding:12px 26px;font-size:16px;font-weight:600;cursor:pointer">Usar aqu\u00ed</button>'
        + '</div>';
      document.body.appendChild(ov);
      ov.querySelector('#emn-session-lock-btn').addEventListener('click', async () => {
        if(await claim()) ov.remove();
      });
    }
  }

  // Is this session still the newest? (cheap check when the tab comes back)
  async function stillMine(){
    const { data, error } = await emnSupabase.from('app_sessions').select('token').eq('student_id', emnSession.user.id).eq('tool', tool).maybeSingle();
    if(error){ console.error('emnStartHeartbeat: could not read session', error); return true; }
    return !data || data.token === token;
  }
  async function recheck(){
    if(!claimed || locked || document.visibilityState !== 'visible') return;
    if(!(await stillMine())) showLock();
  }
  document.addEventListener('visibilitychange', recheck);
  window.addEventListener('focus', recheck);

  claim();

  // Cronómetro: cuenta segundo a segundo con la misma regla y lo que muestra es lo que se guarda.
  // bar.total = confirmado por la base de datos; pend = contado y aún sin enviar (ms).
  let pend = 0, pendDate = '', last = Date.now(), sending = false;
  const bar = emnTimeBar(emnSession.user.id);
  const isActive = now => !locked && document.visibilityState === 'visible' && now - lastInteraction <= INACTIVITY_LIMIT_MS;
  const dayKey = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const paint = on => bar.draw(Math.floor(pend / 1000), on);

  // Envía lo pendiente. closing = la pestaña se oculta o se cierra: la petición debe sobrevivir (keepalive).
  async function flush(closing){
    const secs = Math.min(60, Math.floor(pend / 1000));
    if(!secs || sending || locked) return;
    sending = true;
    try {
      if(!claimed && !(await claim())) return;
      const args = { p_tool: tool, p_date: pendDate, p_secs: secs, p_token: token };
      let counted, error;
      if(closing){
        const res = await fetch(EMN_SUPABASE_URL + '/rest/v1/rpc/practice_tick', {
          method: 'POST', keepalive: true, body: JSON.stringify(args),
          headers: { apikey: EMN_SUPABASE_ANON_KEY, Authorization: 'Bearer ' + emnSession.access_token, 'Content-Type': 'application/json' }
        });
        if(res.ok) counted = await res.json(); else error = res.status;
      } else ({ data: counted, error } = await emnSupabase.rpc('practice_tick', args));
      if(error){ console.error('emnStartHeartbeat: practice_tick failed', error); return; }
      if(counted === false){ pend = 0; showLock(); paint(false); return; }
      bar.total += secs; pend = Math.max(0, pend - secs * 1000); bar.draw(Math.floor(pend / 1000));
    } catch(e){ console.error('emnStartHeartbeat: practice_tick failed', e); }
    finally { sending = false; }
  }

  setInterval(() => {
    const now = Date.now(), dt = Math.min(now - last, 2000);   // tope: un equipo suspendido no suma horas
    last = now;
    const on = isActive(now);
    if(on){
      if(!pend) pendDate = dayKey(new Date());
      pend += dt;
    }
    paint(on);
    // cada HEARTBEAT_SECONDS; al pausar o cambiar de día, lo que haya
    if(pend >= HEARTBEAT_SECONDS * 1000 || (pend && (!on || pendDate !== dayKey(new Date())))) flush(false);
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState === 'hidden') flush(true); else { last = Date.now(); if(!sending) bar.load(); }   // puede haber practicado en la otra app
  });
  window.addEventListener('pagehide', () => flush(true));
  paint(true);
}
