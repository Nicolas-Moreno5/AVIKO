const test = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('../sprint3-5/ayuda/baseDePrueba');
const { crearChat } = require('../sprint3-5/ayuda/chat');

let m;
let chat;
test.before(async () => { m = await montar(); chat = crearChat(m); });
test.after(() => m.cerrar());
test.beforeEach(async () => {
    m.reloj.ahora = '2026-12-02 10:00'; // miércoles
    m.ia.responder = null;
    await m.pool.query('DELETE FROM visitas_tecnicas; DELETE FROM revision_servicio');
});

const PREGUNTA = '¿qué días pueden venir para cucarachas en Chapinero?';
const opciones = (texto) => [...(texto || '').matchAll(/^(\d)\. (.+)$/gm)].map((x) => x[2]);
const estado = (u) => chat.controlador.estado.get(u.socket.id);
const filas = async (sql, v = []) => (await m.pool.query(sql, v)).rows;
const contar = async (tabla) => (await filas(`SELECT count(*)::int n FROM ${tabla}`))[0].n;
const REGISTRADO = { ubicacion: 'Suba', direccion: 'Calle 1 # 2-3' };
async function conOpciones(u = chat.anonimo()) { assert.ok(opciones(await u.dice(PREGUNTA)).length); return u; }
async function roto(tabla, probar) {
    await m.pool.query(`ALTER TABLE ${tabla} RENAME TO roto`);
    try { await probar(); } finally { await m.pool.query(`ALTER TABLE roto RENAME TO ${tabla}`); }
}

test('CA-01: reconoce la consulta y dice a qué servicio y lugar se refiere', async () => {
    const t = await chat.anonimo().dice(PREGUNTA);
    assert.match(t, /Horarios libres para cucarachas en Chapinero/);
    assert.equal(opciones(t).length, 5);
    for (const frase of ['¿Tienen cita para el viernes en la tarde?', 'necesito que vayan la próxima semana', '¿cuándo pueden venir?', '¿qué horarios tienen?', '¿pueden venir el viernes?',
        'quiero consultar la disponibilidad', '¿hay cupo para mañana?', 'disponibilidad', '¿qué días tienen libres?', '¿para cuándo tienen visita?', 'quiero ver horarios', '¿qué días puedo agendar una visita?', 'que dias pueden ir a fumigar', '¿me pueden visitar mañana?']) {
        assert.match(await chat.anonimo().dice(frase) || 'PASÓ DE LARGO', /¿Para qué servicio es\?/, frase);
    }
});

test('CA-01: lo que no es una consulta sigue por el camino de siempre', async () => {
    for (const frase of ['hola', 'quiero agendar una visita', 'Quiero agendar la visita el viernes a las 9 con el Ing. Carlos', '¿cuál es el horario de atención?', '¿qué días atienden?', '¿a qué hora abren?', '¿cuánto dura la fumigación?',
        '¿cuándo puedo volver a entrar a la casa?', '¿qué servicios tienen disponibles?', 'el viernes en la tarde', '2', 'sí', 'más opciones', 'reprogramar mi visita', '¿cuándo es mi cita?', '¿cómo evito las cucarachas?', 'tengo una infestación grave',
        '¿cuántos días dura el efecto?', '¿el producto es peligroso para mi gato?', 'gracias']) {
        assert.equal(await chat.anonimo().dice(frase), null, frase);
    }
});

test('CA-01: continúa una solicitud del módulo 3 sin perderla', async () => {
    const u = await chat.cliente(REGISTRADO);
    for (const t of ['quiero cotizar', 'sí', 'una casa', 'ratas', 'severo', 'sí']) await u.dice(t);
    assert.match(await u.dice('sí'), /Qué día y horario prefieres/);
    assert.match(await u.dice('¿qué días tienen disponibles?'), /¿Es para tu solicitud SOL-\d+, de roedores en Suba\?/);
    assert.match(await u.dice('sí'), /Horarios libres para roedores en Suba/);
    const t = await u.dice('2');
    assert.match(t, /Elegiste: .*Todavía no está reservado[\s\S]*terminemos primero tu solicitud SOL-\d+\. ¿Qué día y horario prefieres/);
    assert.equal((await m.solicitudService.enCurso(u.c.id)).estado, 'Requiere evaluación'); // no se abandonó
    assert.match(await u.dice('el jueves en la mañana'), /Aceptas la visita/); // sigue como antes
    assert.match(await u.dice('sí'), /quedó registrada/);
    assert.match(await u.dice('¿cuándo pueden venir?'), /Horarios libres para roedores en Suba/); // sigue hablando de lo mismo
    const w = await chat.vuelve(u.c);
    assert.match(await w.dice('¿cuándo pueden venir?'), /¿Es para tu solicitud SOL-\d+, de roedores en Suba\?/); // ya terminada, sin visita
});

test('CA-01: las respuestas de una solicitud no se confunden con una consulta', async () => {
    const u = await chat.cliente(REGISTRADO);
    for (const t of ['quiero cotizar', 'sí', 'una casa', 'ratas', 'severo', 'sí', 'sí']) await u.dice(t);
    assert.match(await u.dice('necesito que vayan el viernes en la tarde'), /Aceptas la visita/);
    const v = await chat.cliente(REGISTRADO);
    for (const t of ['quiero cotizar', 'sí', 'una casa', 'ratas']) await v.dice(t);
    assert.match(await v.dice('es una infestación grave'), /resumen/);
});

test('CA-02: pide lo que falta, de a un dato por mensaje, en texto libre', async () => {
    const u = chat.anonimo();
    assert.match(await u.dice('¿qué días pueden venir?'), /^¿Para qué servicio es\?/);
    assert.match(await u.dice('tengo unas ratas en la cocina'), /^¿En qué localidad/);
    assert.match(await u.dice('estoy por BARRIOS UNIDOS'), /Horarios libres para roedores en Barrios Unidos/);
    const v = chat.anonimo();
    assert.match(await v.dice('¿qué días pueden ir a Suba?'), /^¿Para qué servicio es\?/);
    assert.match(await v.dice('excrementos'), /roedores o cucarachas|cucarachas o roedores/);
    assert.match(await v.dice('cucarachas'), /cucarachas en Suba/);
    const w = chat.anonimo();
    await w.dice('¿tienen disponibilidad el viernes en la tarde?');
    await w.dice('hormigas');
    assert.ok(opciones(await w.dice('Kennedy')).every((x) => /^Viernes 4 de diciembre, .*(m\.)$/.test(x) && !/a\. m\./.test(x))); // recuerda la preferencia
});

test('CA-02: usa la IA si el servicio no es claro, y no insiste sin fin', async () => {
    const u = chat.anonimo();
    await u.dice('¿qué días pueden venir?');
    m.ia.responder = () => JSON.stringify({ intencion: 'responder', servicio_codigo: 'insectos', candidatos: ['insectos'] });
    assert.match(await u.dice('unos bichos voladores'), /^¿En qué localidad/);
    m.ia.responder = null;
    const v = chat.anonimo();
    await v.dice('¿qué días pueden venir?');
    assert.match(await v.dice('asdf'), /No te entendí/);
    assert.match(await v.dice('qwer'), /asesor/);
});

test('CA-02: si está registrado, ofrece su dirección y pregunta si es esa u otra', async () => {
    const pedir = async (c) => { const u = await chat.cliente(c); return [u, await u.dice('¿qué días pueden venir para cucarachas?')]; };
    const [a, ta] = await pedir(REGISTRADO);
    assert.match(ta, /dirección registrada \(Calle 1 # 2-3, Suba\) o en otra/);
    assert.match(await a.dice('sí'), /cucarachas en Suba/);
    const [b] = await pedir(REGISTRADO);
    assert.match(await b.dice('en otra'), /^¿En qué localidad/);
    assert.match(await b.dice('chia'), /cucarachas en Chía/);
    const [c] = await pedir(REGISTRADO);
    assert.match(await c.dice('no, en Kennedy'), /cucarachas en Kennedy/);
    const [d] = await pedir({ ubicacion: 'Bogotá', direccion: 'Calle 1 # 2-3' });
    assert.match(await d.dice('sí'), /^¿En qué localidad/); // su ubicación no dice la localidad
    const [, te] = await pedir({});
    assert.match(te, /^¿En qué localidad/); // "Pendiente" no es una dirección
    assert.match(await (await chat.cliente(REGISTRADO)).dice(PREGUNTA), /cucarachas en Chapinero/); // ya dijo el lugar
});

test('CA-03: sin cobertura no muestra horarios y orienta al personal', async () => {
    for (const lugar of ['Medellín', 'Usme', 'Soledad', 'Narnia']) {
        const u = chat.anonimo();
        await u.dice('¿qué días pueden venir para cucarachas?');
        let t = await u.dice(lugar);
        if (/No reconozco/.test(t)) t = await u.dice(lugar);
        assert.match(t, /no te muestro horarios|no tengo horarios/, lugar);
        assert.match(t, /asesor/);
        assert.deepEqual(opciones(t), []);
    }
    const u = chat.anonimo();
    assert.match(await u.dice('¿qué días pueden venir para ratas en Cali?'), /no llegamos a ese lugar/);
    assert.match(await u.dice('perdón, es en Suba'), /roedores en Suba/); // se puede corregir
    const v = await chat.cliente({ ubicacion: 'Usme', direccion: 'Calle 9' });
    await v.dice('¿qué días pueden venir para ratas?');
    assert.match(await v.dice('sí'), /no llegamos/);
});

test('CA-04: el curso lo programa el personal y ofrece un asesor', async () => {
    const u = chat.anonimo();
    const t = await u.dice('¿qué días tienen disponibles para el curso de manipulación de alimentos?');
    assert.match(t, /no se agenda como visita.*personal.*asesor\? \(sí \/ no\)/);
    assert.deepEqual(opciones(t), []);
    assert.match(await u.dice('sí'), /Ya le avisé a un asesor/);
    const [d] = await filas('SELECT * FROM derivacion_asesor ORDER BY id DESC LIMIT 1');
    assert.match(d.resumen, /curso de manipulación/);
});

test('CA-05 y CA-06: cinco opciones, "más opciones" y elegir por número', async () => {
    const u = await conOpciones();
    const dos = await u.dice('más opciones');
    assert.match(dos, /^Más horarios/);
    assert.equal(opciones(dos).length, 5);
    assert.equal(opciones(dos)[0], 'Jueves 3 de diciembre, 3:00 p. m.');
    assert.match(await u.dice('3'), /Elegiste: Jueves 3 de diciembre, 5:00 p\. m\./);
    assert.match(await u.dice('9'), /número del 1 al 5/);
    assert.match(await u.dice('la primera'), /Elegiste: Jueves 3 de diciembre, 3:00 p\. m\./);
    const v = await conOpciones();
    assert.equal(opciones(await v.dice('el viernes en la tarde')).length, 5);
    assert.deepEqual(opciones(await v.dice('más opciones')), ['Viernes 4 de diciembre, 5:00 p. m.']);
    assert.match(await v.dice('más opciones'), /No hay más horarios para esa fecha/);
    assert.match(await v.dice('1'), /5:00 p\. m\./);
});

test('CA-06: si la hora elegida se ocupa antes de elegir, lo dice y muestra otras', async () => {
    const u = await conOpciones();
    await m.pool.query(`INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada, estado)
        SELECT '3', 'Suba', 'Calle 1', 'Ratas', nombre, '2026-12-03 10:00', 'Agendada' FROM tecnicos`);
    const t = await u.dice('1');
    assert.match(t, /se acaba de ocupar/);
    assert.ok(!opciones(t).includes('Jueves 3 de diciembre, 10:00 a. m.'));
    assert.equal(opciones(t).length, 5);
});

test('CA-07: cambia de preferencia y pregunta si es ambigua', async () => {
    const u = await conOpciones();
    assert.ok(opciones(await u.dice('el viernes en la tarde')).every((x) => /^Viernes 4/.test(x)));
    assert.deepEqual(opciones(await u.dice('a las 3')), ['Viernes 4 de diciembre, 3:00 p. m.']); // mantiene el día
    assert.ok(opciones(await u.dice('mejor la próxima semana')).every((x) => /(7|9|10|11|12) de diciembre/.test(x)));
    assert.match(await u.dice('el 12'), /¿Te refieres al sábado 12 de diciembre o al martes 12 de enero\?/);
    assert.ok(opciones(await u.dice('de diciembre')).every((x) => /^Sábado 12/.test(x)));
    assert.match(await u.dice('a las 6'), /cerramos/);
    assert.deepEqual(opciones(await u.dice('sí')), ['Jueves 3', 'Viernes 4', 'Sábado 5', 'Lunes 7', 'Miércoles 9'].map((d) => `${d} de diciembre, 5:00 p. m.`));
    const v = chat.anonimo();
    const t = await v.dice('¿tienen cita el 9 para cucarachas en Suba?');
    assert.match(t, /9 de diciembre o al sábado 9 de enero/); // aclara antes de consultar
    assert.deepEqual(opciones(t), []);
});

test('CA-07: "el 5" con cinco opciones en pantalla también puede ser la opción', async () => {
    const u = await conOpciones();
    assert.match(await u.dice('el 5'), /¿Quieres la opción 5, o te refieres al sábado 5 de diciembre o al martes 5 de enero\?/);
    assert.match(await u.dice('la opción 5'), /Elegiste: Jueves 3 de diciembre, 2:00 p\. m\./);
    const v = await conOpciones();
    await v.dice('el 5');
    assert.ok(opciones(await v.dice('diciembre')).every((x) => /^Sábado 5/.test(x)));
});

test('CA-08: fecha no válida: motivo y alternativas', async () => {
    const u = await conOpciones();
    for (const [frase, motivo] of [['ayer', /martes 1 de diciembre ya pasó/], ['31 de noviembre', /"31 de noviembre" no existe/], ['hoy', /24 horas/], ['el domingo', /Los domingos no atendemos/],
        ['el 8 de diciembre', /martes 8 de diciembre es festivo \(Inmaculada Concepción\)/], ['el 20 de diciembre', /hasta el jueves 17 de diciembre/], ['mañana a las 8', /24 horas/]]) {
        const t = await u.dice(frase);
        assert.match(t, motivo, frase);
        assert.match(t, /más próximos/, frase);
        assert.ok(opciones(t).length >= 1 && opciones(t).length <= 5, frase);
    }
});

test('CA-09: urgencia: no agenda, avisa al asesor con el resumen y dice el horario si está cerrado', async () => {
    const u = await conOpciones(await chat.cliente({ nombre: 'Ana Ruiz', ...REGISTRADO }));
    const t = await u.dice('es urgente, hoy mismo');
    assert.match(t, /Para hoy no puedo agendar[\s\S]*avisé a un asesor/);
    assert.doesNotMatch(t, /fuera de horario/);
    assert.deepEqual(opciones(t), []);
    const [d] = await filas('SELECT * FROM derivacion_asesor ORDER BY id DESC LIMIT 1');
    assert.deepEqual([d.motivo, d.estado, d.cliente_id], ['Urgencia', 'pendiente', u.c.id]);
    for (const dato of ['Ana Ruiz', u.c.telefono, 'cucarachas', 'Chapinero', 'es urgente, hoy mismo']) assert.ok(d.resumen.includes(dato), dato);
    const aviso = (await m.notificacionService.pendientes()).at(-1);
    assert.deepEqual([aviso.tipo, aviso.referencia], ['contacto_asesor', `DER-${String(d.id).padStart(6, '0')}`]);
    const antes = await contar('derivacion_asesor');
    await u.dice('urgente por favor');
    assert.equal(await contar('derivacion_asesor'), antes); // no repite el aviso
    assert.match(await u.dice('ver horarios'), /Horarios libres para cucarachas en Chapinero/);

    for (const ahora of ['2026-12-02 19:00', '2026-12-06 10:00', '2026-12-08 10:00', '2026-12-03 07:59']) { // noche, domingo, festivo y antes de abrir
        m.reloj.ahora = ahora;
        assert.match(await chat.anonimo().dice('es urgente, necesito que vengan hoy mismo'), /fuera de horario[\s\S]*lunes a sábado, de 8:00 a\. m\. a 6:00 p\. m\./, ahora);
    }
    m.reloj.ahora = '2026-12-02 10:00';
    const v = chat.anonimo();
    assert.match(await v.dice('¿qué días pueden venir? se me llenó la casa de ratas en Suba'), /avisé a un asesor/);
    assert.match((await filas('SELECT resumen FROM derivacion_asesor ORDER BY id DESC LIMIT 1'))[0].resumen, /sin registrar.*roedores.*Suba/);
    assert.match(await chat.anonimo().dice('no es urgente, ¿qué días pueden venir?'), /Para qué servicio/);
});

test('CA-10: sin cupos, lo dice y ofrece otro periodo o un asesor', async () => {
    await m.pool.query(`INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada, estado)
        SELECT '3', 'Suba', 'Calle 1', 'Ratas', nombre, 'viernes 11 de diciembre', 'Agendada' FROM tecnicos`);
    const u = await conOpciones();
    const t = await u.dice('el 11 de diciembre');
    assert.match(t, /No hay horarios libres[\s\S]*otra fecha[\s\S]*asesor/);
    assert.deepEqual(opciones(t), []);
    assert.equal(opciones(await u.dice('el 12 de diciembre')).length, 5);
    await u.dice('el 11 de diciembre');
    assert.match(await u.dice('asesor'), /avisé a un asesor/);
});

test('CA-11: sin técnico ni precio; si pregunta el precio, ofrece cotizar', async () => {
    const u = await conOpciones(await chat.cliente(REGISTRADO));
    for (const x of u.recibidos) assert.doesNotMatch(x, /Carlos|Laura|Andrés|técnico|\$/i);
    assert.match(await u.dice('¿cuánto cuesta?'), /depende del diagnóstico.*cotización\? \(sí \/ no\)/);
    assert.match(await u.dice('no'), /número que prefieres/);
    assert.match(await u.dice('1'), /Elegiste/);
    await u.dice('¿qué precio tiene?');
    assert.match(await u.dice('sí'), /Abrí tu solicitud SOL-\d+/);
    const v = await chat.anonimo().dice('¿qué días pueden venir para ratas en Suba y cuánto cuesta?');
    assert.match(v, /El valor depende del diagnóstico/);
    assert.equal(opciones(v).length, 5);
});

test('CA-12: aclara que consultar no reserva, y no crea ninguna cita', async () => {
    const antes = [await contar('cita'), await contar('visitas_tecnicas'), await contar('revision_servicio'), await contar('servicio')];
    const u = chat.anonimo();
    assert.match(await u.dice(PREGUNTA), /no los reserva.*se revisa de nuevo/);
    assert.match(await u.dice('1'), /Todavía no está reservado.*quiero agendar una visita/);
    assert.deepEqual(estado(u).horario_elegido, { servicio: 'cucarachas', zona: 'Chapinero', fechaHora: '2026-12-03 10:00' });
    assert.deepEqual([await contar('cita'), await contar('visitas_tecnicas'), await contar('revision_servicio'), await contar('servicio')], antes);
    assert.equal(await u.dice('quiero agendar una visita'), null); // la agenda el bot de siempre
    assert.equal(await u.dice('2'), null); // y sus números ya no son de esta lista
});

test('CA-13: si falla la agenda, lo dice y no muestra horarios', async () => {
    for (const tabla of ['tecnico_horario', 'festivo', 'cobertura']) {
        await roto(tabla, async () => {
            const t = await chat.anonimo().dice(PREGUNTA);
            assert.match(t, /no puedo verificar la disponibilidad[\s\S]*asesor/, tabla);
            assert.deepEqual(opciones(t), []);
        });
    }
    const u = await conOpciones();
    await roto('tecnico_horario', async () => assert.match(await u.dice('1'), /no puedo verificar/));
    assert.equal(await contar("consulta_disponibilidad WHERE resultado = 'error'"), 4);
    // Con un cliente registrado y la base caída del todo.
    const v = await chat.cliente(REGISTRADO);
    await roto('solicitud', async () => {
        assert.match(await v.dice(PREGUNTA), /no puedo verificar/);
        assert.equal(await v.dice('hola'), null); // lo demás sigue al bot de siempre
    });
});

test('CA-14: dos fechas que no se entienden: deja de insistir', async () => {
    const u = await conOpciones();
    assert.match(await u.dice('otra fecha'), /¿Qué día prefieres\?/);
    assert.match(await u.dice('cuando la luna'), /No entendí la fecha/);
    assert.match(await u.dice('blablabla'), /No logré entender la fecha.*asesor.*\(sí \/ no\)/);
    assert.match(await u.dice('sí'), /Ya le avisé a un asesor/);
    const v = chat.anonimo();
    assert.match(await v.dice('¿tienen cita el 9 para cucarachas en Suba?'), /Te refieres/);
    assert.match(await v.dice('el 9'), /No logré entender/);
    const w = await conOpciones();
    await w.dice('el 12');
    await w.dice('diciembre'); // se entendió: la cuenta vuelve a empezar
    assert.match(await w.dice('el 11'), /Te refieres/);
});

test('CA-15: al terminar ofrece los pasos siguientes', async () => {
    const u = await conOpciones();
    const t = await u.dice('1');
    for (const paso of [/agendar/, /otra fecha/, /servicios/, /cobertura/, /asesor/]) assert.match(t, paso);
    assert.match(await u.dice('otra fecha'), /Qué día prefieres/);
    assert.equal(opciones(await u.dice('el lunes')).length, 5);
    assert.match(await u.dice('gracias'), /¿Qué sigue\?/);
    assert.equal(await u.dice('servicios'), null); // responde el bot de siempre
    assert.equal(opciones(await u.dice('más opciones')).length, 5); // puede volver a la lista
    assert.equal(await u.dice('cobertura'), null);
});

test('CA-15: una pregunta suelta la responde el bot de siempre, y la consulta sigue', async () => {
    const u = await conOpciones();
    assert.equal(await u.dice('¿son tóxicos los productos?'), null);
    assert.match(await u.dice('la última'), /Elegiste: Jueves 3 de diciembre, 2:00 p\. m\.\n/);
    assert.match(await u.dice('quiero otra hora'), /Qué día prefieres/);
    const v = chat.anonimo();
    await v.dice('¿qué días pueden venir?');
    assert.equal(await v.dice('¿tienen parqueadero?'), null);
    assert.match(await v.dice('cucarachas'), /En qué localidad/);
    assert.equal(await v.dice('¿y eso cuánto demora?'), null);
    assert.equal(await v.dice('ah bueno'), null); // ya está hablando con el bot de siempre
});

test('CA-16: sin registro y a cualquier hora', async () => {
    for (const ahora of ['2026-12-02 00:00', '2026-12-06 03:00', '2026-12-08 23:59']) {
        m.reloj.ahora = ahora;
        const antes = await contar('clientes');
        assert.equal(opciones(await chat.anonimo().dice(PREGUNTA)).length, 5, ahora);
        assert.equal(await contar('clientes'), antes);
    }
});

test('Registro: guarda cada consulta, y si no puede, responde igual', async () => {
    await m.pool.query('DELETE FROM consulta_disponibilidad');
    const u = await conOpciones(await chat.cliente(REGISTRADO));
    await u.dice('el domingo');
    await chat.controlador.disponibilidad.ultimoRegistro;
    const r = await filas('SELECT * FROM consulta_disponibilidad ORDER BY id');
    assert.deepEqual(r.map((x) => [x.cliente_id, x.servicio_codigo, x.zona, x.resultado, x.intencion]), [
        [u.c.id, 'cucarachas', 'Chapinero', 'opciones', 'consultar_disponibilidad'], [u.c.id, 'cucarachas', 'Chapinero', 'fecha_domingo', 'consultar_disponibilidad']]);
    assert.ok(r[0].conversacion_id);
    assert.equal(r[0].texto, PREGUNTA);
    await roto('consulta_disponibilidad', async () => { await conOpciones(); });
    await roto('derivacion_asesor', async () => assert.match(await (await conOpciones()).dice('asesor'), /No pude avisarle/));
});

test('Convivencia: una pregunta nueva de AVIKO va primero', async () => {
    const s = await m.servicioEn('En proceso', { plaga: 'ratas', servicio_codigo: 'roedores' });
    const u = await chat.vuelve(await m.clienteDAO.buscarPorId(s.cliente_id));
    await conOpciones(u);
    const f = await m.servicioService.cambiarEstado(s.id, 'Finalizada', { actor: 'asesor' });
    await chat.controlador.alCambiarServicio(f);
    assert.match(await u.dice('5'), /Anotado: 5/); // es la nota, no la opción 5
    await u.dice('no');
    // La revisión tiene su propia lista de horarios.
    const t = await u.dice('programar revisión');
    assert.match(t, /Horarios libres para tu revisión/);
    assert.match(await u.dice('1'), /quedó programada/);
});

test('Convivencia: si estaba comentando la nota, se guarda antes de consultar', async () => {
    const s = await m.servicioEn('Finalizada', { plaga: 'cucarachas', servicio_codigo: 'cucarachas' });
    const u = await chat.vuelve(await m.clienteDAO.buscarPorId(s.cliente_id));
    await u.dice('calificar');
    assert.match(await u.dice('5'), /Anotado: 5/);
    assert.match(await u.dice(PREGUNTA), /Registré tu calificación \(5\)[\s\S]*Horarios libres/);
    assert.equal((await m.valoracionDAO.deServicio(s.id)).estado, 'Registrada');
});

test('Convivencia: un incidente va antes que la consulta', async () => {
    const u = await conOpciones(await chat.cliente(REGISTRADO));
    assert.match(await u.dice('mi gato está vomitando, ¿qué días pueden venir?'), /atención médica/);
});

test('0505: la revisión usa la misma agenda (festivos y horarios)', async () => {
    const h = await m.disponibilidadService.obtenerHorariosLibres('2026-12-07', '2026-12-09');
    assert.ok(h.length && !h.some((x) => x.fechaHora.startsWith('2026-12-08')));
    assert.ok(h.every((x) => x.tecnicoId && x.tecnico && x.fechaHora));
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-08 10:00'), false); // festivo
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-09 10:00'), true);
    // Sin la migración 003, sigue con el cálculo anterior.
    await roto('tecnico_horario', async () => assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-09 10:00'), true));
});
