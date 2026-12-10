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
   * Avanza por `script` (todas las palabras del guion) con lo oído, desde la posición `pos`. Solo hacia adelante.
   * Va sin esperar: acepta la última palabra a medio decir y salta una mal entendida si la que sigue es larga.
   * Para saltos mayores pide dos seguidas, así repetir una frase anterior no empuja el texto.
   */
  function follow(script, heard, pos) {
    for (var i = 0; i < heard.length && pos < script.length; i++) {
      var w = heard[i];
      if (same(w, script[pos]) || (i === heard.length - 1 && w.length >= 3 && script[pos].indexOf(w) === 0)) { pos++; continue; }
      if (w.length >= 5 && w === script[pos + 1]) { pos += 2; continue; }
      if (w.length >= 6 && w === script[pos + 2]) { pos += 3; continue; }
      if (i === 0) continue;
      for (var k = pos + 1; k < Math.min(pos + 14, script.length); k++) {
        var near = k - pos <= 6;
        if (same(w, script[k]) && same(heard[i - 1], script[k - 1]) && (w + heard[i - 1]).length >= (near ? 5 : 8)) {
          pos = k + 1;
          break;
        }
      }
    }
    return { pos: pos };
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
    return out.join('\n');
  }

  var core = { norm: norm, words: words, follow: follow, sections: sections, takes: takes };
  if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }

  /* ---------- Página ---------- */

  var $ = function (id) { return document.getElementById(id); };
  var Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
  var KEY = 'emn.teleprompter';

  var list = [], pos = 0, spans = [], script = [], spanAt = [], starts = [], began = 0, ended = 0, ticker = null;
  var rec = null, listening = false, running = false, session = null, lock = null;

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
    scrollToWord(true);
    save();
  }

  /* Todo el guion en una sola columna, como créditos. `starts` guarda dónde empieza cada toma. */
  function render() {
    spans = []; script = []; spanAt = []; starts = [];
    var box = $('guion');
    box.textContent = '';
    list.forEach(function (take) {
      var p = document.createElement('p');
      starts.push(script.length);
      take.split(' ').forEach(function (w) {
        var s = document.createElement('span');
        s.textContent = w;
        p.appendChild(s);
        p.appendChild(document.createTextNode(' '));
        var n = norm(w);
        if (n) { script.push(n); spanAt.push(spans.length); }
        spans.push(s);
      });
      box.appendChild(p);
    });
  }

  function current() {
    var i = starts.length - 1;
    while (i > 0 && starts[i] > pos) i--;
    return i;
  }

  function paint(jump) {
    var upto = pos >= script.length ? spans.length : (pos ? spanAt[pos - 1] + 1 : 0);
    spans.forEach(function (s, i) {
      var c = i < upto ? 'dicha' : (i === upto ? 'ahora' : '');
      if (s.className !== c) s.className = c;
    });
    $('numero').textContent = (current() + 1) + ' de ' + list.length;
    $('barra').style.width = (script.length ? pos / script.length * 100 : 0) + '%';
    var done = pos >= script.length;
    $('fin').hidden = !done;
    if (!done) ended = 0; else if (!ended) { ended = Date.now(); tick(); }
    scrollToWord(jump);
  }

  // La línea que toca queda arriba, cerca de la cámara. Con la voz solo sube; con los botones, también baja.
  function scrollToWord(jump) {
    var word = document.querySelector('#guion .ahora');
    if (!word || document.activeElement === $('guion')) return;
    var box = $('lector');
    var line = parseFloat(getComputedStyle($('guion')).lineHeight) || 40;
    var top = Math.max(0, word.offsetTop - line * 0.6);
    if (jump || top > box.scrollTop) box.scrollTo({ top: top, behavior: 'smooth' });
  }

  // Salto con los botones: lo que ya se oyó no cuenta para el sitio nuevo.
  function seek(p) {
    pos = p;
    if (session) Object.keys(session.count).forEach(function (r) { session.skip[r] = session.count[r]; session.base[r] = p; });
    paint(true);
  }
  function go(i) {
    commit();
    if (i >= starts.length) { seek(script.length); return; }
    seek(starts[Math.max(0, i)]);
  }

  /* Cronómetro: desde que se empieza hasta la última palabra, o hasta salir. */
  function tick() {
    var t = Math.floor(((ended || Date.now()) - began) / 1000);
    $('reloj').textContent = Math.floor(t / 60) + ':' + ('0' + t % 60).slice(-2);
  }
  function restart() {
    began = Date.now(); ended = 0;
    tick();
    clearInterval(ticker);
    ticker = setInterval(tick, 250);
  }

  function onResult(e) {
    if (!running || dirty) return;
    for (var r = e.resultIndex; r < e.results.length; r++) {
      var heard = words(e.results[r][0].transcript);
      if (!(r in session.base)) { session.base[r] = pos; session.skip[r] = 0; }
      session.count[r] = heard.length;
      var p = follow(script, heard.slice(session.skip[r]), session.base[r]).pos;
      if (p > pos) { pos = p; paint(false); }
    }
  }

  /*
   * Micrófono: Safari corta la escucha cada cierto rato, así que se vuelve a abrir solo, con el mismo
   * reconocedor (uno nuevo cada vez hace que el iPad pida permiso otra vez). Si se corta enseguida y sin
   * oír nada varias veces seguidas, se detiene y explica qué revisar, en vez de reintentar sin fin.
   */
  var MAX_FAILS = 4, fails = 0, again = null, startedAt = 0, heardAny = false, lastError = '';

  function micState(text, on) {
    $('mic').textContent = text;
    $('mic').classList.toggle('activo', !!on);
  }
  function help(text) {
    $('ayuda').textContent = text || '';
    $('ayuda').hidden = !text;
  }

  function giveUp(code) {
    stop();
    micState('Reintentar', false);
    help('El micrófono no logra escuchar (' + (code || 'se corta solo') + '). En el iPad: abre el enlace en Safari, ' +
      'toca "aA" en la barra de direcciones > Ajustes del sitio web > Micrófono: Permitir, y activa Ajustes > General > ' +
      'Teclado > Activar Dictado. Mientras tanto puedes avanzar con las flechas.');
  }

  function retry(ms) {
    clearTimeout(again);
    again = setTimeout(listen, ms);
  }

  function create() {
    var r = new Recognition();
    r.continuous = true;
    r.interimResults = true;
    r.onstart = function () { micState('Escuchando', true); };
    r.onresult = function (e) { heardAny = true; fails = 0; onResult(e); };
    r.onerror = function (e) {
      lastError = e.error;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') giveUp(e.error);
    };
    r.onend = function () {
      listening = false;
      if (!running) return;
      if (heardAny || Date.now() - startedAt > 3000) fails = 0; else fails++;
      if (fails >= MAX_FAILS) { giveUp(lastError); return; }
      retry(250 + fails * 600);
    };
    return r;
  }

  function listen() {
    if (!Recognition || !running || listening) return;
    if (!rec) rec = create();
    rec.lang = $('idioma').value;
    session = { base: {}, skip: {}, count: {} };
    startedAt = Date.now(); heardAny = false; lastError = '';
    try { rec.start(); listening = true; } catch (e) {
      if (++fails >= MAX_FAILS) giveUp(e.name); else retry(500);
    }
  }

  function stop() {
    running = false;
    clearTimeout(again);
    if (rec) { rec.onstart = rec.onend = rec.onresult = rec.onerror = null; try { rec.abort(); } catch (e) {} rec = null; }
    listening = false;
  }

  function resume() {
    if (!Recognition) { micState('Sin voz en este navegador: usa Siguiente', false); return; }
    running = true;
    fails = 0;
    help('');
    micState('Abriendo', false);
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
    render();
    restart();
    seek(0);
    wake();
    resume();
  }

  function split() {
    $('texto').value = takes($('texto').value);
    save(); refreshLink();
  }

  /*
   * El texto en pantalla se edita ahí mismo. Al cambiar algo se pausa el micrófono;
   * al tocar fuera se guarda y se sigue leyendo desde el mismo sitio.
   */
  var dirty = false, wasRunning = false;
  function changed() {
    if (dirty) return;
    dirty = true;
    wasRunning = running;
    stop();
    micState('Listo, seguir', false);
    help('Editando. Cuando termines, toca "Listo, seguir".');
  }
  function commit() {
    if (!dirty) return;
    dirty = false;
    $('guion').blur();
    help('');
    var old = script, p = pos;
    list = sections($('guion').innerText);
    $('texto').value = list.join('\n');
    save(); refreshLink();
    if (!list.length) { back(); return; }
    render();
    // Si el cambio fue antes de donde ibas, la posición se corre lo mismo que el texto.
    var same0 = 0;
    while (same0 < p && old[same0] === script[same0]) same0++;
    if (same0 < p) p += script.length - old.length;
    session = null;
    seek(Math.max(0, Math.min(script.length, p)));
    if (wasRunning) resume(); else micState('En pausa. Toca para seguir', false);
  }

  function back() {
    clearInterval(ticker);
    dirty = false;
    $('guion').blur();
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
    $('guion').addEventListener('input', changed);
    $('guion').addEventListener('blur', commit);
    $('capo').onclick = function () { commit(); restart(); seek(0); $('lector').scrollTo({ top: 0, behavior: 'smooth' }); };
    $('anterior').onclick = function () { go(current() - 1); };
    $('siguiente').onclick = function () { go(current() + 1); };
    $('menos').onclick = function () { setSize(size - 0.1); };
    $('mas').onclick = function () { setSize(size + 0.1); };
    // En el iPad tocar fuera no siempre cierra la edición: también se cierra con el botón o tocando el fondo.
    $('lector').addEventListener('click', function (e) { if (dirty && !$('guion').contains(e.target)) commit(); });
    $('mic').onclick = function () {
      if (dirty) { commit(); if (!running) resume(); return; }
      if (running) { stop(); micState('En pausa. Toca para seguir', false); } else resume();
    };
    document.addEventListener('keydown', function (e) {
      if ($('escena').hidden) return;
      if (document.activeElement === $('guion')) { if (e.key === 'Escape') $('guion').blur(); return; }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(current() + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(current() - 1); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !$('escena').hidden) wake();
    });
    refreshLink();
  }

  init();
})(typeof window !== 'undefined' ? window : this);
