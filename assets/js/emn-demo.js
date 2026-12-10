/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Alumno FICTICIO para grabar videos: "Dany Zare". Aparece en Mi Aula cuando un admin
 * elige "Estudiante" en el menú de rol del header. Todo vive en la página: no lee ni escribe en la base.
 * Para quitarlo: borrar este archivo y las líneas con "emnDemo" / "S.demo" en mi-aula.html.
 */
(function(){
  const CURSOS = ['Piece Preparation', 'Audio & Sight-Read', 'Interview Preparation'];
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  // "Hoy" del alumno demo: siempre el jueves de la semana real, para que el video se vea igual cualquier día.
  const now = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return add(d, 3 - ((d.getDay() + 6) % 7)); };

  function datos(){
    const lunes = add(now(), -3);

    // Una clase de cada materia por semana, en días distintos "al azar" (fijos: no cambian al recargar).
    const clases = [];
    for(let w = -26; w <= 12; w++){
      let seed = (w + 40) * 7919;
      const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
      const libres = [0, 1, 2, 3, 4];
      CURSOS.forEach((curso, i) => {
        const dia = libres.splice(rnd(libres.length), 1)[0];
        clases.push({ id: 'demo-' + (w + 26) + '-' + i, curso, fecha: ymd(add(lunes, w * 7 + dia)), hora: pad(16 + rnd(4)) + ':00', link: 'https://meet.google.com/' });
      });
    }

    // Mock Auditions de los últimos 6 meses ya evaluados: de menos a más.
    const NOTAS = { piece: [48, 55, 61, 68, 75, 82], audio: [42, 50, 54, 63, 70, 76], sight: [38, 44, 52, 57, 64, 70],
                    improv: [45, 49, 58, 66, 71, 78], interview: [55, 62, 66, 73, 79, 84] };
    const hoy = now();
    const puntajes = [0, 1, 2, 3, 4, 5].map(i => {
      const r = { fecha: ymd(new Date(hoy.getFullYear(), hoy.getMonth() - 6 + i, 25)) };
      Object.keys(NOTAS).forEach(k => { r[k] = NOTAS[k][i]; });
      return r;
    });

    // Próximo Mock reservado: último domingo del mes.
    const ultimoDom = m => { const d = new Date(hoy.getFullYear(), m + 1, 0); return add(d, -d.getDay()); };
    let mk = ultimoDom(hoy.getMonth());
    if(ymd(mk) < ymd(hoy)) mk = ultimoDom(hoy.getMonth() + 1);

    // 6 semanas anteriores con la meta cumplida (racha de 6) y esta semana de lunes a jueves.
    const practice = [];
    const sumar = (d, min) => practice.push({ activity_date: ymd(d), tool: 'sight-melody', seconds: min * 60 });
    for(let w = 1; w <= 6; w++) [58, 52, 61, 55, 50].forEach((min, i) => sumar(add(lunes, -7 * w + i), min));
    [55, 50, 58, 47].forEach((min, i) => sumar(add(lunes, i), min));

    // Práctica diaria completa de lunes a miércoles; hoy (jueves) solo falta un dictado (Melodía · Audio).
    const done = [];
    for(let i = 0; i < 4; i++){
      ['lectura', 'audio'].forEach(modo => ['melodia', 'ritmo', 'armonia'].forEach(area =>
        { if(!(i === 3 && modo === 'audio' && area === 'melodia')) done.push({ fecha: ymd(add(lunes, i)), modo, area, resultado: 'bien' }); }));
    }
    const inicio = ymd(add(lunes, -42));
    const cfg = { desde_lectura: inicio, desde_audio: inicio, nivel_melodia: 1, nivel_ritmo: 1, nivel_armonia: 1 };

    const tarea = (id, curso, texto) => ({ id, curso, texto, hecha: false });
    const tareas = [
      tarea('d1', 'Piece Preparation', 'Memorizar el tema de «Autumn Leaves» y tocarlo con metrónomo a 120'),
      tarea('d2', 'Piece Preparation', 'Improvisar 3 coros sobre un blues en Fa y grabarte'),
      tarea('d3', 'Audio & Sight-Read', 'Lectura a primera vista: 4 melodías en Sib mayor'),
      tarea('d4', 'Audio & Sight-Read', 'Dictado de acordes: ii–V–I en tres tonalidades'),
      tarea('d5', 'Interview Preparation', 'Preparar tu respuesta a «¿Por qué Berklee?» en inglés (1 minuto)')
    ];

    // Career Progress: [categoría, campo, valor final, hechos, total]
    const career = {};
    [['social', 'estado', 'Publicado', 7, 10], ['canciones', 'progreso', 'Publicado', 2, 4], ['tv', 'estado', 'Emitido', 1, 2],
     ['diarios', 'estado', 'Publicado', 2, 3], ['presskit', 'estado', 'Listo', 3, 4], ['portfolio', 'estado', 'Publicado', 3, 5],
     ['concursos', 'estado', 'Resultado recibido', 2, 3], ['voluntariado', 'estado', 'Completado', 1, 2]
    ].forEach(([id, campo, fin, n, total]) => { career[id] = Array.from({ length: total }, (_, i) => ({ [campo]: i < n ? fin : 'En proceso' })); });

    return {
      resumen: {
        alumno: { nombre: 'Dany Zare', instrumento: 'Guitarra', pais: 'Peru', cursos: CURSOS.slice(), tareas, profes_curso: {}, drive_link: 'https://drive.google.com/' },
        clases, mock: [{ fecha: ymd(mk), hora: 10 }], puntajes
      },
      practice, career, cfg, done
    };
  }

  window.emnDemo = { nombre: 'Dany Zare', insignia: '/assets/img/badges/insigniaDany.png?v=2', now, datos };
})();
