// "Interceptar y dejar pasar": decide si un mensaje lo atiende un flujo nuevo o sigue por el camino de siempre.
// Ningún método lanza errores hacia app.js: si algo falla, el chat actual sigue igual.
const { crearServicios } = require('../services');
const { normalizar, siNo, recortar } = require('../services/textos');
const { serviciosPosibles } = require('../services/extractorReglas');
const { PREVIAS, POSTERIORES } = require('../services/seguimientoService');
const { FlujoSolicitud } = require('./flujoSolicitud');

const FINALIDAD = 'Gestión de solicitudes, cotizaciones y visitas técnicas (Ley 1581 de 2012)';

// Primer filtro sin IA: solo se consulta a la IA si el mensaje podría pedir un servicio.
const podriaPedirServicio = (t) => /\b(quier\w*|quisier\w*|necesit\w*|dese\w*|cotiz\w*|contrat\w*|solicit\w*|fumig\w*|interesa\w*|servicio|curso|me (pueden|podrian|ayudan))\b/.test(t)
    || serviciosPosibles(t).length > 0;
const quiereContinuar = (t) => /^(continuar|continuemos|continua|retomar|retomemos|sigamos|seguir)\b/.test(t);

class ControladorChat {
    constructor({ io, sesiones, servicios = crearServicios() }) {
        Object.assign(this, { io, sesiones, s: servicios });
        this.solicitudes = new FlujoSolicitud(servicios);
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
            await this._conectar(socket, cliente);
            const texto = await this._ofrecerRetomo(socket, cliente.id);
            if (texto) await this._responder(socket, texto);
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
            // Si tiene otra pestaña abierta, la solicitud sigue viva.
            if (e?.clienteId && !this._conectado(e.clienteId)) await this._abandonar(e.clienteId);
        }));
    }

    // El asesor cambió un servicio: si el cliente está conectado, le llega el mensaje de inmediato (HU 0501 y 0503 CA-1).
    // Devuelve 'enviado', 'pendiente' (le llegará cuando vuelva) o null si ese estado no manda nada.
    async alCambiarServicio(servicio) {
        const tipo = { Agendada: PREVIAS, Finalizada: POSTERIORES }[servicio.estado];
        if (!tipo) return null;
        const envio = await this._seguro('seguimiento', () => this.s.seguimientoService.enviarAutomatico(servicio.id, tipo, (texto) => this._entregar(servicio.cliente_id, texto)));
        if (envio) return 'enviado';
        return this._conectado(servicio.cliente_id) ? null : 'pendiente'; // conectado y sin envío: ya lo tenía
    }

    // ───────────── Decisión ─────────────
    async _decidir(socket, e, mensaje, actual) {
        const t = normalizar(mensaje);
        if (actual) return this._enSolicitud(actual, mensaje);
        if (e.oferta) {
            const r = await this._responderOferta(e, mensaje, t);
            if (r) return r;
        }
        if (e.identificando) {
            const r = await this._identificarEnChat(socket, e, mensaje);
            if (r) return r;
        }
        if (e.clienteId && quiereContinuar(t)) {
            const pendiente = await this.s.solicitudDAO.abandonadaRetomable(e.clienteId);
            if (pendiente) return this._retomar(e, pendiente.id);
        }
        if (!podriaPedirServicio(t)) return {};
        const ia = await this.s.asistenteIA.extraer(mensaje);
        if (ia.intencion !== 'solicitar_servicio') return {}; // HU 0301 CA-6: una consulta no crea solicitud
        return this._pedirServicio(e, mensaje, ia);
    }

    async _pedirServicio(e, mensaje, ia) {
        if (!e.clienteId) {
            e.identificando = { paso: 'datos', mensaje };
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

    async _enSolicitud(actual, mensaje) {
        const r = await this.solicitudes.manejar(actual, mensaje);
        if (r.texto) return { texto: r.texto, solicitudId: actual.id };
        // HU 0301 CA-5: cambió de tema. Queda abandonada y responde el bot de siempre.
        await this.s.solicitudService.abandonar(actual.id);
        return { despues: `Tu solicitud ${actual.numero} quedó en pausa. Para seguir donde ibas, escribe "continuar".` };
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
        if (r === 'no') return { texto: 'Está bien. Sin tu autorización no puedo crear la solicitud, pero puedo responder tus preguntas.' };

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
        return this._pedirServicio(e, id.mensaje, await this.s.asistenteIA.extraer(id.mensaje));
    }

    // ───────────── Apoyo ─────────────
    _estado(socket) {
        if (!this.estado.has(socket.id)) this.estado.set(socket.id, { socket, clienteId: null, telefono: null, conversacionId: null, oferta: null, identificando: null, despues: null });
        return this.estado.get(socket.id);
    }

    // Manda el texto a todas las pestañas abiertas del cliente. false si no tiene ninguna.
    async _entregar(clienteId, texto) {
        const sockets = [...this.estado.values()].filter((e) => e.clienteId === clienteId).map((e) => e.socket);
        for (const socket of sockets) await this._responder(socket, texto);
        return sockets.length > 0;
    }

    _conectado(clienteId) {
        return [...this.estado.values()].some((e) => e.clienteId === clienteId);
    }

    async _conectar(socket, cliente) {
        const yaEstaba = this._conectado(cliente.id);
        const e = this._estado(socket);
        if (e.clienteId && e.clienteId !== cliente.id) Object.assign(e, { conversacionId: null, oferta: null });
        Object.assign(e, { clienteId: cliente.id, telefono: cliente.telefono });
        await this._seguro('conversación', async () => {
            if (e.conversacionId) await this.s.conversacionDAO.identificar(e.conversacionId, cliente.id, cliente.telefono);
            else e.conversacionId = (await this.s.conversacionDAO.abrir({ clienteId: cliente.id, telefono: cliente.telefono })).id;
        });
        // Quedó en curso porque el servidor se apagó: cuenta como abandonada.
        if (!yaEstaba) await this._abandonar(cliente.id);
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
        if (visita && visita.id > e.ultimaVisita) await this.s.servicioService.agendarDesdeVisita(e.clienteId, visita);
        e.ultimaVisita = null;
    }

    // Los mensajes de una misma persona se atienden en orden, aunque lleguen juntos.
    _enCola(socket, tarea) {
        const clave = this.estado.get(socket.id)?.clienteId ?? socket.id;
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

const crearControladorChat = (opciones) => new ControladorChat(opciones);

module.exports = { ControladorChat, crearControladorChat };
