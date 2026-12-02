const { enTransaccion } = require('../dao/BaseDAO');
const { ErrorNegocio } = require('./errores');

const MAXIMO_COMENTARIO = 500;

// RN-62: entero de 1 a 5. Acepta 4 o "4"; rechaza "4.5", "cuatro" o 6.
function validarCalificacion(valor) {
    const texto = String(valor ?? '').trim();
    if (!/^[1-5]$/.test(texto)) throw new ErrorNegocio('CALIFICACION_INVALIDA', 'La calificación debe ser un número entero de 1 a 5.');
    return Number(texto);
}

function validarComentario(valor) {
    const texto = String(valor ?? '').trim();
    const largo = [...texto].length;
    if (largo > MAXIMO_COMENTARIO) throw new ErrorNegocio('COMENTARIO_LARGO', `El comentario tiene ${largo} caracteres. El máximo es ${MAXIMO_COMENTARIO}: acórtalo, por favor.`);
    return texto || null;
}

class ValoracionService {
    constructor({ pool, valoracionDAO, servicioDAO, notificacionService }) {
        Object.assign(this, { pool, valoracionDAO, servicioDAO, notificacionService });
    }

    // Deja la valoración "Pendiente" al pedirla (HU 0504 CA-6).
    async solicitar(servicioId, clienteId) {
        await this._verificar(servicioId, clienteId);
        const v = await this.valoracionDAO.crearPendiente(servicioId, clienteId);
        if (v.estado === 'Registrada') throw new ErrorNegocio('YA_VALORADO', 'Ya calificaste este servicio. ¡Gracias!');
        return v;
    }

    async registrar(servicioId, clienteId, calificacion, comentario) {
        const datos = { servicioId, clienteId, calificacion: validarCalificacion(calificacion), comentario: validarComentario(comentario) };
        const r = await enTransaccion(this.pool, async (cx) => {
            const servicio = await this._verificar(servicioId, clienteId, cx);
            const valoracion = await this.valoracionDAO.registrar(datos, cx);
            if (!valoracion) throw new ErrorNegocio('YA_VALORADO', 'Ya calificaste este servicio. ¡Gracias!');
            const notificaciones = valoracion.alerta
                ? await this.notificacionService.crear('valoracion_baja', servicio.numero,
                    `${servicio.cliente} calificó con ${valoracion.calificacion} el servicio ${servicio.numero}.${valoracion.comentario ? ` Comentario: ${valoracion.comentario}` : ''}`, cx)
                : []; // RN-65
            return { valoracion, notificaciones };
        });
        this.notificacionService.emitir(r.notificaciones);
        return r.valoracion;
    }

    // HU 0504 CA-8: si quiere que un asesor lo contacte.
    async responderContacto(servicioId, clienteId, acepta) {
        const v = await this.valoracionDAO.guardarContacto(servicioId, clienteId, acepta);
        if (v && acepta) {
            const s = await this.servicioDAO.buscarPorId(servicioId);
            await this.notificacionService.crearYEmitir('contacto_asesor', s.numero, `${s.cliente} pidió que lo contacten por su valoración del servicio ${s.numero}.`);
        }
        return v;
    }

    tomarRecordatorio(clienteId) {
        return this.valoracionDAO.reclamarRecordatorio(clienteId);
    }

    listar() {
        return this.valoracionDAO.listarRegistradas();
    }

    marcarGestionada(id) {
        return this.valoracionDAO.marcarGestionada(id);
    }

    async _verificar(servicioId, clienteId, cx) {
        const s = await this.servicioDAO.buscarPorId(servicioId, cx);
        if (!s || s.cliente_id !== clienteId) throw new ErrorNegocio('NO_ENCONTRADO', 'No encontré ese servicio.'); // RN-52
        if (s.estado !== 'Finalizada') throw new ErrorNegocio('NO_FINALIZADO', 'Podrás calificar el servicio cuando finalice.'); // RN-61
        return s;
    }
}

module.exports = { ValoracionService, validarCalificacion, validarComentario, MAXIMO_COMENTARIO };
