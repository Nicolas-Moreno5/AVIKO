const { BaseDAO, AHORA } = require('./BaseDAO');

class CotizacionDAO extends BaseDAO {
    crear(d, cx) {
        return this.uno(
            `INSERT INTO cotizacion (cod_cli, fecha, tipo_plaga, estado, solicitud_id, servicio_codigo, decision, valor_minimo, valor_maximo, unidad, alcance, motivo)
             VALUES ($1, ${AHORA}, left($2, 50), 'Emitida', $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
            [d.clienteId, d.plaga, d.solicitudId, d.servicioCodigo, d.decision, d.minimo, d.maximo, d.unidad, d.alcance, d.motivo], cx);
    }

    deSolicitud(solicitudId, cx) {
        return this.uno('SELECT * FROM cotizacion WHERE solicitud_id = $1 ORDER BY codigo DESC LIMIT 1', [solicitudId], cx);
    }

    cerrar(solicitudId, estado, cx) {
        return this.varios(`UPDATE cotizacion SET estado = $2 WHERE solicitud_id = $1 AND estado = 'Emitida'`, [solicitudId, estado], cx);
    }
}

module.exports = CotizacionDAO;
