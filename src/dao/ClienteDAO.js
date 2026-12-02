const { BaseDAO } = require('./BaseDAO');

const SELECT = 'SELECT codigo AS id, nombre, numero_contacto AS telefono, ubicacion, direccion, tipo_inmueble, tipo_cliente FROM clientes';

class ClienteDAO extends BaseDAO {
    buscarPorTelefono(telefono, cx) {
        return this.uno(`${SELECT} WHERE numero_contacto = $1`, [telefono], cx);
    }

    buscarPorId(id, cx) {
        return this.uno(`${SELECT} WHERE codigo = $1`, [id], cx);
    }

    // Mismos valores por defecto que usa hoy el registro en app.js. Si el teléfono ya existe, no lo modifica.
    async crearSiNoExiste(nombre, telefono, cx) {
        await this.varios(
            `INSERT INTO clientes (nombre, numero_contacto, ubicacion, direccion, tipo_inmueble, tipo_cliente)
             VALUES ($1, $2, 'Pendiente', 'Pendiente', 'Pendiente', 'Nuevo Prospecto (Web)')
             ON CONFLICT (numero_contacto) DO NOTHING`, [nombre, telefono], cx);
        return this.buscarPorTelefono(telefono, cx);
    }

    // Guarda la autorización una sola vez por cliente.
    registrarAutorizacion({ clienteId, telefono, canal = 'web', finalidad }, cx) {
        return this.uno(
            `INSERT INTO autorizacion_datos (codigo_cliente, numero_contacto, estado, canal, finalidad, fecha_hora)
             SELECT $1::int, $2::varchar, 'Autorizado', $3::varchar, $4::text, (now() AT TIME ZONE 'America/Bogota')
             WHERE NOT EXISTS (SELECT 1 FROM autorizacion_datos WHERE codigo_cliente = $1 AND estado = 'Autorizado')
             RETURNING codigo_autorizacion AS id`, [clienteId, telefono, canal, finalidad], cx);
    }
}

module.exports = ClienteDAO;
