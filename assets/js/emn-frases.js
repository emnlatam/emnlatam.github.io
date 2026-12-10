/*!
 * © 2026 Escuela de Música y Negocios (EMN) and Daniel Dávila. All rights reserved.
 * Proprietary software, not open source. See /LICENSE.txt.
 *
 * Mi Aula: al cumplir la meta de horas de la semana, el alumno ve una frase o una historia de un músico.
 * La semana cumplida número N muestra siempre la entrada N de la lista, así que no se repiten para un mismo alumno.
 * Para añadir más, agregarlas SOLO al final (cambiar el orden haría repetir). Al acabarse la lista no sale nada.
 *
 * emnFrases.semana(studentId, n)   muestra la de la semana cumplida n, una sola vez
 * emnFrases.ver()                  vista previa (admin): recorre la lista sin guardar nada
 */
(function(){
  const F = (texto, autor) => ({ texto, autor });
  const A = (texto, autor) => ({ texto, autor: 'Atribuida a ' + autor });   // sin fuente confirmada
  const H = (texto, autor) => ({ texto, autor, historia: true });
  const LISTA = [
    F('Aprende tu instrumento. Después practica, practica y practica. Y cuando subas al escenario, olvida todo eso y toca.', 'Charlie Parker'),
    F('No te limites a practicar tu arte: ahonda en sus secretos.', 'Ludwig van Beethoven'),
    H('Andrea Bocelli estudió Derecho, fue abogado un año y cantaba de noche en bares. Triunfó en San Remo a los 35.', 'Andrea Bocelli'),
    F('No toques lo que está ahí, toca lo que no está.', 'Miles Davis'),
    F('El piano no tiene notas equivocadas.', 'Thelonious Monk'),
    H('Django Reinhardt se quemó dos dedos de la mano izquierda, volvió a aprender guitarra y se convirtió en leyenda.', 'Django Reinhardt'),
    F('El virtuosismo es la primera señal de moral en un músico: significa que te lo tomas tan en serio como para practicar.', 'Wynton Marsalis'),
    F('Lo único mejor que cantar es cantar más.', 'Ella Fitzgerald'),
    H('A Shakira la rechazaron del coro del colegio: le dijeron que sonaba como una cabra.', 'Shakira'),
    F('Si suena bien, funciona.', 'Duke Ellington'),
    F('La música es tu experiencia, tus pensamientos, tu sabiduría. Si no la vives, no saldrá de tu instrumento.', 'Charlie Parker'),
    H('Bill Withers trabajaba en una fábrica de aviones. Lanzó su primer disco, el de «Ain’t No Sunshine», a los 32.', 'Bill Withers'),
    F('Haz que los otros músicos suenen bien.', 'Chick Corea'),
    F('Lo bueno de la música es que, cuando te golpea, no sientes dolor.', 'Bob Marley'),
    H('Sonny Rollins, ya famoso, se retiró a practicar casi a diario en un puente de Nueva York, de 1959 a 1961.', 'Sonny Rollins'),
    F('Si los errores no están ahí también, no son ustedes de verdad.', 'Miles Davis'),
    F('El blues es fácil de tocar, pero difícil de sentir.', 'Jimi Hendrix'),
    H('Wes Montgomery era soldador de día para mantener a sus siete hijos y tocaba en dos clubes por la noche.', 'Wes Montgomery'),
    F('Nada grande se logra en el arte sin entusiasmo.', 'Robert Schumann'),
    A('A veces hay que tocar mucho tiempo para sonar como uno mismo.', 'Miles Davis'),
    H('A Charlie Parker, siendo adolescente, le tiraron un platillo a los pies para que bajara del escenario. Siguió practicando.', 'Charlie Parker'),
    F('La vida es tan corta y cada momento tan valioso, y aun así vivimos como si nunca fuera a terminar.', 'Franz Liszt'),
    F('Toca solo lo que escuchas.', 'Chick Corea'),
    H('Carlos Santana lavó platos en un restaurante antes de poder vivir de la música.', 'Carlos Santana'),
    F('Enviar luz a lo profundo del corazón humano: esa es la vocación del artista.', 'Robert Schumann'),
    F('Libertad es no tener miedo.', 'Nina Simone'),
    H('A The Beatles los rechazó el sello Decca en 1962: les dijeron que los grupos de guitarras iban de salida.', 'The Beatles'),
    F('Para mí, la música y la vida son cuestión de estilo.', 'Miles Davis'),
    A('Un problema es una oportunidad para dar lo mejor.', 'Duke Ellington'),
    H('Tony Iommi perdió la punta de dos dedos en una fábrica, se hizo unas prótesis de plástico y creó el sonido de Black Sabbath.', 'Tony Iommi'),
    F('Quien actúa sin prestar atención a lo que hace está desperdiciando su vida.', 'Nadia Boulanger'),
    F('Un héroe es quien entiende la responsabilidad que viene con su libertad.', 'Bob Dylan'),
    H('Juan Gabriel pasó cerca de 18 meses preso en Lecumberri antes de lanzar su carrera.', 'Juan Gabriel'),
    A('Me tomó toda la vida aprender qué no tocar.', 'Dizzy Gillespie'),
    F('La vida es lo que pasa mientras estás ocupado haciendo otros planes.', 'John Lennon'),
    H('Beethoven compuso su Novena Sinfonía estando prácticamente sordo.', 'Ludwig van Beethoven')
  ];

  const css = document.createElement('style');
  css.textContent = `
  .fr-over{ position:fixed; inset:0; z-index:1050; background:rgba(20,20,24,.6); display:flex; align-items:center; justify-content:center; padding:18px; font-family:Inter,system-ui,sans-serif; animation:fr-fade .5s ease both; }
  .fr-box{ background:#fff; border-radius:18px; width:min(540px,100%); max-height:90vh; overflow:auto; box-sizing:border-box; padding:34px 30px 24px; text-align:center; display:flex; flex-direction:column; align-items:center; gap:16px; box-shadow:0 24px 60px rgba(0,0,0,.3); animation:fr-up .7s cubic-bezier(.2,.7,.3,1) both; }
  .fr-kick{ font-size:11.5px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; color:#C8102E; animation:fr-fade .6s ease .35s both; }
  .fr-line{ width:64px; height:2px; background:#C8102E; animation:fr-line .8s ease .45s both; }
  .fr-text{ margin:0; font-family:'Source Serif 4',Georgia,serif; font-weight:500; font-size:clamp(20px,5.4vw,26px); line-height:1.4; color:#1a1a1d; animation:fr-up .8s ease .75s both; }
  .fr-by{ font-size:13.5px; font-weight:600; color:#5b6070; animation:fr-fade .8s ease 1.3s both; }
  .fr-ok{ margin-top:4px; border:0; border-radius:999px; background:#C8102E; color:#fff; font:700 14px Inter,system-ui,sans-serif; padding:12px 30px; min-height:44px; cursor:pointer; animation:fr-fade .6s ease 1.6s both; }
  @keyframes fr-fade{ from{ opacity:0 } to{ opacity:1 } }
  @keyframes fr-up{ from{ opacity:0; transform:translateY(14px) } to{ opacity:1; transform:none } }
  @keyframes fr-line{ from{ width:0 } to{ width:64px } }
  @media (prefers-reduced-motion:reduce){ .fr-over, .fr-over *{ animation:none !important; } }
  `;
  document.head.appendChild(css);

  function mostrar(x, titulo){
    document.querySelector('.fr-over')?.remove();
    const over = document.createElement('div');
    over.className = 'fr-over';
    over.innerHTML = '<div class="fr-box" role="dialog" aria-modal="true" aria-label="' + titulo + '"><div class="fr-kick">' + titulo + (x.historia ? ' · Una historia' : '') + '</div><div class="fr-line"></div>' +
      '<p class="fr-text">' + (x.historia ? x.texto : '«' + x.texto + '»') + '</p><div class="fr-by">' + x.autor + '</div><button type="button" class="fr-ok">Seguir</button></div>';
    document.body.appendChild(over);
    over.querySelector('.fr-ok').onclick = () => over.remove();
    over.querySelector('.fr-ok').focus({ preventScroll: true });
  }

  function semana(sid, n){
    const x = LISTA[n - 1];
    if(!x) return;
    const k = 'emn-frase-' + sid;
    try{
      if(Number(localStorage.getItem(k)) >= n) return;
      localStorage.setItem(k, n);
    }catch(e){ return; }   // sin almacenamiento saldría en cada visita
    mostrar(x, 'Semana ' + n + ' cumplida');
  }

  let i = 0;
  const ver = () => { mostrar(LISTA[i], 'Vista previa ' + (i + 1) + ' de ' + LISTA.length); i = (i + 1) % LISTA.length; };

  window.emnFrases = { semana, ver };
})();
