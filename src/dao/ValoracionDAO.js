const { BaseDAO, AHORA } = require('./BaseDAO');

class ValoracionDAO extends BaseDAO {
    deServicio(servicioId, cx) {
        return this.uno('SELECT * FROM valoracion_servicio WHERE servicio_id = $1', [servicioId], cx);
    }

    async crearPendiente(servicioId, clienteId, cx) {
        await this.varios('INSERT INTO valoracion_servicio (servicio_id, cliente_id) VALUES ($1, $2) ON CONFLICT (servicio_id) DO NOTHING', [servicioId, clienteId], cx);
        return this.deServicio(servicioId, cx);
    }

    // Devuelve null si ya estaba registrada (RN-63).
    registrar({ servicioId, clienteId, calificacion, comentario }, cx) {
        return this.uno(
            `INSERT INTO valoracion_servicio (servicio_id, cliente_id, calificacion, comentario, estado, fecha_registro)
             VALUES ($1, $2, $3, $4, 'Registrada', ${AHORA})
             ON CONFLICT (servicio_id) DO UPDATE SET calificacion = EXCLUDED.calificacion, comentario = EXCLUDED.comentario,
                estado = 'Registrada', fecha_registro = EXCLUDED.fecha_registro
             WHERE valoracion_servicio.estado = 'Pendiente' RETURNING *`,
            [servicioId, clienteId, calificacion, comentario], cx);
    }

    guardarContacto(servicioId, clienteId, acepta, cx) {
        return this.uno(
            `UPDATE valoracion_servicio SET contacto_solicitado = $3
             WHERE servicio_id = $1 AND cliente_id = $2 AND alerta AND contacto_solicitado IS NULL RETURNING *`, [servicioId, clienteId, acepta], cx);
    }

    // Toma el recordatorio pendiente y lo marca como enviado en un solo paso (RN-64: una única vez).
    reclamarRecordatorio(clienteId, cx) {
        return this.uno(
            `UPDATE valoracion_servicio SET recordatorio_enviado = true WHERE id = (
                SELECT v.id FROM valoracion_servicio v JOIN servicio s ON s.codigo = v.servicio_id
                WHERE v.cliente_id = $1 AND v.estado = 'Pendiente' AND NOT v.recordatorio_enviado AND s.estado = 'Finalizada'
                ORDER BY v.id LIMIT 1 FOR UPDATE OF v SKIP LOCKED) RETURNING *`, [clienteId], cx);
    }

    marcarGestionada(id, cx) {
        return this.uno('UPDATE valoracion_servicio SET gestionada = true WHERE id = $1 AND alerta RETURNING *', [id], cx);
    }

    listarRegistradas(cx) {
        return this.varios(
            `SELECT v.*, c.nombre AS cliente, c.numero_contacto AS telefono, COALESCE(cs.nombre, s.tipo) AS servicio, sol.numero
             FROM valoracion_servicio v
             JOIN servicio s ON s.codigo = v.servicio_id
             JOIN clientes c ON c.codigo = v.cliente_id
             LEFT JOIN catalogo_servicio cs ON cs.codigo = s.servicio_codigo
             LEFT JOIN solicitud sol ON sol.id = s.solicitud_id
             WHERE v.estado = 'Registrada' ORDER BY v.fecha_registro DESC, v.id DESC`, [], cx);
    }
}

module.exports = ValoracionDAO;
