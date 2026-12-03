const test = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('../sprint3-5/ayuda/baseDePrueba');
const { festivosDe } = require('../../scripts/festivos');

let m;
let c;
test.before(async () => { m = await montar(); c = m.ctrlDisponibilidad; });
test.after(() => m.cerrar());
test.beforeEach(async () => {
    m.reloj.ahora = '2026-12-02 10:00'; // miércoles
    await m.pool.query('DELETE FROM visitas_tecnicas; DELETE FROM revision_servicio; DELETE FROM cita');
});

const pedir = (preferencia = {}, opciones = {}) => c.consultarDisponibilidad('cucarachas', 'Chapinero', preferencia, opciones);
const todas = (preferencia = {}) => c.buscarLibres('cucarachas', 'Chapinero', preferencia);
const horas = (r) => (r.opciones || r).map((f) => f.fechaHora);
const textos = (r) => r.opciones.map((f) => f.texto);
let n = 0;
const visita = (tecnico, cuando, estado = 'Agendada') => m.pool.query(
    `INSERT INTO visitas_tecnicas (telefono_cliente, ubicacion, direccion, tipo_plaga, tecnico_asignado, fecha_hora_programada, estado, fecha_registro)
     VALUES ($1, 'Suba', 'Calle 1', 'Cucarachas', $2, $3, $4, '2026-12-02 09:00')`, [`310${String(++n).padStart(7, '0')}`, tecnico, cuando, estado]);

// Hace algo dentro de la base de prueba y después la deja como estaba.
async function conCambio(hacer, deshacer, probar) {
    await m.pool.query(hacer);
    try { await probar(); } finally { await m.pool.query(deshacer); }
}

test('CA-05: lunes a sábado, de 8 a 18, en bloques de una hora, sin domingos ni festivos', async () => {
    const libres = await todas();
    assert.ok(libres.length > 50);
    const festivos = festivosDe(2026).map((f) => f.fecha);
    for (const f of libres) {
        assert.match(f.fechaHora.slice(11), /^(08|09|1[0-7]):00$/);
        assert.notEqual(new Date(`${f.dia}T12:00:00Z`).getUTCDay(), 0, f.fechaHora);
        assert.ok(!festivos.includes(f.dia), f.fechaHora);
    }
    assert.ok(!libres.some((f) => f.dia === '2026-12-08')); // Inmaculada Concepción, martes
    assert.equal(libres.filter((f) => f.dia === '2026-12-09').length, 10); // un día completo
});

test('CA-05: 24 horas de anticipación', async () => {
    m.reloj.ahora = '2026-11-30 16:00'; // lunes, 4 de la tarde
    assert.deepEqual(horas(await pedir()).slice(0, 3), ['2026-12-01 16:00', '2026-12-01 17:00', '2026-12-02 08:00']);
    m.reloj.ahora = '2026-11-30 16:01';
    assert.equal(horas(await pedir())[0], '2026-12-01 17:00');
    m.reloj.ahora = '2026-12-05 10:00'; // sábado: sigue el lunes
    assert.equal(horas(await pedir())[0], '2026-12-07 08:00');
});

test('CA-05: máximo 15 días calendario', async () => {
    const libres = await todas();
    assert.equal(libres.at(-1).fechaHora, '2026-12-17 17:00');
    assert.deepEqual(await c.verificarFranja('cucarachas', 'Chapinero', '2026-12-17', '17:00'), { libre: true });
    assert.deepEqual(await c.verificarFranja('cucarachas', 'Chapinero', '2026-12-18', '08:00'), { libre: false, motivo: 'no_disponible' });
});

test('CA-05: no muestra una hora si todos los técnicos de esa hora tienen cita', async () => {
    // A las 8 trabajan Carlos (1) y Andrés (3).
    await visita('Ing. Carlos Mendoza', '2026-12-09 08:00');
    assert.ok(horas(await todas()).includes('2026-12-09 08:00'));
    await visita('Andrés Silva', 'miércoles 9 de diciembre a las 8 de la mañana');
    const h = horas(await todas());
    assert.ok(!h.includes('2026-12-09 08:00'));
    assert.ok(h.includes('2026-12-09 09:00'));
    assert.deepEqual(await c.verificarFranja('cucarachas', 'Chapinero', '2026-12-09', '08:00'), { libre: false, motivo: 'no_disponible' });
    assert.equal(await c.estaLibre('2026-12-09', '08:00', 'Chapinero'), false);
    assert.equal(await c.estaLibre('2026-12-09', '09:00', 'Chapinero'), true);
});

test('CA-05: una cita cancelada no ocupa; una sin hora clara ocupa todo el día de ese técnico', async () => {
    await visita('Ing. Carlos Mendoza', '2026-12-09 08:00');
    await visita('Téc. Andrés Silva', '2026-12-09 08:00', 'Cancelada');
    assert.ok(horas(await todas()).includes('2026-12-09 08:00'));
    await visita('Téc. Andrés Silva', 'miércoles 9 de diciembre en la mañana');
    const h = horas(await todas());
    assert.ok(!h.includes('2026-12-09 08:00') && !h.includes('2026-12-09 12:00'));
    assert.ok(h.includes('2026-12-09 14:00')); // Laura trabaja en la tarde
    await visita('Ing. Carlos Mendoza', 'cuando puedan'); // no rompe nada
    assert.ok((await todas()).length);
});

test('CA-05: lee también las revisiones, los servicios agendados y la tabla cita', async () => {
    const libre = async (hora) => horas(await todas()).includes(`2026-12-10 ${hora}`);
    const s = await m.servicioEn('Finalizada', { plaga: 'ratas', servicio_codigo: 'roedores' });
    await m.pool.query("INSERT INTO revision_servicio (servicio_id, cliente_id, tecnico_id, direccion, fecha_hora) VALUES ($1, $2, 3, 'Calle 1', '2026-12-10 08:00')", [s.id, s.cliente_id]);
    assert.equal(await libre('08:00'), true); // queda Carlos
    // La tabla `cita` de hoy no dice el técnico: gasta un cupo de esa hora.
    await m.pool.query("INSERT INTO cita (fecha, hora) VALUES ('2026-12-10', '08:00'), ('2026-12-10', '12:00')");
    assert.equal(await libre('08:00'), false);
    assert.equal(await libre('12:00'), false); // a las 12 solo trabaja Andrés
    assert.equal(await libre('09:00'), true);
    await conCambio('ALTER TABLE cita ADD COLUMN tecnico_id integer, ADD COLUMN estado varchar(20)', 'ALTER TABLE cita DROP COLUMN tecnico_id, DROP COLUMN estado', async () => {
        await m.pool.query("DELETE FROM cita; INSERT INTO cita (fecha, hora, tecnico_id, estado) VALUES ('2026-12-10', '12:00', 3, 'Cancelada'), ('2026-12-10', '13:00', 2, 'Agendada'), ('2026-12-10', '13:00', 3, 'Agendada')");
        assert.deepEqual([await libre('12:00'), await libre('13:00')], [true, false]);
    });
    const otro = await m.servicioEn('Agendada'); // visita del asesor: técnico 3, 2026-12-04 09:00
    assert.ok(otro.id);
    await visita('Ing. Carlos Mendoza', '2026-12-04 09:00');
    assert.ok(!horas(await todas()).includes('2026-12-04 09:00'));
});

test('CA-05: si falta una tabla de citas, sigue con las demás', async () => {
    await conCambio('ALTER TABLE cita RENAME TO cita_x', 'ALTER TABLE cita_x RENAME TO cita', async () => assert.ok((await todas()).length));
});

test('CA-05: solo con un técnico habilitado para la zona, el servicio y el horario', async () => {
    const tarde = { hora: '13:00', fecha: '2026-12-09' }; // a la 1 trabajan Laura (2) y Andrés (3)
    await m.pool.query("CREATE TABLE copia_z AS SELECT * FROM tecnico_zona; CREATE TABLE copia_s AS SELECT * FROM tecnico_servicio; CREATE TABLE copia_h AS SELECT * FROM tecnico_horario");
    try {
        await m.pool.query("DELETE FROM tecnico_zona z USING cobertura c WHERE c.id = z.cobertura_id AND c.zona = 'Chapinero' AND z.tecnico_id = 3");
        assert.equal((await pedir(tarde)).tipo, 'opciones');
        await m.pool.query("DELETE FROM tecnico_servicio WHERE servicio_codigo = 'cucarachas' AND tecnico_id = 2");
        assert.equal((await pedir(tarde)).tipo, 'sin_cupos');
        assert.equal((await c.consultarDisponibilidad('roedores', 'Chapinero', tarde)).tipo, 'opciones');
        assert.equal((await c.consultarDisponibilidad('cucarachas', 'Suba', tarde)).tipo, 'opciones');
        assert.deepEqual((await c.tecnicosHabilitados('cucarachas', 'Chapinero', '2026-12-09 09:00')), [{ id: 1, nombre: 'Ing. Carlos Mendoza', libre: true }]);
        await m.pool.query('UPDATE tecnico_horario SET hora_fin = \'11:30\' WHERE tecnico_id = 1');
        assert.equal((await pedir({ hora: '11:00', fecha: '2026-12-09' })).tipo, 'sin_cupos'); // no alcanza la hora completa
    } finally {
        await m.pool.query('TRUNCATE tecnico_zona, tecnico_servicio, tecnico_horario; INSERT INTO tecnico_zona SELECT * FROM copia_z; INSERT INTO tecnico_servicio SELECT * FROM copia_s; INSERT INTO tecnico_horario SELECT * FROM copia_h; DROP TABLE copia_z, copia_s, copia_h');
    }
});

test('CA-06: hasta cinco opciones, en orden, con el formato pedido, y se puede paginar', async () => {
    m.reloj.ahora = '2026-11-30 08:00';
    const uno = await pedir();
    assert.deepEqual(textos(uno), ['Martes 1 de diciembre, 8:00 a. m.', 'Martes 1 de diciembre, 9:00 a. m.', 'Martes 1 de diciembre, 10:00 a. m.', 'Martes 1 de diciembre, 11:00 a. m.', 'Martes 1 de diciembre, 12:00 m.']);
    assert.equal(uno.hayMas, true);
    const dos = await pedir({}, { offset: 5 });
    assert.equal(textos(dos)[0], 'Martes 1 de diciembre, 1:00 p. m.');
    const viernes = await pedir({ fecha: '2026-12-04', jornada: 'tarde' }, { offset: 5 });
    assert.deepEqual([textos(viernes), viernes.hayMas], [['Viernes 4 de diciembre, 5:00 p. m.'], false]);
    const h = horas(await todas());
    assert.deepEqual(h, [...h].sort());
});

test('CA-07: filtra por día, jornada, hora y semana', async () => {
    const solo = async (p, prueba) => { const r = await todas(p); assert.ok(r.length, JSON.stringify(p)); for (const f of r) assert.ok(prueba(f), `${JSON.stringify(p)} ${f.fechaHora}`); };
    await solo({ jornada: 'manana' }, (f) => f.minutos >= 480 && f.minutos < 720);
    await solo({ jornada: 'tarde' }, (f) => f.minutos >= 720 && f.minutos < 1080);
    await solo({ hora: '15:00' }, (f) => f.minutos === 900);
    await solo({ fecha: '2026-12-11' }, (f) => f.dia === '2026-12-11');
    await solo({ diaSemana: 5 }, (f) => ['2026-12-04', '2026-12-11'].includes(f.dia));
    await solo({ semana: 1 }, (f) => f.dia >= '2026-12-07' && f.dia <= '2026-12-13');
    await solo({ semana: 0 }, (f) => f.dia <= '2026-12-06');
    await solo({ desde: '2026-12-14' }, (f) => f.dia >= '2026-12-14');
    await solo({ horaDesde: '14:00', horaHasta: '16:00' }, (f) => [840, 900].includes(f.minutos));
});

test('CA-08: fecha no válida: motivo y alternativas más próximas', async () => {
    const caso = async (p, motivo, primera) => {
        const r = await pedir(p);
        assert.deepEqual([r.tipo, r.motivo], ['fecha_invalida', motivo], JSON.stringify(p));
        assert.ok(r.opciones.length >= 1 && r.opciones.length <= 5);
        assert.equal(r.opciones[0].fechaHora, primera, JSON.stringify(p));
    };
    await caso({ fecha: '2026-12-01' }, 'pasada', '2026-12-03 10:00');
    await caso({ fechaInexistente: '31 de noviembre' }, 'inexistente', '2026-12-03 10:00');
    await caso({ fecha: '2026-12-02' }, 'mismo_dia', '2026-12-03 10:00');
    await caso({ fecha: '2026-12-06' }, 'domingo', '2026-12-07 08:00');
    await caso({ fecha: '2026-12-08', jornada: 'tarde' }, 'festivo', '2026-12-09 12:00');
    await caso({ fecha: '2026-12-18' }, 'fuera_de_ventana', '2026-12-17 13:00');
    await caso({ fecha: '2026-12-03', hora: '09:00' }, 'anticipacion', '2026-12-04 09:00');
    assert.equal((await pedir({ fecha: '2026-12-08' })).festivo, 'Inmaculada Concepción');
    assert.equal((await pedir({ fecha: '2026-12-03', hora: '10:00' })).tipo, 'opciones'); // justo 24 horas
});

test('CA-03 y CA-04: sin cobertura o sin visita no se calculan horarios', async () => {
    for (const zona of ['Medellín', 'Usme', 'Narnia', 'Bogotá']) assert.deepEqual(await c.solicitarDisponibilidad('cucarachas', zona), { tipo: 'sin_cobertura' });
    assert.deepEqual(await c.solicitarDisponibilidad('curso', 'Suba'), { tipo: 'sin_visita' });
    assert.deepEqual(await c.verificarFranja('curso', 'Suba', '2026-12-09', '09:00'), { libre: false, motivo: 'sin_visita' });
    assert.deepEqual(await c.verificarFranja('cucarachas', 'Usme', '2026-12-09', '09:00'), { libre: false, motivo: 'sin_cobertura' });
    assert.equal((await c.solicitarDisponibilidad('Fumigación de Cucarachas', 'vivo en USAQUEN')).tipo, 'opciones'); // sin tildes ni mayúsculas
});

test('CA-10: sin cupos en el periodo', async () => {
    for (const t of ['Ing. Carlos Mendoza', 'Téc. Laura Rodríguez', 'Téc. Andrés Silva']) await visita(t, 'viernes 11 de diciembre');
    assert.deepEqual(await pedir({ fecha: '2026-12-11' }), { tipo: 'sin_cupos', opciones: [], hayMas: false, total: 0 });
});

test('CA-11: la respuesta nunca trae técnico ni precio', async () => {
    const texto = JSON.stringify([await pedir(), await pedir({ fecha: '2026-12-06' }), await todas()]);
    assert.doesNotMatch(texto, /Carlos|Laura|Andr|tecnico|precio|\$/i);
});

test('CA-13: si una consulta falla, hay error y ningún horario', async () => {
    const falla = { codigo: 'AGENDA_NO_DISPONIBLE' };
    for (const tabla of ['tecnico_horario', 'festivo', 'cobertura', 'catalogo_servicio']) {
        await conCambio(`ALTER TABLE ${tabla} RENAME TO roto`, `ALTER TABLE roto RENAME TO ${tabla}`, () => assert.rejects(pedir(), falla, tabla));
    }
    // La tabla de visitas existe, pero no se deja leer: no se puede decir que algo está libre.
    const original = m.ocupacionDAO.visitas;
    m.ocupacionDAO.visitas = async () => { throw new Error('se cayó la conexión'); };
    try { await assert.rejects(pedir(), falla); } finally { m.ocupacionDAO.visitas = original; }
    assert.equal((await pedir()).tipo, 'opciones');
});

test('CA-16: funciona a medianoche y en domingo', async () => {
    m.reloj.ahora = '2026-12-06 00:00';
    assert.equal(horas(await pedir())[0], '2026-12-07 08:00');
    m.reloj.ahora = '2026-12-05 23:59';
    assert.equal(horas(await pedir())[0], '2026-12-07 08:00');
    m.reloj.ahora = '2026-12-31 23:30';
    assert.equal(horas(await pedir())[0], '2027-01-02 08:00'); // el 1 de enero es festivo
});
