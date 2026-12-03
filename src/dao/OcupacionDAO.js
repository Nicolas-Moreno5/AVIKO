const { BaseDAO } = require('./BaseDAO');

const VIGENTE = "COALESCE(estado, '') NOT ILIKE 'cancelad%'";
// Nombres con los que la HU 0402 podría llamar a la columna del técnico en `cita`.
const TECNICO_CITA = ['tecnico_id', 'id_tecnico', 'cod_tecnico', 'codigo_tecnico'];
const NOMBRE_CITA = ['tecnico_asignado', 'tecnico'];

// Qué horas ya están tomadas. Solo lectura: no cambia ninguna de estas tablas.
class OcupacionDAO extends BaseDAO {
    // Qué columnas existen hoy, para no pedir lo que aún no han creado otros compañeros.
    async columnas(tabla, cx) {
        return new Set((await this.varios(
            'SELECT column_name AS c FROM information_schema.columns WHERE table_schema = ANY(current_schemas(false)) AND table_name = $1', [tabla], cx)).map((f) => f.c));
    }

    async citas(cx) {
        const hay = await this.columnas('cita', cx);
        if (!hay.has('fecha') || !hay.has('hora')) return [];
        const id = TECNICO_CITA.find((c) => hay.has(c));
        const nombre = NOMBRE_CITA.find((c) => hay.has(c));
        return this.varios(
            `SELECT ${id ? `${id}::int` : 'NULL::int'} AS tecnico_id, ${nombre ? `${nombre}::text` : 'NULL::text'} AS tecnico,
                    to_char(fecha, 'YYYY-MM-DD') || ' ' || to_char(hora::time, 'HH24:MI') AS fecha_hora
             FROM cita WHERE fecha IS NOT NULL AND hora IS NOT NULL ${hay.has('estado') ? `AND ${VIGENTE}` : ''}`, [], cx);
    }

    async visitas(cx) {
        if (!(await this.columnas('visitas_tecnicas', cx)).has('fecha_hora_programada')) return [];
        return this.varios(
            `SELECT tecnico_asignado AS tecnico, fecha_hora_programada AS texto, fecha_registro FROM visitas_tecnicas
             WHERE ${VIGENTE} AND COALESCE(estado, '') NOT ILIKE 'finalizad%'`, [], cx);
    }

    async revisiones(cx) {
        if (!(await this.columnas('revision_servicio', cx)).has('fecha_hora')) return [];
        return this.varios(`SELECT tecnico_id, fecha_hora FROM revision_servicio WHERE ${VIGENTE} AND estado <> 'Realizada'`, [], cx);
    }

    // Visitas que el asesor agendó desde su panel.
    async servicios(cx) {
        const hay = await this.columnas('servicio', cx);
        if (!hay.has('tecnico_id') || !hay.has('fecha_visita')) return [];
        return this.varios(
            `SELECT tecnico_id, fecha_visita AS fecha_hora FROM servicio
             WHERE estado IN ('Agendada', 'En proceso') AND tecnico_id IS NOT NULL AND fecha_visita IS NOT NULL`, [], cx);
    }
}

module.exports = OcupacionDAO;
