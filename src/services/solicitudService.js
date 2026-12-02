const { enTransaccion } = require('../dao/BaseDAO');
const { puedePasar, EN_CURSO } = require('../flujos/estadosSolicitud');
const { ErrorNegocio } = require('./errores');
const { NO_SABE, NIVELES, TIPOS_INMUEBLE, recortar } = require('./textos');
const { ALCANCE, rango } = require('./tarifaService');

const OBLIGATORIOS = ['ubicacion', 'tipo_inmueble', 'plaga', 'nivel']; // RN-04, en orden

const LIMITES = { ubicacion: 150, direccion: 200, plaga: 100, area: 100, franja_preferida: 150, descripcion_plaga: 1000 };

// Qué datos se pueden cambiar en cada estado: después de cotizar no se cambia en qué se basó el precio.
const DATOS = ['ubicacion', 'direccion', 'tipo_inmueble', 'plaga', 'descripcion_plaga', 'servicio_codigo', 'nivel', 'area', 'requerimiento_sanitario'];
const CONTROL = ['paso', 'datos'];
const EDITABLES = {
    'Iniciada': [...DATOS, ...CONTROL],
    'En recopilación': [...DATOS, ...CONTROL],
    'Clasificada': [...DATOS, ...CONTROL],
    'Cotizada': CONTROL,
    'Requiere evaluación': ['franja_preferida', ...CONTROL],
};

// RN-04 y RN-07: "No sabe" cuenta como respondido. El nivel solo se pide si el servicio lo necesita.
function faltantes(solicitud) {
    return OBLIGATORIOS.filter((campo) => !solicitud[campo] && !(campo === 'nivel' && solicitud.requiere_nivel === false));
}

const datosNoSabe = (s) => OBLIGATORIOS.filter((campo) => s[campo] === NO_SABE);

// RN-09. Si no sabe el nivel se trata como media, para no dejarla de última.
function calcularPrioridad(s) {
    if (s.nivel === 'Severo') return 'Alta';
    if (s.requerimiento_sanitario && ['Restaurante', 'Industria'].includes(s.tipo_inmueble)) return 'Alta';
    if (s.nivel === 'Moderado' || s.nivel === NO_SABE) return 'Media';
    return 'Baja';
}

// RN-12 y RN-13. Motivos para no cotizar; lista vacía = se puede cotizar.
function motivosVisita(s, tarifa) {
    const motivos = [];
    if (s.nivel === 'Severo') motivos.push('la infestación es severa');
    if (['Bodega', 'Industria'].includes(s.tipo_inmueble)) motivos.push(`el inmueble es ${s.tipo_inmueble === 'Bodega' ? 'una bodega' : 'una industria'}`);
    if (s.requerimiento_sanitario) motivos.push('hay un requerimiento o auditoría sanitaria');
    if (datosNoSabe(s).length) motivos.push('faltan datos que el técnico debe confirmar');
    if (s.tipo_inmueble === 'Otro') motivos.push('ese tipo de inmueble necesita una evaluación');
    if (!motivos.length && !tarifa) motivos.push('no hay una tarifa definida para este caso');
    return motivos;
}

function resumen(s) {
    return [
        ['Ubicación', s.ubicacion], ['Dirección', s.direccion], ['Tipo de inmueble', s.tipo_inmueble],
        ['Servicio o plaga', s.plaga], ['Nivel del problema', s.requiere_nivel === false ? null : s.nivel], ['Área o ambientes', s.area],
    ].filter(([, valor]) => valor).map(([nombre, valor]) => `${nombre}: ${valor}`);
}

class SolicitudService {
    constructor({ pool, solicitudDAO, servicioDAO, clienteDAO, catalogoDAO, cotizacionDAO, conversacionDAO, tarifaService, notificacionService }) {
        Object.assign(this, { pool, solicitudDAO, servicioDAO, clienteDAO, catalogoDAO, cotizacionDAO, conversacionDAO, tarifaService, notificacionService });
    }

    obtener(id) {
        return this.solicitudDAO.buscarPorId(id);
    }

    enCurso(clienteId) {
        return this.solicitudDAO.enCurso(clienteId);
    }

    // HU 0301. Si ya tiene una en curso, devuelve esa (nueva: false).
    async iniciar(clienteId, { canal = 'web', actor = 'cliente' } = {}) {
        const cliente = clienteId ? await this.clienteDAO.buscarPorId(clienteId) : null;
        if (!cliente || !cliente.nombre.trim() || !cliente.telefono.trim()) {
            throw new ErrorNegocio('NO_IDENTIFICADO', 'Para crear la solicitud necesito tu nombre y tu teléfono.'); // RN-01
        }
        const existente = await this.solicitudDAO.enCurso(clienteId);
        if (existente) return { solicitud: existente, nueva: false };
        try {
            const solicitud = await enTransaccion(this.pool, async (cx) => {
                const { id } = await this.solicitudDAO.crear({ clienteId, telefono: cliente.telefono, canal }, cx);
                await this.solicitudDAO.agregarHistorial(id, null, 'Iniciada', actor, cx);
                return this.solicitudDAO.buscarPorId(id, cx);
            });
            return { solicitud, nueva: true };
        } catch (error) {
            if (error.code !== '23505') throw error; // otra pestaña la creó al mismo tiempo
            return { solicitud: await this.solicitudDAO.enCurso(clienteId), nueva: false };
        }
    }

    async guardarDatos(id, cambios) {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            const permitidos = EDITABLES[s.estado] || [];
            const campos = {};
            for (const [campo, valor] of Object.entries(cambios)) {
                if (!permitidos.includes(campo)) throw new ErrorNegocio('DATO_NO_EDITABLE', `No se puede cambiar "${campo}" cuando la solicitud está ${s.estado}.`);
                campos[campo] = typeof valor === 'string' && LIMITES[campo] ? recortar(valor, LIMITES[campo]) : valor;
            }
            await this._validar(campos, cx);
            await this.solicitudDAO.actualizar(id, campos, cx);
            return this.solicitudDAO.buscarPorId(id, cx);
        });
    }

    // HU 0302 CA-7
    async confirmarResumen(id, actor = 'cliente') {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            const pendientes = faltantes(s);
            if (pendientes.length) throw new ErrorNegocio('DATOS_INCOMPLETOS', 'Faltan datos obligatorios.', { faltantes: pendientes });
            return this._pasar(s, 'En recopilación', actor, {}, cx);
        });
    }

    // HU 0303. Sirve también para corregir una clasificación antes de decidir (CA-5).
    async clasificar(id, { servicioCodigo, plaga } = {}, actor = 'sistema') {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            const servicio = servicioCodigo ? await this.catalogoDAO.servicio(servicioCodigo, cx) : null;
            const campos = { plaga: recortar(plaga || s.plaga || '', LIMITES.plaga) };
            if (!servicio && (servicioCodigo || campos.plaga !== NO_SABE)) {
                throw new ErrorNegocio('SERVICIO_INVALIDO', 'Ese servicio no está en el catálogo.');
            }
            campos.servicio_codigo = servicio ? servicio.codigo : null;
            if (servicio && !campos.plaga) campos.plaga = servicio.nombre;
            if (servicio && !servicio.requiere_nivel && !s.nivel) campos.nivel = 'Preventivo';
            // Al corregir de un servicio sin nivel (p. ej. curso) a uno que sí lo pide, el "Preventivo" automático no vale.
            if (servicio && servicio.requiere_nivel && (!s.nivel || (s.nivel === 'Preventivo' && s.requiere_nivel === false))) {
                throw new ErrorNegocio('DATOS_INCOMPLETOS', 'Falta el nivel del problema.', { faltantes: ['nivel'] });
            }
            campos.prioridad = calcularPrioridad({ ...s, ...campos });
            if (s.estado === 'Clasificada') {
                await this.solicitudDAO.actualizar(id, campos, cx);
                return this.solicitudDAO.buscarPorId(id, cx);
            }
            return this._pasar(s, 'Clasificada', actor, campos, cx);
        });
    }

    // HU 0304: decide si se cotiza o se gestiona visita, y guarda la decisión.
    async decidir(id, actor = 'sistema') {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            const tarifa = await this.tarifaService.buscar(s.servicio_codigo, s.tipo_inmueble, cx);
            const motivos = motivosVisita(s, tarifa);
            const cotiza = motivos.length === 0;
            const motivo = cotiza ? null : motivos.join('; ');
            const solicitud = await this._pasar(s, cotiza ? 'Cotizada' : 'Requiere evaluación', actor,
                { decision: cotiza ? 'cotizacion' : 'visita', motivo_decision: motivo }, cx);
            const cotizacion = await this.cotizacionDAO.crear({
                clienteId: s.cliente_id, plaga: s.plaga, solicitudId: id, servicioCodigo: s.servicio_codigo,
                decision: solicitud.decision, motivo,
                minimo: cotiza ? tarifa.minimo : null, maximo: cotiza ? tarifa.maximo : null,
                unidad: cotiza ? tarifa.unidad : null, alcance: cotiza ? ALCANCE : null,
            }, cx);
            return { solicitud, cotizacion, rango: cotiza ? rango(tarifa) : null, motivos };
        });
    }

    // HU 0305: el cliente aceptó. Crea el servicio y avisa al asesor.
    async aceptar(id, actor = 'cliente') {
        const r = await enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            if (s.estado === 'Requiere evaluación' && !s.franja_preferida) {
                throw new ErrorNegocio('FALTA_FRANJA', 'Falta la franja horaria que prefieres para la visita.'); // HU 0304 CA-4
            }
            const solicitud = await this._pasar(s, 'Procesada', actor, {}, cx);
            await this.cotizacionDAO.cerrar(id, 'Aceptada', cx);
            const cliente = await this.clienteDAO.buscarPorId(s.cliente_id, cx);
            const { id: servicioId } = await this.servicioDAO.crear({
                clienteId: s.cliente_id, tipo: s.servicio || 'Evaluación presencial', solicitudId: id,
                servicioCodigo: s.servicio_codigo, plaga: s.plaga, direccion: s.direccion || cliente.direccion,
            }, cx);
            await this.servicioDAO.agregarHistorial(servicioId, null, 'Registrada', 'sistema', null, cx);
            const notificaciones = await this.notificacionService.crear('solicitud_procesada', s.numero,
                `Solicitud ${s.numero} de ${s.cliente}: ${s.servicio || 'evaluación presencial'} (prioridad ${s.prioridad}).`, cx);
            if (s.prioridad === 'Alta') {
                notificaciones.push(...await this.notificacionService.crear('prioridad_alta', s.numero,
                    `Prioridad alta: ${s.numero} de ${s.cliente}. Revisa el historial de la conversación.`, cx)); // RN-18
            }
            return { solicitud, servicio: await this.servicioDAO.buscarPorId(servicioId, cx), notificaciones };
        });
        this.notificacionService.emitir(r.notificaciones);
        return { solicitud: r.solicitud, servicio: r.servicio };
    }

    async cancelar(id, motivo, actor = 'cliente') {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            await this.cotizacionDAO.cerrar(id, 'Rechazada', cx);
            return this._pasar(s, 'Cancelada', actor, { motivo_cancelacion: motivo }, cx);
        });
    }

    async abandonar(id, actor = 'sistema') {
        return enTransaccion(this.pool, async (cx) => {
            const s = await this._bloquear(id, cx);
            return this._pasar(s, 'Abandonada', actor, { estado_previo: s.estado, retomo_ofrecido: false, retomo_descartado: false }, cx);
        });
    }

    // Vuelve al estado en que quedó, con los datos ya dados (HU 0301 CA-5).
    async retomar(id, actor = 'cliente') {
        try {
            return await enTransaccion(this.pool, async (cx) => {
                const s = await this._bloquear(id, cx);
                return this._pasar(s, s.estado_previo, actor, { estado_previo: null }, cx);
            });
        } catch (error) {
            if (error.code === '23505') throw new ErrorNegocio('YA_EN_CURSO', 'Ya tienes otra solicitud en curso.');
            throw error;
        }
    }

    // Devuelve la abandonada solo la primera vez que toca ofrecerla.
    async ofrecerRetomo(clienteId) {
        const s = await this.solicitudDAO.abandonadaRetomable(clienteId);
        return s && await this.solicitudDAO.reclamarOfertaRetomo(s.id) ? s : null;
    }

    async descartarRetomo(id) {
        await this.solicitudDAO.actualizar(id, { retomo_descartado: true });
    }

    // HU 0305 CA-2 y CA-3: lo que ve el asesor. El historial solo se adjunta si la prioridad es alta.
    async procesadasConResumen() {
        const solicitudes = await this.solicitudDAO.listarProcesadas();
        return Promise.all(solicitudes.map(async (s) => ({
            ...s,
            resumen: resumen(s),
            cotizacion: await this.cotizacionDAO.deSolicitud(s.id),
            servicio_id: (await this.servicioDAO.deSolicitud(s.id))?.id ?? null,
            historial: s.prioridad === 'Alta' ? await this.conversacionDAO.historialDeSolicitud(s.id) : [],
        })));
    }

    async _bloquear(id, cx) {
        const s = await this.solicitudDAO.bloquear(id, cx);
        if (!s) throw new ErrorNegocio('NO_EXISTE', 'No encontré esa solicitud.');
        return s;
    }

    async _pasar(s, nuevo, actor, campos, cx) {
        if (!puedePasar(s, nuevo)) throw new ErrorNegocio('TRANSICION_INVALIDA', `La solicitud no puede pasar de "${s.estado}" a "${nuevo}".`);
        await this.solicitudDAO.actualizar(s.id, { ...campos, estado: nuevo }, cx);
        await this.solicitudDAO.agregarHistorial(s.id, s.estado, nuevo, actor, cx);
        return this.solicitudDAO.buscarPorId(s.id, cx);
    }

    async _validar(campos, cx) {
        if (campos.nivel && campos.nivel !== NO_SABE && !NIVELES.includes(campos.nivel)) throw new ErrorNegocio('NIVEL_INVALIDO', 'El nivel debe ser leve, moderado o severo.');
        if (campos.tipo_inmueble && campos.tipo_inmueble !== NO_SABE && !TIPOS_INMUEBLE.includes(campos.tipo_inmueble)) {
            throw new ErrorNegocio('INMUEBLE_INVALIDO', 'No reconozco ese tipo de inmueble.');
        }
        if (campos.servicio_codigo && !(await this.catalogoDAO.servicio(campos.servicio_codigo, cx))) {
            throw new ErrorNegocio('SERVICIO_INVALIDO', 'Ese servicio no está en el catálogo.');
        }
    }
}

module.exports = { SolicitudService, OBLIGATORIOS, EN_CURSO, faltantes, datosNoSabe, calcularPrioridad, motivosVisita, resumen };
