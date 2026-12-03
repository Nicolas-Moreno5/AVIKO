const { recortar } = require('../textos');

// Guarda cada consulta para poder revisarla después. Si falla, el cliente recibe su respuesta igual.
class ConsultaDisponibilidad {
    constructor({ consultaDisponibilidadDAO }) {
        this.dao = consultaDisponibilidadDAO;
    }

    async registrar(texto, intencion, preferencia, { clienteId, conversacionId, servicio, zona, resultado } = {}) {
        try {
            const corta = (v, n) => (v ? recortar(v, n) : null);
            return await this.dao.crear({
                clienteId, conversacionId, servicio, zona, resultado, intencion, texto: corta(texto, 500),
                preferencia: corta(typeof preferencia === 'object' && preferencia ? JSON.stringify(preferencia) : preferencia, 300),
            });
        } catch (error) {
            console.error('⚠️ No se pudo guardar la consulta de disponibilidad:', error.message);
            return null;
        }
    }
}

module.exports = { ConsultaDisponibilidad };
