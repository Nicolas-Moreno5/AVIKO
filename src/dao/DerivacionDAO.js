const { BaseDAO, AHORA } = require('./BaseDAO');

class DerivacionDAO extends BaseDAO {
    crear({ clienteId, conversacionId, motivo, resumen }, cx) {
        return this.uno(
            `INSERT INTO derivacion_asesor (cliente_id, conversacion_id, motivo, resumen, fecha) VALUES ($1, $2, $3, $4, ${AHORA}) RETURNING *`,
            [clienteId ?? null, conversacionId ?? null, motivo, resumen], cx);
    }
}

module.exports = DerivacionDAO;
