const { BaseDAO } = require('./BaseDAO');

class CatalogoDAO extends BaseDAO {
    servicios(cx) {
        return this.varios('SELECT codigo, nombre, requiere_nivel, requiere_revision FROM catalogo_servicio ORDER BY orden', [], cx);
    }

    servicio(codigo, cx) {
        return this.uno('SELECT codigo, nombre, requiere_nivel, requiere_revision FROM catalogo_servicio WHERE codigo = $1', [codigo], cx);
    }

    // La tarifa del tipo de inmueble; si no hay, la que vale para todos.
    tarifa(servicioCodigo, tipoInmueble, cx) {
        return this.uno(
            `SELECT minimo, maximo, unidad, tipo_inmueble FROM tarifa
             WHERE servicio_codigo = $1 AND tipo_inmueble IN ($2, 'Todos')
             ORDER BY (tipo_inmueble = 'Todos') LIMIT 1`, [servicioCodigo, tipoInmueble], cx);
    }

    zonasCobertura(cx) {
        return this.varios('SELECT DISTINCT zona, tipo FROM cobertura ORDER BY zona', [], cx);
    }
}

module.exports = CatalogoDAO;
