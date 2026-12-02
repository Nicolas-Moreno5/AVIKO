// Conversaciones completas del Sprint 3, con la IA simulada apagada: se entienden con reglas.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('./ayuda/baseDePrueba');
const { crearChat } = require('./ayuda/chat');

let m;
let chat;
const error = console.error;
before(async () => { m = await montar(); chat = crearChat(m); });
after(async () => { console.error = error; await m.cerrar(); });
beforeEach(() => { m.ia.responder = null; console.error = (...a) => { if (!/IA no pudo/.test(a[0])) error(...a); }; });

const solicitudDe = async (c) => (await m.solicitudDAO.listarPorCliente(c.id))[0];

test('CA-0301-1, 4, 0302-1, 2, 6, 7, 0303-3, 0304-1, 2, 5, 0305-1 y 4: cotización completa', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    let r = await u.dice('Hola, quiero una cotización');
    assert.match(r, /Abrí tu solicitud SOL-\d{6}/);
    assert.match(r, /Calle 1 # 2-3, Suba, Hogar.*misma dirección/);
    r = await u.dice('sí');
    assert.doesNotMatch(r, /Abrí tu solicitud|tipo de inmueble/);
    assert.match(r, /plaga o servicio/);
    assert.match(await u.dice('tengo cucarachas'), /leve, moderado o severo/);
    r = await u.dice('es leve');
    assert.match(r, /resumen[\s\S]*Suba[\s\S]*Cucarachas[\s\S]*Leve[\s\S]*¿Es correcto\?/);
    assert.equal((await solicitudDe(u.c)).estado, 'Iniciada');
    r = await u.dice('sí');
    assert.match(r, /Fumigación de Cucarachas[\s\S]*orientación: no reemplaza el diagnóstico técnico/);
    assert.equal((await solicitudDe(u.c)).estado, 'Clasificada');
    r = await u.dice('sí, corresponde');
    assert.match(r, /\$90\.000 – \$150\.000[\s\S]*Productos homologados, aplicación y certificado[\s\S]*no reemplaza el diagnóstico[\s\S]*¿Aceptas la cotización\?/);
    r = await u.dice('acepto la cotización');
    const s = await solicitudDe(u.c);
    assert.equal(s.estado, 'Procesada');
    assert.match(r, new RegExp(`${s.numero}[\\s\\S]*siguiente paso es agendar la visita`));
    assert.deepEqual((await m.solicitudDAO.historial(s.id)).map((h) => h.estado_nuevo), ['Iniciada', 'En recopilación', 'Clasificada', 'Cotizada', 'Procesada']);
    assert.equal((await m.servicioDAO.deSolicitud(s.id)).estado, 'Registrada');
});

test('CA-0302-1: no repite lo que ya dijo en el primer mensaje', async () => {
    const u = await chat.cliente();
    const r = await u.dice('Necesito contratar fumigación de cucarachas en mi apartamento en Chía, es moderado');
    assert.match(r, /dirección del servicio/);
    assert.match(await u.dice('Carrera 5 # 10-20'), /resumen[\s\S]*Chía[\s\S]*Hogar[\s\S]*Moderado/);
});

test('CA-0302-2: si no es en la misma dirección, pide la nueva', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3' });
    await u.dice('quiero cotizar');
    assert.match(await u.dice('no, es en Kennedy'), /dirección del servicio/);
    assert.match(await u.dice('calle 80 # 1-2'), /tipo de inmueble/);
    const s = await solicitudDe(u.c);
    assert.deepEqual([s.ubicacion, s.direccion], ['Kennedy', 'calle 80 # 1-2']);
});

test('CA-0302-3: fuera de cobertura se detiene y queda Cancelada', async () => {
    const u = await chat.cliente();
    await u.dice('quiero cotizar');
    assert.match(await u.dice('en Medellín'), /no llegamos a esa zona[\s\S]*Usaquén/);
    const s = await solicitudDe(u.c);
    assert.deepEqual([s.estado, s.motivo_cancelacion], ['Cancelada', 'fuera de cobertura']);
    const w = await chat.cliente();
    await w.dice('quiero cotizar');
    m.ia.responder = () => JSON.stringify({ intencion: 'consulta_informativa' });
    assert.match(await w.dice('barrio xyz'), /No reconozco ese lugar/); // un lugar suelto no se le pasa al bot de siempre
    assert.match(await w.dice('candelaria'), /no llegamos a esa zona/);
    m.ia.responder = null;
    const v = await chat.cliente({ ubicacion: 'usme', direccion: 'calle 71' });
    await v.dice('quiero cotizar');
    assert.match(await v.dice('sí'), /no llegamos/);
});

test('CA-0302-4: pide aclaración y no avanza', async () => {
    const u = await chat.cliente();
    await u.dice('quiero cotizar');
    assert.match(await u.dice('en Bogotá'), /localidad/);
    assert.match(await u.dice('Suba o Chía'), /Chía o Suba/);
    assert.match(await u.dice('xyz'), /No reconozco ese lugar/);
    await u.dice('Suba');
    assert.match(await u.dice('mmm'), /No te entendí bien/);
    await u.dice('Calle 9 # 9-9');
    assert.match(await u.dice('grande'), /No te entendí[\s\S]*tipo de inmueble/);
    await u.dice('una casa');
    await u.dice('roedores');
    assert.match(await u.dice('entre leve y moderado'), /leve, moderado o severo/);
});

test('CA-0302-5 y RN-07: "no sé" se guarda y va a visita, sin precio', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3' });
    const todo = [];
    for (const t of ['quiero cotizar', 'sí', 'no sé', 'cucarachas', 'no sé', 'sí', 'sí', 'martes en la mañana']) todo.push(await u.dice(t));
    assert.doesNotMatch(todo.join('\n'), /\$/);
    assert.match(todo.at(-1), /martes en la mañana\. ¿Aceptas la visita\?/);
    const s = await solicitudDe(u.c);
    assert.deepEqual([s.estado, s.tipo_inmueble, s.nivel], ['Requiere evaluación', 'No sabe', 'No sabe']);
});

test('CA-0302-6: corrige el resumen con el valor o nombrando el dato', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí', 'cucarachas', 'leve']) await u.dice(t);
    assert.match(await u.dice('no, el nivel es moderado'), /resumen[\s\S]*Moderado/);
    assert.match(await u.dice('no'), /Qué dato corrijo/);
    assert.match(await u.dice('la plaga'), /plaga o servicio/);
    assert.match(await u.dice('son ratas'), /resumen[\s\S]*Roedores/);
    assert.match(await u.dice('sí, pero cambia la dirección'), /dirección del servicio/);
    assert.match(await u.dice('Calle 100 # 1-1'), /resumen[\s\S]*Calle 100 # 1-1/);
    assert.match(await u.dice('cambia la dirección a Carrera 7 # 8-9'), /resumen[\s\S]*Carrera 7 # 8-9/);
});

test('CA-0303-4: rastros ambiguos, pregunta puntual', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí']) await u.dice(t);
    assert.match(await u.dice('encontré excrementos'), /Cucarachas o Roedores\. ¿Cuál es la principal\?/);
    assert.match(await u.dice('roedores'), /leve, moderado o severo/);
});

test('CA-0303-5: corrige la clasificación o pide asesor', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí', 'cucarachas', 'leve', 'sí']) await u.dice(t);
    assert.match(await u.dice('no'), /Qué plaga o servicio es/);
    assert.match(await u.dice('asesor'), /avisé a un asesor/);
    await u.dice('quiero hablar con un asesor');
    const s = await solicitudDe(u.c);
    assert.equal((await m.notificacionService.pendientes()).filter((n) => n.tipo === 'contacto_asesor' && n.referencia === s.numero).length, 1);
    assert.match(await u.dice('son ratones'), /Control de Roedores/);
    assert.match(await u.dice('no, son hormigas'), /Fumigación de Insectos/);
    assert.match(await u.dice('sí'), /\$100\.000 – \$170\.000/);
});

test('CA-0303-5: de curso a una plaga, pide el nivel que faltaba', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí']) await u.dice(t);
    assert.match(await u.dice('el curso'), /resumen/); // no pide nivel
    await u.dice('sí');
    assert.match(await u.dice('no, son ratas'), /leve, moderado o severo/);
    assert.match(await u.dice('leve'), /Control de Roedores/);
});

test('CA-0304-3, 4 y RN-13: severo va a visita y nunca muestra precio, ni si lo preguntan', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    const todo = [];
    for (const t of ['quiero cotizar', 'sí', 'ratas', 'severo', 'sí', 'sí', '¿cuánto cuesta?', 'un domingo', 'no puedo en la mañana, mejor en la tarde', '¿y el precio?']) todo.push(await u.dice(t));
    assert.doesNotMatch(todo.join('\n'), /\$/);
    assert.match(todo[5], /visita de evaluación porque la infestación es severa[\s\S]*horario prefieres/);
    assert.match(todo[6], /lo define el técnico/);
    assert.match(todo[7], /domingos no atendemos/);
    assert.match(todo[8], /mejor en la tarde\. ¿Aceptas la visita\?/);
    for (const t of ['¿pero cuánto me sale?', 'cuanto me cobran', '¿es muy caro?', '¿y eso cuánta plata es?', '¿más o menos cuánto?', 'deme un presupuesto']) {
        const r = await u.dice(t);
        assert.match(r, /lo define el técnico/, t);
        assert.doesNotMatch(r, /\$/);
    }
    assert.match(await u.dice('mejor el lunes a las 9 am'), /lunes a las 9 am\. ¿Aceptas/);
    await u.dice('sí');
    const s = await solicitudDe(u.c);
    assert.deepEqual([s.estado, s.prioridad, s.franja_preferida], ['Procesada', 'Alta', 'mejor el lunes a las 9 am']);
    const p = (await m.solicitudService.procesadasConResumen()).find((x) => x.id === s.id);
    assert.ok(p.historial.some((h) => h.rol === 'cliente' && h.contenido === 'ratas') && p.historial.some((h) => h.rol === 'bot')); // CA-0305-3
});

test('RN-09 y RN-13: restaurante con auditoría es prioridad alta y va a visita', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Restaurante' });
    for (const t of ['quiero cotizar', 'sí', 'cucarachas']) await u.dice(t);
    assert.match(await u.dice('leve'), /auditoría sanitaria/);
    for (const t of ['sí', 'sí']) await u.dice(t);
    assert.match(await u.dice('sí'), /requerimiento o auditoría sanitaria/);
    assert.equal((await solicitudDe(u.c)).prioridad, 'Alta');
});

test('CA-0304-6: rechaza y queda Cancelada; "claro que no" también es no', async () => {
    for (const no of ['no, gracias', 'claro que no']) {
        const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
        for (const t of ['quiero cotizar', 'sí', 'cucarachas', 'leve', 'sí', 'sí']) await u.dice(t);
        assert.match(await u.dice('no entiendo'), /¿Aceptas la cotización\?/); // no es un rechazo
        assert.match(await u.dice('¿qué precio dijiste?'), /\$90\.000/);
        await u.dice(no);
        assert.equal((await solicitudDe(u.c)).estado, 'Cancelada');
    }
});

test('CA-0301-3: sin identificar pide nombre, teléfono y autorización', async () => {
    const u = chat.anonimo();
    assert.match(await u.dice('quiero cotizar cucarachas'), /nombre y tu teléfono/);
    assert.match(await u.dice('me llamo Ana Ruiz'), /Me faltó un dato/);
    assert.match(await u.dice('Soy Ana Ruiz, 301 555 0001'), /Gracias, Ana Ruiz\. ¿Autorizas/);
    assert.match(await u.dice('sí'), /Abrí tu solicitud/);
    const c = await m.clienteDAO.buscarPorTelefono('3015550001');
    assert.equal(c.nombre, 'Ana Ruiz');
    assert.deepEqual([(await solicitudDe(c)).plaga, u.sesion().telefono], ['Cucarachas', '3015550001']);
    assert.equal((await m.pool.query('SELECT count(*)::int n FROM autorizacion_datos WHERE codigo_cliente = $1', [c.id])).rows[0].n, 1);
});

test('CA-0301-3: sin autorización no crea nada; y con el teléfono de otra persona no muestra sus datos', async () => {
    const u = chat.anonimo();
    for (const t of ['quiero cotizar', 'Beto Paz 3015550002']) await u.dice(t);
    assert.match(await u.dice('no'), /Sin tu autorización/);
    assert.equal(await m.clienteDAO.buscarPorTelefono('3015550002'), null);
    const dueno = await chat.cliente({ nombre: 'Carla Real', ubicacion: 'Suba', direccion: 'Calle Secreta 5' });
    const v = chat.anonimo();
    for (const t of ['quiero cotizar', `Pedro Falso ${dueno.c.telefono}`]) await v.dice(t);
    const r = await v.dice('sí');
    assert.match(r, /registrado con otro nombre/);
    assert.doesNotMatch(r, /Secreta|Carla/);
});

test('CA-0301-5: cierra el chat, vuelve y retoma donde iba (se ofrece una sola vez)', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí', 'cucarachas']) await u.dice(t);
    await u.cierra();
    assert.equal((await solicitudDe(u.c)).estado, 'Abandonada');
    let v = await chat.vuelve(u.c);
    assert.match(v.recibidos.join('\n'), /sin terminar \(SOL-\d+: Cucarachas\)\. ¿Quieres retomarla\?/);
    assert.match(await v.dice('sí'), /Retomemos[\s\S]*leve, moderado o severo/);
    await v.dice('leve');
    assert.equal((await solicitudDe(u.c)).nivel, 'Leve');
    await v.cierra();
    v = await chat.vuelve(u.c);
    assert.match(v.recibidos.join('\n'), /retomarla/); // otro abandono, otra oferta
    await v.cierra();
    v = await chat.vuelve(u.c);
    assert.deepEqual(v.recibidos, []); // no se insiste
    assert.match(await v.dice('quiero cotizar'), /sin terminar[\s\S]*retomarla/); // pero al pedir un servicio sí
    assert.match(await v.dice('no'), /Abrí tu solicitud/);
    assert.equal((await m.solicitudDAO.listarPorCliente(u.c.id)).length, 2);
});

test('CA-0301-5: cambia de tema, responde el bot de siempre y puede continuar', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí']) await u.dice(t);
    m.ia.responder = () => JSON.stringify({ intencion: 'consulta_informativa' });
    assert.equal(await u.dice('¿a qué hora abren?'), null); // pasa al bot de siempre
    assert.equal((await solicitudDe(u.c)).estado, 'Abandonada');
    assert.match(await u.respondeBot('Abrimos a las 8'), /quedó en pausa[\s\S]*"continuar"/);
    m.ia.responder = null;
    assert.match(await u.dice('continuar'), /Retomemos[\s\S]*plaga o servicio/);
});

test('CA-0301-5: con otra pestaña abierta no se abandona; si el servidor se apagó, sí', async () => {
    const u = await chat.cliente();
    const v = await chat.vuelve(u.c);
    await u.dice('quiero cotizar');
    await u.cierra();
    assert.equal((await solicitudDe(u.c)).estado, 'Iniciada');
    await v.cierra();
    assert.equal((await solicitudDe(u.c)).estado, 'Abandonada');
    const w = await chat.cliente();
    await w.dice('quiero cotizar');
    const otro = crearChat(m); // servidor nuevo, sin memoria
    const x = await otro.vuelve(w.c);
    assert.match(x.recibidos.join('\n'), /retomarla/);
});

test('CA-0301-6: lo que no es pedir un servicio sigue al bot de siempre, sin crear solicitud', async () => {
    const u = await chat.cliente();
    for (const t of ['hola', '¿cuánto cuesta fumigar cucarachas?', 'quiero agendar una visita', 'tengo ratas en la cocina', 'gracias', 'sí', 'cancelar', 'asesor']) assert.equal(await u.dice(t), null, t);
    assert.equal(await solicitudDe(u.c), undefined);
});

test('Cancelar en medio del proceso, y un síntoma urgente va primero', async () => {
    const u = await chat.cliente();
    await u.dice('quiero cotizar');
    assert.match(await u.dice('ya no quiero'), /cancelé tu solicitud/);
    const v = await chat.cliente();
    for (const t of ['quiero cotizar', 'Suba']) await v.dice(t);
    assert.match(await v.dice('mi hijo está vomitando'), /atención médica[\s\S]*quedó en pausa/);
    assert.equal((await solicitudDe(v.c)).direccion, null); // no se guardó como dirección
});

test('Mensajes enviados muy rápido se atienden en orden', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    await Promise.all(['quiero cotizar', 'sí', 'cucarachas', 'leve'].map((t) => u.dice(t)));
    const s = await solicitudDe(u.c);
    assert.deepEqual([s.plaga, s.nivel, s.paso], ['Cucarachas', 'Leve', 'resumen']);
});

test('Si algo falla por dentro, el mensaje pasa al bot de siempre', async () => {
    const u = await chat.cliente();
    console.error = () => {};
    const { iniciar } = m.solicitudService;
    m.solicitudService.iniciar = async () => { throw new Error('se cayó'); };
    try { assert.equal(await u.dice('quiero cotizar'), null); } finally { m.solicitudService.iniciar = iniciar; }
    for (const raro of [null, 5, {}, '', '   ']) assert.equal(await chat.controlador.interceptar(u.socket, raro), false);
});

test('Las conversaciones quedan guardadas, también las del bot de siempre y el asesor', async () => {
    const u = await chat.cliente();
    await u.dice('hola');
    await u.respondeBot('¡Hola!');
    await chat.controlador.alResponderAsesor(u.socket.id, 'soy el asesor');
    const { rows } = await m.pool.query('SELECT rol, contenido FROM mensaje JOIN conversacion c ON c.id = conversacion_id WHERE c.cliente_id = $1 ORDER BY mensaje.id', [u.c.id]);
    assert.deepEqual(rows.map((r) => [r.rol, r.contenido]), [['cliente', 'hola'], ['bot', '¡Hola!'], ['asesor', 'soy el asesor']]);
});

test('Enganche: una visita guardada por el bot de siempre marca el servicio Agendada', async () => {
    const u = await chat.cliente({ ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' });
    for (const t of ['quiero cotizar', 'sí', 'cucarachas', 'leve', 'sí', 'sí', 'acepto']) await u.dice(t);
    assert.equal(await u.dice('quiero agendar una visita'), null);
    await m.pool.query(`INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada)
        VALUES ($1, 'Suba', 'Calle 1 # 2-3', 'Cucarachas', 'Laura Rodríguez', '2026-12-04 14:00')`, [u.c.telefono]);
    await u.respondeBot('Visita agendada');
    const [s] = await m.servicioDAO.listarPorCliente(u.c.id);
    assert.deepEqual([s.estado, s.fecha_visita], ['Agendada', '2026-12-04 14:00']);
});
