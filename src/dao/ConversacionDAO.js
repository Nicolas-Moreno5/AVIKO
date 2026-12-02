const { BaseDAO } = require('./BaseDAO');

class ConversacionDAO extends BaseDAO {
    abrir({ clienteId, telefono, canal = 'web' }, cx) {
        return this.uno('INSERT INTO conversacion (cliente_id, telefono, canal) VALUES ($1, $2, $3) RETURNING *', [clienteId || null, telefono || null, canal], cx);
    }

    identificar(id, clienteId, telefono, cx) {
        return this.varios('UPDATE conversacion SET cliente_id = $2, telefono = $3 WHERE id = $1', [id, clienteId, telefono], cx);
    }

    agregarMensaje({ conversacionId, solicitudId, rol, contenido }, cx) {
        return this.uno('INSERT INTO mensaje (conversacion_id, solicitud_id, rol, contenido) VALUES ($1, $2, $3, $4) RETURNING id',
            [conversacionId, solicitudId || null, rol, contenido], cx);
    }

    // Une a la solicitud lo que ya se había hablado en esta conversación (contexto para el asesor, RN-18).
    vincularSolicitud(conversacionId, solicitudId, cx) {
        return this.varios('UPDATE mensaje SET solicitud_id = $2 WHERE conversacion_id = $1 AND solicitud_id IS NULL', [conversacionId, solicitudId], cx);
    }

    historialDeSolicitud(solicitudId, cx) {
        return this.varios('SELECT rol, contenido, fecha FROM mensaje WHERE solicitud_id = $1 ORDER BY id', [solicitudId], cx);
    }
}

module.exports = ConversacionDAO;
