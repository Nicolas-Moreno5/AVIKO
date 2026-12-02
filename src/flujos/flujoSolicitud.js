// Sprint 3: conversación de la solicitud de servicio. El avance se guarda en la base (estado y paso),
// así que se puede retomar aunque el cliente cierre el chat.
const { NO_SABE, normalizar, tipoInmueble, nivelProblema, noSabe, siNo, recortar } = require('../services/textos');
const { serviciosPosibles } = require('../services/extractorReglas');
const { faltantes, resumen } = require('../services/solicitudService');
const { pareceIncidente } = require('../services/incidenteService');
const { ADVERTENCIA, rango } = require('../services/tarifaService');

const MAX_INTENTOS = 3; // después de tres respuestas que no se entienden, el dato queda en "No sabe"

const PLAGA = {
    cucarachas: 'Cucarachas', roedores: 'Roedores', insectos: 'Insectos', preventivo: 'Control preventivo',
    tanques: 'Limpieza de tanques', curso: 'Curso de manipulación de alimentos',
};

const PREGUNTAS = {
    ubicacion: '¿En qué localidad de Bogotá o municipio es el servicio?',
    direccion: '¿Cuál es la dirección del servicio?',
    tipo_inmueble: '¿Qué tipo de inmueble es: hogar, local comercial, restaurante, bodega, industria u otro?',
    plaga: '¿Qué plaga o servicio necesitas? Por ejemplo: cucarachas, roedores, insectos, control preventivo, limpieza de tanques o curso de manipulación de alimentos.',
    nivel: '¿El problema es leve, moderado o severo?',
    sanitario: '¿Tienes un requerimiento o una auditoría sanitaria? (sí / no)',
    corregir: '¿Qué dato corrijo: ubicación, dirección, tipo de inmueble, plaga o nivel?',
    corregir_plaga: '¿Qué plaga o servicio es? Si prefieres, escribe "asesor" y le paso tu caso.',
    franja: '¿Qué día y horario prefieres para la visita? Atendemos de lunes a sábado, de 8:00 a. m. a 6:00 p. m.',
};

// Pasos que tienen sentido en cada estado. Si el guardado no corresponde (p. ej. se cayó el servidor), se recalcula.
const PASOS = {
    'Iniciada': ['confirmar_direccion', 'ubicacion', 'direccion', 'tipo_inmueble', 'plaga', 'plaga_aclarar', 'nivel', 'sanitario', 'resumen', 'corregir'],
    'En recopilación': ['resumen', 'corregir'],
    'Clasificada': ['confirmar_clasificacion', 'corregir_plaga', 'nivel'],
    'Cotizada': ['aceptar'],
    'Requiere evaluación': ['franja', 'aceptar'],
};

const util = (valor) => (valor && !/^pendiente$/i.test(valor.trim()) ? valor.trim() : null);
const diceCuando = (t) => /\b(manana|tarde|medio ?dia|lunes|martes|miercoles|jueves|viernes|sabado|hoy|semana|am|pm|a\.? ?m|p\.? ?m|cualquier\w*|temprano|cuando (quieran|puedan|sea))\b|\d/.test(normalizar(t));
const pareceDireccion = (t) => /\d|\b(calle|carrera|cra|avenida|diagonal|transversal|autopista|vereda|finca|barrio|conjunto|edificio|manzana|lote|kilometro)\b/.test(normalizar(t));
const esPregunta = (t) => /[?¿]/.test(t) || /^(que|cual|cuales|cuanto|cuanta|como|donde|por que|quien|a que hora|tienen|hacen|atienden)\b/.test(normalizar(t));
const hablaDePrecio = (t) => /\b(precios?|cuant[oa]s?\b(?! (tiempo|dura|demora|tarda|hora|dia|persona|tecnico|ambiente))|costos?|cuestan?|cobr\w+|valor|vale|cotizacion|tarifas?|plata|dinero|presupuesto|car[oa]|barat[oa])\b/.test(normalizar(t));
const pideAsesor = (t) => /\b(asesor|humano)\b|\b(hablar|comuni\w+)\b.*\b(persona|alguien|agente)\b/.test(normalizar(t));
const quiereCancelar = (t) => /\b(cancelar|cancela|cancelo|cancelala|ya no quiero|dejalo asi|no quiero seguir)\b/.test(normalizar(t));
const agendaVisita = (t) => /\b(agendar|agendame|programar|reservar)\b.*\b(visita|cita)\b/.test(normalizar(t));
// "Sí, pero cambia la dirección" no es un sí.
const conCambio = (t) => /\b(pero|cambi\w*|corri[gj]\w*|excepto|menos|salvo)\b/.test(normalizar(t));
const afirma = (t) => siNo(t) === 'si' && !conCambio(t);
const niega = (t) => siNo(t) === 'no';

class FlujoSolicitud {
    constructor({ solicitudService, clienteDAO, catalogoDAO, cotizacionDAO, coberturaService, asistenteIA, notificacionService }) {
        Object.assign(this, { solicitudService, clienteDAO, catalogoDAO, cotizacionDAO, coberturaService, asistenteIA, notificacionService });
    }

    // Crea la solicitud, da la bienvenida una sola vez y hace la primera pregunta (HU 0301 CA-4).
    async iniciar(clienteId, mensaje, datosIA) {
        const { solicitud, nueva } = await this.solicitudService.iniciar(clienteId);
        if (!nueva) return { solicitud, texto: await this.preguntaActual(solicitud) };
        const previos = await this._datosDelPrimerMensaje(mensaje, datosIA);
        const saludo = `¡Con gusto! Abrí tu solicitud ${solicitud.numero}. Te haré unas preguntas cortas.`;
        if (previos.fuera) return { solicitud, texto: await this._fueraDeCobertura(solicitud) };
        const s = await this.solicitudService.guardarDatos(solicitud.id, previos.campos);
        return { solicitud, texto: `${saludo}\n\n${await this._avanzar(s)}` };
    }

    async retomar(id) {
        const s = await this.solicitudService.retomar(id);
        return `Retomemos tu solicitud ${s.numero}.\n\n${await this.preguntaActual(s)}`;
    }

    // Devuelve { texto } si este flujo atendió el mensaje, o { cambioDeTema: true } si el cliente habla de otra cosa.
    async manejar(s, mensaje) {
        if (quiereCancelar(mensaje)) {
            await this.solicitudService.cancelar(s.id, 'cancelada por el cliente');
            return { texto: `Listo, cancelé tu solicitud ${s.numero}. Si necesitas otra, escríbeme.` };
        }
        if (pideAsesor(mensaje)) return { texto: await this._avisarAsesor(s) };
        if (pareceIncidente(mensaje)) return { cambioDeTema: true }; // lo urgente va primero
        if (agendaVisita(mensaje) && s.estado !== 'Requiere evaluación') return { cambioDeTema: true };

        // En una evaluación no se muestra ningún precio (RN-13), ni siquiera si lo preguntan.
        if (hablaDePrecio(mensaje) && !siNo(mensaje)) {
            if (s.estado === 'Requiere evaluación') return { texto: `En tu caso, el valor lo define el técnico en la visita.\n\n${await this.preguntaActual(s)}` };
            if (s.estado === 'Cotizada') return { texto: await this.preguntaActual(s) };
        }

        const paso = await this._pasoDe(s);
        const ctx = { s, mensaje, paso, ia: null, pregunta: await this.preguntaActual(s) };
        // Solo se consulta a la IA cuando hace falta, y una vez por mensaje.
        ctx.leer = async () => (ctx.ia ||= await this.asistenteIA.extraer(mensaje, { pregunta: ctx.pregunta }));

        if (esPregunta(mensaje)) {
            const ia = await ctx.leer();
            if (['consulta_informativa', 'consultar_estado'].includes(ia.intencion)) return { cambioDeTema: true, intencion: ia.intencion };
        }
        const texto = await this[`_en_${paso}`](ctx);
        if (texto) return { texto };
        await ctx.leer();
        if (this._otroTema(ctx)) return { cambioDeTema: true, intencion: ctx.ia.intencion };
        return { texto: await this._noEntendi(ctx) };
    }

    // Texto de la pregunta pendiente. Sirve para repetirla y para retomar.
    async preguntaActual(s) {
        const paso = await this._pasoDe(s);
        if (PREGUNTAS[paso]) return PREGUNTAS[paso];
        if (paso === 'confirmar_direccion') {
            const c = await this.clienteDAO.buscarPorId(s.cliente_id);
            const tipo = tipoInmueble(c.tipo_inmueble);
            return `En tu perfil tengo: ${[c.direccion, c.ubicacion, tipo].filter(Boolean).join(', ')}. ¿El servicio es en esa misma dirección? (sí / no)`;
        }
        if (paso === 'plaga_aclarar') {
            const opciones = (s.datos.candidatos || []).map((c) => PLAGA[c]);
            return `Puede ser más de una opción: ${opciones.join(' o ')}. ¿Cuál es la principal?`;
        }
        if (paso === 'resumen') return `Este es el resumen de tu solicitud:\n${resumen(s).map((x) => `• ${x}`).join('\n')}\n\n¿Es correcto? Responde sí, o dime qué corregir.`;
        if (paso === 'confirmar_clasificacion') {
            return `Servicio sugerido: ${s.servicio || 'evaluación presencial'}.\nEs una orientación: no reemplaza el diagnóstico técnico. ¿Corresponde a tu caso? (sí / no)`;
        }
        if (paso === 'aceptar') return this._oferta(s);
        throw new Error(`Paso desconocido: ${paso}`);
    }

    async _pasoDe(s) {
        return (PASOS[s.estado] || []).includes(s.paso) ? s.paso : this._siguientePaso(s);
    }

    // ───────────── Pasos ─────────────
    async _en_confirmar_direccion({ s, mensaje }) {
        const c = await this.clienteDAO.buscarPorId(s.cliente_id);
        if (afirma(mensaje)) {
            const cob = await this.coberturaService.verificar(c.ubicacion);
            if (cob.resultado === 'fuera') return this._fueraDeCobertura(s);
            const campos = { direccion: c.direccion };
            if (!s.tipo_inmueble && tipoInmueble(c.tipo_inmueble)) campos.tipo_inmueble = tipoInmueble(c.tipo_inmueble);
            if (cob.resultado === 'cubierta') campos.ubicacion = cob.zona;
            return this._avanzar(await this._guardar(s, campos, { direccion_confirmada: true }));
        }
        if (niega(mensaje) || (await this.coberturaService.verificar(mensaje)).resultado !== 'desconocida') {
            const nuevo = await this._guardar(s, { direccion: null, ubicacion: null }, { otra_direccion: true });
            const t = await this._ponerUbicacion(nuevo, mensaje);
            return t || this._avanzar(nuevo);
        }
        return null;
    }

    async _en_ubicacion({ s, mensaje }) {
        const t = await this._ponerUbicacion(s, mensaje);
        if (t) return t;
        if (noSabe(mensaje)) return this._avanzar(await this._guardar(s, { ubicacion: NO_SABE }, { direccion_confirmada: true }));
        return null;
    }

    async _en_direccion({ s, mensaje }) {
        if (noSabe(mensaje)) return this._avanzar(await this._guardar(s, { direccion: 'Por confirmar' }));
        if (siNo(mensaje) || esPregunta(mensaje) || mensaje.trim().length < 5 || !pareceDireccion(mensaje)) return null;
        return this._avanzar(await this._guardar(s, { direccion: mensaje }));
    }

    async _en_tipo_inmueble(ctx) {
        const { s, mensaje } = ctx;
        const exacto = /^otros?$/.test(normalizar(mensaje)) ? 'Otro' : tipoInmueble(mensaje) || (noSabe(mensaje) ? NO_SABE : null);
        const tipo = exacto || (await ctx.leer()).tipo_inmueble || ((await ctx.leer()).no_sabe ? NO_SABE : null);
        return tipo ? this._avanzar(await this._guardar(s, { tipo_inmueble: tipo })) : null;
    }

    async _en_plaga(ctx) {
        const { s, mensaje } = ctx;
        let posibles = serviciosPosibles(mensaje);
        if (!posibles.length && !noSabe(mensaje)) {
            const ia = await ctx.leer();
            posibles = ia.candidatos;
            if (!posibles.length && ia.no_sabe) return this._ponerPlagaNoSabe(s);
        }
        if (posibles.length === 1) return this._ponerPlaga(s, posibles[0], mensaje);
        if (posibles.length > 1) return this._preguntar(await this._guardar(s, { descripcion_plaga: mensaje }, { candidatos: posibles }), 'plaga_aclarar');
        return noSabe(mensaje) ? this._ponerPlagaNoSabe(s) : null;
    }

    async _en_plaga_aclarar(ctx) {
        const { s, mensaje } = ctx;
        if (noSabe(mensaje)) return this._ponerPlagaNoSabe(s);
        let posibles = serviciosPosibles(mensaje);
        if (posibles.length !== 1) {
            const ia = await ctx.leer();
            if (ia.servicio_codigo) posibles = [ia.servicio_codigo];
            else if (ia.no_sabe) return this._ponerPlagaNoSabe(s);
        }
        return posibles.length === 1 ? this._ponerPlaga(s, posibles[0], s.descripcion_plaga || mensaje) : null;
    }

    async _en_nivel(ctx) {
        const { s, mensaje } = ctx;
        const nivel = nivelProblema(mensaje) || (noSabe(mensaje) ? NO_SABE : null)
            || (await ctx.leer()).nivel || ((await ctx.leer()).no_sabe ? NO_SABE : null);
        if (!nivel) return null;
        const nuevo = await this._guardar(s, { nivel });
        return s.estado === 'Clasificada' ? this._reclasificar(nuevo, nuevo.servicio_codigo) : this._avanzar(nuevo);
    }

    async _en_sanitario({ s, mensaje }) {
        const r = siNo(mensaje);
        if (!r && !noSabe(mensaje)) return null;
        return this._avanzar(await this._guardar(s, { requerimiento_sanitario: r === 'si' }));
    }

    async _en_resumen(ctx) {
        const { s, mensaje } = ctx;
        if (afirma(mensaje)) {
            const confirmada = s.estado === 'En recopilación' ? s : await this.solicitudService.confirmarResumen(s.id);
            const clasificada = await this.solicitudService.clasificar(s.id, { servicioCodigo: confirmada.servicio_codigo, plaga: confirmada.plaga });
            // Sin servicio definido no hay nada que confirmar: va directo a evaluación (RN-07).
            return clasificada.servicio_codigo ? this._preguntar(clasificada, 'confirmar_clasificacion') : this._decidir(clasificada);
        }
        return this._corregir(ctx);
    }

    async _en_corregir(ctx) {
        return this._corregir(ctx);
    }

    async _en_confirmar_clasificacion(ctx) {
        const { s, mensaje } = ctx;
        if (afirma(mensaje)) return this._decidir(s);
        const t = await this._en_corregir_plaga(ctx, { soloSiEsClaro: true });
        if (t) return t;
        return niega(mensaje) ? this._preguntar(s, 'corregir_plaga') : null;
    }

    async _en_corregir_plaga(ctx, { soloSiEsClaro = false } = {}) {
        const { s, mensaje } = ctx;
        let posibles = serviciosPosibles(mensaje);
        if (!posibles.length && !soloSiEsClaro) posibles = (await ctx.leer()).candidatos;
        if (posibles.length !== 1) {
            return !soloSiEsClaro && posibles.length > 1 ? `¿Cuál es la principal: ${posibles.map((c) => PLAGA[c]).join(' o ')}?` : null;
        }
        if (posibles[0] === s.servicio_codigo && niega(mensaje)) return null;
        return this._reclasificar(await this._guardar(s, { descripcion_plaga: mensaje }), posibles[0]);
    }

    async _en_franja({ s, mensaje }) {
        if (niega(mensaje) && !diceCuando(mensaje)) return this._rechazar(s);
        if (/\bdomingos?\b/.test(normalizar(mensaje))) return `Los domingos no atendemos. ${PREGUNTAS.franja}`;
        const franja = noSabe(mensaje) ? 'Cualquier horario' : diceCuando(mensaje) ? mensaje : null;
        if (!franja || esPregunta(mensaje)) return null;
        return this._preguntar(await this._guardar(s, { franja_preferida: franja }), 'aceptar');
    }

    async _en_aceptar(ctx) {
        const { s, mensaje } = ctx;
        if (s.estado === 'Requiere evaluación' && diceCuando(mensaje) && !afirma(mensaje)) return this._en_franja(ctx); // cambió el horario
        let r = conCambio(mensaje) ? null : siNo(mensaje);
        if (!r && !conCambio(mensaje) && !esPregunta(mensaje)) r = (await ctx.leer()).respuesta;
        if (r === 'no') return this._rechazar(s);
        if (r !== 'si') return null;
        const { solicitud } = await this.solicitudService.aceptar(s.id);
        return `¡Listo! Tu solicitud quedó registrada con el número ${solicitud.numero}. Un asesor ya la puede ver.\n\n`
            + 'El siguiente paso es agendar la visita. Para hacerlo, escribe "quiero agendar una visita".';
    }

    // ───────────── Avance ─────────────
    async _siguientePaso(s) {
        if (s.estado === 'En recopilación') return 'resumen';
        if (s.estado === 'Clasificada') return 'confirmar_clasificacion';
        if (s.estado === 'Cotizada') return 'aceptar';
        if (s.estado === 'Requiere evaluación') return s.franja_preferida ? 'aceptar' : 'franja';

        const { otra_direccion: otra, direccion_confirmada: confirmada } = s.datos;
        if (!otra && !confirmada && !s.direccion && s.ubicacion !== NO_SABE) {
            const c = await this.clienteDAO.buscarPorId(s.cliente_id);
            if (util(c.ubicacion) && util(c.direccion)) {
                const zona = s.ubicacion ? (await this.coberturaService.verificar(c.ubicacion)).zona : null;
                if (!s.ubicacion || zona === s.ubicacion) return 'confirmar_direccion';
            }
        }
        if (!s.ubicacion) return 'ubicacion';
        if (!s.direccion && s.ubicacion !== NO_SABE) return 'direccion';
        const falta = faltantes(s)[0];
        if (falta) return falta;
        if (['Restaurante', 'Industria'].includes(s.tipo_inmueble) && s.requerimiento_sanitario === null) return 'sanitario'; // RN-09 y RN-13
        return 'resumen';
    }

    async _avanzar(s) {
        return this._preguntar(s, await this._siguientePaso(s));
    }

    async _preguntar(s, paso) {
        return this.preguntaActual(await this._guardar(s, { paso }, { intentos: 0 }));
    }

    _guardar(s, campos, datos) {
        return this.solicitudService.guardarDatos(s.id, datos ? { ...campos, datos: { ...s.datos, ...datos } } : campos);
    }

    async _ponerUbicacion(s, mensaje) {
        const cob = await this.coberturaService.verificar(mensaje);
        if (cob.resultado === 'cubierta') return this._avanzar(await this._guardar(s, { ubicacion: cob.zona }));
        if (cob.resultado === 'fuera') return this._fueraDeCobertura(s);
        if (cob.resultado === 'ambigua') {
            await this._guardar(s, { paso: 'ubicacion' });
            return cob.candidatas.length ? `¿Cuál de estas es: ${cob.candidatas.join(' o ')}?` : PREGUNTAS.ubicacion;
        }
        return null;
    }

    _ponerPlagaNoSabe(s) {
        return this._guardar(s, { plaga: NO_SABE, servicio_codigo: null }).then((n) => this._avanzar(n));
    }

    async _ponerPlaga(s, codigo, descripcion) {
        return this._avanzar(await this._guardar(s, { plaga: PLAGA[codigo], servicio_codigo: codigo, descripcion_plaga: descripcion }));
    }

    async _fueraDeCobertura(s) {
        await this.solicitudService.cancelar(s.id, 'fuera de cobertura', 'sistema');
        return `Por ahora no llegamos a esa zona, así que no puedo continuar con la solicitud ${s.numero}. Atendemos en: ${await this._zonas()}.`;
    }

    async _zonas() {
        return (await this.catalogoDAO.zonasCobertura()).map((z) => z.zona).join(', ');
    }

    async _reclasificar(s, codigo) {
        try {
            const c = await this.solicitudService.clasificar(s.id, { servicioCodigo: codigo, plaga: PLAGA[codigo] });
            return await this._preguntar(c, 'confirmar_clasificacion');
        } catch (error) {
            if (error.codigo !== 'DATOS_INCOMPLETOS') throw error;
            return this._preguntar(await this._guardar(s, { servicio_codigo: codigo, plaga: PLAGA[codigo], nivel: null }), 'nivel');
        }
    }

    async _decidir(s) {
        const { solicitud } = await this.solicitudService.decidir(s.id);
        return this._avanzar(solicitud).then((texto) => (solicitud.estado === 'Cotizada' ? texto
            : `Tu caso necesita una visita de evaluación porque ${solicitud.motivo_decision}.\n\n${texto}`));
    }

    async _oferta(s) {
        if (s.estado === 'Requiere evaluación') return `Visita de evaluación en el horario que prefieres: ${s.franja_preferida}. ¿Aceptas la visita? (sí / no)`;
        const q = await this.cotizacionDAO.deSolicitud(s.id);
        const valor = rango({ minimo: q.valor_minimo, maximo: q.valor_maximo, unidad: q.unidad });
        return `Servicio: ${s.servicio}\nValor estimado: ${valor}\nIncluye: ${q.alcance}\n${ADVERTENCIA}\n\n¿Aceptas la cotización? (sí / no)`;
    }

    async _rechazar(s) {
        await this.solicitudService.cancelar(s.id, s.estado === 'Cotizada' ? 'el cliente no aceptó la cotización' : 'el cliente no aceptó la visita');
        return `Entendido, cancelé la solicitud ${s.numero}. Si cambias de opinión, escríbeme.`;
    }

    async _avisarAsesor(s) {
        if (!s.datos.asesor_avisado) {
            await this.notificacionService.crearYEmitir('contacto_asesor', s.numero, `${s.cliente} pidió hablar con un asesor durante la solicitud ${s.numero}.`);
            s = await this._guardar(s, {}, { asesor_avisado: true });
        }
        return `Ya le avisé a un asesor. Mientras te escribe, podemos seguir.\n\n${await this.preguntaActual(s)}`;
    }

    // HU 0302 CA-6: corrige lo que el cliente diga. Si solo nombra el dato, lo vuelve a preguntar.
    async _corregir(ctx) {
        const { s, mensaje } = ctx;
        const t = normalizar(mensaje);
        const campos = {};
        const datos = { intentos: 0 };

        const cob = await this.coberturaService.verificar(mensaje);
        if (cob.resultado === 'fuera') return this._fueraDeCobertura(s);
        if (cob.resultado === 'cubierta' && cob.zona !== s.ubicacion) {
            Object.assign(campos, { ubicacion: cob.zona, direccion: null });
            datos.otra_direccion = true;
        }
        const tipo = tipoInmueble(mensaje);
        if (tipo && tipo !== s.tipo_inmueble) campos.tipo_inmueble = tipo;
        const posibles = serviciosPosibles(mensaje);
        if (posibles.length === 1 && posibles[0] !== s.servicio_codigo) Object.assign(campos, { plaga: PLAGA[posibles[0]], servicio_codigo: posibles[0], descripcion_plaga: mensaje });
        const nivel = nivelProblema(mensaje);
        if (nivel && nivel !== s.nivel) campos.nivel = nivel;
        const direccion = /\bdirecci[oó]n\b.*?\b(?:es|a|por)\b:?\s+(.{5,})$/i.exec(mensaje);
        if (direccion) campos.direccion = direccion[1];

        if (!Object.keys(campos).length) {
            // Nombró un dato sin decir el nuevo valor.
            if (/\b(ubicacion|localidad|municipio)\b/.test(t)) {
                Object.assign(campos, { ubicacion: null, direccion: null });
                datos.otra_direccion = true;
            } else if (/\bdireccion\b/.test(t)) {
                campos.direccion = null;
                datos.otra_direccion = true;
            } else if (/\binmueble\b/.test(t)) campos.tipo_inmueble = null;
            else if (/\b(plaga|servicio)\b/.test(t)) Object.assign(campos, { plaga: null, servicio_codigo: null });
            else if (/\b(nivel|problema)\b/.test(t)) campos.nivel = null;
            else if (niega(mensaje) || conCambio(mensaje)) return this._preguntar(s, 'corregir');
            else return null;
        }
        if ('tipo_inmueble' in campos) campos.requerimiento_sanitario = null;
        return this._avanzar(await this._guardar(s, campos, datos));
    }

    async _datosDelPrimerMensaje(mensaje, ia) {
        const campos = {};
        const t = normalizar(mensaje);
        // El lugar vale solo si está escrito en el mensaje.
        const lugar = ia.ubicacion && t.includes(normalizar(ia.ubicacion)) ? ia.ubicacion : mensaje;
        const cob = await this.coberturaService.verificar(lugar);
        if (cob.resultado === 'cubierta') campos.ubicacion = cob.zona;
        if (cob.resultado === 'fuera' && lugar !== mensaje) return { fuera: true, campos };
        if (ia.direccion && t.includes(normalizar(ia.direccion)) && /\d/.test(ia.direccion)) campos.direccion = ia.direccion;
        if (ia.tipo_inmueble) campos.tipo_inmueble = ia.tipo_inmueble;
        if (ia.servicio_codigo) Object.assign(campos, { plaga: PLAGA[ia.servicio_codigo], servicio_codigo: ia.servicio_codigo, descripcion_plaga: mensaje });
        if (ia.nivel) campos.nivel = ia.nivel;
        if (ia.area && t.includes(normalizar(ia.area))) campos.area = recortar(ia.area, 100);
        if (ia.requerimiento_sanitario && /\b(auditoria|sanitari[oa]|sanidad|secretaria de salud|invima)\b/.test(t)) campos.requerimiento_sanitario = true;
        return { campos };
    }

    _otroTema({ ia, mensaje, paso }) {
        // Un lugar suelto ("candelaria") es una respuesta, aunque la IA crea que es una consulta.
        if (['ubicacion', 'confirmar_direccion'].includes(paso) && !esPregunta(mensaje) && mensaje.trim().split(/\s+/).length <= 4) return false;
        return Boolean(ia) && (['consulta_informativa', 'consultar_estado', 'pedir_instrucciones', 'pedir_recomendaciones', 'reporta_incidente', 'valorar', 'programar_revision'].includes(ia.intencion)
            || (ia.intencion === 'otro' && esPregunta(mensaje)));
    }

    // HU 0302 CA-4: aclaración puntual. Tras varios intentos, el dato queda en "No sabe" y se sigue.
    async _noEntendi({ s, paso, pregunta }) {
        const intentos = (s.datos.intentos || 0) + 1;
        if (intentos >= MAX_INTENTOS) {
            if (paso === 'ubicacion') return this._fueraDeCobertura(s);
            if (paso === 'plaga' || paso === 'plaga_aclarar') return `No te preocupes, lo revisa el técnico.\n\n${await this._ponerPlagaNoSabe(s)}`;
            if (['tipo_inmueble', 'nivel'].includes(paso)) {
                const n = await this._guardar(s, { [paso]: NO_SABE });
                return `No te preocupes, lo revisa el técnico.\n\n${await (s.estado === 'Clasificada' ? this._reclasificar(n, n.servicio_codigo) : this._avanzar(n))}`;
            }
        }
        await this._guardar(s, {}, { intentos });
        if (paso === 'ubicacion') return `No reconozco ese lugar. Atendemos en: ${await this._zonas()}.\n\n${PREGUNTAS.ubicacion}`;
        return `No te entendí bien.\n\n${pregunta}`;
    }
}

module.exports = { FlujoSolicitud };
