// SingSync 2.0: pega una marca al final de cada paquete de voz y la quita al recibirlo.
// La marca viaja DENTRO del paquete, así que no puede adelantarse ni atrasarse respecto a la voz.
// Marca (28 bytes): "SS2M" · hora en que salió el paquete (ms) · segundo de la pista · ms desde el inicio del metrónomo.
const MAGIC = 0x5353324d, SIZE = 28;
const S = { on: false, pos: NaN, posAt: 0, rate: 1, met0: NaN };   // lo que pone la página; on = el otro también es 2.0
onmessage = e => Object.assign(S, e.data);

function stamp(frame){
  if(!S.on) return;
  const n = frame.data.byteLength, out = new Uint8Array(n + SIZE), now = Date.now(), v = new DataView(out.buffer);
  out.set(new Uint8Array(frame.data));
  v.setUint32(n, MAGIC);
  v.setFloat64(n + 4, now);
  v.setFloat64(n + 12, S.pos + (now - S.posAt) / 1000 * S.rate);   // NaN si la pista está parada
  v.setFloat64(n + 20, now - S.met0);                              // NaN si el metrónomo está parado
  frame.data = out.buffer;
}
function read(frame){
  const n = frame.data.byteLength - SIZE;
  if(n < 0) return;
  const v = new DataView(frame.data);
  if(v.getUint32(n) !== MAGIC) return;
  const md = frame.getMetadata ? frame.getMetadata() : {};
  postMessage({ rtp: md.rtpTimestamp !== undefined ? md.rtpTimestamp : frame.timestamp, t: v.getFloat64(n + 4), pos: v.getFloat64(n + 12), met: v.getFloat64(n + 20) });
  frame.data = frame.data.slice(0, n);
}
onrtctransform = e => {
  const t = e.transformer, fn = t.options.side === 'send' ? stamp : read;
  t.readable.pipeThrough(new TransformStream({ transform(frame, ctl){ try{ fn(frame); }catch(err){} ctl.enqueue(frame); } })).pipeTo(t.writable);
};
