/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. Copying, cloning, modifying, hosting or redistributing
 * this code or any part of it without written permission is prohibited. See /LICENSE.txt.
 */
// EMN — PDFs de un alumno: calendario de clases (toda su estancia) y reporte mensual para los padres.
// Los usa /calendario (solo admin/profesor). Se generan en el navegador con jsPDF (texto real, no imágenes).
// Las horas salen en hora de Lima (la base las guarda así). El reporte NO lleva nombres de profesores ni calificaciones.
(function(){
  const RED = [200, 16, 46], INK = [26, 26, 29], GRAY = [110, 115, 124], LINE = [216, 219, 223];
  const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  const CURSO_COLOR = [[/theory/i, '#1F6FD1'], [/improvisation lab/i, '#E8730C'], [/piece|improv/i, '#D7263D'], [/audio|read/i, '#1E9E5A'], [/tutor/i, '#7A3FD1'], [/interview/i, '#F2B705'], [/mock/i, '#111111']];
  const colorCurso = c => (CURSO_COLOR.find(([re]) => re.test(c || '')) || [0, '#8A8F98'])[1];
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ymOf = k => k.slice(0, 7);
  const fecha = k => { const [y, m, d] = k.split('-').map(Number); return `${DIAS[new Date(y, m - 1, d).getDay()]} ${d} de ${MESES[m - 1]}`; };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const mesLargo = ym => { const [y, m] = ym.split('-').map(Number); return `${cap(MESES[m - 1])} ${y}`; };
  const hora12 = h => { const [hh, mm] = h.split(':').map(Number); return `${hh % 12 === 0 ? 12 : hh % 12}:${pad(mm)} ${hh < 12 ? 'a. m.' : 'p. m.'}`; };
  const short = c => ({ 'Piece Preparation': 'Piece Prep', 'Audio & Sight-Read': 'Audio & Sight', 'Interview Preparation': 'Interview', 'Improvisation Lab': 'Improv Lab', 'Music Theory': 'Theory' }[c] || (c.length > 13 ? c.slice(0, 12) + '.' : c));

  function lastSunday(y, m){ const d = new Date(y, m + 1, 0); d.setDate(d.getDate() - d.getDay()); return ymd(d); }

  async function loadJsPdf(){
    if(window.jspdf) return window.jspdf.jsPDF;
    await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload = ok; s.onerror = () => no(new Error('No se pudo cargar el generador de PDF.')); document.head.appendChild(s); });
    return window.jspdf.jsPDF;
  }
  let _logo = null;
  async function logoData(){
    if(_logo) return _logo;
    const img = new Image(); img.src = '/assets/img/emn-logo.png';
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return (_logo = c.toDataURL('image/png'));
  }
  const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');

  // Encabezado común: logo, título y datos del alumno. Devuelve la y donde sigue el contenido.
  async function cabecera(doc, titulo, sub){
    doc.addImage(await logoData(), 'PNG', 15, 12, 18, 18);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...INK); doc.text(titulo, 38, 21);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(...GRAY); doc.text(sub, 38, 27.5);
    doc.setDrawColor(...RED); doc.setLineWidth(0.9); doc.line(15, 34, 195, 34);
    return 42;
  }
  function pie(doc){
    const n = doc.getNumberOfPages();
    for(let i = 1; i <= n; i++){
      doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRAY);
      doc.text('Escuela de Música y Negocios · emnlatam.com', 15, 288);
      doc.text(`${i} / ${n}`, 195, 288, { align: 'right' });
    }
  }

  /* ================= Calendario de toda la estancia ================= */
  // a = alumno, clases = todas las clases (se filtran), mockSlots/mockFechas/meet como en /calendario.
  async function calendarioPdf(a, clasesAll, { mockSlots = [], mockFechas = {}, meet = {} } = {}){
    const mias = clasesAll.filter(c => c.alumno_id === a.id).map(c => ({ ...c, h: c.hora.slice(0, 5) }))
      .sort((p, q) => (p.fecha + p.h).localeCompare(q.fecha + q.h));
    if(!mias.length) throw new Error('Este alumno todavía no tiene clases agendadas.');
    const JsPDF = await loadJsPdf(), doc = new JsPDF({ unit: 'mm', format: 'a4' });
    const first = mias[0].fecha, fin = /^\d{4}-\d{2}-\d{2}$/.test(a.datos?.fin || '') ? a.datos.fin : null;
    const last = fin && fin > mias[mias.length - 1].fecha ? fin : mias[mias.length - 1].fecha;
    // Meses de la estancia
    const meses = []; { let [y, m] = first.split('-').map(Number); const [ye, me] = last.split('-').map(Number);
      while(y < ye || (y === ye && m <= me)){ meses.push(`${y}-${pad(m)}`); if(++m > 12){ m = 1; y++; } } }
    // Mock Audition: último domingo de cada mes dentro de la estancia, más los turnos extra del alumno.
    const mocks = []; meses.forEach(ym => { const [y, m] = ym.split('-').map(Number), k = lastSunday(y, m - 1); if(k >= first && k <= last) mocks.push(k); });
    mockSlots.filter(s => s.alumno_id === a.id && s.fecha >= first && s.fecha <= last && !mocks.includes(s.fecha)).forEach(s => mocks.push(s.fecha));
    mocks.sort();
    const mockInfo = k => { const s = mockSlots.find(x => x.alumno_id === a.id && x.fecha === k); return { h: s ? `${pad(s.hora)}:${pad(s.minuto || 0)}` : null, link: mockFechas[k] || meet['Mock Audition'] || '' }; };

    // --- Portada: resumen de la estancia ---
    let y = await cabecera(doc, 'Calendario de clases', a.nombre);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...INK);
    doc.text(`Estancia en EMN: ${fecha(first)} – ${fecha(last)} de ${last.slice(0, 4)}`, 15, y); y += 6;
    doc.setTextColor(...GRAY); doc.setFontSize(9.5);
    doc.text('Todas las horas están en hora de Lima (Perú). Cada clase dura 60 minutos.', 15, y); y += 10;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK); doc.text('Resumen por curso', 15, y); y += 6;
    const cursos = [...new Set(mias.map(c => c.curso))];
    cursos.forEach(c => {
      const n = mias.filter(x => x.curso === c).length;
      doc.setFillColor(...rgb(colorCurso(c))); doc.circle(18, y - 1.3, 1.6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...INK); doc.text(c, 23, y);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...GRAY); doc.text(`${n} clase${n === 1 ? '' : 's'}${a.clases_mes?.[c] ? ` · ${a.clases_mes[c]} al mes` : ''}`, 95, y); y += 7;
    });
    if(mocks.length){
      doc.setFillColor(...rgb(colorCurso('Mock Audition'))); doc.circle(18, y - 1.3, 1.6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...INK); doc.text('Mock Audition', 23, y);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...GRAY); doc.text(`${mocks.length} · último domingo de cada mes`, 95, y); y += 7;
    }
    y += 4;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK); doc.text('Meses', 15, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    meses.forEach(ym => {
      const n = mias.filter(c => ymOf(c.fecha) === ym).length;
      doc.setTextColor(...INK); doc.text(mesLargo(ym), 18, y); doc.setTextColor(...GRAY); doc.text(`${n} clase${n === 1 ? '' : 's'}`, 95, y); y += 6;
    });

    // --- Una página por mes: rejilla + detalle ---
    for(const ym of meses){
      doc.addPage();
      let yy = await cabecera(doc, mesLargo(ym), a.nombre);
      const [Y, Mo] = ym.split('-').map(Number), x0 = 15, cw = 180 / 7, ch = 24;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...GRAY);
      ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].forEach((d, i) => doc.text(d, x0 + i * cw + cw / 2, yy, { align: 'center' }));
      yy += 3;
      const dow0 = (new Date(Y, Mo - 1, 1).getDay() + 6) % 7, dias = new Date(Y, Mo, 0).getDate();
      const delMes = mias.filter(c => ymOf(c.fecha) === ym);
      const mocksMes = mocks.filter(k => ymOf(k) === ym);
      for(let d = 1; d <= dias; d++){
        const idx = dow0 + d - 1, col = idx % 7, row = Math.floor(idx / 7), cx = x0 + col * cw, cy = yy + row * ch;
        const k = `${Y}-${pad(Mo)}-${pad(d)}`;
        doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.setFillColor(255, 255, 255); doc.rect(cx, cy, cw, ch, 'FD');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...INK); doc.text(String(d), cx + 1.6, cy + 4.2);
        let ey = cy + 6.2;
        const evs = [...delMes.filter(c => c.fecha === k).map(c => ({ t: `${c.h} ${short(c.curso)}`, c: colorCurso(c.curso) })),
                     ...(mocksMes.includes(k) ? [{ t: `${mockInfo(k).h || ''} Mock Aud.`.trim(), c: colorCurso('Mock Audition') }] : [])];
        evs.slice(0, 3).forEach(e => {
          doc.setFillColor(...rgb(e.c)); doc.roundedRect(cx + 1, ey, cw - 2, 4.6, 0.8, 0.8, 'F');
          doc.setFont('helvetica', 'bold'); doc.setFontSize(6); doc.setTextColor(e.c === '#F2B705' ? 20 : 255, e.c === '#F2B705' ? 20 : 255, e.c === '#F2B705' ? 20 : 255);
          doc.text(e.t, cx + 2, ey + 3.2); ey += 5.3;
        });
      }
      const filas = Math.ceil((dow0 + dias) / 7);
      yy += filas * ch + 8;
      // Detalle del mes
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(...INK); doc.text('Detalle de las clases', 15, yy); yy += 6;
      const lista = [...delMes.map(c => ({ k: c.fecha, h: c.h, curso: c.curso, link: c.link || meet[c.curso] || '' })),
                     ...mocksMes.map(k => ({ k, h: mockInfo(k).h, curso: 'Mock Audition', link: mockInfo(k).link }))].sort((p, q) => (p.k + (p.h || '')).localeCompare(q.k + (q.h || '')));
      lista.forEach(it => {
        if(yy > 276){ doc.addPage(); yy = 20; }
        doc.setFillColor(...rgb(colorCurso(it.curso))); doc.circle(17, yy - 1.2, 1.4, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...INK); doc.text(cap(fecha(it.k)), 21, yy);
        doc.setFont('helvetica', 'normal'); doc.setTextColor(...GRAY); doc.text(it.h ? hora12(it.h) : 'Hora por confirmar', 74, yy);
        doc.setTextColor(...INK); doc.text(it.curso, 100, yy);
        if(it.link){ doc.setTextColor(...RED); doc.setFontSize(8); doc.textWithLink('Entrar a la clase', 150, yy, { url: it.link }); }
        yy += 6;
      });
      if(!lista.length){ doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRAY); doc.text('Sin clases este mes.', 15, yy); }
    }
    pie(doc);
    return { doc, filename: `EMN-Calendario-${slug(a.nombre)}.pdf` };
  }

  /* ================= Reporte mensual (para los padres) ================= */
  // d = { resumen, notas: { [claseId]: texto }, logros: [..], foco }
  async function reporteMensualPdf(a, clasesAll, ym, d, { mockSlots = [] } = {}){
    const JsPDF = await loadJsPdf(), doc = new JsPDF({ unit: 'mm', format: 'a4' });
    const clasesMes = clasesAll.filter(c => c.alumno_id === a.id && ymOf(c.fecha) === ym).map(c => ({ ...c, h: c.hora.slice(0, 5) }))
      .sort((p, q) => (p.fecha + p.h).localeCompare(q.fecha + q.h));
    const [Y, Mo] = ym.split('-').map(Number), mk = lastSunday(Y, Mo - 1);
    let y = await cabecera(doc, 'Reporte mensual', `${a.nombre} · ${mesLargo(ym)}`);
    const ensure = h => { if(y + h > 280){ doc.addPage(); y = 20; } };
    const titulo = t => { ensure(14); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...RED); doc.text(t.toUpperCase(), 15, y); y += 2; doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(15, y, 195, y); y += 6; };
    const parrafo = (t, x = 15, w = 180, size = 10.5) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size); doc.setTextColor(...INK);
      doc.splitTextToSize(t, w).forEach(l => { ensure(6); doc.text(l, x, y); y += 5.2; });
    };

    const cursos = [...new Set(clasesMes.map(c => c.curso))];
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...GRAY);
    doc.text(`Clases este mes: ${clasesMes.length}${cursos.length ? ' · ' + cursos.join(', ') : ''}`, 15, y); y += 9;

    if((d.resumen || '').trim()){ titulo('Resumen del mes'); parrafo(d.resumen.trim()); y += 4; }

    titulo('Cómo fue cada clase');
    if(!clasesMes.length){ parrafo('Este mes no hubo clases agendadas.'); }
    clasesMes.forEach(c => {
      const nota = (d.notas?.[c.id] || '').trim();
      ensure(nota ? 18 : 9);
      doc.setFillColor(...rgb(colorCurso(c.curso))); doc.circle(17, y - 1.2, 1.5, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...INK);
      doc.text(`${cap(fecha(c.fecha))} · ${c.curso}`, 21, y); y += 5.4;
      if(nota) parrafo(nota, 21, 174, 10); else { doc.setFont('helvetica', 'italic'); doc.setFontSize(9.5); doc.setTextColor(...GRAY); doc.text('Sin comentarios.', 21, y); y += 5.2; }
      y += 2.5;
    });
    const mock = mockSlots.find(s => s.alumno_id === a.id && ymOf(s.fecha) === ym)?.fecha || mk;
    ensure(12); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRAY);
    doc.text(`Mock Audition del mes: ${fecha(mock)}. Su informe de evaluación se envía por separado.`, 15, y); y += 9;

    const logros = (d.logros || []).map(s => s.trim()).filter(Boolean);
    if(logros.length){
      titulo('Logros del mes');
      logros.forEach(l => { ensure(8); doc.setFillColor(...RED); doc.circle(17, y - 1.4, 1, 'F'); parrafo(l, 21, 174); y += 1; });
      y += 3;
    }
    if((d.foco || '').trim()){ titulo('En qué nos enfocamos el próximo mes'); parrafo(d.foco.trim()); }
    pie(doc);
    return { doc, filename: `EMN-Reporte-${slug(a.nombre)}-${ym}.pdf` };
  }

  window.emnReportes = { calendarioPdf, reporteMensualPdf, mesLargo, fecha, cap };
})();
