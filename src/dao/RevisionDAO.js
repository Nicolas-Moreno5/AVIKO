const { BaseDAO } = require('./BaseDAO');

const SELECT = `
    SELECT r.*, t.nombre AS tecnico, c.nombre AS cliente, c.numero_contacto AS telefono, COALESCE(cs.nombre, s.tipo) AS servicio, sol.numero
    FROM revision_servicio r
    JOIN servicio s ON s.codigo = r.servicio_id
    JOIN clientes c ON c.codigo = r.cliente_id
    JOIN tecnicos t ON t.id = r.tecnico_id
    LEFT JOIN catalogo_servicio cs ON cs.codigo = s.servicio_codigo
    LEFT JOIN solicitud sol ON sol.id = s.solicitud_id`;

class RevisionDAO extends BaseDAO {
    crear({ servicioId, clienteId, tecnicoId, direccion, fechaHora }, cx) {
        return this.uno(
            'INSERT INTO revision_servicio (servicio_id, cliente_id, tecnico_id, direccion, fecha_hora) VALUES ($1, $2, $3, $4, $5::timestamp) RETURNING id',
            [servicioId, clienteId, tecnicoId, direccion, fechaHora], cx);
    }

    buscarPorId(id, cx) {
        return this.uno(`${SELECT} WHERE r.id = $1`, [id], cx);
    }

    activaDeServicio(servicioId, cx) {
        return this.uno(`${SELECT} WHERE r.servicio_id = $1 AND r.estado = 'Programada'`, [servicioId], cx);
    }

    listarPorCliente(clienteId, cx) {
        return this.varios(`${SELECT} WHERE r.cliente_id = $1 ORDER BY r.fecha_hora DESC`, [clienteId], cx);
    }

    listar(cx) {
        return this.varios(`${SELECT} ORDER BY r.fecha_hora DESC`, [], cx);
    }
}

module.exports = RevisionDAO;
