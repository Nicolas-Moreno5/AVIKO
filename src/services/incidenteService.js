const { enTransaccion } = require('../dao/BaseDAO');
const { ErrorNegocio } = require('./errores');
const { normalizar, recortar } = require('./textos');

// RN-60: solo orienta. No diagnostica ni recomienda medicamentos.
const ORIENTACION = 'Lamento lo que pasa. Busca atención médica de inmediato (línea 123 si es urgente) y habla con un asesor. '
    + 'Ya le avisé al asesor. Yo no puedo dar diagnósticos ni recomendar medicamentos.';

// Respaldo por si la IA falla o no lo detecta.
const SENALES = [
    /\bmare(o|os|ad[oa]s?)\b/, /\bvomit/, /\birrita(cion|d[oa]s?)\b/, /\b(intoxi[cq]|envenen)/, /\balergi/, /\bnausea/, /\bdolor de (cabeza|estomago|garganta)\b/,
    /\b(picazon|rasquina|sarpullido|salpullido|ronchas? en la piel)\b/, /\bdesmay/, /\bconvulsion/, /\bahog(o|ando|ad[oa])\b/,
    /\b(dificultad para|no pued[eo]|le cuesta|me cuesta) respirar\b/, /\b(ardor|me arden?|le arden?) (en |de )?(los |la |las )?(ojos|piel|garganta)\b/,
    /\b(perr|gat|mascota)\w*\b.{0,40}\b(enferm|muri|muert|vomit|debil|no come)/,
];

const pareceIncidente = (texto) => SENALES.some((p) => p.test(normalizar(texto)));

class IncidenteService {
    constructor({ pool, incidenteDAO, servicioDAO, clienteDAO, notificacionService }) {
        Object.assign(this, { pool, incidenteDAO, servicioDAO, clienteDAO, notificacionService });
    }

    async registrar({ clienteId, servicioId = null, descripcion }) {
        const r = await enTransaccion(this.pool, async (cx) => {
            const cliente = await this.clienteDAO.buscarPorId(clienteId, cx);
            if (!cliente) throw new ErrorNegocio('NO_IDENTIFICADO', 'Necesito tu nombre y tu teléfono para avisarle al asesor.');
            const servicio = servicioId ? await this.servicioDAO.buscarPorId(servicioId, cx) : null;
            if (servicioId && servicio?.cliente_id !== clienteId) throw new ErrorNegocio('NO_ENCONTRADO', 'No encontré ese servicio.');
            const incidente = await this.incidenteDAO.crear({ clienteId, servicioId, descripcion: recortar(descripcion, 2000) }, cx);
            const notificaciones = await this.notificacionService.crear('incidente', servicio ? servicio.numero : `INC-${incidente.id}`,
                `Incidente de ${cliente.nombre} (${cliente.telefono}): ${incidente.descripcion}`, cx);
            return { incidente, notificaciones };
        });
        this.notificacionService.emitir(r.notificaciones);
        return r.incidente;
    }

    async atender(id, actor) {
        const incidente = await this.incidenteDAO.atender(id, actor);
        if (!incidente) throw new ErrorNegocio('NO_ENCONTRADO', 'Ese incidente no existe o ya fue atendido.');
        return incidente;
    }

    listar() {
        return this.incidenteDAO.listar();
    }
}

module.exports = { IncidenteService, pareceIncidente, ORIENTACION };
