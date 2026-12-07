/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Sala de SingSync: puente entre una herramienta (Sight Melody, Improvisation Lab,
 * Interview Prep) abierta dentro de la sala y la otra computadora.
 * La herramienta se carga en un iframe de SingSync con ?embed=1&room=1&tool=<nombre>&rol=<profesor|alumno>.
 * No abre ningún canal propio: habla con SingSync por postMessage y SingSync reenvía
 * cada mensaje por el canal privado de la sala (el mismo de la llamada), así que no hace falta código.
 *
 * window.emnRoom = { on (bool), lead, tool, send(ev, payload), sub(ev, fn), onAny(fn), sync(getState, applyState) }
 */
(function(){
  var q = new URLSearchParams(location.search);
  var on = window.top !== window && q.get('room') === '1' && !!q.get('tool');
  var R = { on: on, lead: q.get('rol') === 'profesor', tool: q.get('tool') || '' };
  window.emnRoom = R;
  // solo=1: la herramienta abierta desde el espacio personal de SingSync (sin sala): mismo aspecto y piano, nada se comparte
  var solo = window.top !== window && q.get('solo') === '1';
  if(!on && !solo) return;

  document.documentElement.classList.add('is-room');
  var st = document.createElement('style');
  // dentro de la sala la herramienta usa todo el espacio: sin cabeceras ni pies de página propios
  st.textContent = '.is-room .topbar, .is-room .brandline-below, .is-room footer, .is-room .emn-header, .is-room .live-link{ display:none !important; } .is-room body{ min-height:0; }';
  document.head.appendChild(st);

  // Sight Melody: la ruedita de settings va a la izquierda del menú Melody / Rhythm / Harmony (la cabecera de la app queda oculta)
  function moveGear(){
    var g = document.getElementById('gearBtn'), row = document.querySelector('.mode-toggle-row');
    if(g && row && g.parentNode !== row) row.insertBefore(g, row.firstChild);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', moveGear); else moveGear();
  window.addEventListener('load', moveGear);

  // Las teclas del piano de SingSync (y Z/X para la octava) siguen sonando aunque el foco esté dentro de la herramienta.
  var PIANO = /^(Key[AWSEDFTGYHUJKOLPZX]|Semicolon)$/;
  ['keydown', 'keyup'].forEach(function(type){
    document.addEventListener(type, function(e){
      if(e.ctrlKey || e.metaKey || e.altKey || !PIANO.test(e.code)) return;
      var t = e.target;
      if(t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox'))) return;
      try{ parent.postMessage({ emnRoomKey: 1, type: type, code: e.code, shift: e.shiftKey, repeat: e.repeat }, location.origin); }catch(err){}
    }, true);
  });

  if(!on) return;

  var handlers = {}, any = [];
  R.send = function(ev, payload){ try{ parent.postMessage({ emnRoom: 1, tool: R.tool, ev: ev, p: payload }, location.origin); }catch(e){} };
  R.sub = function(ev, fn){ (handlers[ev] = handlers[ev] || []).push(fn); };
  R.onAny = function(fn){ any.push(fn); };
  window.addEventListener('message', function(e){
    if(e.origin !== location.origin || e.source !== parent) return;
    var d = e.data;
    if(!d || d.emnRoomIn !== 1 || d.tool !== R.tool) return;
    (handlers[d.ev] || []).forEach(function(f){ f(d.p); });
    any.forEach(function(f){ f(d.ev, d.p); });
  });

  // Estado compartido simple. El profesor manda al abrir y cuando el alumno lo pide ('hello'); después cualquiera de los dos cambia y el otro lo copia.
  // getState() devuelve un objeto; applyState(s) lo aplica sin avisar al otro. Devuelve push(), que se llama tras cada cambio local.
  R.sync = function(getState, applyState){
    var last = '', applying = false, timer = null;
    function now(){ var s = JSON.stringify(getState()); last = s; R.send('state', JSON.parse(s)); }
    function push(){
      if(applying) return;
      clearTimeout(timer);
      timer = setTimeout(function(){ if(JSON.stringify(getState()) !== last) now(); }, 350);
    }
    R.sub('state', function(s){
      applying = true; clearTimeout(timer);
      try{ last = JSON.stringify(s); applyState(s); } finally { applying = false; }
    });
    R.sub('hello', function(){ if(R.lead) now(); });
    if(R.lead) setTimeout(now, 1200); else R.send('hello');
    return push;
  };
})();
