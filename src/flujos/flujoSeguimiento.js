// Sprint 5: estado del servicio, instrucciones, recomendaciones, incidentes, valoración y revisión.
// Lo que AVIKO está esperando del cliente vive en `e.seg` (por conexión); lo importante queda en la base.
const { normalizar, siNo, recortar } = require('../services/textos');
const { ErrorNegocio } = require('../services/errores');
const { serviciosPosibles } = require('../services/extractorReglas');
const { fechaParaCliente, leerFechaLibre, conHora, ahoraBogota } = require('../services/fechas');
const { PREVIAS, POSTERIORES, fechaVisita } = require('../services/seguimientoService');
const { validarComentario, MAXIMO_COMENTARIO } = require('../services/valoracionService');
const { pareceIncidente, ORIENTACION } = require('../services/incidenteService');

const MAX_LISTA = 10;
const OPCIONES_POR_DIA = 2;
const DIAS_A_MOSTRAR = 4;

const PEDIR_NOTA = 'Escribe un número de 1 (muy insatisfecho) a 5 (muy satisfecho). Si no quieres, escribe "no".';
const PEDIR_COMENTARIO = `¿Quieres dejar un comentario? Escríbelo (máximo ${MAXIMO_COMENTARIO} caracteres) o responde "no".`;
const NO_LA_ENCUENTRO = 'No encuentro esa solicitud. Revisa el número o escribe "asesor" y le aviso a uno.';
const CUANDO_QUIERAS = 'Cuando quieras programarla, escribe "programar revisión".';

const esPregunta = (t) => /[?¿]/.test(t) || /^(que|cual|cuales|cuanto|cuanta|como|donde|cuando|por que|quien|a que hora)\b/.test(normalizar(t));
const pideAsesor = (t) => /\b(asesor|humano)\b/.test(normalizar(t));
const esCortesia = (t) => /^(muchas |mil )?(gracias|ok|okay|listo|vale|perfecto|bueno|entendido)( gracias)?[.! ]*$/.test(normalizar(t));

// Número de solicitud escrito en el mensaje. `suelto`: también acepta "12" o "la 12" (cuando AVIKO lo acaba de pedir).
function numeroEscrito(mensaje, suelto = false) {
    const t = normalizar(mensaje);
    const m = /\b(sol|srv)-?\s?(\d{1,9})\b/.exec(t);
    if (m) return `${m[1].toUpperCase()}-${m[2].padStart(6, '0')}`;
    const solo = suelto && /^(?:(?:la|el|es|numero|solicitud|de|#)\s*)*(\d{1,9})\.?$/.exec(t);
    return solo ? solo[1] : null;
}

// Qué pide el cliente, sin IA. null si no es claro.
function intencionClara(mensaje) {
    const t = normalizar(mensaje);
    if (/\b(program\w+|agend\w+|reserv\w+|quiero|quisiera|necesito|pedir|solicit\w+)\b.{0,25}\brevision\b/.test(t) && !/\b(certificado|precio|cuesta)\b/.test(t)) return 'programar_revision';
    if (/^(revision|mi revision)$/.test(t)) return 'programar_revision';
    if (/\b(calificar(lo|la)?|valorar(lo|la)?)\b|^(calificacion|valoracion)$|\b(dejar|dar|hacer)\b.{0,15}\b(calificacion|valoracion|resena)\b/.test(t)) return 'valorar';
    if (/\bestado\b.{0,25}\b(visita|cita)\b/.test(t)) return 'consultar_visita';
    if (/\binstrucciones\b/.test(t) || /\b(que|como)\b.{0,20}\b(hago|hacer|preparo|preparar(me)?|alisto)\b.{0,15}\bantes\b/.test(t)) return 'pedir_instrucciones';
    if (/\brecomendaciones\b/.test(t) && !/\b(evitar|prevenir|para que no)\b/.test(t)) return 'pedir_recomendaciones';
    if (/^(ver |consultar |mi |el )*(estado|solicitudes|solicitud)$/.test(t)
        || /\b(estado|como va|como van|en que va|en que van|en que esta)\b.{0,25}\b(solicitud\w*|servicio\w*|pedido|fumigacion)\b/.test(t)
        || /\b(solicitud|servicio)\b.{0,25}\b(en que (va|esta|quedo)|como va)\b/.test(t)) return 'consultar_estado';
    if (/\b(sol|srv)-?\d{1,9}\b/.test(t)) return 'consultar_estado';
    // "¿Cuándo es mi visita?": solo si el cliente ya tiene un servicio; si no, responde el bot de siempre.
    if (/\b(cuando|a que hora|que dia)\b.{0,20}\b(viene|vienen|llega|llegan|es)\b.{0,15}\b(visita|tecnico|servicio|fumigacion)\b/.test(t)) return 'consultar_visita';
    return null;
}

// Señales que no bastan solas: se le pregunta a la IA si de verdad es un incidente.
const podriaSerIncidente = (t) => /\b(enferm\w*|urgencias|hospital|clinica|respir\w*|derram\w*|accident\w*|fiebre|tos|sangr\w*|duele|dolor|siento mal|sienten mal|siente mal|trag[oa]\w*|ingiri\w*|(se )?tomo el|lami\w*|quem[oa]\w*|hinch\w*|veneno)\b/.test(t);

// Después de reportar un incidente, pedir un remedio o un diagnóstico recibe la misma orientación (RN-60).
const pideRemedio = (t) => /\b(medicamento\w*|medicina\w*|remedio\w*|pastillas?|antidoto|suero|leche|que (le |les |me )?(doy|damos|tomo|toma|hago|hacemos|pongo|tiene|tengo)|es (grave|peligros[oa]|toxic[oa]|normal)|se va a (morir|curar))\b/.test(t);

const PALABRA_NOTA = { uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };
const NOTA = /^(?:(?:le|les|lo|un|una|con|doy|pongo|califico|calificacion|mi|es|de|seria|dar|quiero|yo|servicio|el|al|nota)\s+)*([1-5]|uno|una|dos|tres|cuatro|cinco)(?!\w|[.,]\d)(?:\s*(?:\/\s?5|de 5|sobre 5|estrellas?|puntos?))*(?:\s*[.,;:!-]+\s*|\s*$|\s+(?!(?:a|o|y|e|u)\s+(?:\d|uno|dos|tres|cuatro|cinco)|(?:horas?|minutos?|dias?|semanas?|mes(?:es)?|veces|vez|tecnicos?|personas?|cucarachas?|ratas?|ratones|de|del|am|pm|[ap]\.? ?m)\b|[ap]\.\s?m))/;
// La nota también puede ir al final: "llegaron tarde, un 2" o "muy malo 1".
const NOTA_AL_FINAL = /^(.+?)[\s,.;:]+(?:(?:le|les|doy|pongo|con|un|una|nota|calificacion|mi|es|de)\s+)*([1-5])(?:\s*(?:\/\s?5|de 5|estrellas?|puntos?))?[.!]*$/;
const OPINION = /\b(excelente|buen[oa]?s?|mal[oa]?s?|pesim[oa]|regular|genial|super|bien|mal|content[oa]|satisfech[oa]|encant\w+|horrible|terrible|recomiendo|molest[oa]|decepcion\w*|puntual\w*|amable\w*|demorad\w*|demoraron|groser\w*|sucio|incumpli\w*|(?:llegaron|llego|muy|horas?|minutos?) tarde)\b/;
// Está dando un dato o agendando, no opinando.
const ES_OTRO_DATO = /\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo|manana|calle|carrera|cra|avenida|agend\w*|cita|visita|sol-?\d+)\b/;

// { nota, comentario } si el mensaje empieza por una calificación válida.
function leerNota(mensaje) {
    const t = normalizar(mensaje);
    const m = NOTA.exec(t);
    if (!m) {
        const f = OPINION.test(t) && !ES_OTRO_DATO.test(t) && NOTA_AL_FINAL.exec(t);
        return f ? { nota: Number(f[2]), comentario: mensaje.trim().split(/\s+/).slice(0, f[1].split(' ').length).join(' ').replace(/[,.;:]+$/, '') } : null;
    }
    if (ES_OTRO_DATO.test(t) && m[0].trim() === m[1]) return null;
    const resto = t.slice(m[0].length).trim();
    if (esCortesia(resto)) return { nota: PALABRA_NOTA[m[1]] || Number(m[1]), comentario: null };
    // El comentario se toma del texto original, desde la primera palabra que sigue a la nota.
    const comentario = resto ? mensaje.trim().split(/\s+/).slice(-resto.split(' ').length).join(' ') : null;
    return { nota: PALABRA_NOTA[m[1]] || Number(m[1]), comentario };
}
// Parece una nota, pero no vale: "7", "4.5", "un diez", "3 o 4". "El lunes a las 9" no es una nota.
const pareceNota = (t) => /^(?:(?:le|les|lo|un|una|con|doy|pongo|califico|mi|es|de|seria|nota)\s+)*(?:-?\s?\d+(?:[.,]\d+)?(?:\s?(?:a|o|y|-|\/)\s?\d+)?|cero|seis|siete|ocho|nueve|diez|cien)(?:\s*(?:estrellas?|puntos?|de 10|sobre 10))?[.!]*$/.test(t);

class FlujoSeguimiento {
    constructor({ servicioService, seguimientoService, valoracionService, revisionService, incidenteService, notificacionService, asistenteIA, valoracionDAO, revisionDAO, servicioDAO, reloj = ahoraBogota }) {
        Object.assign(this, { servicioService, seguimientoService, valoracionService, revisionService, incidenteService, notificacionService, asistenteIA, valoracionDAO, revisionDAO, servicioDAO, reloj });
    }

    // ───────────── Incidentes (HU 0503 CA-5, RN-60): van antes que todo ─────────────

    // `soloClaros`: en medio de una solicitud no se gasta IA por señales débiles.
    async esIncidente(mensaje, { soloClaros = false } = {}) {
        if (!pareceIncidente(mensaje) && (soloClaros || !podriaSerIncidente(normalizar(mensaje)))) return false;
        return (await this.asistenteIA.extraer(mensaje)).intencion === 'reporta_incidente';
    }

    async incidente(e, mensaje) {
        e.huboIncidente = true;
        if (!e.clienteId) {
            // Sin datos del cliente igual se le avisa al asesor de una vez.
            await this.notificacionService.crearYEmitir('incidente', `CHAT-${e.conversacionId ?? 0}`, `Incidente de una persona sin identificar: ${recortar(mensaje, 1000)}`);
            return { texto: `${ORIENTACION}\n\nPara que el asesor te llame, escribe tu nombre y tu teléfono, por ejemplo: "Ana Ruiz 3001234567".`, identificar: 'incidente' };
        }
        await this._guardarIncidente(e.clienteId, mensaje);
        return { texto: ORIENTACION };
    }

    async _guardarIncidente(clienteId, mensaje) {
        const reciente = (await this.servicioDAO.listarPorCliente(clienteId)).find((s) => ['En proceso', 'Finalizada'].includes(s.estado));
        return this.incidenteService.registrar({ clienteId, servicioId: reciente?.id ?? null, descripcion: mensaje });
    }

    // ───────────── Entrada ─────────────

    // Atiende algo que el cliente pide. Devuelve { texto } o null si le toca al bot de siempre.
    async atender(e, intencion, mensaje) {
        if (!['consultar_estado', 'consultar_visita', 'pedir_instrucciones', 'pedir_recomendaciones', 'valorar', 'programar_revision'].includes(intencion)) return null;
        if (!e.clienteId) {
            if (['consultar_visita', 'pedir_recomendaciones'].includes(intencion)) return null;
            return { texto: 'Para mostrarte esa información necesito tu nombre y tu teléfono. Escríbelos en un solo mensaje, por ejemplo: "Ana Ruiz 3001234567".', identificar: intencion };
        }
        e.seg = null;
        e.avisoAsesor = null;
        return this[`_${intencion}`](e, mensaje);
    }

    // Responde a lo que AVIKO dejó preguntado. null = el cliente habló de otra cosa.
    async responder(e, mensaje) {
        if (e.huboIncidente && pideRemedio(normalizar(mensaje))) {
            return { texto: 'No puedo dar diagnósticos ni recomendar medicamentos. Busca atención médica de inmediato (línea 123 si es urgente), o un veterinario si es una mascota. El asesor ya está avisado.' };
        }
        if (!e.seg) return this._responderAsesor(e, mensaje);
        return this[`_seg_${e.seg.paso}`](e, mensaje, e.seg);
    }

    // "Escribe asesor y le aviso": solo si AVIKO lo acaba de ofrecer.
    async _responderAsesor(e, mensaje) {
        const oferta = e.avisoAsesor;
        e.avisoAsesor = null;
        const r = siNo(mensaje);
        if (!oferta || !(pideAsesor(mensaje) || (oferta.pregunta && r))) return null;
        if (!pideAsesor(mensaje) && r === 'no') return { texto: 'Está bien. ¿En qué más te ayudo?' };
        return { texto: await this._avisar(e, oferta) };
    }

    _ofrecerAsesor(e, referencia, motivo, { pregunta = false, servicioId = null } = {}) {
        e.avisoAsesor = { referencia, motivo, pregunta, servicioId };
    }

    async _avisar(e, { referencia, motivo, servicioId }) {
        if (servicioId) await this.valoracionService.responderContacto(servicioId, e.clienteId, true);
        else await this.notificacionService.crearYEmitir('contacto_asesor', referencia, `${await this._quien(e)} ${motivo}`);
        return 'Listo, ya le avisé a un asesor. Te escribirá por aquí o te llamará.';
    }

    async _quien(e) {
        const s = e.clienteId && (await this.servicioDAO.listarPorCliente(e.clienteId))[0];
        return s ? `${s.cliente} (${s.telefono})` : `El cliente con teléfono ${e.telefono || 'desconocido'}`;
    }

    // ───────────── Estado del servicio (HU 0502) ─────────────
    async _consultar_visita(e, mensaje) {
        const items = await this.servicioService.consultarEstado(e.clienteId);
        return items.some((i) => i.servicio) ? this._consultar_estado(e, mensaje) : null;
    }

    async _consultar_estado(e, mensaje) {
        const items = await this.servicioService.consultarEstado(e.clienteId);
        const numero = numeroEscrito(mensaje);
        if (numero) return this._estadoDe(e, await this.servicioService.consultarNumero(e.clienteId, numero));
        if (!items.length) return { texto: 'No tienes solicitudes registradas. Si quieres una, escribe "quiero cotizar".' };
        if (items.length === 1) return this._estadoDe(e, items[0]);
        const vistos = items.slice(0, MAX_LISTA);
        e.seg = { paso: 'elegir', accion: 'estado' };
        return {
            texto: `Tienes ${items.length} solicitudes:\n${vistos.map((i) => `• ${i.numero} – ${i.nombre} – ${i.estado}`).join('\n')}`
                + `${items.length > MAX_LISTA ? '\n(Estas son las más recientes.)' : ''}\n\n¿Cuál quieres ver? Escribe su número, por ejemplo: ${vistos[0].numero}.`,
        };
    }

    async _estadoDe(e, item) {
        if (!item) {
            this._ofrecerAsesor(e, 'ESTADO', 'no encuentra su solicitud y pidió ayuda.');
            return { texto: NO_LA_ENCUENTRO };
        }
        if (item.inconsistente) {
            this._ofrecerAsesor(e, item.numero, `pidió confirmar el estado de ${item.numero}: los datos están incompletos o se contradicen.`, { pregunta: true });
            return { texto: `Los datos de ${item.numero} no están completos, así que un asesor debe confirmar su estado. ¿Quieres que le avise? (sí / no)` };
        }
        const lineas = [`Solicitud ${item.numero}: ${item.nombre}`, `Estado: ${item.estado}`, ...await this._detalle(item)];
        return { texto: lineas.join('\n') };
    }

    async _detalle({ estado, servicio: s, solicitud }) {
        if (!s) {
            if (estado === 'Abandonada') return solicitud.retomo_descartado ? ['Quedó sin terminar.'] : ['Quedó sin terminar. Para seguir, escribe "continuar".'];
            if (estado === 'Cancelada') return solicitud.motivo_cancelacion ? [`Motivo: ${solicitud.motivo_cancelacion}.`] : [];
            return ['Todavía estás completando esta solicitud.'];
        }
        if (estado === 'Registrada') return ['Ya la recibimos. Falta agendar la visita: escribe "quiero agendar una visita".'];
        if (estado === 'Pendiente de programación') return ['Falta agendar la visita. Para hacerlo, escribe "quiero agendar una visita".'];
        if (estado === 'Agendada') return [`Visita: ${fechaVisita(s)}`, `Dirección: ${s.direccion}`, ...(s.tecnico ? [`Técnico: ${s.tecnico}`] : []), 'Para ver cómo prepararte, escribe "instrucciones".'];
        if (estado !== 'Finalizada') return [];
        const [revision, valoracion] = [await this.revisionDAO.activaDeServicio(s.id), await this.valoracionDAO.deServicio(s.id)];
        return [
            ...(revision ? [`Revisión: ${fechaParaCliente(revision.fecha_hora)}, ${revision.direccion}, con ${revision.tecnico}`] : []),
            'Para ver qué hacer ahora, escribe "recomendaciones".',
            ...(valoracion?.estado === 'Registrada' ? [] : ['Para calificar el servicio, escribe "calificar".']),
            ...(s.requiere_revision && !revision ? [CUANDO_QUIERAS] : []),
        ];
    }

    // ───────────── Elegir entre varios (RN-58) ─────────────
    async _seg_elegir(e, mensaje, seg) {
        if (!['consultar_estado', null].includes(intencionClara(mensaje))) {
            e.seg = null;
            return null;
        }
        const numero = numeroEscrito(mensaje, true);
        if (numero) {
            const item = await this.servicioService.consultarNumero(e.clienteId, numero);
            if (!item) {
                this._ofrecerAsesor(e, 'ESTADO', 'no encuentra su solicitud y pidió ayuda.');
                return { texto: NO_LA_ENCUENTRO };
            }
            e.seg = null;
            return this._hacer(e, seg.accion, item);
        }
        if (pideAsesor(mensaje) && e.avisoAsesor) {
            e.seg = null;
            return this._responderAsesor(e, mensaje);
        }
        // "La de cucarachas": sirve si hay una sola así.
        const posibles = serviciosPosibles(mensaje);
        if (posibles.length === 1 && !esPregunta(mensaje)) {
            const iguales = (await this.servicioService.consultarEstado(e.clienteId)).filter((i) => (i.servicio || i.solicitud)?.servicio_codigo === posibles[0] && this._sirve(seg.accion, i));
            if (iguales.length === 1) {
                e.seg = null;
                return this._hacer(e, seg.accion, iguales[0]);
            }
        }
        e.seg = null;
        return null;
    }

    _hacer(e, accion, item) {
        if (accion === 'estado') return this._estadoDe(e, item);
        if (!item.servicio) return { texto: `La solicitud ${item.numero} todavía no tiene un servicio en marcha. Para ver cómo va, escribe "estado ${item.numero}".` };
        return this[`_${accion}De`](e, item.servicio);
    }

    _sirve(accion, { servicio: s, estado }) {
        if (accion === 'estado') return true;
        return Boolean(s) && estado === (accion === 'previas' ? 'Agendada' : 'Finalizada');
    }

    // Resuelve de qué servicio se habla: por número, porque hay uno solo o preguntando.
    async _elegirServicio(e, accion, mensaje, { filtro = () => true } = {}) {
        const numero = numeroEscrito(mensaje);
        if (numero) {
            const item = await this.servicioService.consultarNumero(e.clienteId, numero);
            if (item) return this._hacer(e, accion, item);
            this._ofrecerAsesor(e, 'ESTADO', 'no encuentra su solicitud y pidió ayuda.');
            return { texto: NO_LA_ENCUENTRO };
        }
        const items = [];
        for (const i of await this.servicioService.consultarEstado(e.clienteId)) if (this._sirve(accion, i) && await filtro(i.servicio)) items.push(i);
        if (!items.length) return null;
        if (items.length === 1) return this._hacer(e, accion, items[0]);
        e.seg = { paso: 'elegir', accion };
        return { texto: `¿De cuál servicio?\n${items.slice(0, MAX_LISTA).map((i) => `• ${i.numero} – ${i.nombre}`).join('\n')}\n\nEscribe su número, por ejemplo: ${items[0].numero}.` };
    }

    // ───────────── Instrucciones y recomendaciones (HU 0501 y 0503) ─────────────
    async _pedir_instrucciones(e, mensaje) {
        const r = await this._elegirServicio(e, 'previas', mensaje);
        if (r) return r;
        // Quien aún no tiene nada y pregunta en general sigue con el bot de siempre.
        const items = await this.servicioService.consultarEstado(e.clienteId);
        return items.length || /\binstrucciones\b/.test(normalizar(mensaje)) ? this._sinVisita(e) : null;
    }

    _sinVisita(e) {
        e.seg = { paso: 'ofrecerEstado' };
        return { texto: 'Recibirás las instrucciones cuando tu visita esté confirmada. ¿Quieres consultar el estado de tu servicio? (sí / no)' };
    }

    async _seg_ofrecerEstado(e, mensaje) {
        const r = siNo(mensaje);
        e.seg = null;
        if (r === 'si') return this._consultar_estado(e, '');
        return r === 'no' ? { texto: 'Está bien. ¿En qué más te ayudo?' } : null;
    }

    async _previasDe(e, s) {
        if (s.estado !== 'Agendada') return this._sinVisita(e);
        return { texto: (await this.seguimientoService.reenviar(s.id, e.clienteId, PREVIAS)).contenido };
    }

    async _pedir_recomendaciones(e, mensaje) {
        const r = await this._elegirServicio(e, 'posteriores', mensaje);
        if (r) return r;
        // Sin servicios en marcha es una pregunta general: la responde el bot de siempre.
        const tiene = (await this.servicioDAO.listarPorCliente(e.clienteId)).some((s) => s.estado !== 'Cancelada');
        return tiene ? { texto: 'Recibirás las recomendaciones cuando tu servicio finalice.' } : null;
    }

    async _posterioresDe(e, s) {
        if (s.estado !== 'Finalizada') return { texto: 'Recibirás las recomendaciones cuando tu servicio finalice.' };
        return { texto: (await this.seguimientoService.reenviar(s.id, e.clienteId, POSTERIORES)).contenido };
    }

    // Después de las recomendaciones: pide calificar y, si corresponde, ofrece la revisión (HU 0503 CA-7).
    // `ocupado`: el cliente está en otra cosa, así que no se espera su respuesta.
    async ofrecerTrasFinalizar(conexiones, servicio, ocupado) {
        const revision = servicio.requiere_revision && !(await this.revisionDAO.activaDeServicio(servicio.id))
            ? 'Este servicio necesita una revisión. Para programarla, escribe "programar revisión".' : null;
        let valorar = null;
        try {
            await this.valoracionService.solicitar(servicio.id, servicio.cliente_id);
            valorar = ocupado ? 'Cuando quieras calificar el servicio, escribe "calificar".' : this._pedirNota(conexiones, servicio);
        } catch (error) {
            if (!(error instanceof ErrorNegocio)) throw error; // ya lo había calificado
        }
        return [valorar, revision].filter(Boolean).join('\n\n') || null;
    }

    // ───────────── Valoración (HU 0504) ─────────────
    _pedirNota(conexiones, s) {
        for (const e of conexiones) e.seg = { paso: 'nota', servicioId: s.id, comentario: null };
        return `¿Cómo calificas el servicio de ${s.servicio} (${s.numero})? ${PEDIR_NOTA}`;
    }

    // Recordatorio único en el siguiente ingreso (RN-64).
    async recordar(e, valoracion, ocupado) {
        const s = await this.servicioService.obtener(valoracion.servicio_id);
        return ocupado ? `Te falta calificar el servicio de ${s.servicio} (${s.numero}). Cuando quieras, escribe "calificar".`
            : `Te falta calificar un servicio. ${this._pedirNota([e], s)}`;
    }

    async _valorar(e, mensaje) {
        const porCalificar = async (s) => (await this.valoracionDAO.deServicio(s.id))?.estado !== 'Registrada';
        const r = await this._elegirServicio(e, 'valorar', mensaje, { filtro: porCalificar });
        if (r) return r;
        const servicios = (await this.servicioDAO.listarPorCliente(e.clienteId)).filter((s) => s.estado !== 'Cancelada');
        if (servicios.some((s) => s.estado === 'Finalizada')) return { texto: 'Ya calificaste tu servicio. ¡Gracias!' };
        return { texto: servicios.length ? 'Podrás calificar el servicio cuando finalice.' : 'No tienes servicios para calificar. Si quieres uno, escribe "quiero cotizar".' };
    }

    async _valorarDe(e, s) {
        try {
            await this.valoracionService.solicitar(s.id, e.clienteId);
        } catch (error) {
            if (error instanceof ErrorNegocio) return { texto: error.message };
            throw error;
        }
        return { texto: this._pedirNota([e], s) };
    }

    async _seg_nota(e, mensaje, seg) {
        const t = normalizar(mensaje);
        const leida = leerNota(mensaje);
        if (leida) {
            seg.nota = leida.nota;
            seg.paso = 'comentario';
            const comentario = leida.comentario || seg.comentario;
            return comentario ? this._terminarValoracion(e, seg, comentario) : { texto: `Anotado: ${leida.nota}. ${PEDIR_COMENTARIO}` };
        }
        if (siNo(mensaje) === 'no' && t.length <= 40) {
            e.seg = null;
            return { texto: 'Está bien. Si cambias de opinión, escribe "calificar".' };
        }
        if (siNo(mensaje) === 'si' && t.length <= 15 && !esCortesia(mensaje)) return { texto: PEDIR_NOTA };
        if (pareceNota(t)) return { texto: `La calificación debe ser un número entero de 1 a 5. ${PEDIR_NOTA}` };
        if (esCortesia(mensaje)) return null; // solo agradeció: se sigue esperando el número
        if (!esPregunta(mensaje) && !intencionClara(mensaje) && OPINION.test(t) && !/\b(quiero|necesito|cotiz\w+|agend\w+)\b/.test(t)) {
            seg.comentario = mensaje.trim(); // se guarda: no hay que repetirlo
            return { texto: `Gracias por contarme. ¿Qué número le pones? ${PEDIR_NOTA}` };
        }
        e.seg = null;
        return null;
    }

    async _seg_comentario(e, mensaje, seg) {
        const t = normalizar(mensaje);
        if (/^(no|nop|ninguno|nada|sin comentarios?|asi esta bien|ya)([, ]+(no|nada|mas|gracias|quiero|tengo|asi|muchas))*[.! ]*$/.test(t)) return this._terminarValoracion(e, seg, seg.comentario);
        if (/^(si|claro|bueno|dale)[.! ]*$/.test(t)) return { texto: 'Escribe tu comentario.' };
        if (esPregunta(mensaje) || (/^(quiero|quisiera|necesito|ver|estado|program|cancelar|agendar|instrucciones|recomendaciones|calificar)/.test(t) && (intencionClara(mensaje) || /\b(cotiz\w+|contrat\w+|agend\w+)\b/.test(t)))) {
            return { dejar: await this.cerrar(e) }; // cambió de tema: se guarda lo que ya respondió
        }
        return this._terminarValoracion(e, seg, mensaje);
    }

    async _terminarValoracion(e, seg, comentario) {
        try {
            if (comentario) validarComentario(comentario);
            const v = await this.valoracionService.registrar(seg.servicioId, e.clienteId, seg.nota, comentario);
            const s = await this.servicioService.obtener(seg.servicioId);
            if (v.alerta) {
                e.seg = { paso: 'contacto', servicioId: s.id };
                return { texto: `Registré tu calificación (${v.calificacion}). Lamento que no haya sido una buena experiencia. ¿Quieres que un asesor te contacte? (sí / no)` };
            }
            e.seg = null;
            return { texto: `Registré tu calificación (${v.calificacion}). ¡Muchas gracias!${await this._ofrecerRevision(e, s)}` };
        } catch (error) {
            if (!(error instanceof ErrorNegocio)) throw error;
            if (error.codigo === 'COMENTARIO_LARGO') {
                seg.comentario = null;
                return { texto: `${error.message} Tu calificación (${seg.nota}) sigue guardada.` };
            }
            e.seg = null;
            return { texto: error.message };
        }
    }

    async _seg_contacto(e, mensaje, seg) {
        const r = pideAsesor(mensaje) ? 'si' : siNo(mensaje);
        e.seg = null;
        if (!r) {
            this._ofrecerAsesor(e, null, null, { servicioId: seg.servicioId });
            return null;
        }
        await this.valoracionService.responderContacto(seg.servicioId, e.clienteId, r === 'si');
        const s = await this.servicioService.obtener(seg.servicioId);
        return { texto: `${r === 'si' ? 'Listo, un asesor te contactará.' : 'Está bien. Gracias por tu opinión.'}${await this._ofrecerRevision(e, s)}` };
    }

    // Si el cliente se va con la nota puesta y sin comentario, la nota se guarda igual. Devuelve qué decirle.
    async cerrar(e) {
        const seg = e.seg;
        e.seg = null;
        if (seg?.paso !== 'comentario') return null;
        try {
            const v = await this.valoracionService.registrar(seg.servicioId, e.clienteId, seg.nota, null);
            if (v.alerta) this._ofrecerAsesor(e, null, null, { servicioId: seg.servicioId });
            return `Registré tu calificación (${v.calificacion}). ¡Gracias!${v.alerta ? ' Si quieres que un asesor te contacte, escribe "asesor".' : ''}`;
        } catch (error) {
            if (error instanceof ErrorNegocio) return null;
            throw error;
        }
    }

    // ───────────── Revisión (HU 0505) ─────────────
    async _ofrecerRevision(e, s) {
        if (!s.requiere_revision || await this.revisionDAO.activaDeServicio(s.id)) return '';
        e.seg = { paso: 'ofrecerRevision', servicioId: s.id };
        return '\n\nEste servicio necesita una revisión. ¿Quieres programarla? (sí / no)';
    }

    async _seg_ofrecerRevision(e, mensaje, seg) {
        const r = siNo(mensaje);
        e.seg = null;
        if (r === 'si') return this._opciones(e, seg.servicioId, 0);
        return r === 'no' ? { texto: `Está bien. ${CUANDO_QUIERAS}` } : null;
    }

    async _programar_revision(e, mensaje) {
        const r = await this._elegirServicio(e, 'revision', mensaje, { filtro: (s) => s.requiere_revision });
        if (r) return r;
        const servicios = (await this.servicioDAO.listarPorCliente(e.clienteId)).filter((s) => s.estado !== 'Cancelada');
        if (servicios.length) return this._revisionDe(e, servicios.find((s) => s.estado === 'Finalizada') || servicios[0]);
        return null; // sin servicios, "una revisión" puede ser otra cosa: sigue el chat de siempre
    }

    _revisionDe(e, s) {
        return this._opciones(e, s.id, 0);
    }

    // HU 0505 CA-7: no corresponde, pero si la pide se le pasa a un asesor.
    async _conectarPorRevision(e, motivo, referencia) {
        await this.notificacionService.crearYEmitir('contacto_asesor', referencia, `${await this._quien(e)} pidió una revisión. ${motivo}`);
        return { texto: `${motivo} Ya le avisé a un asesor para que te ayude.` };
    }

    async _opciones(e, servicioId, semana, aviso = '') {
        const s = await this.servicioService.obtener(servicioId);
        let r;
        try {
            r = await this.revisionService.opciones(servicioId, e.clienteId, semana);
        } catch (error) {
            return this._noSePuede(e, error, s);
        }
        if (!r.horarios.length) {
            e.seg = null;
            this._ofrecerAsesor(e, s.numero, `quiere programar la revisión de ${s.numero} y no hay horarios.`, { pregunta: true });
            return { texto: `${aviso}No encontré más horarios libres. ¿Quieres que le avise a un asesor? (sí / no)` };
        }
        const opciones = elegirOpciones(r.horarios);
        e.seg = { paso: 'horario', servicioId, semana: r.semana, opciones };
        const titulo = r.semana > r.pedida ? 'Esa semana no hay horarios. Los más próximos son:' : 'Horarios libres para tu revisión:';
        return {
            texto: `${aviso}${titulo}\n${opciones.map((o, i) => `${i + 1}. ${fechaParaCliente(o.fechaHora)}, con ${o.tecnico}`).join('\n')}`
                + '\n\nEscribe el número de la opción, o "otra semana".',
        };
    }

    async _seg_horario(e, mensaje, seg) {
        const t = normalizar(mensaje);
        if (/\b(otra|siguiente|proxima) semana\b|\b(otros?|mas) (horarios?|opciones|fechas?|dias?)\b/.test(t)) return this._opciones(e, seg.servicioId, seg.semana + 1);
        if (pideAsesor(mensaje)) {
            e.seg = null;
            const s = await this.servicioService.obtener(seg.servicioId);
            return { texto: await this._avisar(e, { referencia: s.numero, motivo: `pidió ayuda para programar la revisión de ${s.numero}.` }) };
        }
        const opcion = /^(?:(?:la|el|opcion|numero|quiero|prefiero|mejor|si|ok|listo|dale|con)[,]?\s+)*(\d{1,2})[.!]*(?:[, ]+(?:por favor|porfa|porfavor|gracias|esta bien|me sirve|esa|ese))*[.!]*$/.exec(enNumero(t));
        if (opcion) {
            const elegida = seg.opciones[Number(opcion[1]) - 1];
            return elegida ? this._programar(e, seg, elegida) : { texto: `Elige una opción de 1 a ${seg.opciones.length}, o escribe "otra semana".` };
        }
        // También puede escribir el día y la hora.
        const fecha = leerFechaLibre(mensaje, this.reloj());
        if (fecha) return this._porFecha(e, seg, fecha);
        if (/^(no|nop|ninguno|ninguna|cancelar|despues|luego|ahora no|mejor no)\b/.test(t)) {
            e.seg = null;
            return { texto: `Está bien, no programé nada. ${CUANDO_QUIERAS}` };
        }
        if (siNo(mensaje) === 'si') return { texto: `Elige una opción de 1 a ${seg.opciones.length}, o escribe "otra semana".` };
        e.seg = null; // CA-9: no eligió, no se crea nada
        return { dejar: CUANDO_QUIERAS };
    }

    async _porFecha(e, seg, { dia, minutos }) {
        const r = await this.revisionService.enDia(seg.servicioId, e.clienteId, dia);
        const exacta = minutos === null ? null : r.find((h) => h.fechaHora === conHora(dia, minutos));
        if (exacta) return this._programar(e, seg, exacta);
        if (!r.length) return this._opciones(e, seg.servicioId, seg.semana, 'Ese día no hay horarios disponibles. ');
        seg.opciones = sinRepetirHora(r);
        return { texto: `${minutos === null ? 'Ese día hay estos horarios' : 'Esa hora no está disponible. Ese día hay estos horarios'}:\n${seg.opciones.map((o, i) => `${i + 1}. ${fechaParaCliente(o.fechaHora)}, con ${o.tecnico}`).join('\n')}\n\nEscribe el número de la opción, o "otra semana".` };
    }

    async _programar(e, seg, { tecnicoId, fechaHora }) {
        try {
            const r = await this.revisionService.programar(seg.servicioId, e.clienteId, { tecnicoId, fechaHora });
            e.seg = null;
            return { texto: `¡Listo! Tu revisión quedó programada.\nServicio: ${r.servicio} (${r.numero})\nFecha: ${fechaParaCliente(r.fecha_hora)}\nDirección: ${r.direccion}\nTécnico: ${r.tecnico}` };
        } catch (error) {
            if (error.codigo === 'HORARIO_OCUPADO') return this._opciones(e, seg.servicioId, seg.semana, 'Ese horario ya lo tomaron. ');
            return this._noSePuede(e, error, await this.servicioService.obtener(seg.servicioId));
        }
    }

    async _noSePuede(e, error, s) {
        if (!(error instanceof ErrorNegocio)) throw error;
        e.seg = null;
        if (error.codigo === 'NO_REQUIERE') return this._conectarPorRevision(e, 'Este servicio no requiere revisión.', s.numero);
        if (error.codigo === 'NO_FINALIZADO') return this._conectarPorRevision(e, 'La revisión se programa cuando el servicio finaliza.', s.numero);
        if (error.codigo === 'YA_HAY_REVISION') this._ofrecerAsesor(e, s.numero, `quiere cambiar o cancelar la revisión de ${s.numero}.`);
        return { texto: error.message };
    }
}

// "la primera" es la opción 1.
const ORDINALES = ['primer[ao]?', 'segund[ao]', 'tercer[ao]?', 'cuart[ao]', 'quint[ao]', 'sext[ao]', 'septim[ao]', 'octav[ao]'];
const enNumero = (t) => ORDINALES.reduce((x, patron, i) => x.replace(new RegExp(`\\b${patron}( opcion)?\\b`), String(i + 1)), t);

function sinRepetirHora(horarios) {
    const porHora = new Map();
    for (const h of horarios) if (!porHora.has(h.fechaHora)) porHora.set(h.fechaHora, h);
    return [...porHora.values()];
}

// Pocas opciones y repartidas: la primera de la mañana y la primera de la tarde de cada día.
function elegirOpciones(horarios) {
    const dias = new Map();
    for (const h of sinRepetirHora(horarios)) {
        const dia = h.fechaHora.slice(0, 10);
        const parte = h.fechaHora.slice(11) < '12:00' ? 'm' : 't';
        if (!dias.has(dia)) dias.set(dia, new Map());
        if (!dias.get(dia).has(parte)) dias.get(dia).set(parte, h);
    }
    return [...dias.values()].slice(0, DIAS_A_MOSTRAR).flatMap((d) => [...d.values()].slice(0, OPCIONES_POR_DIA));
}

module.exports = { FlujoSeguimiento, intencionClara, leerNota, numeroEscrito };
