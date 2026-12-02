const { BaseDAO } = require('./BaseDAO');

// PROVISIONAL. TODO Sprint 4: reemplazar por HU 0401.
class AgendaDAO extends BaseDAO {
    tecnicos(cx) {
        return this.varios('SELECT id, nombre, especialidad, zona_asignada, disponibilidad FROM tecnicos ORDER BY id', [], cx);
    }

    // Visitas vigentes del flujo actual: el técnico y la fecha son texto libre.
    visitasVigentes(cx) {
        return this.varios(
            `SELECT id, tecnico_asignado, fecha_hora_programada, fecha_registro FROM visitas_tecnicas
             WHERE COALESCE(estado, '') NOT ILIKE 'cancelad%' AND COALESCE(estado, '') NOT ILIKE 'finalizad%'`, [], cx);
    }

    // Horas ya ocupadas con fecha exacta: revisiones y visitas que agendó el asesor.
    ocupacionExacta(cx) {
        return this.varios(
            `SELECT tecnico_id, fecha_hora FROM revision_servicio WHERE estado = 'Programada'
             UNION ALL
             SELECT tecnico_id, fecha_visita FROM servicio
             WHERE estado IN ('Agendada', 'En proceso') AND tecnico_id IS NOT NULL AND fecha_visita IS NOT NULL`, [], cx);
    }

    ultimaVisitaDe(telefono, cx) {
        return this.uno('SELECT * FROM visitas_tecnicas WHERE telefono_cliente = $1 ORDER BY id DESC LIMIT 1', [telefono], cx);
    }
}

module.exports = AgendaDAO;
