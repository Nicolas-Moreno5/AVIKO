const { BaseDAO } = require('./BaseDAO');

const SELECT = `
    SELECT t.id, t.nombre, h.dia_semana AS dia,
           (extract(hour FROM h.hora_inicio) * 60 + extract(minute FROM h.hora_inicio))::int AS desde,
           (extract(hour FROM h.hora_fin) * 60 + extract(minute FROM h.hora_fin))::int AS hasta
    FROM tecnicos t JOIN tecnico_horario h ON h.tecnico_id = t.id`;

// Agenda configurada: técnicos con su horario, zonas, servicios y festivos (HU 0401). Solo lectura.
class AgendaTecnicaDAO extends BaseDAO {
    // false si todavía no se ha corrido la migración 003.
    async existe(cx) {
        return Boolean((await this.uno("SELECT to_regclass('tecnico_horario') IS NOT NULL AND to_regclass('festivo') IS NOT NULL AS hay", [], cx))?.hay);
    }

    // Una fila por técnico y horario. `servicio` y `zona` son opcionales.
    horarios({ servicio = null, zona = null } = {}, cx) {
        return this.varios(
            `${SELECT}
             WHERE ($1::varchar IS NULL OR EXISTS (SELECT 1 FROM tecnico_servicio s WHERE s.tecnico_id = t.id AND s.servicio_codigo = $1))
               AND ($2::varchar IS NULL OR EXISTS (
                    SELECT 1 FROM tecnico_zona z JOIN cobertura c ON c.id = z.cobertura_id WHERE z.tecnico_id = t.id AND lower(c.zona) = lower($2)))
             ORDER BY t.id, h.dia_semana, h.hora_inicio`, [servicio, zona], cx);
    }

    festivos(desde, hasta, cx) {
        return this.varios('SELECT fecha::text AS fecha, nombre FROM festivo WHERE fecha BETWEEN $1 AND $2', [desde, hasta], cx);
    }
}

module.exports = AgendaTecnicaDAO;
