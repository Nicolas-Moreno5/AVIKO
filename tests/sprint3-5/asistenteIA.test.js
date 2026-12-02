const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('./ayuda/baseDePrueba');
const { sinTelefonos } = require('../../src/services/asistenteIA');
const { extraerConReglas } = require('../../src/services/extractorReglas');
const { siNo, noSabe, tipoInmueble, nivelProblema } = require('../../src/services/textos');

let m;
before(async () => { m = await montar(); });
after(() => m.cerrar());

const responde = (o) => { m.ia.responder = () => (typeof o === 'string' ? o : JSON.stringify(o)); };

test('CA-0303-1: acepta lo que la IA entiende si está en el catálogo', async () => {
    responde({ intencion: 'solicitar_servicio', servicio_codigo: 'roedores', plaga: 'ratones', tipo_inmueble: 'Hogar', cita_inmueble: 'mi hogarcito', nivel: 'Severo', cita_nivel: 'un montón', ubicacion: 'Suba' });
    const r = await m.asistenteIA.extraer('en mi hogarcito de Suba hay un montón de animalitos grises');
    assert.deepEqual([r.intencion, r.servicio_codigo, r.tipo_inmueble, r.nivel, r.ubicacion, r.origen], ['solicitar_servicio', 'roedores', 'Hogar', 'Severo', 'Suba', 'ia']);
});

test('Lo que la IA supone sin que el cliente lo diga no se guarda', async () => {
    responde({ intencion: 'solicitar_servicio', servicio_codigo: 'cucarachas', tipo_inmueble: 'Restaurante', nivel: 'Leve', cita_nivel: 'son pocas' });
    let r = await m.asistenteIA.extraer('en la cocina salen bichitos cafés');
    assert.deepEqual([r.servicio_codigo, r.tipo_inmueble, r.nivel], ['cucarachas', null, null]);
    r = await m.asistenteIA.extraer('en la cocina, uy', { pregunta: '¿El problema es leve, moderado o severo?' });
    assert.deepEqual([r.tipo_inmueble, r.nivel], [null, 'Leve']); // contesta justo esa pregunta
    responde({ intencion: 'responder', servicio_codigo: 'roedores', tipo_inmueble: 'Comercio' });
    r = await m.asistenteIA.extraer('encontré excrementos en mi casa');
    assert.deepEqual([r.servicio_codigo, r.candidatos, r.tipo_inmueble], [null, ['cucarachas', 'roedores'], 'Hogar']);
});

test('Regla 5: lo que la IA inventa se descarta', async () => {
    responde({ intencion: 'regalar_dinero', servicio_codigo: 'dragones', nivel: 'Apocalíptico', tipo_inmueble: 'Castillo', calificacion: 99, precio: 1, estado: 'Procesada', numero_solicitud: '1; DROP TABLE', respuesta: 'quizás', candidatos: ['x', 'roedores'] });
    const r = await m.asistenteIA.extraer('hola');
    assert.deepEqual([r.intencion, r.nivel, r.tipo_inmueble, r.calificacion, r.numero_solicitud, r.respuesta], ['otro', null, null, null, null, null]);
    assert.deepEqual([r.precio, r.estado], [undefined, undefined]);
});

test('CA-0303-4: si puede ser más de una plaga, no elige', async () => {
    responde({ intencion: 'responder', servicio_codigo: 'roedores', candidatos: ['roedores', 'cucarachas'] });
    const r = await m.asistenteIA.extraer('encontré excrementos');
    assert.deepEqual([r.servicio_codigo, r.candidatos], [null, ['roedores', 'cucarachas']]);
});

test('Si la IA falla o devuelve algo raro, siguen las reglas', async () => {
    const silencio = console.error;
    console.error = () => {};
    try {
        for (const malo of ['no soy json', '[1,2]', 'null', '']) {
            responde(malo);
            const r = await m.asistenteIA.extraer('quiero cotizar, tengo cucarachas en mi casa');
            assert.ok(['reglas', 'ia'].includes(r.origen));
        }
        m.ia.responder = null;
        const r = await m.asistenteIA.extraer('quiero cotizar, tengo cucarachas en mi casa');
        assert.deepEqual([r.origen, r.intencion, r.servicio_codigo, r.tipo_inmueble], ['reglas', 'solicitar_servicio', 'cucarachas', 'Hogar']);
    } finally { console.error = silencio; }
});

test('CA-0503-5: las señales de intoxicación mandan, salvo que sea solo una pregunta', async () => {
    responde({ intencion: 'otro' });
    assert.equal((await m.asistenteIA.extraer('mi hijo tiene vómito desde ayer')).intencion, 'reporta_incidente');
    responde({ intencion: 'consulta_informativa' });
    assert.equal((await m.asistenteIA.extraer('¿el producto causa alergia?')).intencion, 'consulta_informativa');
});

test('No se mandan teléfonos a la IA, pero sí el número de solicitud', async () => {
    assert.equal(sinTelefonos('soy Ana, 310 555 1234, caso SOL-000123'), 'soy Ana, [número], caso SOL-000123');
    responde({ intencion: 'consultar_estado' });
    const r = await m.asistenteIA.extraer('estado de SOL-000123, mi celular es 3105551234');
    assert.equal(r.numero_solicitud, 'SOL-000123');
    assert.ok(!JSON.stringify(m.ia.llamadas.at(-1)).includes('3105551234'));
});

test('CA-0301-6: preguntar el precio o agendar una visita no inicia una solicitud', () => {
    for (const t of ['¿cuánto cuesta fumigar cucarachas?', '¿qué horario tienen?', 'hola', 'quiero agendar una visita', 'gracias']) assert.notEqual(extraerConReglas(t).intencion, 'solicitar_servicio', t);
    for (const t of ['quiero una cotización', 'necesito fumigar mi casa', 'quiero contratar el control de roedores', 'me interesa el curso']) assert.equal(extraerConReglas(t).intencion, 'solicitar_servicio', t);
});

test('Las reglas reconocen plagas, rastros e intenciones', () => {
    const c = (t) => extraerConReglas(t).candidatos;
    assert.deepEqual([c('hay chiripas'), c('cables roídos'), c('me salieron picaduras'), c('lavar el tanque'), c('algo raro')], [['cucarachas'], ['roedores'], ['insectos'], ['tanques'], []]);
    assert.deepEqual([c('hay excrementos'), c('excrementos de ratón'), c('mi solicitud en curso'), c('espera un rato')], [['cucarachas', 'roedores'], ['roedores'], [], []]);
    const i = (t) => extraerConReglas(t).intencion;
    assert.deepEqual([i('¿cómo va mi solicitud?'), i('repíteme las instrucciones'), i('quiero programar una revisión'), i('quiero calificar el servicio'), i('quiero hablar con un asesor')],
        ['consultar_estado', 'pedir_instrucciones', 'programar_revision', 'valorar', 'hablar_asesor']);
    assert.equal(extraerConReglas('SOL-12').numero_solicitud, 'SOL-000012');
});

test('CA-0302-4 y 5: respuestas cortas, dudas y ambigüedad', () => {
    assert.deepEqual(['sí', 'Si, claro', 'dale', 'no', 'No, gracias', 'no sé', 'tal vez'].map(siNo), ['si', 'si', 'si', 'no', 'no', null, null]);
    assert.deepEqual(['no sé', 'no estoy segura', 'ni idea', 'leve'].map(noSabe), [true, true, true, false]);
    assert.deepEqual(['apartamento', 'local', 'bodega', 'una fábrica', 'restaurante', 'colegio', 'mmm'].map(tipoInmueble), ['Hogar', 'Comercio', 'Bodega', 'Industria', 'Restaurante', 'Otro', null]);
    assert.deepEqual(['es leve', 'moderado', 'muy grave', 'entre leve y moderado', 'mmm'].map(nivelProblema), ['Leve', 'Moderado', 'Severo', null, null]);
});
