const { BaseDAO, AHORA } = require('./BaseDAO');

class ConsultaDisponibilidadDAO extends BaseDAO {
    crear({ clienteId, conversacionId, texto, intencion, servicio, zona, preferencia, resultado }, cx) {
        return this.uno(
            `INSERT INTO consulta_disponibilidad (cliente_id, conversacion_id, texto, intencion, servicio_codigo, zona, preferencia, resultado, fecha)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${AHORA}) RETURNING id`,
            [clienteId ?? null, conversacionId ?? null, texto ?? null, intencion, servicio ?? null, zona ?? null, preferencia ?? null, resultado], cx);
    }
}

module.exports = ConsultaDisponibilidadDAO;
