/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Práctica diaria dentro de Sight Melody. Mi Aula abre la página en un iframe con
 * ?embed=1&reto=1&area=melodia|ritmo|armonia&modo=lectura|audio&nivel=1..5&seed=N&clef=treble|bass
 * Se carga justo después del script de la página y usa sus variables (state, generate, etc.).
 * La misma semilla siempre dibuja el mismo ejercicio. Al terminar avisa a Mi Aula con postMessage.
 */
(function(){
  const q = new URLSearchParams(location.search);
  if(q.get('reto') !== '1') return;

  const area = ['melodia','ritmo','armonia'].includes(q.get('area')) ? q.get('area') : 'melodia';
  const modo = q.get('modo') === 'audio' ? 'audio' : 'lectura';
  const nivel = Math.min(5, Math.max(1, Number(q.get('nivel')) || 1));
  const seed = (Number(q.get('seed')) || 1) >>> 0 || 1;
  const i = nivel - 1;
  window.emnRetoSM = { seed };

  // Elecciones del nivel (tonalidad, compás): salen de la semilla, aparte de las notas.
  const rnd = mulberry32((seed ^ 0x9E3779B9) >>> 0);
  const pick = list => list[Math.floor(rnd() * list.length)];

  const ALL = ['2/4','3/4','4/4','5/4','6/4','7/8','6/8','9/8','12/8'];
  const METERS = {
    melodia: [['4/4'], ['4/4','3/4'], ['4/4','3/4','2/4'], ['4/4','3/4','2/4','6/8','9/8','12/8'], ALL],
    ritmo:   [['4/4'], ['4/4','3/4'], ['4/4','3/4','2/4'], ['4/4','3/4','2/4','6/8','9/8','12/8'], ALL],
    armonia: [['4/4'], ['4/4'], ['4/4','3/4'], ['4/4','3/4'], ALL]
  };
  const BARS = { lectura: [2,4,4,8,8], audio: [1,2,2,2,3] };
  const STEPS = [['easy','notpopulated'], ['easy','average'], ['medium','average'], ['hard','average'], ['hard','populated']];

  // Tonalidades por nivel: Do · Do/Sol/Fa · hasta 2 alteraciones · hasta 4 · todas y modos.
  function pickKey(){
    if(nivel === 1) return { tonicKey:'C', qualityMode:'major', modeId:'major' };
    if(nivel === 2) return { tonicKey: pick(['C','G','F']), qualityMode:'major', modeId:'major' };
    const modeId = nivel === 5 ? pick(Object.keys(MODES)) : pick(['major','minor']);
    const qualityMode = MODES[modeId].group;
    const max = nivel === 3 ? 2 : nivel === 4 ? 4 : 6;
    const keys = TONICS.filter(t => effectiveSignature(t.key, qualityMode === 'minor').n <= max);
    return { tonicKey: pick(keys).key, qualityMode, modeId };
  }

  Object.assign(state, pickKey(), {
    mode: area === 'melodia' ? 'melody' : area === 'ritmo' ? 'rhythm' : 'harmony',
    meter: pick(METERS[area][i]),
    measures: area === 'armonia' ? [4,4,4,8,8][i] : BARS[modo][i],
    diff: area === 'melodia' ? ['easy','easy','medium','medium','hard'][i] : STEPS[i][0],
    population: area === 'melodia' ? 'average' : STEPS[i][1],
    clef: q.get('clef') === 'bass' ? 'bass' : 'treble',
    degrees: nivel === 1 ? {1:true,2:true,3:true,4:true,5:true,6:false,7:false,8:false}
                         : {1:true,2:true,3:true,4:true,5:true,6:true,7:true,8:true},
    triads: nivel === 1,
    addTensions: area === 'armonia' && nivel >= 4
  });

  // ---- pantalla fija: sin cambiar modo ni ajustes ----
  document.documentElement.classList.add('is-reto');
  const css = document.createElement('style');
  css.textContent = '.is-reto #gearBtn, .is-reto #modeDd, .is-reto .live-link, .is-reto footer, .is-reto .topbar, .is-reto .brandline-below{ display:none !important; }' +
    '.is-reto body{ padding-bottom:96px; }' +
    '.reto-bar{ position:fixed; left:0; right:0; bottom:0; z-index:60; background:#fff; border-top:2px solid #C8102E; padding:10px 16px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px; font-family:Inter,system-ui,sans-serif; font-size:13.5px; color:#2b2e36; }' +
    '.reto-bar button{ background:#C8102E; color:#fff; border:0; border-radius:999px; padding:11px 28px; font:700 15px Inter,system-ui,sans-serif; cursor:pointer; }' +
    '.reto-bar button:disabled{ opacity:.35; cursor:default; }' +
    '.is-reto.reto-oido #btnDictation, .is-reto.reto-oido .cp-allrow, .is-reto.reto-oido .cp-fams, .is-reto.reto-oido .bpm-row, .is-reto.reto-oido .key-row{ display:none !important; }' +
    '.is-reto.reto-lectura #btnDictation, .is-reto.reto-lectura #btnPlay{ display:none !important; }';
  document.head.appendChild(css);
  document.getElementById('mainStage').onclick = null;   // un clic en la partitura no cambia el ejercicio
  syncAllSettingsUI();

  const AREA_TXT = { melodia:'Melodía', ritmo:'Ritmo', armonia:'Armonía' };
  const ver = q.get('ver') === '1';   // el profesor mira el ejercicio que hizo el alumno
  const bar = document.createElement('div');
  bar.className = 'reto-bar';
  bar.innerHTML = '<div><b>' + AREA_TXT[area] + ' · ' + (modo === 'audio' ? 'Audio' : 'Lectura') + ' · Nivel ' + nivel + '</b><div id="retoHint"></div></div><button type="button" id="retoBtn">Enviar respuesta</button>';
  document.body.appendChild(bar);
  // Panel flotante de Mi Aula sin huecos en blanco: el ejercicio se pega arriba (con sitio para el botón Cerrar) y se avisa
  // la altura real a Mi Aula para que el panel se ajuste. Solo aplica en este modo (reto=1); Sight Melody normal no cambia.
  css.textContent += '.is-reto body{ margin:0; } .is-reto .main{ flex:0 0 auto !important; justify-content:flex-start !important; padding:34px 24px 12px !important; }' +
    // Dictado: la partitura va tapada (visibility:hidden) pero conservaba todo su alto en blanco; se encoge para acercar el BPM / Record.
    '.is-reto #staff-wrap[style*="visibility: hidden"]{ height:28px !important; min-height:0 !important; overflow:hidden !important; }';
  const avisaAltura = () => {
    const m = document.getElementById('mainStage'); if(!m) return;
    document.body.style.setProperty('padding-bottom', bar.offsetHeight + 'px', 'important');
    parent.postMessage({ emnRetoH: Math.ceil(m.getBoundingClientRect().bottom + window.scrollY) + bar.offsetHeight }, location.origin);
  };
  if(window.ResizeObserver){ const ro = new ResizeObserver(avisaAltura); ro.observe(document.getElementById('mainStage')); ro.observe(bar); }
  window.addEventListener('load', avisaAltura); setTimeout(avisaAltura, 400);
  const hint = bar.querySelector('#retoHint'), btn = bar.querySelector('#retoBtn');
  const finish = extra => {
    btn.disabled = true;
    parent.postMessage(Object.assign({ emnReto:1 }, extra || {}), location.origin);
  };
  // si Mi Aula no pudo guardar, la grabación sigue aquí y se puede reintentar
  window.addEventListener('message', e => { if(e.origin === location.origin && e.data?.emnRetoRetry === 1) btn.disabled = false; });

  if(ver){
    btn.hidden = true;
    document.getElementById('recordRow').style.display = 'none';
    hint.textContent = 'Este es el ejercicio que recibió el alumno.';
    return;
  }

  const dict = document.getElementById('btnDictation');
  if(modo === 'lectura' || area !== 'armonia'){
    // La respuesta es una grabación: sin grabar no se puede enviar.
    let take = null;
    btn.disabled = true;
    const publish = publishRecording;
    publishRecording = function(){
      publish();
      take = new Blob(recChunks, { type: recRecorder.mimeType || 'audio/webm' });
      btn.disabled = !take.size;
    };
    const drop = () => { take = null; btn.disabled = true; };
    document.getElementById('btnRecord').addEventListener('click', drop);
    recordStatus.addEventListener('click', e => { if(e.target.closest('.record-delete-btn')) drop(); }, true);
    btn.onclick = () => { if(take) finish({ audio: take }); };

    if(modo === 'lectura'){
      document.documentElement.classList.add('reto-lectura');   // se lee a primera vista: sin escuchar ni tapar
      hint.textContent = (area === 'armonia' ? 'Toca el cifrado con su ritmo' : 'Léelo') + ', grábate (Record) y envía tu respuesta.';
    } else {
      // dictado: la partitura abre tapada y no se puede destapar antes de responder
      dict.classList.add('active');
      updateDictationView();
      dict.style.display = 'none';
      hint.textContent = 'Dale Play, escucha y grábate (Record) repitiendo lo que oíste. Luego envíalo.';
    }
    return;
  }

  // ---- armonía de oído: 3 acordes ----
  const POOL = [['maj','min'], ['maj','min','dim','aug'], ['maj','min','dim','aug','maj7','m7','dom7'],
    ['maj','min','dim','aug','maj7','m7','dom7','hdim','dim7','sus2','sus4'],
    ['maj','min','dim','aug','maj7','m7','dom7','hdim','dim7','sus2','sus4','aug7','maj6','min6']][i];
  const items = CHORD_FAMILIES.flatMap(f => f.items).filter(x => POOL.includes(x.k));
  const list = [0,1,2].map(() => { const item = pick(items), root = 53 + Math.floor(rnd() * 12); return { item, midis: item.iv.map(x => root + x) }; });
  let n = 0, ok = 0, counted = false;

  document.documentElement.classList.add('reto-oido');
  chordSel.clear(); POOL.forEach(k => chordSel.add(k));
  dict.classList.add('active');
  updateDictationView();
  renderChordPicker();

  playChord = async function(){
    currentChord = list[n];
    renderChordPicker();
    await soundChord(currentChord.midis);
  };
  const say = () => { hint.textContent = 'Acorde ' + (n + 1) + ' de 3 · dale Play y elige qué escuchaste.'; };
  say();
  btn.textContent = 'Siguiente acorde';
  btn.disabled = true;
  chordPickerEl.addEventListener('click', () => {
    if(!answerResult || !currentChord || counted) return;
    counted = true;
    if(answerResult.picked === currentChord.item.k) ok++;
    btn.disabled = false;
    if(n === 2){ hint.textContent = 'Acertaste ' + ok + ' de 3.'; btn.textContent = '✓ Terminar'; }
  });
  btn.onclick = () => {
    if(n === 2){ finish({ aciertos: ok, total: 3 }); return; }
    n++; counted = false; currentChord = null; answerResult = null; btn.disabled = true;
    renderChordPicker();
    say();
    playChord();
  };
})();
