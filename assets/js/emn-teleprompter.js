/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Teleprompter con seguimiento de voz (/teleprompter): el guion se parte en secciones, las palabras
 * dichas pasan a gris y nunca se retrocede. El guion viaja en el enlace (#g=...), no se guarda en servidor.
 */
(function (root) {
  'use strict';

  /* ---------- Texto y comparación (sin DOM, se puede probar con node) ---------- */

  var NUMS = {
    cero: '0', uno: '1', un: '1', una: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9',
    diez: '10', once: '11', doce: '12', trece: '13', catorce: '14', quince: '15', veinte: '20', treinta: '30', cien: '100',
    zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10'
  };

  function norm(w) {
    var s = String(w).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
    return Object.prototype.hasOwnProperty.call(NUMS, s) ? NUMS[s] : s;
  }

  function words(text) {
    return String(text).split(/\s+/).map(norm).filter(Boolean);
  }

  // Distancia de edición, solo para saber si dos palabras son "casi" la misma.
  function distance(a, b) {
    var prev = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      var cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function same(a, b) {
    if (a === b) return true;
    var n = Math.min(a.length, b.length);
    if (n < 4 || /^\d+$/.test(a)) return false;
    return distance(a, b) <= (n >= 8 ? 2 : 1);
  }

  /*
   * Avanza por `script` (palabras de la sección) con lo que se ha oído, desde la posición `pos`.
   * Solo hacia adelante. La palabra siguiente avanza sola; para saltar palabras hacen falta dos
   * seguidas que coincidan, así repetir una frase anterior no empuja el texto.
   * Devuelve la nueva posición y cuántas palabras oídas se usaron para llegar al final.
   */
  function follow(script, heard, pos) {
    for (var i = 0; i < heard.length && pos < script.length; i++) {
      if (same(heard[i], script[pos])) { pos++; continue; }
      if (i === 0) continue;
      for (var k = pos + 1; k < Math.min(pos + 7, script.length); k++) {
        if (same(heard[i], script[k]) && same(heard[i - 1], script[k - 1]) && (heard[i] + heard[i - 1]).length >= 7) {
          pos = k + 1;
          break;
        }
      }
    }
    return { pos: pos, used: i };
  }

  // Cada línea es una toma: lo que se dice de corrido. Las líneas en blanco no cuentan.
  function sections(text) {
    return String(text).split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
  }

  function count(s) { return s.split(' ').length; }

  // Propone las tomas: corta por frases, junta las muy cortas y parte las muy largas por sus comas.
  function takes(text) {
    var out = [];
    sections(text).forEach(function (line) {
      var parts = [];
      (line.match(/.+?(?:[.!?…]+["”»)]*(?=\s|$)|$)/g) || [line]).forEach(function (sentence) {
        sentence = sentence.trim();
        if (!sentence) return;
        if (count(sentence) <= 28) { parts.push(sentence); return; }
        var group = '';
        sentence.split(/(?<=[,;:])\s+/).forEach(function (clause) {
          if (group && count(group + ' ' + clause) > 22) { parts.push(group); group = ''; }
          group = group ? group + ' ' + clause : clause;
          var w = group.split(' ');
          while (w.length > 34) parts.push(w.splice(0, 22).join(' '));
          group = w.join(' ');
        });
        if (group) parts.push(group);
      });
      var first = out.length;
      parts.forEach(function (p) {
        var last = out.length - 1;
        if (last >= first && (count(out[last]) < 8 || count(p) < 5) && count(out[last] + ' ' + p) <= 28) out[last] += ' ' + p;
        else out.push(p);
      });
    });
    return out.join('\n\n');
  }

  var core = { norm: norm, words: words, follow: follow, sections: sections, takes: takes };
  if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }

  /* ---------- Página ---------- */

  var $ = function (id) { return document.getElementById(id); };
  var Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
  var KEY = 'emn.teleprompter';

  var list = [], at = 0, pos = 0, spans = [], script = [], spanAt = [];
  var rec = null, listening = false, running = false, session = null, endTimer = null, nextTimer = null, lock = null;

  function store(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} }
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function save() { store({ text: $('texto').value, lang: $('idioma').value, size: size }); }

  /* Enlace: el guion va comprimido después del #, que el navegador no envía al servidor. */
  function b64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64(s) {
    var bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
  }
  function pipe(bytes, stream) {
    return new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()
      .then(function (b) { return new Uint8Array(b); });
  }
  function encode(text) {
    var bytes = new TextEncoder().encode(text);
    if (!root.CompressionStream) return Promise.resolve('p' + b64(bytes));
    return pipe(bytes, new CompressionStream('deflate-raw')).then(function (z) { return 'z' + b64(z); });
  }
  function decode(code) {
    var bytes = unb64(code.slice(1));
    var done = code[0] === 'z' ? pipe(bytes, new DecompressionStream('deflate-raw')) : Promise.resolve(bytes);
    return done.then(function (b) { return new TextDecoder().decode(b); });
  }

  var link = '';
  var linkJob = 0;
  function refreshLink() {
    var text = $('texto').value.trim(), job = ++linkJob;
    var total = sections(text).length;
    $('empezar').disabled = !total;
    $('whatsapp').setAttribute('aria-disabled', String(!total));
    $('copiar').disabled = !total;
    $('dividir').disabled = !total;
    $('cuenta').textContent = total ? total + (total === 1 ? ' toma' : ' tomas') : '';
    if (!total) { link = ''; $('whatsapp').removeAttribute('href'); return; }
    encode(text).then(function (code) {
      if (job !== linkJob) return;
      link = location.origin + location.pathname + '#l=' + $('idioma').value + '&g=' + code;
      $('whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(link);
    });
  }

  /* Tamaño de letra */
  var size = 1;
  function setSize(v) {
    size = Math.max(0.6, Math.min(1.8, Math.round(v * 10) / 10));
    document.documentElement.style.setProperty('--size', size);
    scrollToWord();
    save();
  }

  /* Sección en pantalla */
  function show(i) {
    clearTimeout(nextTimer); nextTimer = null;
    at = Math.max(0, Math.min(list.length - 1, i));
    pos = 0; spans = []; script = []; spanAt = [];
    var box = $('guion');
    box.textContent = '';
    list[at].split(' ').forEach(function (w) {
      var s = document.createElement('span');
      s.textContent = w;
      box.appendChild(s);
      box.appendChild(document.createTextNode(' '));
      var n = norm(w);
      if (n) { script.push(n); spanAt.push(spans.length); }
      spans.push(s);
    });
    $('numero').textContent = (at + 1) + ' de ' + list.length;
    $('barra').style.width = ((at + 1) / list.length * 100) + '%';
    $('fin').hidden = true;
    $('lector').scrollTop = 0;
    paint();
  }

  // Lo que ya se oyó antes de cambiar de sección no cuenta para la nueva.
  function forget() {
    if (!session) return;
    Object.keys(session.count).forEach(function (r) { session.skip[r] = session.count[r]; session.base[r] = 0; });
  }
  function go(i) { forget(); show(i); }

  function paint() {
    var upto = pos >= script.length ? spans.length : (pos ? spanAt[pos - 1] + 1 : 0);
    spans.forEach(function (s, i) {
      s.className = i < upto ? 'dicha' : (i === upto ? 'ahora' : '');
    });
    scrollToWord();
  }

  function scrollToWord() {
    var current = document.querySelector('#guion .ahora');
    if (!current) return;
    var box = $('lector');
    var line = parseFloat(getComputedStyle($('guion')).lineHeight) || 40;
    var top = current.offsetTop - line;
    if (top > box.scrollTop) box.scrollTo({ top: top, behavior: 'smooth' });
  }

  function advance() {
    clearTimeout(nextTimer); nextTimer = null;
    if (at < list.length - 1) show(at + 1);
    else { $('fin').hidden = false; }
  }

  function setPos(p) {
    if (p <= pos) return;
    pos = p;
    paint();
    clearTimeout(endTimer);
    // Si solo falta la última palabra y no se reconoce, pasa igual tras una pausa.
    if (pos === script.length - 1 && script.length > 3) {
      endTimer = setTimeout(function () { if (running && pos === script.length - 1) { forget(); advance(); } }, 2500);
    }
  }

  function onResult(e) {
    if (!running) return;
    for (var r = e.resultIndex; r < e.results.length; r++) {
      var heard = words(e.results[r][0].transcript);
      if (!(r in session.base)) { session.base[r] = pos; session.skip[r] = 0; }
      session.count[r] = heard.length;
      // Puede cruzar varias secciones si se habla sin pausa.
      for (var guard = 0; guard < 4; guard++) {
        var rest = heard.slice(session.skip[r]);
        var f = follow(script, rest, session.base[r]);
        setPos(f.pos);
        if (pos < script.length || !script.length) break;
        clearTimeout(endTimer);
        if (at >= list.length - 1) { $('fin').hidden = false; break; }
        session.skip[r] += f.used;
        session.base[r] = 0;
        Object.keys(session.base).forEach(function (k) { if (+k !== r) { session.base[k] = 0; session.skip[k] = session.count[k] || 0; } });
        show(at + 1);
      }
    }
  }

  /* Micrófono: Safari corta la escucha cada cierto rato, así que se vuelve a abrir solo. */
  function micState(text, on) {
    $('mic').textContent = text;
    $('mic').classList.toggle('activo', !!on);
  }

  function listen() {
    if (!Recognition || !running || listening) return;
    rec = new Recognition();
    rec.lang = $('idioma').value;
    rec.continuous = true;
    rec.interimResults = true;
    session = { base: {}, skip: {}, count: {} };
    rec.onstart = function () { micState('Escuchando', true); };
    rec.onresult = onResult;
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        running = false;
        micState('Micrófono bloqueado. Actívalo y toca aquí', false);
      }
    };
    rec.onend = function () {
      listening = false;
      if (running) { micState('Reconectando', false); setTimeout(listen, 150); }
    };
    try { rec.start(); listening = true; } catch (e) { setTimeout(listen, 500); }
  }

  function stop() {
    running = false;
    clearTimeout(endTimer);
    if (rec) { rec.onend = null; rec.onresult = null; try { rec.abort(); } catch (e) {} }
    listening = false;
  }

  function resume() {
    if (!Recognition) { micState('Sin voz en este navegador: usa Siguiente', false); return; }
    running = true;
    listen();
  }

  function wake() {
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; }).catch(function () {});
  }

  function start() {
    list = sections($('texto').value);
    if (!list.length) return;
    save();
    $('inicio').hidden = true;
    $('escena').hidden = false;
    show(0);
    wake();
    resume();
  }

  function split() {
    $('texto').value = takes($('texto').value);
    save(); refreshLink();
  }

  /* Corregir la toma en pantalla. Un Enter la parte en dos; si queda vacía, se borra. */
  var wasRunning = false;
  function edit() {
    wasRunning = running;
    stop();
    micState('En pausa. Toca para seguir', false);
    $('toma').value = list[at];
    $('editor').hidden = false;
    $('toma').focus();
  }
  function closeEdit(keep) {
    if (keep) {
      Array.prototype.splice.apply(list, [at, 1].concat(sections($('toma').value)));
      $('texto').value = list.join('\n\n');
      save(); refreshLink();
    }
    $('editor').hidden = true;
    if (!list.length) { back(); return; }
    session = null;
    show(at);
    if (wasRunning) resume();
  }

  function back() {
    stop();
    if (lock) { lock.release().catch(function () {}); lock = null; }
    $('escena').hidden = true;
    $('inicio').hidden = false;
  }

  function init() {
    var saved = load();
    $('texto').value = saved.text || '';
    $('idioma').value = saved.lang || 'es-US';
    setSize(saved.size || 1);

    var hash = new URLSearchParams(location.hash.slice(1));
    var code = hash.get('g');
    if (code) {
      if (hash.get('l')) $('idioma').value = hash.get('l');
      decode(code).then(function (text) {
        $('texto').value = text;
        save(); refreshLink();
      }).catch(function () {
        $('aviso').textContent = 'El enlace está incompleto. Vuelve a copiarlo o pega el guion aquí.';
        $('aviso').hidden = false;
      });
    }
    if (!Recognition) {
      $('aviso').textContent = 'Este navegador no puede seguir tu voz. En el iPad abre el enlace en Safari (no dentro de WhatsApp).';
      $('aviso').hidden = false;
    }

    $('texto').addEventListener('input', function () { save(); refreshLink(); });
    $('idioma').addEventListener('change', function () { save(); refreshLink(); });
    $('empezar').onclick = start;
    $('copiar').onclick = function () {
      if (!link) return;
      navigator.clipboard.writeText(link).then(function () { $('copiar').textContent = 'Enlace copiado'; })
        .catch(function () { $('copiar').textContent = 'No se pudo copiar'; })
        .then(function () { setTimeout(function () { $('copiar').textContent = 'Copiar enlace'; }, 2000); });
    };
    $('salir').onclick = back;
    $('dividir').onclick = split;
    // Al pegar un guion nuevo se proponen las tomas; después manda lo que escribas.
    $('texto').addEventListener('paste', function () {
      var box = $('texto');
      var replaces = !box.value.trim() || (box.selectionStart === 0 && box.selectionEnd === box.value.length);
      if (replaces) setTimeout(split, 0);
    });
    $('editar').onclick = edit;
    $('guardar').onclick = function () { closeEdit(true); };
    $('cancelar').onclick = function () { closeEdit(false); };
    $('anterior').onclick = function () { go(at - 1); };
    $('reiniciar').onclick = function () { go(at); };
    $('siguiente').onclick = function () { forget(); advance(); };
    $('menos').onclick = function () { setSize(size - 0.1); };
    $('mas').onclick = function () { setSize(size + 0.1); };
    $('mic').onclick = function () {
      if (running) { stop(); micState('En pausa. Toca para seguir', false); } else resume();
    };
    document.addEventListener('keydown', function (e) {
      if ($('escena').hidden || !$('editor').hidden) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); forget(); advance(); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(at - 1); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !$('escena').hidden) wake();
    });
    refreshLink();
  }

  init();
})(typeof window !== 'undefined' ? window : this);
