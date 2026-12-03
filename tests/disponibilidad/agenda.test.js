const test = require('node:test');
const assert = require('node:assert/strict');
const { montar } = require('../sprint3-5/ayuda/baseDePrueba');
const { migrar } = require('../../scripts/migrate');
const { festivosDe, pascua } = require('../../scripts/festivos');
const { horarioDe } = require('../../scripts/sembrarAgenda');

let m;
test.before(async () => { m = await montar(); });
test.after(() => m.cerrar());
const filas = async (sql) => (await m.pool.query(sql)).rows;
const contar = async (tabla) => (await filas(`SELECT count(*)::int n FROM ${tabla}`))[0].n;

test('Festivos: se calculan con la ley Emiliani y la Semana Santa', () => {
    assert.deepEqual([pascua(2024), pascua(2025), pascua(2026), pascua(2027)], ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28']);
    // Comparados con el calendario oficial de 2025, ya conocido.
    assert.deepEqual(festivosDe(2025).map((f) => f.fecha), ['2025-01-01', '2025-01-06', '2025-03-24', '2025-04-17', '2025-04-18', '2025-05-01', '2025-06-02',
        '2025-06-23', '2025-06-30', '2025-07-20', '2025-08-07', '2025-08-18', '2025-10-13', '2025-11-03', '2025-11-17', '2025-12-08', '2025-12-25']);
    assert.ok(festivosDe(2026).some((f) => f.fecha === '2026-12-08' && f.nombre === 'Inmaculada Concepción'));
    assert.equal(festivosDe(2026).length, 18);
});

test('Agenda: cada técnico queda en todas las zonas y servicios con visita, con su horario', async () => {
    const [tecnicos, zonas] = [await contar('tecnicos'), await contar('cobertura')];
    assert.equal(await contar('tecnico_zona'), tecnicos * zonas);
    assert.equal(await contar('tecnico_servicio'), tecnicos * 5);
    assert.equal(await contar("tecnico_servicio WHERE servicio_codigo = 'curso'"), 0);
    assert.deepEqual(await filas('SELECT tecnico_id t, count(*)::int n, min(hora_inicio)::text a, max(hora_fin)::text b FROM tecnico_horario GROUP BY 1 ORDER BY 1'), [
        { t: 1, n: 6, a: '08:00:00', b: '12:00:00' }, { t: 2, n: 6, a: '13:00:00', b: '18:00:00' }, { t: 3, n: 6, a: '08:00:00', b: '18:00:00' }]);
    assert.deepEqual(horarioDe('según agenda'), { dias: [1, 2, 3, 4, 5, 6], franjas: [[480, 1080]] });
});

test('Agenda: repetir la migración no duplica ni pisa los cambios hechos a mano', async () => {
    await m.pool.query("DELETE FROM festivo WHERE fecha = '2026-12-08'");
    await m.pool.query('DELETE FROM tecnico_zona WHERE tecnico_id = 1 AND cobertura_id > 3');
    const antes = [await contar('festivo'), await contar('tecnico_zona'), await contar('tecnico_horario')];
    const cx = await m.pool.connect();
    try { await migrar(cx); await migrar(cx); } finally { cx.release(); }
    assert.deepEqual([await contar('festivo'), await contar('tecnico_zona'), await contar('tecnico_horario')], antes);
});

test('Agenda: sin técnicos, crea tres de demostración bien marcados', async () => {
    await m.pool.query('DELETE FROM tecnicos');
    const cx = await m.pool.connect();
    try { await migrar(cx); } finally { cx.release(); }
    const t = await filas('SELECT nombre, especialidad FROM tecnicos ORDER BY id');
    assert.equal(t.length, 3);
    assert.ok(t.every((x) => /DEMO/.test(x.nombre) && /DEMOSTRACIÓN/.test(x.especialidad)));
    assert.equal(await contar('tecnico_horario'), 18);
});
