const { enTransaccion } = require('../dao/BaseDAO');
const { ErrorNegocio } = require('./errores');
const { ahoraBogota, sumarDias, fechaParaCliente } = require('./fechas');

const SEMANAS_A_BUSCAR = 4;

class RevisionService {
    constructor({ pool, revisionDAO, servicioDAO, disponibilidadService, notificacionService, reloj = ahoraBogota }) {
        Object.assign(this, { pool, revisionDAO, servicioDAO, disponibilidadService, notificacionService, reloj });
    }

    // Horarios libres de una semana (0 = los próximos 7 días). Si no hay, dice en qué semana sí hay (HU 0505 CA-8).
    async opciones(servicioId, clienteId, semana = 0) {
        await this._verificar(servicioId, clienteId);
        for (let s = semana; s < SEMANAS_A_BUSCAR; s++) {
            const desde = sumarDias(this.reloj(), s * 7);
            const horarios = await this.disponibilidadService.obtenerHorariosLibres(desde, sumarDias(desde, 6));
            if (horarios.length) return { horarios, semana: s, pedida: semana };
        }
        return { horarios: [], semana: null, pedida: semana };
    }

    // Horarios libres de un día que el cliente escribió.
    async enDia(servicioId, clienteId, dia) {
        await this._verificar(servicioId, clienteId);
        return this.disponibilidadService.obtenerHorariosLibres(dia, dia);
    }

    async programar(servicioId, clienteId, { tecnicoId, fechaHora }) {
        try {
            const r = await enTransaccion(this.pool, async (cx) => {
                await this.servicioDAO.bloquear(servicioId, cx);
                const servicio = await this._verificar(servicioId, clienteId, cx);
                if (!(await this.disponibilidadService.estaLibre(tecnicoId, fechaHora, cx))) {
                    throw new ErrorNegocio('HORARIO_OCUPADO', 'Ese horario ya no está disponible. Elige otro, por favor.'); // CA-3
                }
                const direccion = servicio.direccion || servicio.direccion_cliente;
                const { id } = await this.revisionDAO.crear({ servicioId, clienteId, tecnicoId, direccion, fechaHora }, cx);
                const revision = await this.revisionDAO.buscarPorId(id, cx);
                const notificaciones = await this.notificacionService.crear('revision_programada', servicio.numero,
                    `Revisión de ${servicio.numero} (${servicio.cliente}): ${fechaParaCliente(fechaHora)}, ${direccion}, con ${revision.tecnico}.`, cx);
                return { revision, notificaciones };
            });
            this.notificacionService.emitir(r.notificaciones);
            return r.revision;
        } catch (error) {
            // Si otra persona ganó la carrera, lo frena la base de datos.
            if (error.code === '23505' && error.constraint === 'ux_revision_tecnico_hora') throw new ErrorNegocio('HORARIO_OCUPADO', 'Ese horario ya no está disponible. Elige otro, por favor.');
            if (error.code === '23505' && error.constraint === 'ux_revision_activa') throw await this._yaHayRevision(servicioId);
            throw error;
        }
    }

    listar() {
        return this.revisionDAO.listar();
    }

    async _yaHayRevision(servicioId, cx) {
        const activa = await this.revisionDAO.activaDeServicio(servicioId, cx);
        return new ErrorNegocio('YA_HAY_REVISION', activa
            ? `Ya tienes una revisión: ${fechaParaCliente(activa.fecha_hora)} Para cambiarla o cancelarla, habla con un asesor.`
            : 'Ya tienes una revisión programada.', { revision: activa }); // RN-68 y RN-70
    }

    async _verificar(servicioId, clienteId, cx) {
        const s = await this.servicioDAO.buscarPorId(servicioId, cx);
        if (!s || s.cliente_id !== clienteId) throw new ErrorNegocio('NO_ENCONTRADO', 'No encontré ese servicio.');
        if (s.estado !== 'Finalizada') throw new ErrorNegocio('NO_FINALIZADO', 'La revisión se programa cuando el servicio finaliza.');
        if (!s.requiere_revision) throw new ErrorNegocio('NO_REQUIERE', 'Este servicio no requiere revisión. Si la necesitas, te conecto con un asesor.'); // RN-66
        if (await this.revisionDAO.activaDeServicio(servicioId, cx)) throw await this._yaHayRevision(servicioId, cx);
        return s;
    }
}

module.exports = RevisionService;
