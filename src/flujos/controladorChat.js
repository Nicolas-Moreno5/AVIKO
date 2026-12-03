// "Interceptar y dejar pasar": decide si un mensaje lo atiende un flujo nuevo o sigue por el camino de siempre.
// Ningún método lanza errores hacia app.js: si algo falla, el chat actual sigue igual.
const { crearServicios } = require('../services');
const { normalizar, siNo, recortar } = require('../services/textos');
const { serviciosPosibles } = require('../services/extractorReglas');
const { PREVIAS, POSTERIORES } = require('../services/seguimientoService');
const { FlujoSolicitud } = require('./flujoSolicitud');
const { FlujoSeguimiento, intencionClara } = require('./flujoSeguimiento');
const { FlujoDisponibilidad } = require('./flujoDisponibilidad');

const FINALIDAD = 'Gestión de solicitudes, cotizaciones y visitas técnicas (Ley 1581 de 2012)';

// Primer filtro sin IA: solo se consulta a la IA si el mensaje podría pedir un servicio.
const podriaPedirServicio = (t) => /\b(quier\w*|quisier\w*|necesit\w*|dese\w*|cotiz\w*|contrat\w*|solicit\w*|fumig\w*|interesa\w*|servicio|curso|me (pueden|podrian|ayudan))\b/.test(t)
    || serviciosPosibles(t).length > 0;
// Lo que la IA entiende solo vale si el mensaje habla de eso. Agendar visitas, el perfil y el historial siguen con el bot de siempre.
const TEMA = {
    consultar_estado: /\b(estado|solicitud\w*|servicios?|pedido|en que va|como va)\b/, pedir_instrucciones: /\b(instruccion\w*|antes|prepar\w*)\b/,
    pedir_recomendaciones: /\b(recomendacion\w*)\b/, valorar: /\b(calific\w*|valorar\w*|valoracion|resena|estrellas?)\b/, programar_revision: /\brevision\b/,
};
const esDelBotDeSiempre = (t) => /\b(historial|perfil|mis datos|evitar|prevenir|para que no)\b|\b(agend\w*|reserv\w*|program\w*)\b.{0,25}\b(visita|cita)\b/.test(t);
const quiereContinuar = (t) => /^(continuar|continuemos|continua|retomar|retomemos|sigamos|seguir)\b/.test(t);

class ControladorChat {
    constructor({ io, sesiones, servicios = crearServicios() }) {
        Object.assign(this, { io, sesiones, s: servicios });
        this.solicitudes = new FlujoSolicitud(servicios);
        this.seguimiento = new FlujoSeguimiento(servicios);
        this.disponibilidad = new FlujoDisponibilidad({ ...servicios, seguimientoCerrar: (e) => this.seguimiento.cerrar(e), preguntaDeSolicitud: (s) => this.solicitudes.preguntaActual(s) });
        this.estado = new Map(); // socket.id -> datos de esta conexión
        this.colas = new Map(); // un mensaje a la vez por cliente
    }

    // ───────────── Enganches que llama app.js ─────────────

    // Después de un registro correcto.
    alIdentificar(socket, datos) {
        return this._seguro('identificar', () => this._enCola(socket, async () => {
            const cliente = await this.s.clienteDAO.buscarPorTelefono(datos.telefono);
            if (!cliente) return;
            // El formulario no deja continuar sin marcar la casilla de autorización.
            await this._seguro('autorización', () => this.s.clienteDAO.registrarAutorizacion({ clienteId: cliente.id, telefono: cliente.telefono, finalidad: FINALIDAD }));
            const ingreso = await this._conectar(socket, cliente);
            const texto = await this._seguro('retomar', () => this._ofrecerRetomo(socket, cliente.id));
            if (texto) await this._responder(socket, texto);
            await this._pendientes(this._estado(socket), { recordar: ingreso });
        }));
    }

    // true = lo atendió un flujo nuevo. false = sigue el camino de siempre.
    async interceptar(socket, mensaje) {
        if (typeof mensaje !== 'string' || !mensaje.trim()) return false;
        const atendido = await this._seguro('mensaje', () => this._enCola(socket, async () => {
            const e = this._estado(socket);
            const antes = e.clienteId ? await this.s.solicitudService.enCurso(e.clienteId) : null;
            await this._seguro('guardar mensaje', () => this._guardarMensaje(socket, 'cliente', mensaje, antes?.id));
            const r = await this._decidir(socket, e, mensaje.trim(), antes);
            if (r.texto) {
                await this._responder(socket, r.texto, r.solicitudId);
                return true;
            }
            e.despues = r.despues || null;
            e.ultimaVisita = e.telefono ? (await this.s.agendaDAO.ultimaVisitaDe(e.telefono))?.id ?? 0 : null;
            return false;
        }));
        if (atendido === undefined) return await this._seguro('disponibilidad', () => this._sinBase(socket, mensaje)) === true; // HU 0401 CA-13
        return atendido === true;
    }

    // Después de que responde el bot de siempre.
    alResponderBot(socket, texto) {
        return this._seguro('respuesta', () => this._enCola(socket, async () => {
            const e = this.estado.get(socket.id);
            if (!e) return;
            await this._seguro('guardar respuesta', () => this._guardarMensaje(socket, 'bot', texto));
            await this._seguro('visita', () => this._marcarVisitaNueva(e));
            const { despues } = e;
            e.despues = null;
            if (despues) await this._responder(socket, despues);
        }));
    }

    alResponderAsesor(socketId, texto) {
        return this._seguro('asesor', async () => {
            const e = this.estado.get(socketId);
            if (!e) return;
            const actual = e.clienteId ? await this.s.solicitudService.enCurso(e.clienteId) : null;
            await this._guardarMensaje({ id: socketId }, 'asesor', texto, actual?.id);
        });
    }

    alDesconectar(socket) {
        return this._seguro('desconexión', () => this._enCola(socket, async () => {
            const e = this.estado.get(socket.id);
            this.estado.delete(socket.id);
            if (e?.seg) await this._seguro('valoración', () => this.seguimiento.cerrar(e));
            // Si tiene otra pestaña abierta, la solicitud sigue viva.
            if (e?.clienteId && !this._conectado(e.clienteId)) await this._abandonar(e.clienteId);
        }));
    }

    // El asesor cambió un servicio: si el cliente está conectado, le llega el mensaje de inmediato (HU 0501 y 0503 CA-1).
    // Devuelve 'enviado', 'pendiente' (le llegará cuando vuelva) o null si ese estado no manda nada.
    async alCambiarServicio(servicio) {
        const tipo = { Agendada: PREVIAS, Finalizada: POSTERIORES }[servicio.estado];
        if (!tipo) return null;
        const envio = await this._seguro('seguimiento', () => this._turno(servicio.cliente_id, () => this._enviarSeguimiento(servicio.id, tipo, servicio.cliente_id)));
        if (envio) return 'enviado';
        return this._conectado(servicio.cliente_id) ? null : 'pendiente'; // conectado y sin envío: ya lo tenía
    }

    // El asesor marcó que un servicio terminado necesita revisión (HU 0505 CA-1).
    alRequerirRevision(servicio) {
        return this._seguro('revisión', async () => {
            if (servicio.estado !== 'Finalizada' || !servicio.requiere_revision || await this.s.revisionDAO.activaDeServicio(servicio.id)) return;
            await this._turno(servicio.cliente_id, () => this._entregar(servicio.cliente_id,
                `Tu servicio de ${servicio.servicio} (${servicio.numero}) necesita una revisión. Para programarla, escribe "programar revisión".`));
        });
    }

    // ───────────── Seguimiento (Sprint 5) ─────────────

    // Entrega el mensaje una sola vez y, si el servicio terminó, pide calificarlo y ofrece la revisión.
    async _enviarSeguimiento(servicioId, tipo, clienteId, ocupado = false) {
        const envio = await this.s.seguimientoService.enviarAutomatico(servicioId, tipo, (texto) => this._entregar(clienteId, texto));
        if (envio && tipo === POSTERIORES) {
            await this._seguro('valoración', async () => {
                const conexiones = this._conexiones(clienteId);
                const enOtraCosa = ocupado || conexiones.some((e) => e.oferta || e.seg || e.identificando) || Boolean(await this.s.solicitudService.enCurso(clienteId));
                const texto = await this.seguimiento.ofrecerTrasFinalizar(conexiones, await this.s.servicioService.obtener(servicioId), enOtraCosa);
                if (texto) await this._entregar(clienteId, texto);
            });
        }
        return envio;
    }

    // Lo que quedó por entregar mientras el cliente no estaba, en orden y una sola vez cada cosa.
    async _pendientes(e, { recordar = false, ocupado = false } = {}) {
        // Se toma antes de enviar lo nuevo, para no recordar una valoración que se está pidiendo ahora mismo.
        const recordatorio = recordar ? await this._seguro('recordatorio', () => this.s.valoracionService.tomarRecordatorio(e.clienteId)) : null;
        const faltan = await this._seguro('pendientes', () => this.s.seguimientoService.pendientes(e.clienteId)) || [];
        for (const p of faltan) await this._seguro('pendiente', () => this._enviarSeguimiento(p.servicio_id, p.tipo, e.clienteId, ocupado));
        if (!recordatorio) return;
        await this._seguro('recordatorio', async () => this._responder(e.socket, await this.seguimiento.recordar(e, recordatorio, Boolean(ocupado || e.oferta || e.seg))));
    }

    async _incidente(e, mensaje, actual) {
        const dejar = actual ? null : await this._seguro('valoración', () => this.seguimiento.cerrar(e));
        const r = this._conIdentificacion(e, await this.seguimiento.incidente(e, mensaje), mensaje);
        if (!actual) return dejar ? { texto: `${r.texto}\n\n${dejar}` } : r;
        await this.s.solicitudService.abandonar(actual.id);
        return { texto: `${r.texto}\n\n${this._enPausa(actual)}`, solicitudId: actual.id };
    }

    // Si hacen falta los datos del cliente, deja anotado qué quería para seguir después.
    _conIdentificacion(e, r, mensaje) {
        if (!r.identificar) return r;
        e.identificando = { paso: 'datos', mensaje, motivo: r.identificar };
        return { texto: r.texto };
    }

    _enPausa(s) {
        return `Tu solicitud ${s.numero} quedó en pausa. Para seguir donde ibas, escribe "continuar".`;
    }

    // ───────────── Decisión ─────────────
    async _decidir(socket, e, mensaje, actual) {
        const t = normalizar(mensaje);
        const urgente = await this._seguro('incidente', () => this.seguimiento.esIncidente(mensaje, { soloClaros: Boolean(actual) }));
        if (urgente) return this._incidente(e, mensaje, actual);
        const disp = await this._seguro('disponibilidad', () => this.disponibilidad.atender(e, mensaje, actual)); // HU 0401
        if (disp?.cotizar) return this._pedirServicio(e, disp.cotizar, await this.s.asistenteIA.extraer(disp.cotizar));
        if (disp?.texto) return { texto: disp.texto, solicitudId: actual?.id };
        if (actual) return this._enSolicitud(e, actual, mensaje);
        if (e.oferta) {
            const r = await this._responderOferta(e, mensaje, t);
            if (r) return r;
        }
        if (e.identificando) {
            const r = await this._identificarEnChat(socket, e, mensaje);
            if (r) return r;
        }
        const r = await this.seguimiento.responder(e, mensaje);
        if (r?.texto) return r;
        const pedido = await this._pedido(e, mensaje, t);
        if (!r?.dejar) return pedido;
        return pedido.texto ? { ...pedido, texto: `${r.dejar}\n\n${pedido.texto}` } : { despues: r.dejar };
    }

    // Lo que el cliente pide por su cuenta.
    async _pedido(e, mensaje, t) {
        if (e.clienteId && quiereContinuar(t)) {
            const pendiente = await this.s.solicitudDAO.abandonadaRetomable(e.clienteId);
            if (pendiente) return this._retomar(e, pendiente.id);
        }
        const clara = esDelBotDeSiempre(t) ? null : intencionClara(mensaje);
        const r = clara && await this.seguimiento.atender(e, clara, mensaje);
        if (r) return this._conIdentificacion(e, r, mensaje);
        if (!podriaPedirServicio(t)) return {};
        const ia = await this.s.asistenteIA.extraer(mensaje);
        if (ia.intencion === 'solicitar_servicio') return this._pedirServicio(e, mensaje, ia);
        // HU 0301 CA-6: una consulta no crea solicitud.
        const s = this._esSeguimiento(ia.intencion, t) && await this.seguimiento.atender(e, ia.intencion, mensaje);
        return s ? this._conIdentificacion(e, s, mensaje) : {};
    }

    _esSeguimiento(intencion, t) {
        return Boolean(TEMA[intencion]?.test(t)) && !esDelBotDeSiempre(t);
    }

    async _pedirServicio(e, mensaje, ia) {
        if (!e.clienteId) {
            e.identificando = { paso: 'datos', mensaje, motivo: 'solicitud' };
            return { texto: 'Para crear tu solicitud necesito tu nombre y tu teléfono. Escríbelos en un solo mensaje, por ejemplo: "Ana Ruiz 3001234567".' };
        }
        const pendiente = await this.s.solicitudDAO.abandonadaRetomable(e.clienteId);
        if (pendiente) {
            e.oferta = { id: pendiente.id, mensaje };
            return { texto: this._textoOferta(pendiente) };
        }
        return this._nuevaSolicitud(e, mensaje, ia);
    }

    async _nuevaSolicitud(e, mensaje, ia) {
        const { solicitud, texto } = await this.solicitudes.iniciar(e.clienteId, mensaje, ia);
        await this._seguro('vincular', () => this.s.conversacionDAO.vincularSolicitud(e.conversacionId, solicitud.id));
        return { texto, solicitudId: solicitud.id };
    }

    async _enSolicitud(e, actual, mensaje) {
        const t = normalizar(mensaje);
        let intencion = intencionClara(mensaje);
        // "Necesito una revisión" dentro de una solicitud es parte de ella.
        if (['programar_revision', 'consultar_visita'].includes(intencion) && !/\bprogramar (la |mi |una )?revision\b/.test(t)) intencion = null;
        if (!intencion) {
            const r = await this.solicitudes.manejar(actual, mensaje);
            if (r.texto) return { texto: r.texto, solicitudId: actual.id };
            if (this._esSeguimiento(r.intencion, t)) intencion = r.intencion;
        }
        // HU 0301 CA-5: cambió de tema. Queda abandonada y responde el seguimiento o el bot de siempre.
        await this.s.solicitudService.abandonar(actual.id);
        const s = intencion && await this.seguimiento.atender(e, intencion, mensaje);
        return s ? { texto: `${s.texto}\n\n${this._enPausa(actual)}`, solicitudId: actual.id } : { despues: this._enPausa(actual) };
    }

    async _retomar(e, id) {
        const texto = await this.solicitudes.retomar(id);
        await this._seguro('vincular', () => this.s.conversacionDAO.vincularSolicitud(e.conversacionId, id));
        return { texto, solicitudId: id };
    }

    // Respuesta a "¿quieres retomarla?".
    async _responderOferta(e, mensaje, t) {
        const { oferta } = e;
        const r = quiereContinuar(t) ? 'si' : siNo(mensaje);
        if (!r) {
            e.oferta = null; // habló de otra cosa: no se insiste
            return null;
        }
        e.oferta = null;
        if (r === 'si') return this._retomar(e, oferta.id);
        await this.s.solicitudService.descartarRetomo(oferta.id);
        if (!oferta.mensaje) return { texto: 'De acuerdo, la dejamos así. ¿En qué te ayudo?' };
        return this._nuevaSolicitud(e, oferta.mensaje, await this.s.asistenteIA.extraer(oferta.mensaje)); // había pedido un servicio nuevo
    }

    // HU 0301 CA-3: pide nombre y teléfono, y la autorización, antes de crear la solicitud.
    async _identificarEnChat(socket, e, mensaje) {
        const id = e.identificando;
        if (id.paso === 'datos') {
            const tel = /(?:\+?57[\s-]?)?(3\d{2}[\s-]?\d{3}[\s-]?\d{4}|\d{7,10})\b/.exec(mensaje);
            const nombre = tel ? recortar(mensaje.replace(tel[0], ' ').replace(/\b(me llamo|mi nombre es|soy|mi|tel[eé]fono|celular|n[uú]mero|es|y)\b/gi, ' ').replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' '), 100) : '';
            if (!tel || nombre.length < 2) {
                if (id.intento) { // no quiso darlos: sigue el chat normal
                    e.identificando = null;
                    return null;
                }
                id.intento = true;
                return { texto: 'Me faltó un dato. Escribe tu nombre y tu teléfono en un solo mensaje, por ejemplo: "Ana Ruiz 3001234567".' };
            }
            Object.assign(id, { paso: 'autorizacion', nombre, telefono: tel[1].replace(/\D/g, '') });
            return { texto: `Gracias, ${nombre}. ¿Autorizas a Fumigaciones K.O. a tratar tus datos para gestionar solicitudes, cotizaciones y visitas (Ley 1581 de 2012)? (sí / no)` };
        }
        const r = siNo(mensaje);
        if (!r && !id.repetida) {
            id.repetida = true;
            return { texto: 'Necesito tu autorización para continuar. ¿Autorizas el uso de tus datos? (sí / no)' };
        }
        e.identificando = null;
        if (!r) return null; // habló de otra cosa: sigue el chat normal
        if (r === 'no') return { texto: 'Está bien. Sin tu autorización no puedo continuar con eso, pero puedo responder tus preguntas.' };

        const previo = await this.s.clienteDAO.buscarPorTelefono(id.telefono);
        // Saber un teléfono no basta para ver los datos de otra persona.
        if (previo && normalizar(previo.nombre).split(' ')[0] !== normalizar(id.nombre).split(' ')[0]) {
            return { texto: 'Ese teléfono está registrado con otro nombre. Revisa los datos o habla con un asesor.' };
        }
        const cliente = previo || await this.s.clienteDAO.crearSiNoExiste(id.nombre, id.telefono);
        await this._seguro('autorización', () => this.s.clienteDAO.registrarAutorizacion({ clienteId: cliente.id, telefono: cliente.telefono, finalidad: FINALIDAD }));
        await this._conectar(socket, cliente);
        const sesion = this.sesiones[socket.id];
        if (sesion) Object.assign(sesion, { nombre: cliente.nombre, telefono: cliente.telefono });
        await this._pendientes(e, { ocupado: true });
        if (id.motivo === 'incidente') {
            await this.seguimiento._guardarIncidente(e.clienteId, id.mensaje);
            return { texto: 'Gracias. El asesor ya tiene tus datos para llamarte.' };
        }
        if (id.motivo !== 'solicitud') return await this.seguimiento.atender(e, id.motivo, id.mensaje) || { texto: 'Gracias, ya te identifiqué. ¿En qué te ayudo?' };
        return this._pedirServicio(e, id.mensaje, await this.s.asistenteIA.extraer(id.mensaje));
    }

    // ───────────── Apoyo ─────────────
    _estado(socket) {
        if (!this.estado.has(socket.id)) this.estado.set(socket.id, { socket, clienteId: null, telefono: null, conversacionId: null, oferta: null, identificando: null, despues: null, seg: null, avisoAsesor: null });
        return this.estado.get(socket.id);
    }

    // Manda el texto a todas las pestañas abiertas del cliente. false si no tiene ninguna.
    async _entregar(clienteId, texto) {
        const conexiones = this._conexiones(clienteId);
        for (const e of conexiones) await this._responder(e.socket, texto);
        return conexiones.length > 0;
    }

    _conexiones(clienteId) {
        return [...this.estado.values()].filter((e) => e.clienteId === clienteId);
    }

    _conectado(clienteId) {
        return this._conexiones(clienteId).length > 0;
    }

    async _conectar(socket, cliente) {
        const yaEstaba = this._conectado(cliente.id);
        const e = this._estado(socket);
        if (e.clienteId && e.clienteId !== cliente.id) Object.assign(e, { conversacionId: null, oferta: null, seg: null, avisoAsesor: null, huboIncidente: false });
        Object.assign(e, { clienteId: cliente.id, telefono: cliente.telefono });
        await this._seguro('conversación', async () => {
            if (e.conversacionId) await this.s.conversacionDAO.identificar(e.conversacionId, cliente.id, cliente.telefono);
            else e.conversacionId = (await this.s.conversacionDAO.abrir({ clienteId: cliente.id, telefono: cliente.telefono })).id;
        });
        // Quedó en curso porque el servidor se apagó: cuenta como abandonada.
        if (!yaEstaba) await this._abandonar(cliente.id);
        return !yaEstaba; // true si es un ingreso nuevo
    }

    async _abandonar(clienteId) {
        const s = await this.s.solicitudService.enCurso(clienteId);
        if (s) await this.s.solicitudService.abandonar(s.id);
    }

    async _ofrecerRetomo(socket, clienteId) {
        const s = await this.s.solicitudService.ofrecerRetomo(clienteId);
        if (!s) return null;
        this._estado(socket).oferta = { id: s.id };
        return this._textoOferta(s);
    }

    _textoOferta(s) {
        return `Tienes una solicitud sin terminar (${s.numero}${s.plaga ? `: ${s.plaga}` : ''}). ¿Quieres retomarla? (sí / no)`;
    }

    // Igual que hoy responde el bot en app.js: mismo evento y mismo registro para el administrador.
    async _responder(socket, texto, solicitudId) {
        const sesion = this.sesiones[socket.id];
        if (sesion) sesion.mensajes.push({ remitente: 'bot', texto });
        socket.emit('bot message', texto);
        if (sesion) this.io.emit('actualizar_chat', { userId: socket.id, sesion });
        await this._seguro('guardar respuesta', () => this._guardarMensaje(socket, 'bot', texto, solicitudId));
    }

    async _guardarMensaje(socket, rol, contenido, solicitudId) {
        const e = this._estado(socket);
        if (!e.conversacionId) e.conversacionId = (await this.s.conversacionDAO.abrir({ clienteId: e.clienteId, telefono: e.telefono })).id;
        await this.s.conversacionDAO.agregarMensaje({ conversacionId: e.conversacionId, solicitudId, rol, contenido: recortar(contenido, 8000) });
    }

    // Si el bot acaba de guardar una visita con [AGENDAR_VISITA], el servicio pasa a "Agendada".
    async _marcarVisitaNueva(e) {
        if (!e.clienteId || e.ultimaVisita === null || e.ultimaVisita === undefined) return;
        const visita = await this.s.agendaDAO.ultimaVisitaDe(e.telefono);
        const nueva = visita && visita.id > e.ultimaVisita;
        e.ultimaVisita = null;
        const servicio = nueva && await this.s.servicioService.agendarDesdeVisita(e.clienteId, visita);
        if (servicio) await this._enviarSeguimiento(servicio.id, PREVIAS, e.clienteId); // HU 0501 CA-1
    }

    // Los mensajes de una misma persona se atienden en orden, aunque lleguen juntos.
    _enCola(socket, tarea) {
        return this._turno(this.estado.get(socket.id)?.clienteId ?? socket.id, tarea);
    }

    _turno(clave, tarea) {
        const turno = (this.colas.get(clave) || Promise.resolve()).then(tarea, tarea);
        const fin = turno.catch(() => {});
        this.colas.set(clave, fin);
        fin.then(() => { if (this.colas.get(clave) === fin) this.colas.delete(clave); });
        return turno;
    }

    async _seguro(donde, tarea) {
        try {
            return await tarea();
        } catch (error) {
            console.error(`⚠️ Flujos nuevos (${donde}):`, error.message);
            return undefined;
        }
    }
}

// Si la base de datos falla, una consulta de horarios recibe un aviso claro en vez de horarios sin revisar (HU 0401 CA-13).
ControladorChat.prototype._sinBase = async function sinBase(socket, mensaje) {
    const texto = this.disponibilidad.sinBase(this.estado.get(socket.id), mensaje);
    if (texto) await this._responder(socket, texto);
    return Boolean(texto);
};

const crearControladorChat = (opciones) => new ControladorChat(opciones);

module.exports = { ControladorChat, crearControladorChat };
