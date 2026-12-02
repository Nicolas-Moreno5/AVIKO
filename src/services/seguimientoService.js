const { enTransaccion } = require('../dao/BaseDAO');
const { ErrorNegocio } = require('./errores');
const { normalizar } = require('./textos');
const { fechaParaCliente } = require('./fechas');

const PREVIAS = 'instrucciones_previas';
const POSTERIORES = 'recomendaciones_posteriores';
const ESTADO_QUE_PIDE = { [PREVIAS]: 'Agendada', [POSTERIORES]: 'Finalizada' }; // RN-55 y RN-59
const COLUMNA = { [PREVIAS]: 'protocolo_previo', [POSTERIORES]: 'protocolo_posterior' };
const INDICACION = { [PREVIAS]: 'previa', [POSTERIORES]: 'posterior' };

// Parte el protocolo en pasos sin cambiar sus palabras (RN-51). Solo corta en un punto,
// o en una coma cuando lo que sigue empieza con una acción ("..., despejar gabinetes").
function enPasos(texto) {
    const empiezaConAccion = (parte) => /^(no )?[a-z]+(ar|er|ir)(se|los|las|lo|la)?\b/.test(normalizar(parte));
    const pasos = [];
    for (const oracion of texto.split(/\.\s+|\.$/).map((x) => x.trim()).filter(Boolean)) {
        const partes = oracion.split(/,\s+/);
        let actual = partes[0];
        for (const parte of partes.slice(1)) {
            if (empiezaConAccion(parte)) {
                pasos.push(actual);
                actual = parte;
            } else actual += `, ${parte}`;
        }
        pasos.push(actual);
    }
    return pasos.map((p) => p[0].toUpperCase() + p.slice(1));
}

const numerada = (pasos) => pasos.map((p, i) => `${i + 1}. ${p}.`).join('\n');

const fechaVisita = (s) => (s.fecha_visita ? fechaParaCliente(s.fecha_visita) : s.fecha_visita_texto);

class SeguimientoService {
    constructor({ pool, servicioDAO, protocoloDAO, envioSeguimientoDAO, notificacionService }) {
        Object.assign(this, { pool, servicioDAO, protocoloDAO, envioSeguimientoDAO, notificacionService });
    }

    // Texto para el cliente: solo protocolo oficial o, si no hay, las indicaciones generales.
    async armarContenido(servicio, tipo, cx) {
        const protocolo = servicio.servicio_codigo ? await this.protocoloDAO.deServicio(servicio.servicio_codigo, cx) : null;
        const oficial = protocolo && protocolo[COLUMNA[tipo]]?.trim();
        const base = oficial || await this.protocoloDAO.indicacionGeneral(INDICACION[tipo], cx);
        if (!base) throw new ErrorNegocio('SIN_INDICACIONES', 'No hay indicaciones registradas.');
        const encabezado = tipo === PREVIAS
            ? `${servicio.ciclo_visita > 1 ? 'Tu visita cambió de fecha. Las instrucciones se mantienen.\n' : ''}Visita de ${servicio.servicio}: ${fechaVisita(servicio)}.\nAntes de la visita:`
            : `Tu servicio de ${servicio.servicio} finalizó. Recomendaciones:`;
        return { contenido: `${encabezado}\n${numerada(enPasos(base))}`, respaldo: !oficial };
    }

    // Envío automático, una sola vez por visita o servicio. `entregar(contenido)` manda el mensaje;
    // si devuelve false o falla, no queda registrado y se intentará en el próximo ingreso del cliente.
    async enviarAutomatico(servicioId, tipo, entregar) {
        const r = await enTransaccion(this.pool, async (cx) => {
            const s = await this.servicioDAO.bloquear(servicioId, cx);
            if (!s || s.estado !== ESTADO_QUE_PIDE[tipo]) return null;
            const { contenido, respaldo } = await this.armarContenido(s, tipo, cx);
            const envio = await this.envioSeguimientoDAO.registrar({
                servicioId, visitaId: s.visita_id, ciclo: tipo === PREVIAS ? s.ciclo_visita : 1, tipo, origen: 'automatico', respaldo, contenido,
            }, cx);
            if (!envio) return null;
            const notificaciones = respaldo ? await this._avisarProtocolo(s, tipo, cx) : [];
            if (await entregar(contenido) === false) throw new ErrorNegocio('NO_ENTREGADO', 'El cliente no está conectado.');
            return { envio, notificaciones };
        }).catch((error) => {
            if (error.codigo === 'NO_ENTREGADO') return null;
            throw error;
        });
        if (r) this.notificacionService.emitir(r.notificaciones);
        return r ? r.envio : null;
    }

    // El cliente pidió que se repitan. Solo las de sus propios servicios (RN-52).
    async reenviar(servicioId, clienteId, tipo) {
        const s = await this.servicioDAO.buscarPorId(servicioId);
        if (!s || s.cliente_id !== clienteId) throw new ErrorNegocio('NO_ENCONTRADO', 'No encontré ese servicio.');
        if (s.estado !== ESTADO_QUE_PIDE[tipo]) {
            throw new ErrorNegocio('AUN_NO', tipo === PREVIAS
                ? 'Las recibirás cuando tu visita esté confirmada. ¿Quieres consultar el estado de tu servicio?'
                : 'Las recibirás cuando tu servicio finalice.');
        }
        const { contenido, respaldo } = await this.armarContenido(s, tipo);
        const envio = await this.envioSeguimientoDAO.registrar({ servicioId, visitaId: s.visita_id, ciclo: s.ciclo_visita, tipo, origen: 'reenvio', respaldo, contenido });
        if (respaldo) this.notificacionService.emitir(await this._avisarProtocolo(s, tipo));
        return envio;
    }

    pendientes(clienteId) {
        return this.envioSeguimientoDAO.pendientes(clienteId);
    }

    _avisarProtocolo(s, tipo, cx) {
        const cual = tipo === PREVIAS ? 'previo' : 'posterior';
        return this.notificacionService.crear('protocolo_faltante', `${s.numero}:${cual}`,
            `Falta el protocolo ${cual} de "${s.servicio}". A ${s.numero} se le enviaron las indicaciones generales.`, cx);
    }
}

module.exports = { SeguimientoService, PREVIAS, POSTERIORES, enPasos, fechaVisita };
