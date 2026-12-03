const test = require('node:test');
const assert = require('node:assert/strict');
const { CtrlInterpretacion } = require('../../src/services/disponibilidad/ctrlInterpretacion');

// Miércoles 2 de diciembre de 2026, 10:00 a. m. en Bogotá.
const c = new CtrlInterpretacion({ reloj: () => '2026-12-02 10:00' });
const leer = (t, op) => c.interpretar(t, op);
const casos = (lista) => { for (const [texto, esperado] of lista) assert.deepEqual(leer(texto), { preferencia: esperado }, texto); };

test('CA-07: días relativos y días de la semana', () => casos([
    ['mañana', { fecha: '2026-12-03' }], ['para mañana', { fecha: '2026-12-03' }], ['pasado mañana', { fecha: '2026-12-04' }], ['hoy', { fecha: '2026-12-02' }],
    ['el lunes', { fecha: '2026-12-07' }], ['este viernes', { fecha: '2026-12-04' }], ['el próximo martes', { fecha: '2026-12-08' }], ['el miércoles', { fecha: '2026-12-09' }],
    ['domingo', { fecha: '2026-12-06' }], ['los viernes', { diaSemana: 5 }], ['lunes o martes', { diaSemana: [1, 2] }], ['de lunes a miércoles', { diaSemana: [1, 2, 3] }],
    ['la próxima semana', { semana: 1 }], ['esta semana', { semana: 0 }], ['la semana que viene', { semana: 1 }], ['el jueves de la próxima semana', { fecha: '2026-12-10' }],
    ['dentro de 3 días', { fecha: '2026-12-05' }], ['el fin de semana', { fecha: '2026-12-05' }], ['después del viernes', { desde: '2026-12-05' }], ['a partir del lunes', { desde: '2026-12-07' }],
    ['antes del 10 de diciembre', { hasta: '2026-12-09' }], ['entre semana', { diaSemana: [1, 2, 3, 4, 5] }],
]));

test('CA-07: fechas explícitas', () => casos([
    ['5 de diciembre', { fecha: '2026-12-05' }], ['12/12', { fecha: '2026-12-12' }], ['el 12-12', { fecha: '2026-12-12' }], ['12/12/2026', { fecha: '2026-12-12' }], ['2026-12-12', { fecha: '2026-12-12' }],
    ['viernes 4 de diciembre', { fecha: '2026-12-04' }], ['viernes 11', { fecha: '2026-12-11' }], ['diciembre 9', { fecha: '2026-12-09' }], ['9 dic', { fecha: '2026-12-09' }],
    ['cinco de diciembre', { fecha: '2026-12-05' }], ['3 de enero', { fecha: '2027-01-03' }], ['1 de diciembre', { fecha: '2026-12-01' }], ['ayer', { fecha: '2026-12-01' }],
    ['31 de noviembre', { fechaInexistente: '31 de noviembre' }], ['30/02/2027', { fechaInexistente: '30/02/2027' }],
]));

test('CA-07: jornadas y horas', () => casos([
    ['en la mañana', { jornada: 'manana' }], ['por la tarde', { jornada: 'tarde' }], ['temprano', { jornada: 'manana' }], ['en las tardes', { jornada: 'tarde' }],
    ['mañana en la mañana', { jornada: 'manana', fecha: '2026-12-03' }], ['mañana por la tarde', { jornada: 'tarde', fecha: '2026-12-03' }], ['mañana temprano', { jornada: 'manana', fecha: '2026-12-03' }],
    ['el viernes en la tarde', { jornada: 'tarde', fecha: '2026-12-04' }], ['viernes tarde', { jornada: 'tarde', fecha: '2026-12-04' }], ['el viernes mañana', { jornada: 'manana', fecha: '2026-12-04' }],
    ['a las 3', { hora: '15:00' }], ['a las 10 de la mañana', { hora: '10:00' }], ['3 pm', { hora: '15:00' }], ['a las 8', { hora: '08:00' }], ['a las 11', { hora: '11:00' }], ['a las 12', { hora: '12:00' }],
    ['al mediodía', { hora: '12:00' }], ['a la 1', { hora: '13:00' }], ['a la una', { hora: '13:00' }], ['a las tres de la tarde', { hora: '15:00' }], ['15:00', { hora: '15:00' }], ['4:00 p.m.', { hora: '16:00' }],
    ['el sábado a las 9 a. m.', { hora: '09:00', fecha: '2026-12-05' }], ['mañana a las 4', { hora: '16:00', fecha: '2026-12-03' }], ['lunes 7 a las 2 pm', { hora: '14:00', fecha: '2026-12-07' }],
    ['después de las 3', { horaDesde: '15:00' }], ['antes de las 10', { horaHasta: '10:00' }], ['entre las 2 y las 4', { horaDesde: '14:00', horaHasta: '16:00' }], ['de 9 a 11 de la mañana', { horaDesde: '09:00', horaHasta: '11:00' }],
    ['la próxima semana en la tarde', { jornada: 'tarde', semana: 1 }], ['cuando puedan', {}], ['lo antes posible', {}], ['cualquier día en la tarde', { jornada: 'tarde' }],
]));

test('CA-07: si es ambiguo, pregunta antes de consultar', () => {
    const pregunta = (t, patron) => { const r = leer(t); assert.ok(r.ambiguo, t); assert.match(r.pregunta, patron, t); };
    pregunta('el 5', /sábado 5 de diciembre o al martes 5 de enero/);
    pregunta('5', /5 de diciembre/);
    pregunta('para el 1', /1 de enero/);
    pregunta('después del puente', /Qué día exactamente/);
    pregunta('a las 6', /cerramos.*5:00 p\. m\./);
    pregunta('a las 8 de la noche', /no atendemos/);
    pregunta('a las 3 y media', /3:00 p\. m\. o a las 4:00 p\. m\./);
    pregunta('en la noche', /mañana o en la tarde/);
    pregunta('lunes 4 de diciembre', /es viernes.*viernes 4 de diciembre o al lunes 7/);
    pregunta('el 40', /no existe/);
    pregunta('a fin de mes', /Qué día/);
    pregunta('el viernes no puedo', /sí te sirve/);
    pregunta('el 5 en la tarde', /5 de diciembre/);
});

test('CA-07: la aclaración completa lo que ya se había dicho', () => {
    const tras = (t, respuesta) => leer(respuesta, { pendiente: leer(t).pendiente });
    assert.deepEqual(tras('el 5 en la tarde', 'de enero'), { preferencia: { jornada: 'tarde', fecha: '2027-01-05' } });
    assert.deepEqual(tras('el 5', 'diciembre'), { preferencia: { fecha: '2026-12-05' } });
    assert.deepEqual(tras('el 5', 'el sábado'), { preferencia: { fecha: '2026-12-05' } });
    assert.deepEqual(tras('el 5', 'el 5 de diciembre a las 9'), { preferencia: { hora: '09:00', fecha: '2026-12-05' } });
    assert.deepEqual(tras('el viernes a las 6', 'sí'), { preferencia: { fecha: '2026-12-04', hora: '17:00' } });
    assert.deepEqual(tras('el viernes a las 6', 'a las 2'), { preferencia: { fecha: '2026-12-04', hora: '14:00' } });
    assert.deepEqual(tras('el viernes en la noche', 'en la tarde'), { preferencia: { fecha: '2026-12-04', jornada: 'tarde' } });
    assert.deepEqual(tras('el 5', 'mejor el 12 de diciembre'), { preferencia: { fecha: '2026-12-12' } });
    assert.ok(tras('el 5', 'el 5').ambiguo);
    assert.ok(tras('el 5', 'no sé').nada);
});

test('CA-07: no confunde otras cosas con fechas', () => {
    for (const t of ['hola', '', null, 'tengo 3 cuartos', 'vivo en la Calle 5 # 12-12', 'carrera 7 # 45-10', '¿qué días pueden venir para cucarachas en Chapinero?', 'cucarachas', 'Barrios Unidos']) assert.deepEqual(leer(t), { nada: true }, String(t));
    assert.deepEqual(leer('Calle 12 # 12-12, el viernes'), { preferencia: { fecha: '2026-12-04' } });
});

test('CA-16: fechas correctas a medianoche, en domingo y en cambio de año', () => {
    const en = (ahora, t) => new CtrlInterpretacion({ reloj: () => ahora }).interpretar(t).preferencia;
    assert.deepEqual(en('2026-12-06 23:59', 'mañana'), { fecha: '2026-12-07' });
    assert.deepEqual(en('2026-12-06 00:00', 'el domingo'), { fecha: '2026-12-13' });
    assert.deepEqual(en('2026-12-06 12:00', 'la próxima semana'), { semana: 1 });
    assert.deepEqual(en('2026-12-30 09:00', '5 de enero'), { fecha: '2027-01-05' });
    assert.deepEqual(en('2027-01-03 09:00', '28 de diciembre'), { fecha: '2026-12-28' });
    assert.deepEqual(en('2026-12-04 09:00', 'el viernes'), { fecha: '2026-12-11' });
});
