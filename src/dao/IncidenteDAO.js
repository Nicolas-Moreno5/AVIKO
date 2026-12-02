const { BaseDAO, AHORA } = require('./BaseDAO');

class IncidenteDAO extends BaseDAO {
    crear({ clienteId, servicioId, descripcion }, cx) {
        return this.uno('INSERT INTO incidente (cliente_id, servicio_id, descripcion) VALUES ($1, $2, $3) RETURNING *', [clienteId, servicioId || null, descripcion], cx);
    }

    atender(id, actor, cx) {
        return this.uno(
            `UPDATE incidente SET estado = 'Atendido', fecha_atencion = ${AHORA}, atendido_por = $2 WHERE id = $1 AND estado = 'Registrado' RETURNING *`, [id, actor], cx);
    }

    listar(cx) {
        return this.varios(
            `SELECT i.*, c.nombre AS cliente, c.numero_contacto AS telefono FROM incidente i JOIN clientes c ON c.codigo = i.cliente_id
             ORDER BY (i.estado = 'Atendido'), i.id DESC`, [], cx);
    }
}

module.exports = IncidenteDAO;
