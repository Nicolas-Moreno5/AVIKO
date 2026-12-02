// Conversaciones completas del Sprint 5, con la IA simulada apagada.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('./ayuda/baseDePrueba');
const { crearChat } = require('./ayuda/chat');
const { intencionClara, leerNota } = require('../../src/flujos/flujoSeguimiento');
const { POSTERIORES } = require('../../src/services/seguimientoService');

let m; let chat;
const error = console.error;
before(async () => { m = await montar(); chat = crearChat(m); });
after(async () => { console.error = error; await m.cerrar(); });
beforeEach(() => { m.ia.responder = null; console.error = (...a) => { if (!/IA no pudo/.test(a[0])) error(...a); }; });

const VISITA = { fechaHora: '2026-12-04 09:00', tecnicoId: 3 };
async function conServicio(estado, cambios = {}) {
    const u = await chat.cliente({ nombre: cambios.nombre });
    const { nombre, ...resto } = cambios;
    u.s = await m.servicioEn(estado, { clienteId: u.c.id, ...resto });
    return u;
}
const pasar = async (u, estado) => chat.controlador.alCambiarServicio(await m.servicioService.cambiarEstado(u.s.id, estado, { actor: 'asesor', visita: VISITA }));
const avisos = async (tipo, texto) => (await m.notificacionService.pendientes()).filter((n) => n.tipo === tipo && n.mensaje.includes(texto));
const valoracion = (u) => m.valoracionDAO.deServicio(u.s.id);
// Cliente conectado con el servicio recién finalizado: AVIKO ya le pidió la calificación.
async function recienFinalizado(cambios) {
    const u = await conServicio('En proceso', cambios);
    await pasar(u, 'Finalizada');
    return u;
}

// ───────────── HU 0501 ─────────────
test('CA-0501-1: no conectado, le llegan al ingresar y una sola vez', async () => {
    const u = await conServicio('Pendiente de programación');
    await u.cierra();
    assert.equal(await pasar(u, 'Agendada'), 'pendiente');
    const v = await chat.vuelve(u.c);
    assert.match(v.recibidos.join('\n'), /viernes 4 de diciembre[\s\S]*1\. Guardar y sellar/);
    await v.cierra();
    assert.deepEqual((await chat.vuelve(u.c)).recibidos, []);
});

test('CA-0501-1: si la visita se agenda en el chat, le llegan ahí mismo', async () => {
    const u = await conServicio('Registrada');
    assert.equal(await u.dice('quiero agendar una visita'), null);
    await m.pool.query(`INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada)
        VALUES ($1, 'Suba', 'Calle 1 # 2-3', 'Cucarachas', 'Laura Rodríguez', '2026-12-04 15:00')`, [u.c.telefono]);
    assert.match(await u.respondeBot('Visita agendada'), /3:00 p\. m\.[\s\S]*1\. Guardar/);
});

test('CA-0501-4 y 8: las repite si las pide, como reenvío', async () => {
    const u = await conServicio('Pendiente de programación');
    await pasar(u, 'Agendada');
    assert.match(await u.dice('me repites las instrucciones?'), /Antes de la visita:\n1\. Guardar/);
    assert.deepEqual((await m.envioSeguimientoDAO.listar(u.s.id)).map((x) => x.origen), ['automatico', 'reenvio']);
});

test('CA-0501-6: si se cancela, no se envía nada', async () => {
    const u = await conServicio('Pendiente de programación');
    await u.cierra();
    await pasar(u, 'Agendada');
    await pasar(u, 'Cancelada');
    assert.deepEqual((await chat.vuelve(u.c)).recibidos, []);
});

test('CA-0501-7: sin visita confirmada lo explica y ofrece el estado', async () => {
    const u = await conServicio('Registrada');
    assert.match(await u.dice('quiero las instrucciones'), /cuando tu visita esté confirmada[\s\S]*consultar el estado/);
    assert.match(await u.dice('sí'), new RegExp(`${u.s.numero}[\\s\\S]*Registrada`));
});

// ───────────── HU 0502 ─────────────
test('CA-0502-1 y 2: estado con su número y lo que sigue en cada caso', async () => {
    const casos = [
        ['Registrada', /Estado: Registrada/], ['Pendiente de programación', /Falta agendar la visita[\s\S]*"quiero agendar una visita"/],
        ['Agendada', /Visita: viernes 4 de diciembre de 2026, 9:00 a\. m\.\nDirección: Calle 1 # 2-3/], ['En proceso', /Estado: En proceso/],
        ['Finalizada', /"recomendaciones"[\s\S]*"calificar"/],
    ];
    for (const [estado, patron] of casos) {
        const u = await conServicio(estado);
        const r = await u.dice('¿Cuál es el estado de mi solicitud?');
        assert.match(r, new RegExp(u.s.numero));
        assert.match(r, patron, estado);
    }
    const u = await conServicio('Registrada');
    await pasar(u, 'Cancelada');
    assert.match(await u.dice('estado'), /Estado: Cancelada/);
});

test('CA-0502-3 y RN-58: con varias muestra la lista y deja elegir', async () => {
    const u = await conServicio('Registrada');
    const otro = await m.servicioEn('Agendada', { clienteId: u.c.id, plaga: 'ratas', servicio_codigo: 'roedores' });
    const r = await u.dice('en qué va mi solicitud');
    assert.match(r, new RegExp(`Tienes 2 solicitudes[\\s\\S]*${otro.numero} – Control de Roedores – Agendada[\\s\\S]*${u.s.numero} – Fumigación de Cucarachas – Registrada`));
    assert.match(await u.dice(otro.numero.toLowerCase()), /Control de Roedores[\s\S]*Estado: Agendada/);
    await u.dice('estado');
    assert.match(await u.dice(`la ${Number(u.s.numero.slice(4))}`), /Estado: Registrada/);
    await u.dice('estado');
    assert.match(await u.dice('la de ratas'), /Estado: Agendada/);
    await u.dice('estado');
    assert.equal(await u.dice('¿a qué hora abren?'), null); // habló de otra cosa
    assert.equal(await u.dice('12'), null); // y ya no se espera un número
});

test('CA-0502-4: sin identificar pide datos; sin solicitudes ofrece iniciar una', async () => {
    const u = await conServicio('Agendada', { nombre: 'Elena Díaz' });
    const a = chat.anonimo();
    const r = await a.dice('estado de mi solicitud');
    assert.match(r, /nombre y tu teléfono/);
    assert.doesNotMatch(r, /SOL-/);
    await a.dice(`Elena ${u.c.telefono}`);
    assert.match(await a.dice('sí'), /Estado: Agendada/);
    assert.match(await (await chat.cliente()).dice('consultar estado'), /No tienes solicitudes[\s\S]*"quiero cotizar"/);
});

test('CA-0502-5: número ajeno o inexistente, misma respuesta y sin datos de terceros', async () => {
    const dueno = await conServicio('Agendada', { nombre: 'Dueño Real' });
    const u = await conServicio('Registrada');
    const ajeno = await u.dice(`estado de ${dueno.s.numero}`);
    assert.match(ajeno, /No encuentro esa solicitud[\s\S]*"asesor"/);
    assert.equal(await u.dice('estado de SOL-999999'), ajeno);
    assert.match(await u.dice('asesor'), /avisé a un asesor/);
    assert.equal((await avisos('contacto_asesor', u.c.telefono)).length, 1);
    for (const t of ['calificar', 'instrucciones', 'recomendaciones', 'programar revisión']) assert.equal(await u.dice(`${t} ${dueno.s.numero}`), ajeno, t);
});

test('CA-0502-8: datos contradictorios, no adivina y ofrece un asesor', async () => {
    const u = await conServicio('Agendada');
    await m.pool.query('UPDATE servicio SET fecha_visita = NULL, fecha_visita_texto = NULL WHERE codigo = $1', [u.s.id]);
    const r = await u.dice('estado');
    assert.match(r, /asesor debe confirmar/);
    assert.doesNotMatch(r, /Agendada/);
    assert.match(await u.dice('sí'), /avisé a un asesor/);
});

test('RN-53 y CA-0502-1: el estado no pasa por la IA', async () => {
    const u = await conServicio('Agendada');
    const antes = m.ia.llamadas.length;
    const inicio = Date.now();
    await u.dice('¿cómo va mi servicio?');
    assert.ok(Date.now() - inicio < 5000);
    assert.equal(m.ia.llamadas.length, antes);
});

test('CA-0502-9: lo que ve el cliente cambia apenas lo cambia el asesor', async () => {
    const u = await conServicio('Pendiente de programación');
    assert.match(await u.dice('estado'), /Pendiente de programación/);
    await pasar(u, 'Agendada');
    assert.match(await u.dice('estado'), /Estado: Agendada/);
});

// ───────────── HU 0503 ─────────────
test('CA-0503-1, 3 y 7: al finalizar llegan las recomendaciones, se pide calificar y se ofrece la revisión', async () => {
    const u = await conServicio('En proceso', { plaga: 'ratas', servicio_codigo: 'roedores' });
    await pasar(u, 'Finalizada');
    const r = u.recibidos.join('\n');
    assert.match(r, /finalizó\. Recomendaciones:\n1\.[\s\S]*¿Cómo calificas[\s\S]*1 \(muy insatisfecho\) a 5[\s\S]*"programar revisión"/);
});

test('CA-0503-1 y 6: si no estaba, al volver; y las repite cuando quiera', async () => {
    const u = await conServicio('En proceso');
    await u.cierra();
    await pasar(u, 'Finalizada');
    const v = await chat.vuelve(u.c);
    assert.match(v.recibidos.join('\n'), /Ventilar[\s\S]*¿Cómo calificas/);
    assert.match(await v.dice('recomendaciones'), /Ventilar/);
    assert.deepEqual((await m.envioSeguimientoDAO.listar(u.s.id)).filter((x) => x.tipo === POSTERIORES).map((x) => x.origen), ['automatico', 'reenvio']);
    assert.match(await (await conServicio('Agendada')).dice('recomendaciones'), /cuando tu servicio finalice/);
});

test('CA-0503-8 y RN-54: cada envío queda con servicio, fecha y hora', async () => {
    const u = await recienFinalizado();
    await u.dice('recomendaciones');
    const envios = (await m.envioSeguimientoDAO.listar(u.s.id)).filter((x) => x.tipo === POSTERIORES);
    assert.equal(envios.length, 2);
    for (const x of envios) {
        assert.equal(x.servicio_id, u.s.id);
        assert.match(x.fecha, /^\d{4}-\d\d-\d\d \d\d:\d\d/);
        assert.match(x.contenido, /Ventilar/);
    }
});

test('CA-0503-5 y RN-60: síntomas, sin diagnóstico; crea el incidente y avisa', async () => {
    const u = await recienFinalizado();
    const r = await u.dice('mi hijo tiene mareo y vómito después de la fumigación');
    assert.match(r, /atención médica[\s\S]*123[\s\S]*avisé al asesor/);
    assert.doesNotMatch(r, /\b(tome|toma|pastilla|suero|leche|intoxica)/i);
    const [i] = (await m.incidenteService.listar()).filter((x) => x.cliente_id === u.c.id);
    assert.deepEqual([i.estado, i.servicio_id], ['Registrado', u.s.id]);
    assert.equal((await avisos('incidente', u.c.telefono)).length, 1);
    for (const t of ['¿qué le doy?', '¿es peligroso el producto?', 'le puedo dar leche?', 'qué medicamento le sirve']) assert.match(await u.dice(t), /No puedo dar diagnósticos/, t);
    assert.equal(await u.dice('¿a qué hora abren?'), null);
    assert.equal(await (await chat.cliente()).dice('¿es peligroso el producto?'), null); // sin incidente, el bot de siempre
    await u.dice('ahora también tiene alergia');
    assert.equal((await avisos('incidente', u.c.telefono)).length, 2); // lo nuevo también se avisa
});

test('CA-0503-5: sin identificar, orienta y avisa de una vez; luego toma los datos', async () => {
    const a = chat.anonimo();
    assert.match(await a.dice('mi perro está vomitando'), /atención médica[\s\S]*nombre y tu teléfono/);
    assert.equal((await avisos('incidente', 'sin identificar: mi perro está vomitando')).length, 1);
    await a.dice('Gina Mora 3017770001');
    assert.match(await a.dice('sí'), /ya tiene tus datos/);
    const c = await m.clienteDAO.buscarPorTelefono('3017770001');
    assert.equal((await m.incidenteService.listar()).filter((x) => x.cliente_id === c.id).length, 1);
});

test('CA-0503-5: señal débil la decide la IA; una pregunta sigue al bot de siempre', async () => {
    const u = await chat.cliente();
    m.ia.responder = () => JSON.stringify({ intencion: 'reporta_incidente' });
    assert.match(await u.dice('mi abuela terminó en el hospital por el producto'), /atención médica/);
    m.ia.responder = () => JSON.stringify({ intencion: 'consulta_informativa' });
    assert.equal(await u.dice('¿el producto puede dar alergia?'), null);
    m.ia.responder = null;
    assert.equal(await u.dice('tengo mascotas en la casa'), null);
});

// ───────────── HU 0504 ─────────────
test('CA-0504-1, 2, 4 y 5: pide, valida, guarda y no la pide dos veces', async () => {
    const u = await recienFinalizado();
    for (const malo of ['7', '4.5', '0', '-3', 'diez', '3 o 4']) assert.match(await u.dice(malo), /entero de 1 a 5/, malo);
    assert.match(await u.dice('5'), /Anotado: 5[\s\S]*comentario/);
    assert.match(await u.dice('Muy puntuales, no tengo quejas'), /Registré tu calificación \(5\)/);
    const v = await valoracion(u);
    assert.deepEqual([v.estado, v.calificacion, v.comentario, v.cliente_id, Boolean(v.fecha_registro)], ['Registrada', 5, 'Muy puntuales, no tengo quejas', u.c.id, true]);
    assert.match(await u.dice('calificar'), /Ya calificaste/);
    assert.match(await u.dice(`calificar ${u.s.numero}`), /Ya calificaste/);
});

test('CA-0504-2: no pierde lo ya respondido', async () => {
    const u = await recienFinalizado();
    assert.match(await u.dice('excelente servicio, muy amables'), /Qué número le pones/);
    assert.match(await u.dice('9'), /entero de 1 a 5/);
    assert.match(await u.dice('le pongo un 4'), /Registré tu calificación \(4\)/);
    assert.equal((await valoracion(u)).comentario, 'excelente servicio, muy amables');
    const casos = [['2 llegaron tarde', 2, 'llegaron tarde'], ['Llegaron tarde, un 2', 2, 'Llegaron tarde'], ['1 muy mal todo', 1, 'muy mal todo'], ['un 3 porque no avisaron', 3, 'porque no avisaron']];
    for (const [texto, nota, comentario] of casos) {
        const x = await recienFinalizado();
        assert.match(await x.dice(texto), new RegExp(`Registré tu calificación \\(${nota}\\)`), texto);
        assert.equal((await valoracion(x)).comentario, comentario);
    }
    const y = await recienFinalizado();
    assert.match(await y.dice('2 horas tarde llegaron'), /Qué número le pones/); // no es la nota
    assert.match(await y.dice('5 gracias'), /Registré tu calificación .5./); // ya tenía el comentario
    assert.equal((await valoracion(y)).comentario, '2 horas tarde llegaron');
    assert.match(await (await recienFinalizado()).dice('5 gracias'), /Anotado: 5/);
    const v = await recienFinalizado();
    await v.dice('4, llegaron puntuales');
    assert.deepEqual([(await valoracion(v)).calificacion, (await valoracion(v)).comentario], [4, 'llegaron puntuales']);
});

test('CA-0504-3: comentario de más de 500, pide acortar y conserva la nota', async () => {
    const u = await recienFinalizado();
    await u.dice('3');
    assert.match(await u.dice('a'.repeat(501)), /501 caracteres[\s\S]*acórtalo[\s\S]*\(3\) sigue guardada/);
    assert.match(await u.dice('a'.repeat(500)), /Registré tu calificación \(3\)/);
    const v = await recienFinalizado();
    await v.dice('5');
    await v.dice('no, gracias');
    assert.deepEqual([(await valoracion(v)).calificacion, (await valoracion(v)).comentario], [5, null]);
});

test('"No me gustó" es un comentario, no un "no"', async () => {
    const u = await recienFinalizado();
    await u.dice('3');
    await u.dice('No me gustó que llegaran tarde');
    assert.equal((await valoracion(u)).comentario, 'No me gustó que llegaran tarde');
});

test('CA-0504-6 y RN-64: si no quiere, no insiste; la recuerda una sola vez', async () => {
    const u = await recienFinalizado();
    assert.match(await u.dice('no'), /Si cambias de opinión/);
    assert.equal((await valoracion(u)).estado, 'Pendiente');
    await u.cierra();
    const v = await chat.vuelve(u.c);
    assert.match(v.recibidos.join('\n'), /Te falta calificar/);
    await v.cierra();
    assert.deepEqual((await chat.vuelve(u.c)).recibidos, []);
});

test('CA-0504-6: si habla de otra cosa, sigue el chat de siempre y un "2" suelto no se toma como nota', async () => {
    const u = await recienFinalizado();
    assert.equal(await u.dice('gracias'), null);
    assert.equal(await u.dice('¿a qué hora abren?'), null);
    assert.equal(await u.dice('2'), null);
    assert.equal((await valoracion(u)).estado, 'Pendiente');
    const v = await recienFinalizado();
    assert.equal(await v.dice('el lunes a las 9 con Laura'), null); // está agendando
    for (const t of ['3 de la tarde el lunes', '2 ratas vi ayer', 'mejor el jueves 4', 'Calle 5 # 2-3']) assert.equal(await (await recienFinalizado()).dice(t), null, t);
});

test('Otra pestaña abierta no gasta el recordatorio', async () => {
    const u = await recienFinalizado();
    const otra = await chat.vuelve(u.c);
    assert.deepEqual(otra.recibidos, []);
    assert.equal((await valoracion(u)).recordatorio_enviado, false);
});

test('Puso la nota y cerró el chat, o cambió de tema: la nota se guarda', async () => {
    const u = await recienFinalizado();
    await u.dice('4');
    await u.cierra();
    assert.equal((await valoracion(u)).calificacion, 4);
    const v = await recienFinalizado();
    await v.dice('2');
    assert.equal(await v.dice('¿a qué hora abren?'), null);
    assert.match(await v.respondeBot('A las 8'), /Registré tu calificación \(2\)[\s\S]*"asesor"/);
    assert.match(await v.dice('asesor'), /avisé a un asesor/);
    assert.equal((await valoracion(v)).contacto_solicitado, true);
});

test('CA-0504-7: no finalizado, lo explica y no registra', async () => {
    const u = await conServicio('Agendada');
    assert.match(await u.dice('quiero calificar el servicio'), /cuando finalice/);
    assert.equal(await valoracion(u), null);
    assert.match(await (await chat.cliente()).dice('calificar'), /No tienes servicios/);
});

test('CA-0504-8 y RN-65: con 1 o 2 avisa y ofrece contacto', async () => {
    for (const [respuesta, acepto] of [['sí', true], ['no', false]]) {
        const u = await recienFinalizado();
        await u.dice('2');
        assert.match(await u.dice('quedaron cucarachas'), /¿Quieres que un asesor te contacte\?/);
        const n = await avisos('valoracion_baja', u.s.numero);
        assert.equal(n.length, 1);
        assert.match(n[0].mensaje, /quedaron cucarachas/);
        await u.dice(respuesta);
        assert.equal((await valoracion(u)).contacto_solicitado, acepto);
        assert.equal((await avisos('contacto_asesor', u.s.numero)).length, acepto ? 1 : 0);
    }
});

test('Con una solicitud en curso, finalizar otro servicio no la interrumpe', async () => {
    const u = await conServicio('En proceso');
    await u.dice('quiero cotizar');
    await pasar(u, 'Finalizada');
    assert.match(u.recibidos.at(-1), /Cuando quieras calificar/);
    assert.match(await u.dice('Suba'), /dirección/);
    assert.match(await u.dice('calificar'), /¿Cómo calificas[\s\S]*quedó en pausa[\s\S]*"continuar"/);
    assert.match(await u.dice('5'), /Anotado: 5/);
});

// ───────────── HU 0505 ─────────────
const conRevision = () => recienFinalizado({ plaga: 'ratas', servicio_codigo: 'roedores' });
const revisionDe = (u) => m.revisionDAO.activaDeServicio(u.s.id);

test('CA-0505-1, 2, 4 y 5: ofrece, muestra horarios, elige y queda programada', async () => {
    const u = await conRevision();
    await u.dice('5');
    assert.match(await u.dice('no'), /necesita una revisión\. ¿Quieres programarla\?/);
    const r = await u.dice('sí');
    assert.match(r, /Horarios libres[\s\S]*1\. \S+ \d+ de diciembre de 2026/);
    assert.doesNotMatch(r, /domingo/);
    assert.match(await u.dice('99'), /Elige una opción de 1 a/);
    assert.match(await u.dice('la segunda, por favor'), /quedó programada[\s\S]*Control de Roedores[\s\S]*Fecha:[\s\S]*Dirección: Calle 1 # 2-3[\s\S]*Técnico:/);
    const rev = await revisionDe(u);
    assert.deepEqual([rev.estado, rev.cliente_id, rev.servicio_id], ['Programada', u.c.id, u.s.id]);
    assert.ok(rev.fecha_hora > m.reloj.ahora);
    assert.match(await u.dice('estado'), /Revisión: \S+ \d+ de diciembre/); // visible para el cliente
    assert.equal((await avisos('revision_programada', u.s.numero)).length, 1);
});

test('CA-0505-3: si alguien tomó el horario, avisa y da otros', async () => {
    const a = await conRevision();
    const b = await conRevision();
    const lista = await a.dice('programar revisión');
    assert.equal(await b.dice('programar revisión'), lista);
    assert.match(await a.dice('1'), /quedó programada/);
    const r = await b.dice('1');
    assert.match(r, /ya lo tomaron[\s\S]*1\. /);
    assert.match(await b.dice('1'), /quedó programada/);
    assert.notDeepEqual([(await revisionDe(a)).tecnico_id, (await revisionDe(a)).fecha_hora], [(await revisionDe(b)).tecnico_id, (await revisionDe(b)).fecha_hora]);
});

test('CA-0505-2 y RN-67: también por fecha escrita, solo si está libre', async () => {
    const u = await conRevision();
    await u.dice('quiero programar la revisión');
    assert.match(await u.dice('el domingo 13 de diciembre a las 10 am'), /Ese día no hay horarios/);
    assert.match(await u.dice('el lunes 14 de diciembre a las 9 pm'), /Esa hora no está disponible[\s\S]*lunes 14/);
    assert.match(await u.dice('el lunes 14 de diciembre'), /Ese día hay estos horarios/);
    assert.match(await u.dice('lunes 14 de diciembre a las 10 am'), /programada[\s\S]*lunes 14 de diciembre de 2026, 10:00 a\. m\./);
});

test('CA-0505-6 y RN-70: una sola activa; cambiarla la gestiona un asesor', async () => {
    const u = await conRevision();
    await u.dice('programar revisión');
    await u.dice('3');
    assert.match(await u.dice('programar revisión'), /Ya tienes una revisión[\s\S]*habla con un asesor/);
    assert.match(await u.dice('asesor'), /avisé a un asesor/);
    assert.equal((await m.revisionDAO.listarPorCliente(u.c.id)).length, 1);
});

test('CA-0505-7: no requiere o no terminó, lo explica y avisa a un asesor', async () => {
    const u = await recienFinalizado();
    assert.match(await u.dice('quiero programar una revisión'), /no requiere revisión[\s\S]*avisé a un asesor/);
    const v = await conServicio('Agendada', { plaga: 'ratas', servicio_codigo: 'roedores' });
    assert.match(await v.dice('programar revisión'), /cuando el servicio finaliza[\s\S]*avisé a un asesor/);
    for (const x of [u, v]) assert.deepEqual([await revisionDe(x), (await avisos('contacto_asesor', 'pidió una revisión')).some((n) => n.referencia === x.s.numero)], [null, true]);
});

test('CA-0505-8: otra semana; y si no hay nada, ofrece un asesor', async () => {
    const u = await conRevision();
    await u.dice('programar revisión');
    assert.match(await u.dice('otra semana'), /1\. \S+ (9|1\d) de diciembre/);
    await u.dice('otra semana');
    await u.dice('otra semana');
    assert.match(await u.dice('otra semana'), /No encontré más horarios[\s\S]*asesor\? \(sí \/ no\)/);
    assert.match(await u.dice('sí'), /avisé a un asesor/);
});

test('CA-0505-9: no elige, no crea nada y le recuerda cómo', async () => {
    const u = await conRevision();
    await u.dice('programar revisión');
    assert.match(await u.dice('no, después'), /no programé nada[\s\S]*"programar revisión"/);
    await u.dice('programar revisión');
    assert.equal(await u.dice('¿a qué hora abren?'), null);
    assert.match(await u.respondeBot('A las 8'), /"programar revisión"/);
    assert.equal(await revisionDe(u), null);
});

test('CA-0505-1: si el asesor marca "requiere revisión" después, se le avisa al cliente', async () => {
    const u = await recienFinalizado();
    await chat.controlador.alRequerirRevision(await m.servicioService.marcarRequiereRevision(u.s.id, true));
    assert.match(u.recibidos.at(-1), /necesita una revisión[\s\S]*"programar revisión"/);
    assert.match(await u.dice('programar revisión'), /Horarios libres/);
});

// ───────────── Pendientes y convivencia con lo de siempre ─────────────
test('Pendientes al identificarse: en orden y una sola vez', async () => {
    const u = await conServicio('Agendada'); // instrucciones sin enviar
    await m.servicioEn('Finalizada', { clienteId: u.c.id }); // recomendaciones sin enviar
    const vieja = await m.servicioEn('Finalizada', { clienteId: u.c.id });
    await m.seguimientoService.enviarAutomatico(vieja.id, POSTERIORES, () => true);
    await m.valoracionService.solicitar(vieja.id, u.c.id);
    await u.dice('quiero cotizar');
    await u.cierra();
    const v = await chat.vuelve(u.c);
    const orden = [/retomarla/, /Antes de la visita/, /finalizó\. Recomendaciones/, /Cuando quieras calificar/, /Te falta calificar/];
    assert.equal(v.recibidos.length, orden.length, v.recibidos.join('\n---\n'));
    orden.forEach((p, i) => assert.match(v.recibidos[i], p));
    assert.match(await v.dice('sí'), /Retomemos/); // el "sí" es para retomar
    const w = await chat.vuelve(u.c);
    assert.deepEqual(w.recibidos, []);
});

test('Lo de siempre sigue con el bot de siempre', async () => {
    const u = await conServicio('Finalizada', { plaga: 'ratas', servicio_codigo: 'roedores' });
    const v = await chat.cliente();
    for (const t of ['hola', 'quiero agendar una visita', 'agendar cita para revisión de cucarachas', 'muéstrame mi historial de servicios', 'ver mi perfil', '¿qué recomendaciones tienes para evitar cucarachas?',
        '¿cuánto cuesta el servicio de roedores?', 'cambia mi dirección a Calle 5 # 5-5', 'el lunes a las 9 am con Laura', '1', 'sí', 'no', 'gracias', 'asesor']) {
        assert.equal(await v.dice(t), null, `sin servicios: ${t}`);
        assert.equal(await u.dice(t), null, `con servicio: ${t}`);
    }
    for (const t of ['¿cuándo es mi visita?', '¿cuál es el estado de mi visita?', '¿qué hago antes de la fumigación?', 'necesito una revisión en mi casa', 'dame recomendaciones']) assert.equal(await v.dice(t), null, t);
});

test('Si el seguimiento falla por dentro, el mensaje pasa al bot de siempre', async () => {
    const u = await conServicio('Agendada');
    const { consultarEstado } = m.servicioService;
    console.error = () => {};
    m.servicioService.consultarEstado = async () => { throw new Error('se cayó'); };
    try { assert.equal(await u.dice('estado'), null); } finally { m.servicioService.consultarEstado = consultarEstado; }
});

test('Reconoce lo que pide el cliente', () => {
    const casos = {
        consultar_estado: ['estado', '¿Cómo va mi solicitud?', 'quiero saber en qué va mi servicio', 'SOL-000012', 'mi solicitud en qué va'],
        consultar_visita: ['¿cuándo viene el técnico?', 'a qué hora es mi visita'],
        pedir_instrucciones: ['instrucciones', '¿cómo me preparo antes de la visita?', 'qué debo hacer antes'],
        pedir_recomendaciones: ['repite las recomendaciones'],
        valorar: ['calificar', 'quiero calificar el servicio', 'dejar una reseña'],
        programar_revision: ['programar revisión', 'quiero una revisión', 'agendar mi revisión'],
    };
    for (const [i, textos] of Object.entries(casos)) for (const t of textos) assert.equal(intencionClara(t), i, t);
    for (const t of ['hola', 'quiero cotizar', 'tengo ratas', 'mal estado de la casa', '¿cuál es el valor?', 'quiero agendar una visita', 'en buen estado']) assert.equal(intencionClara(t), null, t);
    for (const [t, n] of [['5', 5], ['cinco', 5], ['le doy un 3', 3], ['4/5', 4], ['4 de 5', 4], ['5 estrellas', 5], ['un 2.', 2], ['1, pésimo', 1]]) assert.equal(leerNota(t)?.nota, n, t);
    for (const t of ['4.5', '6', '0', '10', '-3', '3 a 4', '5 de la tarde', '2 horas tarde', 'hola']) assert.equal(leerNota(t), null, t);
});
