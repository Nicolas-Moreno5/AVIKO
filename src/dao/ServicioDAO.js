const { BaseDAO, AHORA } = require('./BaseDAO');

// requiere_revision: manda lo que decidió el asesor; si no decidió, lo que dice el catálogo (RN-66).
const SELECT = `
    SELECT s.codigo AS id, s.cod_cli AS cliente_id, s.fecha, s.tipo, s.estado, s.solicitud_id, s.visita_id, s.servicio_codigo, s.plaga,
           s.direccion, s.tecnico_id, s.fecha_visita, s.fecha_visita_texto, s.ciclo_visita, s.updated_at,
           COALESCE(s.requiere_revision, cs.requiere_revision, false) AS requiere_revision,
           COALESCE(sol.numero, 'SRV-' || lpad(s.codigo::text, greatest(6, length(s.codigo::text)), '0')) AS numero,
           COALESCE(cs.nombre, s.tipo) AS servicio, c.nombre AS cliente, c.numero_contacto AS telefono,
           c.direccion AS direccion_cliente, t.nombre AS tecnico, v.estado AS visita_estado, sol.estado AS solicitud_estado
    FROM servicio s
    JOIN clientes c ON c.codigo = s.cod_cli
    LEFT JOIN solicitud sol ON sol.id = s.solicitud_id
    LEFT JOIN catalogo_servicio cs ON cs.codigo = s.servicio_codigo
    LEFT JOIN tecnicos t ON t.id = s.tecnico_id
    LEFT JOIN visitas_tecnicas v ON v.id = s.visita_id`;

const COLUMNAS = ['estado', 'visita_id', 'direccion', 'tecnico_id', 'fecha_visita', 'fecha_visita_texto', 'ciclo_visita', 'requiere_revision'];

class ServicioDAO extends BaseDAO {
    crear(d, cx) {
        return this.uno(
            `INSERT INTO servicio (cod_cli, fecha, tipo, estado, solicitud_id, servicio_codigo, plaga, direccion, updated_at)
             VALUES ($1, ${AHORA}, left($2, 80), 'Registrada', $3, $4, $5, $6, ${AHORA}) RETURNING codigo AS id`,
            [d.clienteId, d.tipo, d.solicitudId, d.servicioCodigo, d.plaga, d.direccion], cx);
    }

    buscarPorId(id, cx) {
        return this.uno(`${SELECT} WHERE s.codigo = $1`, [id], cx);
    }

    bloquear(id, cx) {
        return this.uno(`${SELECT} WHERE s.codigo = $1 FOR UPDATE OF s`, [id], cx);
    }

    deSolicitud(solicitudId, cx) {
        return this.uno(`${SELECT} WHERE s.solicitud_id = $1`, [solicitudId], cx);
    }

    listarPorCliente(clienteId, cx) {
        return this.varios(`${SELECT} WHERE s.cod_cli = $1 ORDER BY s.codigo DESC`, [clienteId], cx);
    }

    listar(cx) {
        return this.varios(`${SELECT} ORDER BY s.codigo DESC`, [], cx);
    }

    actualizar(id, campos, cx) {
        return this.actualizarColumnas('servicio', 'codigo', id, campos, COLUMNAS, cx);
    }

    agregarHistorial(id, anterior, nuevo, actor, nota, cx) {
        return this.varios(
            `INSERT INTO historial_estado_servicio (servicio_id, estado_anterior, estado_nuevo, actor, nota, fecha) VALUES ($1, $2, $3, $4, $5, ${AHORA})`,
            [id, anterior, nuevo, actor, nota || null], cx);
    }

    historial(id, cx) {
        return this.varios('SELECT estado_anterior, estado_nuevo, actor, nota, fecha FROM historial_estado_servicio WHERE servicio_id = $1 ORDER BY id', [id], cx);
    }
}

module.exports = ServicioDAO;
