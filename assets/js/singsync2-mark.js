// SingSync 2.0: lado de la página. Dice qué marca poner en mi voz y qué marca trae la voz del otro que está sonando ahora.
window.SS2Mark = (() => {
  const ok = 'RTCRtpScriptTransform' in window;
  let worker = null, receiver = null, marks = [];
  const wk = () => {
    if(!worker){
      worker = new Worker('/assets/js/singsync2-mark-worker.js');
      worker.onmessage = e => { marks.push(e.data); if(marks.length > 400) marks.splice(0, 100); };   // 400 paquetes ≈ 4 s
    }
    return worker;
  };
  return {
    ok,
    attachSend(sender){ if(ok) sender.transform = new RTCRtpScriptTransform(wk(), { side: 'send' }); },
    attachRecv(r){ if(ok){ receiver = r; marks = []; r.transform = new RTCRtpScriptTransform(wk(), { side: 'recv' }); } },
    set(state){ if(ok) wk().postMessage(state); },
    reset(){ receiver = null; marks = []; },
    // Marca de lo que está sonando AHORA (después del colchón de recepción), o null si no hay.
    now(){
      if(!receiver || !marks.length) return null;
      const s = receiver.getSynchronizationSources()[0];
      if(!s || s.rtpTimestamp === undefined) return null;
      for(let i = marks.length - 1; i >= 0; i--){
        const m = marks[i], dt = ((s.rtpTimestamp - m.rtp) | 0) / 48;   // ms; Opus cuenta a 48 kHz
        if(dt < 0) continue;
        if(dt > 500) return null;   // la marca es vieja: el otro dejó de marcar
        let age = performance.timeOrigin + performance.now() - s.timestamp;   // hace cuánto salió ese paquete del colchón
        if(!(age >= 0 && age < 100)){ age = performance.now() - s.timestamp; if(!(age >= 0 && age < 100)) age = 0; }
        const d = dt + age;
        return { t: m.t + d, pos: m.pos, met: m.met + d, d };
      }
      return null;
    }
  };
})();
