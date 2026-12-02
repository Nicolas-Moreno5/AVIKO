const { enTransaccion } = require('../dao/BaseDAO');
const { ErrorNegocio } = require('./errores');
const { normalizar } = require('./textos');
const { ahoraBogota, conHora, esFechaHora, leerFechaLibre } = require('./fechas');

// RN-57. Para ajustar el flujo del servicio, se cambia solo esta tabla.
const TRANSICIONES = {
    'Registrada': ['Pendiente de programación', 'Cancelada'],
    'Pendiente de programación': ['Agendada', 'Cancelada'],
    'Agendada': ['En proceso', 'Cancelada'],
    'En proceso': ['Finalizada', 'Cancelada'],
    'Finalizada': [],
    'Cancelada': [],
};

const validarActor = (actor) => {
    if (!actor || /^cliente\b/i.test(actor)) throw new ErrorNegocio('ACTOR_INVALIDO', 'Solo el asesor o el sistema pueden cambiar el estado.');
};

// HU 0502 CA-8: registros incompletos o que se contradicen. No se adivina.
function esInconsistente(s) {
    if (!TRANSICIONES[s.estado]) return true;
    if (['Agendada', 'En proceso'].includes(s.estado) && !((s.fecha_visita || s.fecha_visita_texto) && s.direccion)) return true;
    if (s.estado === 'Agendada' && /^(cancelad|finalizad)/i.test(s.visita_estado || '')) return true;
    return Boolean(s.solicitud_estado && s.solicitud_estado !== 'Procesada');
}

class ServicioService {
    constructor({ pool, servicioDAO, solicitudDAO }) {
        Object.assign(this, { pool, servicioDAO, solicitudDAO });
    }

    obtener(id) {
        return this.servicioDAO.buscarPorId(id);
    }

    listar() {
        return this.servicioDAO.listar();
    }

    transicionesValidas(estado) {
        return TRANSICIONES[estado] || [];
    }

    // `visita` (solo para "Agendada"): { fechaHora | fechaTexto, direccion, tecnicoId, visitaId }
    async cambiarEstado(id, nuevo, { actor, nota, visita } = {}) {
        validarActor(actor);
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            return this._pasar(s, nuevo, { actor, nota, visita }, cx);
        });
    }

    // Nueva fecha para una visita ya agendada: abre un ciclo nuevo y así se reenvían las instrucciones (HU 0501 CA-6).
    async reprogramar(id, visita, { actor } = {}) {
        validarActor(actor);
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            if (s.estado !== 'Agendada') throw new ErrorNegocio('TRANSICION_INVALIDA', 'Solo se puede reprogramar un servicio agendado.');
            const campos = this._camposVisita(s, visita);
            await this.servicioDAO.actualizar(id, { ...campos, ciclo_visita: s.ciclo_visita + 1 }, cx);
            await this.servicioDAO.agregarHistorial(id, 'Agendada', 'Agendada', actor, 'Visita reprogramada', cx);
            return this.servicioDAO.buscarPorId(id, cx);
        });
    }

    // Cuando el chat actual agenda con [AGENDAR_VISITA|...]. Si no es claro de qué servicio se trata, no toca nada.
    async agendarDesdeVisita(clienteId, visita) {
        const porAgendar = (await this.servicioDAO.listarPorCliente(clienteId)).filter((s) => ['Registrada', 'Pendiente de programación'].includes(s.estado));
        const plaga = normalizar(visita.tipo_plaga);
        const coinciden = porAgendar.filter((s) => [s.plaga, s.servicio_codigo, s.servicio].some((x) => {
            const n = normalizar(x);
            return n && plaga && (n.includes(plaga) || plaga.includes(n));
        }));
        const candidatos = coinciden.length ? coinciden : porAgendar;
        if (candidatos.length !== 1) return null;

        const leida = leerFechaLibre(visita.fecha_hora_programada, visita.fecha_registro || ahoraBogota());
        const datos = {
            visitaId: visita.id, direccion: visita.direccion, fechaTexto: visita.fecha_hora_programada,
            fechaHora: leida && leida.minutos !== null ? conHora(leida.dia, leida.minutos) : null,
        };
        return enTransaccion(this.pool, async (cx) => {
            let s = await this._bloquear(candidatos[0].id, cx);
            const opciones = { actor: 'sistema', nota: `Visita #${visita.id} agendada en el chat` };
            if (s.estado === 'Registrada') s = await this._pasar(s, 'Pendiente de programación', opciones, cx);
            return this._pasar(s, 'Agendada', { ...opciones, visita: datos }, cx);
        });
    }

    async marcarRequiereRevision(id, requiere) {
        await this.servicioDAO.actualizar(id, { requiere_revision: requiere });
        return this.servicioDAO.buscarPorId(id);
    }

    // HU 0502: todo lo del cliente identificado, y nada de otros (RN-52).
    async consultarEstado(clienteId) {
        const [solicitudes, servicios] = await Promise.all([this.solicitudDAO.listarPorCliente(clienteId), this.servicioDAO.listarPorCliente(clienteId)]);
        const porSolicitud = new Map(servicios.filter((s) => s.solicitud_id).map((s) => [s.solicitud_id, s]));
        const deSolicitudes = solicitudes.map((sol) => {
            const servicio = porSolicitud.get(sol.id) || null;
            const estado = servicio ? servicio.estado : sol.estado;
            return {
                numero: sol.numero, estado, nombre: servicio?.servicio || sol.servicio || sol.plaga || 'Por definir', solicitud: sol, servicio,
                inconsistente: servicio ? esInconsistente(servicio) : sol.estado === 'Procesada', // procesada sin servicio: algo falló
            };
        });
        const sueltos = servicios.filter((s) => !s.solicitud_id)
            .map((s) => ({ numero: s.numero, estado: s.estado, nombre: s.servicio || 'Por definir', solicitud: null, servicio: s, inconsistente: esInconsistente(s) }));
        return [...deSolicitudes, ...sueltos];
    }

    // null tanto si no existe como si es de otro cliente: así no se revela nada (HU 0502 CA-5).
    async consultarNumero(clienteId, numero) {
        const buscado = String(numero ?? '').trim().toUpperCase();
        const soloDigitos = /^\d+$/.test(buscado) ? Number(buscado) : null;
        return (await this.consultarEstado(clienteId)).find((i) => i.numero === buscado
            || (soloDigitos !== null && i.solicitud && i.solicitud.id === soloDigitos)) || null;
    }

    async _bloquear(id, cx) {
        const s = await this.servicioDAO.bloquear(id, cx);
        if (!s) throw new ErrorNegocio('NO_EXISTE', 'No encontré ese servicio.');
        return s;
    }

    async _pasar(s, nuevo, { actor, nota, visita }, cx) {
        if (!(TRANSICIONES[s.estado] || []).includes(nuevo)) {
            throw new ErrorNegocio('TRANSICION_INVALIDA', `El servicio no puede pasar de "${s.estado}" a "${nuevo}".`);
        }
        const campos = nuevo === 'Agendada' ? this._camposVisita(s, visita) : {};
        await this.servicioDAO.actualizar(s.id, { ...campos, estado: nuevo }, cx);
        await this.servicioDAO.agregarHistorial(s.id, s.estado, nuevo, actor, nota, cx);
        return this.servicioDAO.buscarPorId(s.id, cx);
    }

    // RN-55: no hay visita confirmada sin fecha y dirección.
    _camposVisita(s, visita = {}) {
        if (visita.fechaHora && !esFechaHora(visita.fechaHora)) throw new ErrorNegocio('FECHA_INVALIDA', 'La fecha de la visita no es válida.');
        const direccion = visita.direccion || s.direccion;
        if (!(visita.fechaHora || visita.fechaTexto) || !direccion) throw new ErrorNegocio('FALTA_VISITA', 'Para agendar hacen falta la fecha y la dirección de la visita.');
        return {
            fecha_visita: visita.fechaHora || null, fecha_visita_texto: visita.fechaTexto || null, direccion,
            tecnico_id: visita.tecnicoId || s.tecnico_id, visita_id: visita.visitaId || s.visita_id,
        };
    }
}

module.exports = { ServicioService, TRANSICIONES, esInconsistente };
