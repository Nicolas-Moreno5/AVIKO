const { BaseDAO } = require('./BaseDAO');

class ProtocoloDAO extends BaseDAO {
    // El catálogo usa el mismo nombre que plagas_protocolos.servicio_asociado.
    deServicio(servicioCodigo, cx) {
        return this.uno(
            `SELECT p.protocolo_previo, p.protocolo_posterior FROM plagas_protocolos p
             JOIN catalogo_servicio c ON c.nombre = p.servicio_asociado
             WHERE c.codigo = $1 ORDER BY p.id LIMIT 1`, [servicioCodigo], cx);
    }

    async indicacionGeneral(tipo, cx) {
        const fila = await this.uno('SELECT texto FROM indicacion_general WHERE tipo = $1', [tipo], cx);
        return fila ? fila.texto : null;
    }
}

module.exports = ProtocoloDAO;
