const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('./ayuda/baseDePrueba');
const { faltantes, calcularPrioridad, resumen } = require('../../src/services/solicitudService');
const { ADVERTENCIA, ALCANCE } = require('../../src/services/tarifaService');

let m;
before(async () => { m = await montar(); });
after(() => m.cerrar());

const falla = (codigo) => (e) => e.codigo === codigo || assert.fail(`se esperaba ${codigo} y llegó ${e.codigo || e.stack}`);

test('CA-0301-1 y CA-0301-2: crea la solicitud Iniciada, con número único, canal web y cliente', async () => {
    const c = await m.cliente();
    const { solicitud, nueva } = await m.solicitudService.iniciar(c.id);
    assert.equal(nueva, true);
    assert.match(solicitud.numero, /^SOL-\d{6}$/);
    assert.deepEqual([solicitud.estado, solicitud.canal, solicitud.cliente_id, solicitud.telefono], ['Iniciada', 'web', c.id, c.telefono]);
    assert.match(solicitud.created_at, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    const h = await m.solicitudDAO.historial(solicitud.id);
    assert.deepEqual([h.length, h[0].estado_anterior, h[0].estado_nuevo], [1, null, 'Iniciada']);
});

test('CA-0301-3: sin identificar no se crea', async () => {
    await assert.rejects(m.solicitudService.iniciar(null), falla('NO_IDENTIFICADO'));
    await assert.rejects(m.solicitudService.iniciar(99999), falla('NO_IDENTIFICADO'));
});

test('Dos pestañas a la vez: solo se crea una solicitud', async () => {
    const c = await m.cliente();
    const r = await Promise.all([1, 2, 3, 4].map(() => m.solicitudService.iniciar(c.id)));
    assert.equal(r.filter((x) => x.nueva).length, 1);
    assert.equal(new Set(r.map((x) => x.solicitud.id)).size, 1);
});

test('CA-0301-5: abandona, ofrece retomar una sola vez y conserva los datos', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await m.solicitudService.guardarDatos(solicitud.id, { ubicacion: 'Suba' });
    await m.solicitudService.abandonar(solicitud.id);
    assert.equal((await m.solicitudService.ofrecerRetomo(c.id)).id, solicitud.id);
    assert.equal(await m.solicitudService.ofrecerRetomo(c.id), null);
    const r = await m.solicitudService.retomar(solicitud.id);
    assert.deepEqual([r.estado, r.ubicacion], ['Iniciada', 'Suba']);
});

test('CA-0301-5: retoma en el mismo estado y no si ya hay otra en curso o la descartó', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id);
    await m.solicitudService.abandonar(solicitud.id);
    const otra = await m.solicitudService.iniciar(c.id);
    assert.equal(otra.nueva, true);
    await assert.rejects(m.solicitudService.retomar(solicitud.id), falla('YA_EN_CURSO'));
    await m.solicitudService.cancelar(otra.solicitud.id, 'prueba');
    assert.equal((await m.solicitudService.retomar(solicitud.id)).estado, 'Cotizada');
    await m.solicitudService.abandonar(solicitud.id);
    await m.solicitudService.descartarRetomo(solicitud.id);
    assert.equal(await m.solicitudService.ofrecerRetomo(c.id), null);
});

test('CA-0302-1: los datos faltantes salen en orden y sin repetir', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    assert.deepEqual(faltantes(solicitud), ['ubicacion', 'tipo_inmueble', 'plaga', 'nivel']);
    const s = await m.solicitudService.guardarDatos(solicitud.id, { tipo_inmueble: 'Hogar' });
    assert.deepEqual(faltantes(s), ['ubicacion', 'plaga', 'nivel']);
    await assert.rejects(m.solicitudService.confirmarResumen(solicitud.id), falla('DATOS_INCOMPLETOS'));
});

test('CA-0302-3: cobertura según la tabla', async () => {
    const r = async (t) => (await m.coberturaService.verificar(t)).resultado;
    assert.deepEqual(await m.coberturaService.verificar('en el barrio Niza, SUBA'), { resultado: 'cubierta', zona: 'Suba' });
    assert.equal((await m.coberturaService.verificar('usaquen')).zona, 'Usaquén');
    assert.equal((await m.coberturaService.verificar('Chia, Cundinamarca')).zona, 'Chía');
    assert.equal(await r('Medellín'), 'fuera');
    assert.equal(await r('usme'), 'fuera');
    assert.equal(await r('Bogotá'), 'ambigua');
    assert.equal(await r('Suba o Chía'), 'ambigua');
    assert.equal(await r('subacheque'), 'desconocida');
    assert.equal(await r('xyz'), 'desconocida');
});

test('CA-0302-3: fuera de cobertura queda Cancelada con motivo y se conserva', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await m.solicitudService.cancelar(solicitud.id, 'fuera de cobertura', 'sistema');
    const s = await m.solicitudService.obtener(solicitud.id);
    assert.deepEqual([s.estado, s.motivo_cancelacion], ['Cancelada', 'fuera de cobertura']);
});

test('CA-0302-5 y RN-07: "No sabe" cuenta como respuesta y lleva a evaluación', async () => {
    const c = await m.cliente();
    const d = await m.decidida(c.id, { nivel: 'No sabe' });
    assert.deepEqual([d.solicitud.estado, d.solicitud.prioridad, d.rango], ['Requiere evaluación', 'Media', null]);
});

test('RN-07: plaga "No sabe" se clasifica sin servicio y va a evaluación', async () => {
    const c = await m.cliente();
    const d = await m.decidida(c.id, { plaga: 'No sabe', servicio_codigo: null });
    assert.deepEqual([d.solicitud.estado, d.solicitud.servicio_codigo], ['Requiere evaluación', null]);
    await m.solicitudService.guardarDatos(d.solicitud.id, { franja_preferida: 'tarde' });
    const { servicio } = await m.solicitudService.aceptar(d.solicitud.id);
    assert.equal(servicio.servicio, 'Evaluación presencial');
});

test('CA-0302-6 y CA-0302-7: resumen y paso a En recopilación', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    const s = await m.solicitudService.guardarDatos(solicitud.id, m.COMPLETA);
    assert.deepEqual(resumen(s), ['Ubicación: Suba', 'Dirección: Calle 1 # 2-3', 'Tipo de inmueble: Hogar', 'Servicio o plaga: cucarachas', 'Nivel del problema: Leve']);
    assert.equal((await m.solicitudService.confirmarResumen(solicitud.id)).estado, 'En recopilación');
});

test('CA-0303-1: el catálogo tiene seis servicios y se rechaza cualquier otro', async () => {
    assert.equal((await m.catalogoDAO.servicios()).length, 6);
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await assert.rejects(m.solicitudService.guardarDatos(solicitud.id, { servicio_codigo: 'dragones' }), falla('SERVICIO_INVALIDO'));
    await assert.rejects(m.solicitudService.guardarDatos(solicitud.id, { estado: 'Procesada' }), falla('DATO_NO_EDITABLE'));
    await assert.rejects(m.solicitudService.guardarDatos(solicitud.id, { nivel: 'Enorme' }), falla('NIVEL_INVALIDO'));
});

test('CA-0303-2: prioridad según RN-09', () => {
    const p = (nivel, tipo_inmueble = 'Hogar', requerimiento_sanitario = null) => calcularPrioridad({ nivel, tipo_inmueble, requerimiento_sanitario });
    assert.deepEqual([p('Severo'), p('Moderado'), p('Leve'), p('Preventivo')], ['Alta', 'Media', 'Baja', 'Baja']);
    assert.deepEqual([p('Leve', 'Restaurante', true), p('Leve', 'Industria', true), p('Leve', 'Restaurante'), p('Leve', 'Hogar', true)], ['Alta', 'Alta', 'Baja', 'Baja']);
});

test('CA-0303-5 y CA-0303-6: guarda la clasificación y permite corregirla', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await m.solicitudService.guardarDatos(solicitud.id, m.COMPLETA);
    await m.solicitudService.confirmarResumen(solicitud.id);
    let s = await m.solicitudService.clasificar(solicitud.id, { servicioCodigo: 'cucarachas' });
    assert.deepEqual([s.estado, s.servicio_codigo, s.prioridad], ['Clasificada', 'cucarachas', 'Baja']);
    s = await m.solicitudService.clasificar(solicitud.id, { servicioCodigo: 'roedores', plaga: 'ratones' });
    assert.deepEqual([s.estado, s.servicio_codigo, s.plaga], ['Clasificada', 'roedores', 'ratones']);
});

test('CA-0303-5: al corregir de un curso a una plaga, exige el nivel', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await m.solicitudService.guardarDatos(solicitud.id, { ...m.COMPLETA, plaga: 'curso', servicio_codigo: 'curso', nivel: null });
    await m.solicitudService.confirmarResumen(solicitud.id);
    await m.solicitudService.clasificar(solicitud.id, { servicioCodigo: 'curso' });
    await assert.rejects(m.solicitudService.clasificar(solicitud.id, { servicioCodigo: 'roedores', plaga: 'ratas' }), falla('DATOS_INCOMPLETOS'));
});

test('CA-0304-1 y RN-11: rangos de precios iguales a los del prompt actual', async () => {
    const casos = [
        ['cucarachas', 'Hogar', '$90.000 – $150.000 COP por servicio'], ['cucarachas', 'Comercio', '$160.000 – $280.000 COP por servicio'],
        ['cucarachas', 'Restaurante', '$160.000 – $280.000 COP por servicio'], ['roedores', 'Hogar', '$140.000 – $260.000 COP por servicio'],
        ['insectos', 'Comercio', '$100.000 – $170.000 COP por servicio'], ['preventivo', 'Hogar', '$150.000 – $320.000 COP por servicio'],
        ['curso', 'Comercio', '$50.000 – $70.000 COP por persona'], ['tanques', 'Hogar', '$180.000 – $380.000 COP por servicio, según capacidad'],
    ];
    for (const [servicio_codigo, tipo_inmueble, rango] of casos) {
        const c = await m.cliente();
        const d = await m.decidida(c.id, { servicio_codigo, plaga: servicio_codigo, tipo_inmueble });
        assert.deepEqual([d.solicitud.estado, d.rango], ['Cotizada', rango]);
    }
});

test('CA-0304-2 y RN-14: alcance y advertencia', async () => {
    const c = await m.cliente();
    assert.equal((await m.decidida(c.id)).cotizacion.alcance, ALCANCE);
    assert.match(ADVERTENCIA, /estimado.*no reemplaza el diagnóstico técnico.*puede ajustarse/);
});

test('CA-0304-3 y RN-13: casos de visita, sin ningún precio', async () => {
    for (const cambios of [{ nivel: 'Severo' }, { tipo_inmueble: 'Bodega' }, { tipo_inmueble: 'Industria' }, { tipo_inmueble: 'Otro' }, { requerimiento_sanitario: true }, { tipo_inmueble: 'No sabe' }, { ubicacion: 'No sabe' }]) {
        const c = await m.cliente();
        const d = await m.decidida(c.id, cambios);
        assert.equal(d.solicitud.estado, 'Requiere evaluación', JSON.stringify(cambios));
        assert.deepEqual([d.rango, d.cotizacion.valor_minimo, d.cotizacion.valor_maximo, d.cotizacion.decision], [null, null, null, 'visita']);
        assert.ok(d.solicitud.motivo_decision);
    }
});

test('CA-0304-4: la visita necesita franja y la guarda', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id, { nivel: 'Severo' });
    await assert.rejects(m.solicitudService.aceptar(solicitud.id), falla('FALTA_FRANJA'));
    const s = await m.solicitudService.guardarDatos(solicitud.id, { franja_preferida: 'martes en la mañana' });
    assert.equal(s.franja_preferida, 'martes en la mañana');
});

test('CA-0304-6 y CA-0304-7: al rechazar queda Cancelada y la cotización se conserva', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id);
    await m.solicitudService.cancelar(solicitud.id, 'el cliente no aceptó');
    const q = await m.cotizacionDAO.deSolicitud(solicitud.id);
    assert.deepEqual([q.estado, q.cod_cli, q.valor_minimo], ['Rechazada', c.id, 90000]);
    await assert.rejects(m.solicitudService.aceptar(solicitud.id), falla('TRANSICION_INVALIDA'));
});

test('Después de cotizar no se puede cambiar en qué se basó el precio', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id);
    await assert.rejects(m.solicitudService.guardarDatos(solicitud.id, { tipo_inmueble: 'Comercio' }), falla('DATO_NO_EDITABLE'));
});

test('CA-0305-1 y RN-16: solo se procesa al aceptar, crea el servicio Registrada y avisa', async () => {
    const c = await m.cliente('Ana Prueba');
    const avisos = [];
    m.notificacionService.alCrear((n) => avisos.push(n.tipo));
    const { solicitud } = await m.decidida(c.id);
    const r = await m.solicitudService.aceptar(solicitud.id);
    assert.deepEqual([r.solicitud.estado, r.servicio.estado, r.servicio.numero, r.servicio.direccion], ['Procesada', 'Registrada', solicitud.numero, 'Calle 1 # 2-3']);
    assert.deepEqual(avisos, ['solicitud_procesada']);
    assert.equal((await m.cotizacionDAO.deSolicitud(solicitud.id)).estado, 'Aceptada');
    const otro = await m.cliente();
    const { solicitud: nueva } = await m.solicitudService.iniciar(otro.id);
    await assert.rejects(m.solicitudService.aceptar(nueva.id), falla('TRANSICION_INVALIDA'));
});

test('Aceptar dos veces a la vez crea un solo servicio', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id);
    const r = await Promise.allSettled([m.solicitudService.aceptar(solicitud.id), m.solicitudService.aceptar(solicitud.id)]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    assert.equal((await m.servicioDAO.listarPorCliente(c.id)).length, 1);
});

test('CA-0305-2 y CA-0305-3: el asesor ve el resumen; con prioridad alta, también el historial', async () => {
    const c = await m.cliente();
    const conv = await m.conversacionDAO.abrir({ clienteId: c.id, telefono: c.telefono });
    await m.conversacionDAO.agregarMensaje({ conversacionId: conv.id, rol: 'cliente', contenido: 'tengo muchísimas ratas' });
    const { solicitud } = await m.decidida(c.id, { nivel: 'Severo', plaga: 'ratas', servicio_codigo: 'roedores' });
    await m.conversacionDAO.vincularSolicitud(conv.id, solicitud.id);
    await m.solicitudService.guardarDatos(solicitud.id, { franja_preferida: 'tarde' });
    await m.solicitudService.aceptar(solicitud.id);
    const p = (await m.solicitudService.procesadasConResumen()).find((x) => x.id === solicitud.id);
    assert.deepEqual([p.prioridad, p.historial.length, p.historial[0].contenido, p.cotizacion.decision], ['Alta', 1, 'tengo muchísimas ratas', 'visita']);
    assert.ok(p.servicio_id && p.resumen.length);
    const tipos = (await m.notificacionService.pendientes()).filter((n) => n.referencia === solicitud.numero).map((n) => n.tipo);
    assert.deepEqual(tipos, ['solicitud_procesada', 'prioridad_alta']);
});

test('Las transiciones inválidas se rechazan y no cambian el estado', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.solicitudService.iniciar(c.id);
    await assert.rejects(m.solicitudService.decidir(solicitud.id), falla('TRANSICION_INVALIDA'));
    await assert.rejects(m.solicitudService.clasificar(solicitud.id, { servicioCodigo: 'cucarachas', plaga: 'x' }), (e) => ['TRANSICION_INVALIDA', 'DATOS_INCOMPLETOS'].includes(e.codigo));
    await assert.rejects(m.solicitudService.retomar(solicitud.id), falla('TRANSICION_INVALIDA'));
    assert.equal((await m.solicitudService.obtener(solicitud.id)).estado, 'Iniciada');
});

test('HU 0301: la autorización de datos se guarda una sola vez', async () => {
    const c = await m.cliente();
    const d = { clienteId: c.id, telefono: c.telefono, finalidad: 'Gestión del servicio' };
    assert.ok(await m.clienteDAO.registrarAutorizacion(d));
    assert.equal(await m.clienteDAO.registrarAutorizacion(d), null);
});

test('CA-0305-5: los datos quedan guardados y otros módulos los pueden consultar', async () => {
    const c = await m.cliente();
    const { solicitud } = await m.decidida(c.id);
    const { servicio } = await m.solicitudService.aceptar(solicitud.id);
    const s = await m.solicitudDAO.buscarPorId(solicitud.id);
    assert.deepEqual([s.estado, s.cliente_id, s.ubicacion, s.direccion, s.tipo_inmueble, s.servicio_codigo, s.nivel],
        ['Procesada', c.id, 'Suba', 'Calle 1 # 2-3', 'Hogar', 'cucarachas', 'Leve']);
    const delServicio = await m.servicioDAO.deSolicitud(solicitud.id); // lo que leen agendamiento y seguimiento
    assert.deepEqual([delServicio.id, delServicio.numero, delServicio.direccion, delServicio.servicio_codigo], [servicio.id, s.numero, s.direccion, s.servicio_codigo]);
    assert.equal((await m.cotizacionDAO.deSolicitud(solicitud.id)).valor_minimo, 90000);
});
