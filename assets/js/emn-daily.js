/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Práctica diaria en Mi Aula: tarjeta, pop-up de pendientes, ejercicio (Sight Melody en un iframe),
 * badges de semanas cumplidas y animaciones (apagadas por ahora). Tablas: practica_config y practica_hechos (supabase/sql/practica-diaria.sql),
 * y practica_meta (supabase/sql/practica-meta.sql): horas mínimas por semana de cada alumno.
 *
 * emnDaily.load(studentId)          lee la configuración y lo hecho
 * emnDaily.card(ctx)                HTML de la tarjeta. ctx = { today, own, staff, instrumento }
 * emnDaily.bind(el, repaint)        clics de la tarjeta (una sola vez)
 * emnDaily.popup()                  pop-up de pendientes (solo el alumno, una vez por visita)
 *
 * Hay ejercicios de lunes a sábado; el domingo no llegan nuevos.
 * Plazo diario: los de hoy se pueden hacer hasta las 11:59 p.m. de la zona horaria del alumno; lo que no, queda como fallo.
 * Margen: se puede fallar 1 día por semana. Los badges premian semanas cumplidas con la meta de horas (ctx.semanas).
 * Lectura y dictado se responden con una grabación (bucket practica-respuestas). El profesor la marca
 * Bien o Mal y se borra un día después; sin revisar, a los 30 días. Queda solo el resultado en texto,
 * que se descarga en Administrar > Data.
 */
(function(){
  const AREAS = [['melodia','Melodía','♪'], ['ritmo','Ritmo','♩'], ['armonia','Armonía','♬']];
  const MODOS = [['lectura','Lectura'], ['audio','Audio']];
  const BADGES = [[4,'Primer compás'], [12,'En tempo'], [26,'Solista'], [52,'Virtuoso']];   // semanas cumplidas con la meta de horas
  const ANIMACIONES = false;   // confeti y pop-up de badge: apagados por ahora
  const MARGEN = 1;            // días de ejercicios que se pueden fallar por semana
  const D = { sid: null, cfg: null, done: [], metas: [], ctx: {}, repaint: () => {}, popped: {}, error: '', urls: {} };

  const parse = f => { const [y, m, d] = f.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const fmt = d => d.toISOString().slice(0, 10);
  const addDays = (f, n) => { const d = parse(f); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
  const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  const corto = f => { const d = parse(f); return d.getUTCDate() + ' ' + MES[d.getUTCMonth()]; };
  const key = (f, m, a) => f + '|' + m + '|' + a;
  const esDescanso = f => parse(f).getUTCDay() === 0;   // domingo: sin ejercicios
  // Meta de horas de una semana: la última fijada hasta ese lunes (4 h si no hay). Así un cambio no altera semanas pasadas.
  const horasMeta = (metas, lunes) => metas.reduce((best, m) => m.desde <= lunes && (!best || m.desde > best.desde) ? m : best, null)?.horas || 4;
  const lunesDe = f => addDays(f, -((parse(f).getUTCDay() + 6) % 7));
  // Voz/canto, batería/percusión, violín y vientos no reciben Armonía · Lectura (si tocan varios instrumentos, solo si todos son de esos).
  const SIN_ARM = /voz|vocal|canto|cantante|sing|bater[ií]a|drum|percus|viol[ií]n|violin|viento|flaut|flute|piccolo|clarinet|oboe|oboé|saxo|sax\b|trompet|trumpet|trombon|trombón|tromb|tuba|corno|horn|fagot|bassoon/i;
  const sinArmLectura = () => { const p = String(D.ctx.instrumento || '').split(/[,;\/|+&]|\sy\s|\sand\s/i).map(x => x.trim()).filter(Boolean); return !!p.length && p.every(x => SIN_ARM.test(x)); };
  const apagadas = () => D.cfg?.areas_off || [];   // áreas que el profesor apagó para este alumno (por defecto ninguna: recibe las 3)
  const areasDe = m => AREAS.filter(([a]) => !apagadas().includes(a) && !(m === 'lectura' && a === 'armonia' && sinArmLectura()));
  const nivelDe = a => D.cfg?.['nivel_' + a] || 1;
  const desdeDe = m => D.cfg?.['desde_' + m] || null;
  function seedDe(sid, f, m, a){
    let h = 2166136261;
    for(const c of sid + key(f, m, a)){ h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0 || 1;
  }

  async function load(sid){
    D.sid = sid; D.cfg = null; D.done = []; D.metas = []; D.error = ''; D.urls = {}; D.demo = false;
    const mt = await emnSupabase.from('practica_meta').select('desde,horas').eq('student_id', sid);
    if(mt.error) console.error('practica_meta', mt.error); else D.metas = mt.data;
    const c = await emnSupabase.from('practica_config').select('*').eq('student_id', sid).maybeSingle();
    if(c.error){ console.error('practica_config', c.error); D.error = 'No se pudo cargar la práctica diaria.'; return; }
    D.cfg = c.data;
    for(let from = 0; ; from += 1000){
      const r = await emnSupabase.from('practica_hechos').select('fecha,modo,area,aciertos,total,nivel,seed,clef,audio_path,resultado,revisado_en').eq('student_id', sid).order('fecha').order('modo').order('area').range(from, from + 999);
      if(r.error){ console.error('practica_hechos', r.error); D.error = 'No se pudo cargar la práctica diaria.'; return; }
      D.done.push(...r.data);
      if(r.data.length < 1000) break;
    }
  }

  // Alumno ficticio para videos (emn-demo.js): llena la tarjeta sin tocar la base.
  function demo(sid, cfg, done){ D.sid = sid; D.cfg = cfg; D.done = done; D.metas = []; D.error = ''; D.urls = {}; D.demo = true; }

  // Lo que no se hizo entre `min` y `max` (ambos incluidos), lo más antiguo primero.
  function faltan(min, max){
    const hecho = new Set(D.done.map(x => key(x.fecha, x.modo, x.area))), out = [];
    MODOS.forEach(([m]) => {
      const d = desdeDe(m);
      for(let f = d && (d > min ? d : min); f && f <= max; f = addDays(f, 1)){
        if(esDescanso(f)) continue;
        areasDe(m).forEach(([a]) => { if(!hecho.has(key(f, m, a))) out.push({ fecha: f, modo: m, area: a }); });
      }
    });
    return out.sort((x, y) => x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0);
  }
  const pendientes = today => faltan(today, today);                           // solo los de hoy: vencen a las 11:59 p.m.
  const semanasOk = () => D.ctx.semanas || 0;                                 // semanas cumplidas con la meta de horas
  const hechos = () => D.done.filter(x => x.resultado !== 'no');   // 'no' = quedó escrito como no hecho
  const tiempoHtml = () => {
    const r = D.ctx.restante;
    if(typeof r !== 'number') return '<div class="rt-time">⏳ Tienes hasta las 11:59 p.m. de hoy para completar los ejercicios.</div>';
    const h = Math.floor(r / 60), m = r % 60;
    return '<div class="rt-time' + (r < 120 ? ' urg' : '') + '">⏳ Te quedan ' + (h ? h + ' h ' : '') + m + ' min para completar los de hoy (hasta las 11:59 p.m.)</div>';
  };

  // Versión corta para la franja de la tarjeta, al costado del título.
  const tiempoCorto = () => {
    const r = D.ctx.restante;
    if(typeof r !== 'number') return '<span class="rt-left">⏳ Tienes hasta las 11:59 p.m. para los de hoy</span>';
    const h = Math.floor(r / 60), m = r % 60;
    return '<span class="rt-left' + (r < 120 ? ' urg' : '') + '">⏳ Te quedan ' + (h ? h + ' h ' : '') + m + ' min para completar los de hoy</span>';
  };

  // ---------- estilos ----------
  const css = document.createElement('style');
  css.textContent = `
  .rt-card{ border:1.5px solid #C8102E; border-radius:18px; padding:18px 20px; display:flex; flex-direction:column; gap:14px; font-family:Inter,system-ui,sans-serif; }
  .rt-card h2, .rt-box h2{ margin:0; font-family:'Source Serif 4',Georgia,serif; font-weight:600; font-size:24px; color:#C8102E; }
  .rt-sub{ color:#5b6070; font-size:13px; }
  .rt-row{ display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
  .rt-pill{ border:1.5px solid #C8102E; background:#fff; color:#C8102E; border-radius:999px; padding:9px 16px; min-height:42px; font-weight:600; font-size:13.5px; }
  .rt-pill.on{ background:#C8102E; color:#fff; }
  .rt-lv{ width:36px; height:36px; border-radius:50%; border:1.5px solid #d5d8df; background:#fff; color:#2b2e36; font-weight:700; font-size:13px; padding:0; }
  .rt-lv.on{ background:#C8102E; border-color:#C8102E; color:#fff; }
  .rt-name{ width:76px; font-weight:700; font-size:14px; }
  .rt-todo{ display:flex; align-items:center; justify-content:space-between; gap:12px; background:#FAFAFB; border:1px solid #eceef2; border-radius:12px; padding:10px 14px; }
  .rt-todo b{ font-size:14.5px; }
  .rt-go{ background:#C8102E; color:#fff; border:0; border-radius:999px; padding:9px 20px; min-height:40px; font-weight:700; font-size:13.5px; flex:none; }
  .rt-wk{ display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:8px; }
  .rt-d{ display:flex; flex-direction:column; align-items:center; gap:5px; font-size:12px; font-weight:600; color:#5b6070; }
  button.rt-d{ background:none; border:0; padding:0; font-family:inherit; cursor:pointer; }
  .rt-d.cur{ color:#C8102E; font-weight:800; }
  .rt-d i{ width:100%; max-width:60px; aspect-ratio:1; box-sizing:border-box; border-radius:50%; display:flex; align-items:center; justify-content:center; font-style:normal; font-weight:800; font-size:clamp(14px,4.6vw,20px); background:#eceef2; color:#9a9ea9; }
  .rt-d i.full{ background:#C8102E; color:#fff; }
  .rt-d i.hoy{ background:#fff; color:#C8102E; border:3px solid #C8102E; font-size:clamp(12px,3.8vw,16px); }
  .rt-d i.mar{ background:#FBDDE1; color:#6E0A1A; }
  .rt-d i.fail{ background:#1a1a1d; color:#fff; }
  .rt-card.mini{ padding:10px 16px; gap:8px; }
  .rt-left{ color:#6E0A1A; font-size:12.5px; font-weight:600; }
  .rt-left.urg{ background:#1a1a1d; color:#fff; border-radius:999px; padding:4px 10px; }
  .rt-end{ display:flex; align-items:center; gap:16px; margin-left:auto; flex-wrap:wrap; justify-content:flex-end; }
  .rt-wk.mini{ grid-template-columns:repeat(6,36px); gap:8px; }
  .rt-wk.mini .rt-d{ gap:2px; font-size:11px; }
  .rt-wk.mini i{ width:30px; font-size:13px; }
  .rt-wk.mini i.hoy{ border-width:2px; font-size:11px; }
  .rt-time{ background:#FDF1F3; border:1.5px solid #C8102E; color:#6E0A1A; border-radius:12px; padding:11px 14px; font-weight:700; font-size:14.5px; line-height:1.35; }
  .rt-time.urg{ background:#1a1a1d; border-color:#1a1a1d; color:#fff; }
  .rt-prog{ display:flex; flex-direction:column; gap:6px; }
  .rt-bar{ height:12px; border-radius:999px; background:#eceef2; overflow:hidden; }
  .rt-bar div{ height:100%; background:#C8102E; border-radius:999px; }
  .rt-done{ background:#FDF1F3; border:1.5px solid #C8102E; border-radius:14px; padding:14px 16px; font-weight:700; font-size:15px; color:#6E0A1A; }
  @media (max-width:520px){
    .rt-card{ padding:16px 14px; }
    .rt-card.mini{ padding:10px 12px; }
    .rt-todo{ padding:12px 14px; }
    .rt-go{ min-height:48px; padding:10px 22px; font-size:15px; }
    .rt-badges.sm{ width:100%; justify-content:space-between; }
  }
  .rt-ans{ display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 14px; border-bottom:1px solid #eceef2; padding:8px 0; font-size:13.5px; }
  .rt-ans audio{ height:36px; max-width:100%; }
  .rt-badges{ display:flex; gap:14px; flex-wrap:wrap; }
  .rt-badge{ display:flex; flex-direction:column; align-items:center; gap:4px; width:84px; text-align:center; font-size:11.5px; font-weight:600; color:#2b2e36; }
  .rt-badge.off{ color:#9a9ea9; }
  .rt-badge.off svg{ filter:grayscale(1); opacity:.35; }
  .rt-head{ display:flex; align-items:center; justify-content:space-between; gap:8px 16px; flex-wrap:wrap; }
  .rt-badges.sm{ gap:8px; flex-wrap:nowrap; align-items:center; }
  .rt-badges.sm .rt-badge{ width:auto; }
  .rt-over{ position:fixed; inset:0; z-index:1000; background:rgba(20,20,24,.55); display:flex; align-items:center; justify-content:center; padding:16px; font-family:Inter,system-ui,sans-serif; }
  .rt-box{ background:#fff; border-radius:18px; padding:20px; width:min(520px,100%); max-height:90vh; overflow:auto; display:flex; flex-direction:column; gap:12px; }
  .rt-play{ width:min(1200px,100%); height:min(560px,92vh); padding:0; gap:0; overflow:hidden; position:relative; }   /* la altura real la ajusta ajustaPanel() */
  .rt-play iframe{ border:0; width:100%; flex:1; }
  .rt-x{ background:none; border:0; color:#5b6070; font-size:14px; font-weight:600; padding:8px; cursor:pointer; align-self:flex-end; }
  .rt-play .rt-x{ position:absolute; top:6px; right:10px; z-index:5; padding:4px 12px; border-radius:999px; background:rgba(255,255,255,.92); box-shadow:0 1px 4px rgba(0,0,0,.15); }
  .rt-fx{ position:fixed; inset:0; z-index:1100; pointer-events:none; overflow:hidden; font-family:Inter,system-ui,sans-serif; }
  .rt-fx .note{ position:absolute; left:50%; top:55%; font-size:34px; opacity:0; animation:rt-fly 1.4s cubic-bezier(.2,.7,.3,1) forwards; }
  .rt-fx .bit{ position:absolute; top:-12px; width:9px; height:15px; animation:rt-fall 2.6s linear forwards; }
  .rt-fx .msg{ position:absolute; left:50%; top:42%; transform:translate(-50%,-50%); background:#fff; border:2px solid #C8102E; border-radius:20px; padding:18px 28px; text-align:center; box-shadow:0 18px 50px rgba(0,0,0,.25); animation:rt-pop .5s cubic-bezier(.2,1.6,.4,1) both; min-width:220px; }
  .rt-fx .msg strong{ display:block; font-family:'Source Serif 4',Georgia,serif; font-size:26px; color:#C8102E; }
  .rt-fx .msg svg{ animation:rt-spin 1s cubic-bezier(.3,1.4,.5,1) both; }
  @keyframes rt-fly{ 0%{opacity:0; transform:translate(-50%,0) scale(.4)} 15%{opacity:1} 100%{opacity:0; transform:translate(calc(-50% + var(--dx)), var(--dy)) scale(1.3) rotate(var(--r))} }
  @keyframes rt-fall{ to{ transform:translate(var(--dx), 105vh) rotate(var(--r)); } }
  @keyframes rt-pop{ from{ opacity:0; transform:translate(-50%,-50%) scale(.5) } to{ opacity:1; transform:translate(-50%,-50%) scale(1) } }
  @keyframes rt-spin{ from{ transform:rotateY(-540deg) scale(.4) } to{ transform:rotateY(0) scale(1) } }
  @media (prefers-reduced-motion:reduce){ .rt-fx .note, .rt-fx .bit{ display:none } .rt-fx .msg, .rt-fx .msg svg{ animation:none; } }
  `;
  document.head.appendChild(css);

  const medal = (n, size) => '<svg width="' + size + '" height="' + size + '" viewBox="0 0 64 64" aria-hidden="true">' +
    '<path d="M20 2h10l6 18H26zM34 2h10L38 20H28z" fill="#C8102E"/>' +
    '<circle cx="32" cy="40" r="22" fill="' + ({4:'#D8985C', 12:'#C4C9D4', 26:'#F2C14E', 52:'#1a1a1d'}[n]) + '"/>' +
    '<circle cx="32" cy="40" r="17" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>' +
    '<text x="32" y="46" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="18" fill="' + (n === 52 ? '#F2C14E' : '#1a1a1d') + '">' + n + '</text></svg>';

  // ---------- tarjeta ----------
  function badgesHtml(){
    const total = semanasOk(), next = BADGES.find(b => b[0] > total);
    return '<div><div class="rt-row" style="justify-content:space-between"><b>Badges de semanas cumplidas</b><span class="rt-sub">' + total + (total === 1 ? ' semana con tu meta' : ' semanas con tu meta') +
      (next ? ' · faltan ' + (next[0] - total) + ' para «' + next[1] + '»' : '') + '</span></div>' +
      '<div class="rt-badges" style="margin-top:8px">' + BADGES.map(([n, name]) => '<div class="rt-badge' + (total >= n ? '' : ' off') + '">' + medal(n, 54) + name + '</div>').join('') + '</div></div>';
  }
  // Solo las insignias ganadas, pequeñas, para ponerlas al lado del nombre (sin casillas vacías).
  function badgesInline(semanas){
    const ganadas = BADGES.filter(b => semanas >= b[0]);
    if(!ganadas.length) return '';
    return '<span class="rt-badges sm" style="display:inline-flex">' + ganadas.map(([n, name]) => '<span class="rt-badge" title="' + name + ' · ' + n + ' semanas con tu meta" aria-label="' + name + ', ' + n + ' semanas con tu meta">' + medal(n, 32) + '</span>').join('') + '</span>';
  }
  function badgeProgresoHtml(){
    const total = semanasOk(), next = BADGES.find(b => b[0] > total);
    if(!next) return '<div class="rt-done">🏅 ¡Tienes todos los badges!</div>';
    const prev = [...BADGES].reverse().find(b => b[0] <= total), base = prev ? prev[0] : 0;
    return '<div class="rt-prog"><div class="rt-row" style="justify-content:space-between"><b style="font-size:14px">Próximo badge: «' + next[1] + '»</b><span class="rt-sub">' + total + ' de ' + next[0] + ' semanas</span></div>' +
      '<div class="rt-bar"><div style="width:' + Math.max(4, Math.round((total - base) / (next[0] - base) * 100)) + '%"></div></div>' +
      '<div class="rt-sub">Cada semana que llegas a tu meta de horas cuenta. El total nunca se reinicia.</div></div>';
  }
  // Semana en curso (lunes a sábado): círculos grandes para el celular. Se puede fallar MARGEN días por semana.
  function semanaHtml(today, mini){
    const lunes = lunesDe(today), DIAS = ['Lun','Mar','Mié','Jue','Vie','Sáb'];
    let usados = 0, out = '';
    for(let i = 0; i < 6; i++){
      const f = addDays(lunes, i);
      const total = MODOS.filter(([m]) => desdeDe(m) && f >= desdeDe(m)).reduce((n, [m]) => n + areasDe(m).length, 0);
      const n = hechos().filter(x => x.fecha === f).length;
      let cls = 'fut', txt = parse(f).getUTCDate();
      if(total && n >= total){ cls = 'full'; txt = '✓'; }
      else if(total && f === today){ cls = 'hoy'; txt = n + '/' + total; }
      else if(total && f < today){ cls = ++usados <= MARGEN ? 'mar' : 'fail'; txt = '✕'; }
      const abre = cls === 'hoy' && D.ctx.own;   // la bolita de hoy abre lo que falta
      out += (abre ? '<button type="button" data-act="rt-hoy" aria-label="Abrir el ejercicio de hoy" ' : '<div ') + 'class="rt-d' + (f === today ? ' cur' : '') + '"><i class="' + cls + '">' + txt + '</i>' + (f === today ? 'Hoy' : DIAS[i]) + (abre ? '</button>' : '</div>');
    }
    return mini ? '<div class="rt-wk mini">' + out + '</div>'
      : '<div><b>Esta semana</b><div class="rt-wk" style="margin-top:10px">' + out + '</div></div>';
  }
  const nom = (list, k) => (list.find(v => v[0] === k) || [])[1] || k;
  // Por revisar (hasta 30 días) y lo revisado hace menos de un día, por si hay que corregir.
  const porRevisar = today => D.done.filter(x => x.resultado !== 'no' && x.fecha >= addDays(today, -30) &&
    (x.revisado_en ? Date.now() - Date.parse(x.revisado_en) < 86400000 : (x.audio_path || x.total)))
    .sort((x, y) => x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : 0);
  function respuestasHtml(today){
    const rows = porRevisar(today);
    const sinNota = rows.filter(x => x.audio_path && !x.resultado).length;
    return '<div><div class="rt-row" style="justify-content:space-between"><b>Respuestas por revisar</b>' +
      (sinNota > 1 ? '<button type="button" class="rt-pill" data-act="rt-all">Marcar las ' + sinNota + ' como Bien</button>' : '') +
      '</div><div class="rt-sub">El audio se borra un día después de marcarlo (sin revisar, a los 30 días). El resultado se queda.</div>' +
      (rows.length ? '<div style="max-height:320px; overflow:auto">' + rows.map(x => {
        const k = key(x.fecha, x.modo, x.area);
        const oir = x.audio_path ? (D.urls[k] ? '<audio controls autoplay src="' + D.urls[k] + '"></audio>' : '<button type="button" class="rt-pill" data-act="rt-listen" data-k="' + k + '">▶ Escuchar</button>') : '';
        const score = x.total ? '<b>' + x.aciertos + ' de ' + x.total + ' acordes</b>' : '';
        const verlo = x.seed && !(x.modo === 'audio' && x.area === 'armonia') ? '<button type="button" class="rt-pill" data-act="rt-view" data-k="' + k + '">Ver ejercicio</button>' : '';
        const nota = x.total ? '' : [['bien','✓ Bien'], ['mal','✕ Mal']].map(([v, t]) => '<button type="button" class="rt-pill' + (x.resultado === v ? ' on' : '') + '" aria-pressed="' + (x.resultado === v) + '" data-act="rt-grade" data-v="' + v + '" data-k="' + k + '">' + t + '</button>').join('');
        return '<div class="rt-ans"><span>' + corto(x.fecha) + ' · ' + nom(AREAS, x.area) + ' · ' + nom(MODOS, x.modo) + (x.nivel ? ' · Nivel ' + x.nivel : '') + '</span><span class="rt-row">' + score + oir + verlo + nota + '</span></div>';
      }).join('') + '</div>' : '<div class="rt-sub" style="margin-top:6px">No hay respuestas por revisar.</div>') + '</div>';
  }

  // ---------- revisión ----------
  async function grade(rows, value){
    const before = rows.map(x => [x, x.resultado, x.revisado_en]);
    const when = value ? new Date().toISOString() : null;
    rows.forEach(x => { x.resultado = value; x.revisado_en = when; });
    D.repaint();
    const res = await Promise.all(rows.map(x => emnSupabase.from('practica_hechos').update({ resultado: value, revisado_en: when })
      .eq('student_id', D.sid).eq('fecha', x.fecha).eq('modo', x.modo).eq('area', x.area)));
    const err = res.find(r => r.error);
    if(err){ console.error(err.error); before.forEach(([x, r, w]) => { x.resultado = r; x.revisado_en = w; }); D.repaint(); emnAlert('No se pudo guardar la revisión.'); }
  }
  function listaHtml(today){
    const p = pendientes(today);
    if(!p.length) return '';
    return tiempoHtml() + MODOS.map(([m, mt]) => areasDe(m).map(([a, at, ic]) => {
      const mine = p.filter(x => x.modo === m && x.area === a);
      if(!mine.length) return '';
      return '<div class="rt-todo"><div><b>' + ic + ' ' + at + ' · ' + mt + '</b><div class="rt-sub">' +
        (mine.length === 1 ? (mine[0].fecha === today ? 'El de hoy' : 'Pendiente del ' + corto(mine[0].fecha)) : mine.length + ' pendientes, desde el ' + corto(mine[0].fecha)) +
        '</div></div><button type="button" class="rt-go" data-act="rt-do" data-m="' + m + '" data-a="' + a + '">Completar</button></div>';
    }).join('')).join('');
  }
  function metaHtml(today){
    const actual = horasMeta(D.metas, lunesDe(today));
    return '<div class="rt-row"><label class="rt-name" for="rt-meta">Meta</label><select id="rt-meta" class="rt-pill" data-act="rt-meta">' +
      Array.from({ length: 20 }, (_, i) => '<option value="' + (i + 1) + '"' + (i + 1 === actual ? ' selected' : '') + '>' + (i + 1) + ' h</option>').join('') +
      '</select><span class="rt-sub">Horas mínimas por semana. Vale desde esta semana.</span></div>';
  }
  async function saveMeta(horas){
    const sid = D.sid, before = D.metas, row = { desde: lunesDe(D.ctx.today), horas };
    D.metas = before.filter(m => m.desde !== row.desde).concat(row);
    D.repaint();
    const { error } = await emnSupabase.from('practica_meta').upsert(Object.assign({ student_id: sid }, row), { onConflict: 'student_id,desde' });
    if(error){ console.error(error); if(D.sid === sid){ D.metas = before; D.repaint(); } emnAlert('No se pudo guardar la meta.'); }
  }
  function card(ctx){
    D.ctx = ctx;
    const today = ctx.today, activo = MODOS.some(([m]) => desdeDe(m));
    const head = '<div><h2>Práctica diaria</h2>';
    if(D.error) return '<section class="rt-card">' + head + '<div class="rt-sub">' + D.error + '</div></div></section>';
    const inicio = MODOS.map(([m, mt]) => desdeDe(m) && desdeDe(m) > today ? mt + ' empieza el ' + corto(desdeDe(m)) : '').filter(Boolean).join(' · ');
    if(ctx.staff){
      return '<section class="rt-card">' + head + '<div class="rt-sub">Elige qué recibe este alumno de lunes a sábado. Un modo nuevo empieza hoy mismo.</div></div>' +
        metaHtml(today) +
        '<div class="rt-row"><span class="rt-name">Modo</span>' + MODOS.map(([m, mt]) => '<button type="button" class="rt-pill' + (desdeDe(m) ? ' on' : '') + '" aria-pressed="' + !!desdeDe(m) + '" data-act="rt-mode" data-m="' + m + '">' + (desdeDe(m) ? '✓ ' : '') + mt + '</button>').join('') +
        '<span class="rt-sub">' + (activo ? inicio : 'Apagada: el alumno no recibe ejercicios.') + '</span></div>' +
        AREAS.map(([a, at]) => '<div class="rt-row"><span class="rt-name">' + at + '</span><button type="button" class="rt-pill' + (apagadas().includes(a) ? '' : ' on') + '" aria-pressed="' + !apagadas().includes(a) + '" aria-label="' + at + (apagadas().includes(a) ? ' apagada' : ' activa') + '" data-act="rt-area" data-a="' + a + '">' + (apagadas().includes(a) ? 'Apagada' : '✓ Activa') + '</button>' + [1,2,3,4,5].map(n => '<button type="button" class="rt-lv' + (nivelDe(a) === n ? ' on' : '') + '" aria-label="' + at + ' nivel ' + n + '" data-act="rt-level" data-a="' + a + '" data-n="' + n + '">' + n + '</button>').join('') + '</div>').join('') +
        (activo ? semanaHtml(today) : '') + respuestasHtml(today) +
        '<div class="rt-row"><span class="rt-sub">Probar el ejercicio de hoy (no se guarda):</span>' + MODOS.map(([m, mt]) => areasDe(m).map(([a, at]) => '<button type="button" class="rt-pill" data-act="rt-test" data-m="' + m + '" data-a="' + a + '">' + at + ' · ' + mt + '</button>').join('')).join('') + '</div>' +
        '</section>';
    }
    const empezo = activo && MODOS.some(([m]) => desdeDe(m) && desdeDe(m) <= today);
    const body = !activo ? '<div class="rt-sub">Tu profesor aún no activó tu práctica diaria.</div>'
      : (inicio ? '<div class="rt-sub">' + inicio + '.</div>' : '') +
        (empezo && !ctx.own ? '<div class="rt-sub">' + pendientes(today).length + ' ejercicios pendientes.</div>' : '');
    const falta = empezo && ctx.own && pendientes(today).length;
    return '<section class="rt-card mini"><div class="rt-head"><h2>Práctica diaria</h2>' + (falta ? tiempoCorto() : '') +
      (empezo ? '<div class="rt-end">' + semanaHtml(today, true) + (falta ? '<button type="button" class="rt-go" data-act="rt-hoy">Completar</button>' : '') + '</div>' : '') + '</div>' + body + '</section>';
  }

  // ---------- guardar cambios del profesor / admin ----------
  async function saveCfg(patch){
    const before = D.cfg;
    D.cfg = Object.assign({ student_id: D.sid, desde_lectura: null, desde_audio: null, nivel_melodia: 1, nivel_ritmo: 1, nivel_armonia: 1, areas_off: [] }, D.cfg, patch, { updated_at: new Date().toISOString() });
    D.repaint();
    const { error } = await emnSupabase.from('practica_config').upsert(D.cfg, { onConflict: 'student_id' });
    if(error){ console.error(error); D.cfg = before; D.repaint(); emnAlert('No se pudo guardar el cambio.'); }
  }

  // ---------- hacer un ejercicio ----------
  async function listen(k){
    const row = D.done.find(x => key(x.fecha, x.modo, x.area) === k);
    if(!row?.audio_path) return;
    const { data, error } = await emnSupabase.storage.from('practica-respuestas').createSignedUrl(row.audio_path, 3600);
    if(error){ console.error(error); emnAlert('No se pudo abrir la grabación.'); return; }
    D.urls[k] = data.signedUrl;
    D.repaint();
  }

  const srcDe = (item, nivel, seed, clef) => '/sight-melody?embed=1&reto=1&area=' + item.area + '&modo=' + item.modo + '&nivel=' + nivel + '&seed=' + seed + '&clef=' + clef;

  // El panel del ejercicio se ajusta a la altura real del contenido (la avisa emn-sight-reto.js por postMessage): sin huecos en blanco.
  function ajustaPanel(over){
    const box = over.querySelector('.rt-play'), frame = over.querySelector('iframe');
    box.style.visibility = 'hidden';   // no se muestra hasta conocer su altura: aparece ya en su tamaño, sin "encogerse"
    const mostrar = () => { box.style.visibility = ''; };
    setTimeout(mostrar, 900);          // por si el ejercicio no avisa su altura: se muestra igual
    const on = e => {
      if(!over.isConnected){ window.removeEventListener('message', on); return; }
      if(e.origin !== location.origin || e.source !== frame.contentWindow || !(e.data?.emnRetoH > 0)) return;
      box.style.height = Math.min(Math.max(e.data.emnRetoH, 280), Math.round(window.innerHeight * 0.92)) + 'px';
      mostrar();
    };
    window.addEventListener('message', on);
  }

  function view(k){
    const row = D.done.find(x => key(x.fecha, x.modo, x.area) === k);
    if(!row?.seed) return;
    const over = document.createElement('div');
    over.className = 'rt-over';
    over.innerHTML = '<div class="rt-box rt-play" role="dialog" aria-modal="true" aria-label="Ejercicio del alumno"><button type="button" class="rt-x">Cerrar ✕</button><iframe allow="autoplay" src="' + srcDe(row, row.nivel, row.seed, row.clef === 'bass' ? 'bass' : 'treble') + '&ver=1"></iframe></div>';
    document.body.appendChild(over);
    over.querySelector('.rt-x').onclick = () => over.remove();
    ajustaPanel(over);
  }

  function open(item, test){
    const clef = /bajo|bass|cello|chelo|trombon|trombón|tuba|fagot/i.test(D.ctx.instrumento || '') ? 'bass' : 'treble';
    const nivel = nivelDe(item.area), seed = seedDe(D.sid, item.fecha, item.modo, item.area);
    const src = srcDe(item, nivel, seed, clef);
    const over = document.createElement('div');
    over.className = 'rt-over';
    over.innerHTML = '<div class="rt-box rt-play" role="dialog" aria-modal="true" aria-label="Ejercicio"><button type="button" class="rt-x">Cerrar ✕</button><iframe allow="microphone; autoplay" src="' + src + '"></iframe></div>';
    document.body.appendChild(over);
    const frame = over.querySelector('iframe');
    ajustaPanel(over);
    let finished = false;
    const close = () => { window.removeEventListener('message', onMsg); over.remove(); };
    const onMsg = async e => {
      if(e.origin !== location.origin || e.source !== frame.contentWindow || e.data?.emnReto !== 1 || finished) return;
      finished = true;
      const row = { fecha: item.fecha, modo: item.modo, area: item.area, aciertos: e.data.aciertos ?? null, total: e.data.total ?? null, nivel, seed, clef, audio_path: null };
      if(D.demo && !test) D.done.push(row);   // alumno ficticio: se marca en pantalla, no se guarda nada
      else if(!test){
        const fail = (err, msg) => { console.error(err); finished = false; frame.contentWindow.postMessage({ emnRetoRetry: 1 }, location.origin); emnAlert(msg); };
        const blob = e.data.audio;
        if(blob instanceof Blob){
          const type = (blob.type || 'audio/webm').split(';')[0];
          row.audio_path = D.sid + '/' + item.fecha + '_' + item.modo + '_' + item.area + '.' + (type === 'audio/mp4' ? 'mp4' : type === 'audio/ogg' ? 'ogg' : 'webm');
          const up = await emnSupabase.storage.from('practica-respuestas').upload(row.audio_path, blob, { contentType: type, upsert: true });
          if(up.error) return fail(up.error, 'No se pudo enviar tu grabación. Revisa tu conexión y vuelve a intentarlo.');
        }
        const { error } = await emnSupabase.from('practica_hechos').insert(Object.assign({ student_id: D.sid }, row));
        if(error && error.code !== '23505') return fail(error, 'No se pudo guardar. Si ya pasó el día, este ejercicio venció.');
        if(!error) D.done.push(row);
      }
      close();
      celebrate(row, test);
      D.repaint();
    };
    window.addEventListener('message', onMsg);
    over.querySelector('.rt-x').onclick = close;
  }

  // ---------- animaciones ----------
  function celebrate(row, test){
    if(!ANIMACIONES && !D.demo) return;   // con el alumno ficticio sí salen, para el video
    const left = test ? 1 : pendientes(D.ctx.today).length;
    const badge = null;   // los badges ahora son por semanas cumplidas, no por ejercicios
    const fx = document.createElement('div');
    fx.className = 'rt-fx';
    fx.setAttribute('role', 'status');
    const colors = ['#C8102E','#F2C14E','#2F6FDB','#0F8A4F','#7A3FB5'];
    const rand = (a, b) => a + Math.random() * (b - a);
    let html = '';
    for(let i = 0; i < 14; i++) html += '<span class="note" style="color:' + colors[i % 5] + ';--dx:' + rand(-260, 260) + 'px;--dy:' + rand(-300, -80) + 'px;--r:' + rand(-60, 60) + 'deg;animation-delay:' + rand(0, .25) + 's">' + ['♪','♫','♩','♬'][i % 4] + '</span>';
    if(!left || badge) for(let i = 0; i < 90; i++) html += '<span class="bit" style="left:' + rand(0, 100) + '%;background:' + colors[i % 5] + ';--dx:' + rand(-80, 80) + 'px;--r:' + rand(180, 900) + 'deg;animation-delay:' + rand(0, .7) + 's"></span>';
    const score = row.total ? row.aciertos + ' de ' + row.total + ' acordes' : '';
    html += '<div class="msg">' + (badge
      ? medal(badge[0], 96) + '<strong>¡Nuevo badge!</strong>' + badge[1] + ' · ' + badge[0] + ' ejercicios'
      : !left ? '<strong>¡Bien hecho!</strong>Completaste todos tus retos 🎉'
      : '<strong>¡Bien hecho!</strong>' + (score || (test ? 'Prueba: no se guarda' : left + ' por hacer'))) + '</div>';
    fx.innerHTML = html;
    document.body.appendChild(fx);
    setTimeout(() => fx.remove(), badge || !left ? 3400 : 1900);
  }

  // ---------- pop-up al entrar ----------
  function popup(){
    if(!D.ctx.own || D.popped[D.sid] || D.error) return;
    D.popped[D.sid] = true;
    retos();
  }
  function retos(){
    if(!pendientes(D.ctx.today).length) return;
    const over = document.createElement('div');
    over.className = 'rt-over';
    const draw = () => {
      const n = pendientes(D.ctx.today).length;
      if(!n){ over.remove(); return; }
      over.innerHTML = '<div class="rt-box" role="dialog" aria-modal="true" aria-label="Tus retos"><h2>Tus retos de hoy</h2><div class="rt-sub">Tienes ' + n + (n === 1 ? ' ejercicio pendiente.' : ' ejercicios pendientes.') + '</div>' + listaHtml(D.ctx.today) + '<button type="button" class="rt-x">Más tarde</button></div>';
    };
    draw();
    document.body.appendChild(over);
    over.addEventListener('click', e => {
      if(e.target.closest('.rt-x')){ over.remove(); return; }
      const b = e.target.closest('[data-act="rt-do"]');
      if(!b) return;
      over.remove();
      hacer(b.dataset.m, b.dataset.a);
    });
  }
  function hacer(m, a){
    if(!D.ctx.own) return;
    const item = pendientes(D.ctx.today).find(x => x.modo === m && x.area === a);
    if(item) open(item, false);
  }
  // Clic en la bolita de hoy: con un solo pendiente lo abre; con varios muestra la lista.
  function hoy(){
    if(!D.ctx.own) return;
    const p = pendientes(D.ctx.today);
    if(p.length === 1) open(p[0], false); else retos();
  }

  function bind(el, repaint){
    D.repaint = repaint;
    el.addEventListener('change', e => { if(e.target.dataset.act === 'rt-meta' && D.ctx.staff) saveMeta(Number(e.target.value)); });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-act^="rt-"]');
      if(!b) return;
      const act = b.dataset.act, m = b.dataset.m, a = b.dataset.a;
      if(act === 'rt-do') hacer(m, a);
      else if(act === 'rt-hoy') hoy();
      else if(!D.ctx.staff) return;
      else if(act === 'rt-listen') listen(b.dataset.k);
      else if(act === 'rt-view') view(b.dataset.k);
      else if(act === 'rt-grade'){
        const row = D.done.find(x => key(x.fecha, x.modo, x.area) === b.dataset.k);
        if(row) grade([row], row.resultado === b.dataset.v ? null : b.dataset.v);   // segundo clic = deshacer
      }
      else if(act === 'rt-all') grade(porRevisar(D.ctx.today).filter(x => x.audio_path && !x.resultado), 'bien');
      else if(act === 'rt-test') open({ fecha: D.ctx.today, modo: m, area: a }, true);
      else if(act === 'rt-mode') saveCfg({ ['desde_' + m]: desdeDe(m) ? null : D.ctx.today });
      else if(act === 'rt-level') saveCfg({ ['nivel_' + a]: Number(b.dataset.n) });
      else if(act === 'rt-area'){
        const off = apagadas().includes(a) ? apagadas().filter(x => x !== a) : [...apagadas(), a];
        if(off.length >= AREAS.length){ emnAlert('Deja al menos un área activa. Para no enviar ejercicios, apaga el modo.'); return; }
        saveCfg({ areas_off: off });
      }
    });
  }

  // Si hoy ya completó todos sus ejercicios: cuántos días lleva practicando (elige la frase del día). Si no, 0.
  function diaCumplido(){
    const t = D.ctx.today;
    if(!t || D.error || esDescanso(t) || !MODOS.some(([m]) => desdeDe(m) && desdeDe(m) <= t) || pendientes(t).length) return 0;
    return new Set(hechos().filter(x => x.fecha <= t).map(x => x.fecha)).size;
  }

  window.emnDaily = { diaCumplido, load, demo, card, bind, popup, horasMeta, badgesInline, meta: lunes => horasMeta(D.metas, lunes) };
})();
