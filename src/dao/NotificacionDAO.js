const { BaseDAO, AHORA } = require('./BaseDAO');

class NotificacionDAO extends BaseDAO {
    // Devuelve null si era un aviso de protocolo faltante que ya existía (ux_notificacion_protocolo).
    crear({ tipo, referencia, mensaje }, cx) {
        return this.uno(
            `INSERT INTO notificacion (tipo, referencia, mensaje) VALUES ($1, $2, $3)
             ON CONFLICT (referencia) WHERE tipo = 'protocolo_faltante' DO NOTHING RETURNING *`, [tipo, referencia, mensaje], cx);
    }

    pendientes(cx) {
        return this.varios('SELECT * FROM notificacion WHERE NOT leida ORDER BY fecha, id', [], cx);
    }

    marcarLeida(id, cx) {
        return this.uno(`UPDATE notificacion SET leida = true, fecha_leida = ${AHORA} WHERE id = $1 AND NOT leida RETURNING *`, [id], cx);
    }
}

module.exports = NotificacionDAO;
