// Llena la agenda la primera vez (HU 0401). Se puede repetir: no pisa lo que se haya cambiado a mano.
// SUPUESTO por validar con la empresa: cada técnico atiende todas las zonas y todos los servicios con visita.
const { HORA_INICIO, HORA_FIN, DIAS_LABORALES, SIN_VISITA } = require('../src/config/agenda');
const { leerDisponibilidad } = require('../src/services/disponibilidadService');
const { festivosDe } = require('./festivos');

const ANIOS = [2026, 2027];
const DEMO = ['Técnico DEMO 1', 'Técnico DEMO 2', 'Técnico DEMO 3'];
const hora = (minutos) => `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;

// El horario sale del texto del técnico. Si no se entiende, se usa lunes a sábado de 8 a 18.
function horarioDe(texto) {
    const { dias, franjas } = leerDisponibilidad(texto);
    if (!dias.size || !franjas.length) return { dias: DIAS_LABORALES, franjas: [[HORA_INICIO, HORA_FIN]] };
    return { dias: [...dias], franjas };
}

async function sembrarFestivos(cx) {
    for (const anio of ANIOS) {
        // Si el año ya tiene festivos, no se toca: alguien pudo editarlos.
        const { rowCount } = await cx.query('SELECT 1 FROM festivo WHERE fecha BETWEEN $1 AND $2 LIMIT 1', [`${anio}-01-01`, `${anio}-12-31`]);
        if (rowCount) continue;
        for (const f of festivosDe(anio)) await cx.query('INSERT INTO festivo (fecha, nombre) VALUES ($1, $2) ON CONFLICT DO NOTHING', [f.fecha, f.nombre]);
    }
}

async function sembrarTecnicos(cx) {
    const { rowCount } = await cx.query('SELECT 1 FROM tecnicos LIMIT 1');
    if (!rowCount) {
        for (const nombre of DEMO) {
            await cx.query('INSERT INTO tecnicos (nombre, especialidad, zona_asignada, disponibilidad) VALUES ($1, $2, $2, $3)',
                [nombre, 'DEMOSTRACIÓN: reemplazar por datos reales', 'Lunes a Sábado: 8:00 a.m. - 6:00 p.m.']);
        }
    }
    // Solo los técnicos que todavía no tienen nada en la agenda.
    const nuevos = (await cx.query(
        `SELECT id, disponibilidad FROM tecnicos t
         WHERE NOT EXISTS (SELECT 1 FROM tecnico_zona z WHERE z.tecnico_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM tecnico_servicio s WHERE s.tecnico_id = t.id)
           AND NOT EXISTS (SELECT 1 FROM tecnico_horario h WHERE h.tecnico_id = t.id) ORDER BY id`)).rows;
    for (const t of nuevos) {
        await cx.query('INSERT INTO tecnico_zona (tecnico_id, cobertura_id) SELECT $1, id FROM cobertura ON CONFLICT DO NOTHING', [t.id]);
        await cx.query('INSERT INTO tecnico_servicio (tecnico_id, servicio_codigo) SELECT $1, codigo FROM catalogo_servicio WHERE codigo <> ALL($2) ON CONFLICT DO NOTHING', [t.id, SIN_VISITA]);
        const { dias, franjas } = horarioDe(t.disponibilidad);
        for (const dia of dias) {
            for (const [desde, hasta] of franjas) {
                await cx.query('INSERT INTO tecnico_horario (tecnico_id, dia_semana, hora_inicio, hora_fin) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [t.id, dia, hora(desde), hora(hasta)]);
            }
        }
    }
}

async function sembrarAgenda(cx) {
    await cx.query('BEGIN');
    try {
        await sembrarFestivos(cx);
        await sembrarTecnicos(cx);
        await cx.query('COMMIT');
    } catch (error) {
        await cx.query('ROLLBACK');
        throw error;
    }
}

module.exports = { sembrarAgenda, horarioDe };
