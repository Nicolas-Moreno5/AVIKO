const { BaseDAO } = require('./BaseDAO');

class EnvioSeguimientoDAO extends BaseDAO {
    // Devuelve null si ese envío automático ya existía (índice único ux_envio_automatico).
    registrar({ servicioId, visitaId, ciclo, tipo, origen, respaldo, contenido }, cx) {
        return this.uno(
            `INSERT INTO envio_seguimiento (servicio_id, visita_id, ciclo, tipo, origen, respaldo, contenido)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (servicio_id, tipo, ciclo) WHERE origen = 'automatico' DO NOTHING RETURNING *`,
            [servicioId, visitaId || null, ciclo, tipo, origen, respaldo, contenido], cx);
    }

    listar(servicioId, cx) {
        return this.varios('SELECT * FROM envio_seguimiento WHERE servicio_id = $1 ORDER BY id', [servicioId], cx);
    }

    // Servicios del cliente a los que les falta un envío automático.
    pendientes(clienteId, cx) {
        return this.varios(
            `SELECT s.codigo AS servicio_id, x.tipo
             FROM servicio s
             JOIN (VALUES ('Agendada', 'instrucciones_previas'), ('Finalizada', 'recomendaciones_posteriores')) AS x(estado, tipo) ON x.estado = s.estado
             WHERE s.cod_cli = $1 AND NOT EXISTS (
                SELECT 1 FROM envio_seguimiento e WHERE e.servicio_id = s.codigo AND e.tipo = x.tipo AND e.origen = 'automatico'
                  AND e.ciclo = CASE WHEN x.tipo = 'instrucciones_previas' THEN s.ciclo_visita ELSE 1 END)
             ORDER BY (x.tipo = 'recomendaciones_posteriores'), s.codigo`, [clienteId], cx);
    }
}

module.exports = EnvioSeguimientoDAO;
