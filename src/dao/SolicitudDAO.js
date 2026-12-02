const { BaseDAO, AHORA } = require('./BaseDAO');

const SELECT = `
    SELECT s.*, cs.nombre AS servicio, cs.requiere_nivel, c.nombre AS cliente
    FROM solicitud s
    JOIN clientes c ON c.codigo = s.cliente_id
    LEFT JOIN catalogo_servicio cs ON cs.codigo = s.servicio_codigo`;

const COLUMNAS = ['paso', 'datos', 'ubicacion', 'direccion', 'tipo_inmueble', 'plaga', 'descripcion_plaga', 'servicio_codigo', 'nivel',
    'area', 'requerimiento_sanitario', 'prioridad', 'franja_preferida', 'decision', 'motivo_decision', 'motivo_cancelacion',
    'retomo_ofrecido', 'retomo_descartado', 'estado', 'estado_previo'];

const EN_CURSO = ['Iniciada', 'En recopilación', 'Clasificada', 'Cotizada', 'Requiere evaluación'];

class SolicitudDAO extends BaseDAO {
    crear({ clienteId, telefono, canal }, cx) {
        return this.uno('INSERT INTO solicitud (cliente_id, telefono, canal) VALUES ($1, $2, $3) RETURNING id', [clienteId, telefono, canal], cx);
    }

    buscarPorId(id, cx) {
        return this.uno(`${SELECT} WHERE s.id = $1`, [id], cx);
    }

    bloquear(id, cx) {
        return this.uno(`${SELECT} WHERE s.id = $1 FOR UPDATE OF s`, [id], cx);
    }

    enCurso(clienteId, cx) {
        return this.uno(`${SELECT} WHERE s.cliente_id = $1 AND s.estado = ANY($2)`, [clienteId, EN_CURSO], cx);
    }

    abandonadaRetomable(clienteId, cx) {
        return this.uno(`${SELECT} WHERE s.cliente_id = $1 AND s.estado = 'Abandonada' AND NOT s.retomo_descartado
            ORDER BY s.updated_at DESC, s.id DESC LIMIT 1`, [clienteId], cx);
    }

    // Marca la oferta de retomar y dice si le tocaba a esta llamada (evita ofrecerla dos veces).
    async reclamarOfertaRetomo(id, cx) {
        return Boolean(await this.uno(
            `UPDATE solicitud SET retomo_ofrecido = true WHERE id = $1 AND estado = 'Abandonada' AND NOT retomo_ofrecido RETURNING id`, [id], cx));
    }

    listarPorCliente(clienteId, cx) {
        return this.varios(`${SELECT} WHERE s.cliente_id = $1 ORDER BY s.id DESC`, [clienteId], cx);
    }

    listarProcesadas(cx) {
        return this.varios(`${SELECT} WHERE s.estado = 'Procesada' ORDER BY s.updated_at DESC, s.id DESC`, [], cx);
    }

    actualizar(id, campos, cx) {
        return this.actualizarColumnas('solicitud', 'id', id, campos, COLUMNAS, cx);
    }

    agregarHistorial(id, anterior, nuevo, actor, cx) {
        return this.varios(
            `INSERT INTO historial_estado_solicitud (solicitud_id, estado_anterior, estado_nuevo, actor, fecha) VALUES ($1, $2, $3, $4, ${AHORA})`,
            [id, anterior, nuevo, actor], cx);
    }

    historial(id, cx) {
        return this.varios('SELECT estado_anterior, estado_nuevo, actor, fecha FROM historial_estado_solicitud WHERE solicitud_id = $1 ORDER BY id', [id], cx);
    }
}

module.exports = SolicitudDAO;
