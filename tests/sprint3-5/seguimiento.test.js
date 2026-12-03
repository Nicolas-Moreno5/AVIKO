const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('./ayuda/baseDePrueba');
const { TRANSICIONES } = require('../../src/services/servicioService');
const { PREVIAS, POSTERIORES, enPasos } = require('../../src/services/seguimientoService');
const { pareceIncidente, ORIENTACION } = require('../../src/services/incidenteService');
const { leerDisponibilidad, mismoTecnico } = require('../../src/services/disponibilidadService');
const { leerFechaLibre, fechaParaCliente, ahoraBogota } = require('../../src/services/fechas');

let m;
before(async () => { m = await montar(); });
after(() => m.cerrar());

const falla = (codigo) => (e) => e.codigo === codigo || assert.fail(`se esperaba ${codigo} y llegó ${e.codigo || e.stack}`);
const asesor = { actor: 'asesor' };

// ───────────── HU 0502: estado ─────────────
test('CA-0502-7: cada transición válida e inválida del servicio', async () => {
    const estados = Object.keys(TRANSICIONES);
    for (const desde of estados) {
        for (const hacia of estados) {
            const s = await m.servicioEn('Registrada');
            await m.pool.query('UPDATE servicio SET estado = $2 WHERE codigo = $1', [s.id, desde]);
            const cambio = m.servicioService.cambiarEstado(s.id, hacia, { ...asesor, visita: { fechaHora: '2026-12-04 09:00' } });
            if (TRANSICIONES[desde].includes(hacia)) assert.equal((await cambio).estado, hacia);
            else {
                await assert.rejects(cambio, falla('TRANSICION_INVALIDA'));
                assert.equal((await m.servicioService.obtener(s.id)).estado, desde);
            }
        }
    }
});

test('CA-0502-6: el cambio queda con fecha y actor; el cliente no puede hacerlo', async () => {
    const s = await m.servicioEn('Pendiente de programación');
    const h = await m.servicioDAO.historial(s.id);
    assert.deepEqual(h.map((x) => [x.estado_anterior, x.estado_nuevo, x.actor]), [[null, 'Registrada', 'sistema'], ['Registrada', 'Pendiente de programación', 'asesor']]);
    assert.ok(h.every((x) => /^\d{4}-/.test(x.fecha)));
    await assert.rejects(m.servicioService.cambiarEstado(s.id, 'Cancelada', { actor: 'cliente' }), falla('ACTOR_INVALIDO'));
    await assert.rejects(m.servicioService.cambiarEstado(s.id, 'Cancelada', {}), falla('ACTOR_INVALIDO'));
});

test('RN-55: no se agenda sin fecha o con fecha inválida', async () => {
    const s = await m.servicioEn('Pendiente de programación');
    await assert.rejects(m.servicioService.cambiarEstado(s.id, 'Agendada', asesor), falla('FALTA_VISITA'));
    await assert.rejects(m.servicioService.cambiarEstado(s.id, 'Agendada', { ...asesor, visita: { fechaHora: '2026-02-30 09:00' } }), falla('FECHA_INVALIDA'));
});

test('CA-0502-1, 3 y 5: solo lo propio; un número ajeno responde igual que uno inexistente', async () => {
    const a = await m.cliente();
    const s1 = await m.servicioEn('Agendada', { clienteId: a.id });
    const s2 = await m.servicioEn('Registrada', { clienteId: a.id, plaga: 'ratas', servicio_codigo: 'roedores' });
    const ajeno = await m.servicioEn('Registrada');
    const lista = await m.servicioService.consultarEstado(a.id);
    assert.deepEqual(lista.map((i) => [i.numero, i.estado, i.nombre]), [[s2.numero, 'Registrada', 'Control de Roedores'], [s1.numero, 'Agendada', 'Fumigación de Cucarachas']]);
    assert.equal((await m.servicioService.consultarNumero(a.id, s1.numero.toLowerCase())).servicio.fecha_visita, '2026-12-04 09:00');
    assert.equal((await m.servicioService.consultarNumero(a.id, String(s1.solicitud_id))).numero, s1.numero);
    assert.equal(await m.servicioService.consultarNumero(a.id, ajeno.numero), null);
    assert.equal(await m.servicioService.consultarNumero(a.id, 'SOL-999999'), null);
    assert.equal(await m.servicioService.consultarNumero(a.id, "x' OR 1=1 --"), null);
});

test('CA-0502-8: datos contradictorios se marcan, no se adivinan', async () => {
    const s = await m.servicioEn('Agendada');
    assert.equal((await m.servicioService.consultarNumero(s.cliente_id, s.numero)).inconsistente, false);
    await m.pool.query('UPDATE servicio SET fecha_visita = NULL WHERE codigo = $1', [s.id]);
    assert.equal((await m.servicioService.consultarNumero(s.cliente_id, s.numero)).inconsistente, true);
});

test('CA-0502-1: la consulta responde en menos de 5 segundos', async () => {
    const s = await m.servicioEn('Agendada');
    const inicio = Date.now();
    await m.servicioService.consultarEstado(s.cliente_id);
    assert.ok(Date.now() - inicio < 5000);
});

// ───────────── Enganche con [AGENDAR_VISITA] ─────────────
async function visita(telefono, tipo_plaga, fecha = 'viernes 4 de diciembre a las 10:00 a.m.') {
    const { rows } = await m.pool.query(
        `INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada, fecha_registro)
         VALUES ($1, 'Suba', 'Calle 9 # 9-9', $2, 'Téc. Andrés Silva', $3, '2026-12-01 08:00') RETURNING *`, [telefono, tipo_plaga, fecha]);
    return { ...rows[0], fecha_registro: '2026-12-01 08:00' };
}

test('Visita agendada en el chat: marca Agendada pasando por cada estado', async () => {
    const s = await m.servicioEn('Registrada');
    const r = await m.servicioService.agendarDesdeVisita(s.cliente_id, await visita(s.telefono, 'Cucarachas'));
    assert.deepEqual([r.estado, r.fecha_visita, r.direccion], ['Agendada', '2026-12-04 10:00', 'Calle 9 # 9-9']);
    assert.deepEqual((await m.servicioDAO.historial(s.id)).map((h) => h.estado_nuevo), ['Registrada', 'Pendiente de programación', 'Agendada']);
});

test('Visita agendada en el chat: si no es claro de qué servicio es, no toca nada', async () => {
    const c = await m.cliente();
    assert.equal(await m.servicioService.agendarDesdeVisita(c.id, await visita(c.telefono, 'Cucarachas')), null);
    await m.servicioEn('Registrada', { clienteId: c.id });
    await m.servicioEn('Registrada', { clienteId: c.id });
    assert.equal(await m.servicioService.agendarDesdeVisita(c.id, await visita(c.telefono, 'Cucarachas')), null);
});

// ───────────── HU 0501 y 0503: envíos ─────────────
const entregados = [];
const entregar = async (texto) => { entregados.push(texto); };

test('CA-0501-1, 2, 3 y 8: protocolo previo oficial, numerado, con fecha y una sola vez', async () => {
    const s = await m.servicioEn('Agendada');
    assert.deepEqual(await m.seguimientoService.pendientes(s.cliente_id), [{ servicio_id: s.id, tipo: PREVIAS }]);
    const r = await Promise.all([1, 2, 3].map(() => m.seguimientoService.enviarAutomatico(s.id, PREVIAS, entregar)));
    const envio = r.find(Boolean);
    assert.equal(r.filter(Boolean).length, 1);
    assert.match(envio.contenido, /viernes 4 de diciembre de 2026, 9:00 a\. m\./);
    assert.match(envio.contenido, /1\. Guardar y sellar alimentos\.\n2\. Despejar gabinetes de cocina y baños\.\n3\. Retirar mascotas\./);
    assert.deepEqual(await m.seguimientoService.pendientes(s.cliente_id), []);
});

test('CA-0501-1: si no se pudo entregar, no se registra y queda pendiente', async () => {
    const s = await m.servicioEn('Agendada');
    assert.equal(await m.seguimientoService.enviarAutomatico(s.id, PREVIAS, async () => false), null);
    await assert.rejects(m.seguimientoService.enviarAutomatico(s.id, PREVIAS, async () => { throw new Error('se cayó'); }), /se cayó/);
    assert.deepEqual([(await m.envioSeguimientoDAO.listar(s.id)).length, (await m.seguimientoService.pendientes(s.cliente_id)).length], [0, 1]);
});

test('CA-0501-4: el reenvío no cuenta como automático y solo sirve para lo propio', async () => {
    const s = await m.servicioEn('Agendada');
    await m.seguimientoService.enviarAutomatico(s.id, PREVIAS, entregar);
    await m.seguimientoService.reenviar(s.id, s.cliente_id, PREVIAS);
    await m.seguimientoService.reenviar(s.id, s.cliente_id, PREVIAS);
    assert.deepEqual((await m.envioSeguimientoDAO.listar(s.id)).map((e) => e.origen), ['automatico', 'reenvio', 'reenvio']);
    await assert.rejects(m.seguimientoService.reenviar(s.id, (await m.cliente()).id, PREVIAS), falla('NO_ENCONTRADO'));
});

test('CA-0501-5 y CA-0503-4: sin protocolo usa las indicaciones generales y avisa una vez', async () => {
    for (const servicio_codigo of ['tanques', 'curso']) {
        const s = await m.servicioEn('Agendada', { servicio_codigo, plaga: servicio_codigo });
        const e = await m.seguimientoService.enviarAutomatico(s.id, PREVIAS, entregar);
        await m.seguimientoService.reenviar(s.id, s.cliente_id, PREVIAS);
        assert.equal(e.respaldo, true);
        assert.match(e.contenido, /Facilitar el acceso del técnico/);
        await m.servicioService.cambiarEstado(s.id, 'En proceso', asesor);
        await m.servicioService.cambiarEstado(s.id, 'Finalizada', asesor);
        assert.equal((await m.seguimientoService.enviarAutomatico(s.id, POSTERIORES, entregar)).respaldo, true);
        const avisos = (await m.notificacionService.pendientes()).filter((n) => n.tipo === 'protocolo_faltante' && n.referencia.startsWith(s.numero));
        assert.equal(avisos.length, 2); // uno por el previo y otro por el posterior
    }
});

test('CA-0501-6: al reprogramar se reenvían con la nueva fecha; al cancelar, nada', async () => {
    const s = await m.servicioEn('Agendada');
    await m.seguimientoService.enviarAutomatico(s.id, PREVIAS, entregar);
    await m.servicioService.reprogramar(s.id, { fechaHora: '2026-12-07 15:00' }, asesor);
    const e = await m.seguimientoService.enviarAutomatico(s.id, PREVIAS, entregar);
    assert.match(e.contenido, /se mantienen[\s\S]*lunes 7 de diciembre de 2026, 3:00 p\. m\./);
    const otro = await m.servicioEn('Agendada');
    await m.servicioService.cambiarEstado(otro.id, 'Cancelada', asesor);
    assert.equal(await m.seguimientoService.enviarAutomatico(otro.id, PREVIAS, entregar), null);
    assert.deepEqual(await m.seguimientoService.pendientes(otro.cliente_id), []);
});

test('CA-0501-7: sin visita confirmada, lo explica', async () => {
    const s = await m.servicioEn('Registrada');
    await assert.rejects(m.seguimientoService.reenviar(s.id, s.cliente_id, PREVIAS), falla('AUN_NO'));
});

test('CA-0503-1, 2, 3 y 6: recomendaciones al finalizar, con ventilación y una sola vez', async () => {
    const s = await m.servicioEn('Finalizada');
    const e = await m.seguimientoService.enviarAutomatico(s.id, POSTERIORES, entregar);
    assert.match(e.contenido, /1\. Ventilar el área de 2 a 4 horas antes de reingresar\.\n2\. No trapear con cloro durante 24 horas\./);
    assert.equal(await m.seguimientoService.enviarAutomatico(s.id, POSTERIORES, entregar), null);
});

test('RN-51: partir en pasos no cambia ninguna palabra del protocolo', async () => {
    const { rows } = await m.pool.query('SELECT protocolo_previo AS a, protocolo_posterior AS b FROM plagas_protocolos');
    const palabras = (t) => t.toLowerCase().replace(/[.,]/g, '').split(/\s+/).filter(Boolean).join(' ');
    assert.equal(rows.length, 4);
    for (const texto of rows.flatMap((r) => [r.a, r.b])) assert.equal(palabras(enPasos(texto).join(' ')), palabras(texto));
    assert.equal(enPasos('Facilitar acceso a zonas de almacenamiento, cocinas y puntos críticos del inmueble.').length, 1);
});

test('CA-0503-5 y RN-60: incidente registrado, avisado y atendido; sin diagnóstico', async () => {
    const s = await m.servicioEn('Finalizada');
    const i = await m.incidenteService.registrar({ clienteId: s.cliente_id, servicioId: s.id, descripcion: 'Mi hijo tiene mareo' });
    assert.equal(i.estado, 'Registrado');
    assert.ok((await m.notificacionService.pendientes()).some((n) => n.tipo === 'incidente' && n.referencia === s.numero));
    const a = await m.incidenteService.atender(i.id, 'asesor');
    assert.deepEqual([a.estado, a.atendido_por], ['Atendido', 'asesor']);
    await assert.rejects(m.incidenteService.atender(i.id, 'asesor'), falla('NO_ENCONTRADO'));
    await assert.rejects(m.incidenteService.registrar({ clienteId: (await m.cliente()).id, servicioId: s.id, descripcion: 'x' }), falla('NO_ENCONTRADO'));
    assert.match(ORIENTACION, /atención médica/);
});

test('CA-0503-5: palabras clave de respaldo', () => {
    for (const t of ['tengo mareo', 'mi hija vomitó', 'se me irritó... tengo irritación', 'creo que me intoxiqué', 'me dio alergia', 'siento náuseas', 'me dio dolor de cabeza', 'tengo picazón', 'mi perro está enfermo', 'mi gato se murió', 'no puedo respirar bien']) {
        assert.equal(pareceIncidente(t), true, t);
    }
    for (const t of ['hola', 'tengo cucarachas', '¿cuánto cuesta?', 'quiero calificar', 'hay ratas muertas en la bodega']) assert.equal(pareceIncidente(t), false, t);
});

// ───────────── HU 0504: valoración ─────────────
test('CA-0504-2: solo enteros de 1 a 5', async () => {
    const s = await m.servicioEn('Finalizada');
    for (const mala of [0, 6, 4.5, '4.5', 'cinco', '', null, -1, '1e0']) await assert.rejects(m.valoracionService.registrar(s.id, s.cliente_id, mala), falla('CALIFICACION_INVALIDA'));
    assert.equal((await m.valoracionService.registrar(s.id, s.cliente_id, ' 4 ')).calificacion, 4);
});

test('CA-0504-3: comentario de máximo 500 caracteres', async () => {
    const s = await m.servicioEn('Finalizada');
    await assert.rejects(m.valoracionService.registrar(s.id, s.cliente_id, 5, 'a'.repeat(501)), falla('COMENTARIO_LARGO'));
    assert.equal([...(await m.valoracionService.registrar(s.id, s.cliente_id, 5, '😀'.repeat(500))).comentario].length, 500);
});

test('CA-0504-4 y 5: se guarda una sola vez, aun con envíos simultáneos', async () => {
    const s = await m.servicioEn('Finalizada');
    const r = await Promise.allSettled([4, 5, 3].map((n) => m.valoracionService.registrar(s.id, s.cliente_id, n)));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    await assert.rejects(m.valoracionService.solicitar(s.id, s.cliente_id), falla('YA_VALORADO'));
});

test('CA-0504-6 y RN-64: queda Pendiente y se recuerda una sola vez', async () => {
    const s = await m.servicioEn('Finalizada');
    assert.equal((await m.valoracionService.solicitar(s.id, s.cliente_id)).estado, 'Pendiente');
    const r = await Promise.all([1, 2].map(() => m.valoracionService.tomarRecordatorio(s.cliente_id)));
    assert.equal(r.filter(Boolean).length, 1);
    assert.equal(await m.valoracionService.tomarRecordatorio(s.cliente_id), null);
    assert.equal((await m.valoracionService.registrar(s.id, s.cliente_id, 5)).estado, 'Registrada');
});

test('CA-0504-7: no finalizado o ajeno, no se registra', async () => {
    const s = await m.servicioEn('Agendada');
    await assert.rejects(m.valoracionService.registrar(s.id, s.cliente_id, 5), falla('NO_FINALIZADO'));
    const f = await m.servicioEn('Finalizada');
    await assert.rejects(m.valoracionService.registrar(f.id, (await m.cliente()).id, 5), falla('NO_ENCONTRADO'));
});

test('CA-0504-8 y 9: 1 o 2 avisa al asesor y guarda si quiere contacto', async () => {
    for (const [nota, alerta] of [[1, true], [2, true], [3, false]]) {
        const s = await m.servicioEn('Finalizada');
        const v = await m.valoracionService.registrar(s.id, s.cliente_id, nota, 'comentario');
        assert.equal(v.alerta, alerta);
        const avisos = async () => (await m.notificacionService.pendientes()).filter((n) => n.referencia === s.numero).map((n) => n.tipo);
        assert.equal((await avisos()).includes('valoracion_baja'), alerta);
        const contacto = await m.valoracionService.responderContacto(s.id, s.cliente_id, true);
        assert.equal(Boolean(contacto?.contacto_solicitado), alerta);
        assert.equal((await avisos()).includes('contacto_asesor'), alerta);
        assert.ok((await m.valoracionService.listar()).some((x) => x.id === v.id && x.servicio && x.cliente));
        assert.equal(Boolean(await m.valoracionService.marcarGestionada(v.id)), alerta);
    }
});

// ───────────── HU 0505: revisión ─────────────
test('Lee fechas escritas de muchas formas', () => {
    const ref = '2026-12-02 10:00'; // miércoles
    const casos = [
        ['2026-11-24 12:00', '2026-11-24', 720], ['24/11/2026 10:00 am', '2026-11-24', 600], ['viernes 4 de diciembre a las 2:30 p.m.', '2026-12-04', 870],
        ['mañana a las 9 am', '2026-12-03', 540], ['el viernes a las 3 de la tarde', '2026-12-04', 900], ['lunes 8:00 a.m.', '2026-12-07', 480],
        ['pasado mañana 4 pm', '2026-12-04', 960], ['3 de enero, 10am', '2027-01-03', 600], ['viernes en la mañana', '2026-12-04', null],
        ['2026-12-05T14:00', '2026-12-05', 840], ['jueves a las 8 de la mañana', '2026-12-03', 480], ['diciembre 9 12:00 m.', '2026-12-09', 720],
    ];
    for (const [texto, dia, minutos] of casos) assert.deepEqual(leerFechaLibre(texto, ref), { dia, minutos }, texto);
    const guionIA = String.fromCharCode(0x2011); // la IA a veces escribe este guion
    assert.deepEqual(leerFechaLibre(`2026${guionIA}12${guionIA}04 14:00`, ref), { dia: '2026-12-04', minutos: 840 });
    for (const texto of ['cuando puedan', '', null, '31/02/2026 10:00']) assert.equal(leerFechaLibre(texto, ref), null);
    assert.equal(fechaParaCliente('2026-12-05 12:00'), 'sábado 5 de diciembre de 2026, 12:00 p. m.');
    assert.equal(ahoraBogota(Date.UTC(2026, 11, 2, 3, 30)), '2026-12-01 22:30');
});

test('Lee la disponibilidad real de los técnicos', async () => {
    const franjas = (await m.agendaDAO.tecnicos()).map((t) => leerDisponibilidad(t.disponibilidad));
    assert.deepEqual(franjas.map((f) => f.franjas), [[[480, 720]], [[780, 1080]], [[480, 1080]]]);
    assert.ok(franjas.every((f) => [...f.dias].sort().join() === '1,2,3,4,5,6'));
    assert.deepEqual(leerDisponibilidad('Lunes a Viernes: 7:00 a.m. - 8:00 p.m.').franjas, [[480, 1080]]);
    assert.deepEqual(leerDisponibilidad('según agenda').franjas, []);
    assert.ok(mismoTecnico('Laura Rodríguez', 'Téc. Laura Rodríguez'));
    assert.ok(!mismoTecnico('Ana', 'Ing. Carlos Mendoza'));
});

test('RN-67: solo horarios futuros, de lunes a sábado, de 8 a 18', async () => {
    const h = await m.disponibilidadService.obtenerHorariosLibres('2026-12-01', '2026-12-13');
    assert.ok(h.length > 0);
    for (const x of h) {
        assert.ok(x.fechaHora > '2026-12-02 10:00');
        assert.notEqual(new Date(`${x.fechaHora.slice(0, 10)}T12:00:00Z`).getUTCDay(), 0);
        assert.ok(x.fechaHora.slice(11) >= '08:00' && x.fechaHora.slice(11) <= '17:00');
    }
    const libre = (t, f) => m.disponibilidadService.estaLibre(t, f);
    assert.deepEqual([await libre(1, '2026-12-11 11:00'), await libre(1, '2026-12-11 12:00'), await libre(2, '2026-12-11 12:00'), await libre(2, '2026-12-11 13:00')], [true, false, false, true]);
    assert.deepEqual([await libre(3, '2026-12-06 09:00'), await libre(3, '2026-12-02 09:00'), await libre(3, '2026-12-11 09:30'), await libre(99, '2026-12-11 09:00'), await libre(3, 'basura')], [false, false, false, false, false]);
});

test('RN-67: descarta choques con visitas escritas como texto', async () => {
    const c = await m.cliente();
    await visita(c.telefono, 'Ratas', '2026-12-10 12:00');
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-10 12:00'), false);
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-10 13:00'), true);
    await visita(c.telefono, 'Ratas', 'sábado 12 de diciembre en la mañana');
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-12 16:00'), false); // sin hora clara: todo el día
    await visita(c.telefono, 'Ratas', 'cuando puedan'); // no rompe nada
    assert.equal(await m.disponibilidadService.estaLibre(3, '2026-12-11 16:00'), true);
});

const roedores = { plaga: 'ratas', servicio_codigo: 'roedores' };

test('CA-0505-1, 2, 4 y 5: ofrece horarios y programa la revisión', async () => {
    const s = await m.servicioEn('Finalizada', roedores);
    const { horarios } = await m.revisionService.opciones(s.id, s.cliente_id, 2);
    const r = await m.revisionService.programar(s.id, s.cliente_id, horarios[0]);
    assert.deepEqual([r.estado, r.servicio_id, r.cliente_id, r.direccion, r.fecha_hora], ['Programada', s.id, s.cliente_id, 'Calle 1 # 2-3', horarios[0].fechaHora]);
    assert.ok((await m.notificacionService.pendientes()).some((n) => n.tipo === 'revision_programada' && n.referencia === s.numero));
    assert.equal((await m.revisionDAO.listarPorCliente(s.cliente_id)).length, 1);
    assert.equal(await m.disponibilidadService.estaLibre(horarios[0].tecnicoId, horarios[0].fechaHora), false);
});

test('CA-0505-3: si dos eligen el mismo horario, solo uno lo obtiene', async () => {
    const [a, b] = [await m.servicioEn('Finalizada', roedores), await m.servicioEn('Finalizada', roedores)];
    const horario = { tecnicoId: 3, fechaHora: '2026-12-21 10:00' };
    const r = await Promise.allSettled([a, b].map((s) => m.revisionService.programar(s.id, s.cliente_id, horario)));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(r.find((x) => x.status === 'rejected').reason.codigo, 'HORARIO_OCUPADO');
});

test('CA-0505-6 y RN-68: una sola revisión activa', async () => {
    const s = await m.servicioEn('Finalizada', roedores);
    const r = await Promise.allSettled(['2026-12-22 10:00', '2026-12-22 14:00'].map((fechaHora) => m.revisionService.programar(s.id, s.cliente_id, { tecnicoId: 3, fechaHora })));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    await assert.rejects(m.revisionService.opciones(s.id, s.cliente_id), falla('YA_HAY_REVISION'));
});

test('CA-0505-7 y RN-66: no finalizado, no requiere o ajeno', async () => {
    await assert.rejects(async () => { const s = await m.servicioEn('Agendada', roedores); await m.revisionService.opciones(s.id, s.cliente_id); }, falla('NO_FINALIZADO'));
    const s = await m.servicioEn('Finalizada');
    await assert.rejects(m.revisionService.opciones(s.id, s.cliente_id), falla('NO_REQUIERE'));
    await m.servicioService.marcarRequiereRevision(s.id, true);
    assert.ok((await m.revisionService.opciones(s.id, s.cliente_id)).horarios.length);
    await assert.rejects(m.revisionService.opciones(s.id, (await m.cliente()).id), falla('NO_ENCONTRADO'));
});

test('CA-0505-8: sin horarios, busca otra semana; si no hay ninguna, lo dice', async () => {
    const s = await m.servicioEn('Finalizada', roedores);
    await m.pool.query("UPDATE tecnicos SET disponibilidad = 'según agenda'");
    await m.pool.query('DELETE FROM tecnico_horario'); // HU 0401: el horario ahora sale de esta tabla
    assert.deepEqual(await m.revisionService.opciones(s.id, s.cliente_id), { horarios: [], semana: null, pedida: 0 });
});
