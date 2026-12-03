// HU 0401: conversación para consultar la disponibilidad. Solo consulta: no reserva ni crea citas.
// Lo que AVIKO está esperando del cliente vive en `e.disp` (por conexión), igual que `e.seg` en el seguimiento.
const { SIN_VISITA, MAX_OPCIONES, ATENCION } = require('../config/agenda');
const { normalizar, siNo, noSabe, recortar } = require('../services/textos');
const { serviciosPosibles } = require('../services/extractorReglas');
const { diaParaCliente, franjaParaCliente } = require('../services/disponibilidad/formato');
const { intencionClara } = require('./flujoSeguimiento');

const MAX_FALLOS = 2; // CA-14
const NOMBRES = { cucarachas: 'cucarachas', roedores: 'roedores', insectos: 'insectos', preventivo: 'control preventivo', tanques: 'limpieza de tanques', curso: 'curso de manipulación de alimentos' };
const ORDINALES = ['primer', 'segund', 'tercer', 'cuart', 'quint'];

const PEDIR_SERVICIO = '¿Para qué servicio es? Cucarachas, roedores, insectos, control preventivo, limpieza de tanques o curso de manipulación de alimentos.';
const PEDIR_ZONA = '¿En qué localidad de Bogotá o municipio de Cundinamarca sería la visita?';
const PEDIR_FECHA = '¿Qué día prefieres? Por ejemplo: "el viernes en la tarde".';
const NO_RESERVA = 'Ver los horarios no los reserva: al agendar se revisa de nuevo que sigan libres.';
const COMO_ELEGIR = 'Escribe el número que prefieres, "más opciones" u "otra fecha".';
const PASOS = '¿Qué sigue? Puedes ver "otra fecha", preguntar por "servicios" o "cobertura", o hablar con un "asesor".';
const AVISAR = '¿Quieres que le avise a un asesor? (sí / no)';
const PRECIO = 'El valor depende del diagnóstico.';
const SIN_AGENDA = `En este momento no puedo verificar la disponibilidad, así que no te muestro horarios. ${AVISAR}`;
const AGENDAR = 'Todavía no está reservado. Para reservarlo falta el paso de agendar: escribe "quiero agendar una visita".';

// ───────────── Qué está diciendo el cliente ─────────────
const esPregunta = (t) => /[?¿]/.test(t) || /^(que|cual|cuales|cuando|cuanto|como|donde|a que|para cuando|tienen|tienes|hay|habra|pueden|podrian|puede|me pueden)\b/.test(t);
const pideAsesor = (t) => /\b(asesor\w*|humano)\b|\b(hablar|comuni\w+)\b.*\b(persona|alguien|agente)\b/.test(t);
const pideOtra = (t) => /\b(otras? (fechas?|horas?)|otros? dias?|ningun\w*|no me (sirve\w*|queda\w*))\b|^(es[aoe]s? no|no,? otr[oa]|otr[oa])\b/.test(t);
const hablaDePrecio = (t) => /\b(precios?|cuanto (cuesta|vale|cobran|sale|es|me sale)|que (precio|valor|costo)|costos?|cuestan?|cobran?|tarifas?|presupuesto)\b/.test(t);
const ordenaAgendar = (t) => /\b(agend\w+|reserv\w+|program\w+|separ\w+)\b/.test(t) && !/\b(que (dias?|horarios?|horas?|fechas?)|cuando|a que hora|para cuando|disponib\w+|sin agendar)\b/.test(t);
const otroTema = (t) => /\b(cotiz\w+|contrat\w+|mi perfil|perfil|historial|mis datos|continuar|cancelar mi|reprogramar|evitar|prevenir)\b/.test(t) || /^(ver |consultar |los |las |la )*(servicios|cobertura|zonas)\b/.test(t);
const cierra = (t) => /^((no|ok|okay|listo|vale|perfecto|bueno|si),? )?(muchas |mil )?(gracias|nada mas|eso es todo|chao|adios|hasta luego)\b|^(cancelar?|dejalo asi|olvidalo|ya no|salir)\b/.test(t);

const URGE = /\b(urgent\w*|urgencia|emergencia|hoy mismo|ya mismo|ahora mismo|de inmediato|inmediatamente|se me (lleno|llenaron)|infestacion (muy )?(grave|severa|fuerte)|fuera de control|no da(n)? espera)\b/;
const esUrgente = (t) => URGE.test(t) && !/\bno (es|hay|tengo|tiene)( tan| ninguna| una)? (urgent\w*|urgencia|emergencia|afan)\b/.test(t);
// Sin una consulta en curso, además debe pedir que vayan o decir que es para hoy.
const urgeVisita = (t) => esUrgente(t) && (/\b(hoy|ya mismo|ahora mismo|inmediat\w+)\b/.test(t) || /\b(venir|vengan|vayan|ir|visita\w*|cita|tecnico|fumig\w+|atiendan|atender)\b/.test(t));

const COSA = '(citas?|visitas?|cupos?|horarios?|horas|dias?|fechas?|turnos?|agenda|espacios?|disponibilidad)';
const PATRONES = [
    new RegExp(`\\b(tienen|tienes|hay|habra|tendran|manejan|quedan?|que|cuales|cual)\\b.{0,20}\\b${COSA}\\b.{0,30}\\b(disponibles?|libres?|tienen|hay|para|en|pueden|podrian|vienen|van|quedan)\\b`),
    new RegExp(`\\b(tienen|tienes|hay|habra|tendran|quedan?)\\b.{0,15}\\b(citas?|visitas?|cupos?|agenda|turnos?|espacios?|disponibilidad|horarios?)\\b`),
    /\bque (dias?|fechas?|horarios?|horas?) (hay|tienen|manejan|puedo|me (dan|ofrecen))\b/,
    /\b(cuando|que dias?|que fechas?|que horas?|a que horas?|para cuando)\b.{0,30}\b(pueden|podrian|podran|puede|podria|me pueden)\b.{0,15}\b(venir|ir|visitar\w*|pasar|atender\w*|fumigar\w*|llegar|hacer\w*|mandar|enviar)\b/,
    /\b(cuando|que dias?|para cuando)\b.{0,15}\b(vendrian|irian|vienen|van|tienen)\b/,
    /\b(consultar|ver|saber|mirar|conocer|revisar|dime|decirme|muestrame|mostrarme)\b.{0,20}\b(disponibilidad|horarios|fechas|agenda|cupos|dias (libres|disponibles))\b/,
    /\bque (dias?|horarios?|fechas?)\b.{0,25}\b(agendar|reservar|programar)\b/,
    /^(la )?disponibilidad\b|\bdisponibilidad (de|para|en|el|la)\b|^horarios (disponibles|libres)/,
];
// Pide que vayan y dice cuándo: "necesito que vayan la próxima semana", "¿pueden venir el viernes?".
const PIDE_QUE_VAYAN = /\b(necesito|quiero|quisiera|requiero|me gustaria)\b.{0,15}\bque (vengan|vayan|me visiten|pasen)\b|\b(pueden|podrian|puede|podria|es posible|sera que)\b.{0,15}\b(venir|ir|visitar\w*|pasar|atender\w*|fumigar\w*|vengan|vayan)\b/;
const NO_ES_CONSULTA = /\b(mi|mis|tu|su) (visita|cita|tecnico|servicio|revision)\b|\b(reprogram\w*|cancel\w*|aplaz\w*|confirm\w*)\b|\bhorarios? de (atencion|oficina|trabajo)|\b(atienden|abren|cierran|trabajan)\b|\bcuant[oa]s? (dias|horas|visitas)\b|\bcada cuanto\b|\b(tengo|mi) disponibilidad\b|\brevision\b|\b(producto|veneno|quimico|garantia|dura|demora|efecto|regresar|volver)\w*\b/;

class FlujoDisponibilidad {
    constructor(s) {
        this.s = s;
    }

    // { texto } si lo atendió, { cotizar } si hay que pasar a la cotización, null si el mensaje no es de este flujo.
    async atender(e, mensaje, actual = null) {
        const t = normalizar(mensaje);
        if (e.disp?.clienteId && e.disp.clienteId !== e.clienteId) e.disp = null; // entró otra persona
        // Después de la consulta AVIKO preguntó otra cosa (calificar, retomar…): esa pregunta va primero.
        if (e.disp && (e.seg || e.oferta || e.identificando)) e.disp.paso = 'pausa';
        if (e.disp && e.disp.paso !== 'pausa') {
            const d = e.disp;
            const yaInterrumpido = d.interrumpido;
            const r = await this._continuar(e, d, mensaje, t, actual);
            if (r && !(yaInterrumpido && r.noEntendi)) {
                d.interrumpido = false;
                return r;
            }
            // Una pregunta suelta la responde el bot de siempre, y AVIKO sigue esperando su respuesta una vez más.
            if (/[?¿]/.test(mensaje) && !yaInterrumpido && !ordenaAgendar(t) && !otroTema(t)) d.interrumpido = true;
            else d.paso = 'pausa'; // habló de otra cosa
        }
        if (e.disp?.opciones?.length && this._pideMas(t)) return this._mas(e, e.disp, actual);
        const urgente = urgeVisita(t) && !NO_ES_CONSULTA.test(t.replace(/\bservicio\b/g, ''));
        if (!urgente && !this.esConsulta(e, t, actual)) return null;
        // Si estaba dejando una nota, se guarda lo que ya respondió.
        const dejar = e.seg ? await this.s.seguimientoCerrar(e) : null;
        Object.assign(e, { oferta: null, identificando: null, avisoAsesor: null });
        const r = await this._empezar(e, mensaje, t, actual, urgente);
        return dejar && r?.texto ? { texto: `${dejar}\n\n${r.texto}` } : r;
    }

    esConsulta(e, t, actual) {
        if (/horario|revision/i.test(e?.seg?.paso || '') || intencionClara(t) || NO_ES_CONSULTA.test(t) || ordenaAgendar(t)) return false;
        const pide = PATRONES.some((p) => p.test(t));
        // En medio de una solicitud, "en la tarde" es una respuesta. Solo cuenta si de verdad pregunta.
        if (actual) return pide && (esPregunta(t) || /^(ver|consultar|quiero (ver|saber|consultar))\b/.test(t));
        return pide || (PIDE_QUE_VAYAN.test(t) && !this.s.ctrlInterpretacion.interpretar(t).nada);
    }

    // Respuesta cuando no hay base de datos (CA-13).
    sinBase(e, mensaje) {
        const t = normalizar(mensaje);
        const enCurso = e?.disp && e.disp.paso !== 'pausa';
        return enCurso || this.esConsulta(e, t, null) ? SIN_AGENDA.replace(AVISAR, `Intenta en unos minutos o comunícate con nosotros: ${ATENCION}`) : null;
    }

    // ───────────── Empezar ─────────────
    async _empezar(e, mensaje, t, actual, urgente) {
        const previo = e.disp;
        e.disp = { clienteId: e.clienteId, paso: 'inicio', servicio: null, zona: null, preferencia: {}, pendiente: null, opciones: [], offset: 0, fallos: 0, texto: mensaje };
        const d = e.disp;
        d.conPrecio = hablaDePrecio(t);
        return this._cuidado(e, d, async () => {
            await this._tomarDatos(d, mensaje);
            if (urgente || esUrgente(t)) {
                await this._completarParaResumen(e, d, actual, previo);
                return this._derivarUrgencia(e, d, mensaje);
            }
            if (previo && !d.servicio && !d.zona && previo.zona) Object.assign(d, { servicio: previo.servicio, zona: previo.zona }); // sigue hablando de lo mismo
            if (!d.zona && !d.fuera && (!d.servicio || !SIN_VISITA.includes(d.servicio))) {
                const s = await this._solicitudRelacionada(e, actual);
                if (s && (!d.servicio || d.servicio === s.servicio)) {
                    Object.assign(d, { paso: 'confirmarSolicitud', propuesta: s });
                    return { texto: `¿Es para tu solicitud ${s.numero}, de ${NOMBRES[s.servicio]} en ${s.zona}? (sí / no)` };
                }
            }
            return this._avanzar(e, d, actual);
        }, actual);
    }

    // Anota el servicio, el lugar y la preferencia que diga el mensaje. Devuelve qué encontró.
    async _tomarDatos(d, mensaje, { preferencia = true } = {}) {
        const hallado = {};
        const posibles = serviciosPosibles(mensaje);
        if (posibles.length === 1) {
            hallado.servicio = posibles[0] !== d.servicio;
            d.servicio = posibles[0];
            d.candidatos = null;
        } else if (posibles.length > 1) {
            d.candidatos = posibles;
            d.servicio = null;
            hallado.servicio = true;
        }
        const c = await this.s.zonaCobertura.verificarCobertura(mensaje);
        if (c.resultado === 'cubierta') {
            hallado.zona = c.zona !== d.zona;
            Object.assign(d, { zona: c.zona, fuera: false, ambigua: null });
        } else if (c.resultado === 'fuera') {
            hallado.zona = true;
            Object.assign(d, { zona: null, fuera: true, ambigua: null });
        } else if (c.resultado === 'ambigua' && c.candidatas.length) {
            hallado.zona = true;
            Object.assign(d, { zona: null, fuera: false, ambigua: c.candidatas });
        }
        if (preferencia) {
            const p = this.s.ctrlInterpretacion.interpretar(mensaje);
            if (p.ambiguo) Object.assign(d, { pendiente: p.pendiente, pregunta: p.pregunta });
            else if (!p.nada) Object.assign(d, { preferencia: p.preferencia, pendiente: null, pregunta: null });
            hallado.fecha = !p.nada;
        }
        return hallado;
    }

    // Solicitud del módulo 3 de la que puede estar hablando: la que está llenando o la última sin visita.
    async _solicitudRelacionada(e, actual) {
        if (!e.clienteId) return null;
        let s = actual;
        if (!s) {
            const servicios = await this.s.servicioDAO.listarPorCliente(e.clienteId);
            const sinVisita = servicios.find((x) => ['Registrada', 'Pendiente de programación'].includes(x.estado) && x.solicitud_id);
            s = sinVisita ? await this.s.solicitudDAO.buscarPorId(sinVisita.solicitud_id) : null;
        }
        if (!s?.servicio_codigo || !s.ubicacion || SIN_VISITA.includes(s.servicio_codigo)) return null;
        const c = await this.s.zonaCobertura.verificarCobertura(s.ubicacion);
        return c.resultado === 'cubierta' ? { numero: s.numero, servicio: s.servicio_codigo, zona: c.zona } : null;
    }

    // Pide lo que falte, de a un dato por mensaje. Cuando está todo, consulta la agenda.
    async _avanzar(e, d, actual) {
        if (!d.servicio) {
            d.paso = 'servicio';
            return { texto: d.candidatos?.length > 1 ? `¿Para cuál servicio: ${d.candidatos.map((c) => NOMBRES[c]).join(' o ')}?` : PEDIR_SERVICIO };
        }
        if (SIN_VISITA.includes(d.servicio)) {
            this._registrar(e, d, 'sin_visita');
            return this._ofrecerAsesor(d, 'Curso de manipulación de alimentos', 'El curso de manipulación de alimentos no se agenda como visita: nuestro personal programa las fechas.');
        }
        if (d.fuera) {
            this._registrar(e, d, 'sin_cobertura');
            return this._ofrecerAsesor(d, 'Consulta sin cobertura', 'Por ahora no llegamos a ese lugar, así que no tengo horarios para mostrarte.');
        }
        if (!d.zona) {
            if (d.ambigua) {
                const texto = `¿Cuál de estos lugares es: ${d.ambigua.join(' o ')}?`;
                Object.assign(d, { paso: 'zona', ambigua: null });
                return { texto };
            }
            const c = e.clienteId && !d.otraZona ? await this.s.clienteDAO.buscarPorId(e.clienteId) : null;
            const guardada = [c?.direccion, c?.ubicacion].filter((x) => x && !/^pendiente$/i.test(x.trim()));
            if (c && guardada.length === 2) {
                Object.assign(d, { paso: 'confirmarZona', registrada: c.ubicacion });
                return { texto: `¿La visita es en tu dirección registrada (${guardada.join(', ')}) o en otra?` };
            }
            d.paso = 'zona';
            return { texto: PEDIR_ZONA };
        }
        if (d.pregunta) return this._preguntarFecha(e, d, d.pregunta); // CA-07: aclarar antes de consultar
        return this._consultar(e, d, actual);
    }

    // ───────────── Seguir la conversación ─────────────
    async _continuar(e, d, mensaje, t, actual) {
        d.texto = mensaje;
        return this._cuidado(e, d, async () => {
            if (esUrgente(t)) {
                await this._tomarDatos(d, mensaje, { preferencia: false });
                await this._completarParaResumen(e, d, actual, null);
                return this._derivarUrgencia(e, d, mensaje);
            }
            if (pideAsesor(t)) return this._derivar(e, d, d.motivoAsesor || 'Consulta de disponibilidad', mensaje);
            if (ordenaAgendar(t) || otroTema(t) || intencionClara(mensaje)) return null;
            if (cierra(t)) return this._cerrar(e, 'Con gusto. Si necesitas más, escríbeme.', actual);
            if (hablaDePrecio(t) && d.paso !== 'precio') return this._precio(d);
            return this[`_en_${d.paso}`](e, d, mensaje, t, actual);
        }, actual);
    }

    async _en_confirmarSolicitud(e, d, mensaje, t, actual) {
        const { servicio, zona } = d.propuesta;
        const hallado = await this._tomarDatos(d, mensaje);
        if (siNo(mensaje) === 'si' && !hallado.servicio && !hallado.zona) Object.assign(d, { servicio, zona });
        else if (siNo(mensaje) === 'no' || hallado.servicio || hallado.zona) {
            if (hallado.servicio && !hallado.zona && siNo(mensaje) === 'si') d.zona = zona;
        } else if (hallado.fecha) Object.assign(d, { servicio, zona });
        else return esPregunta(t) ? null : this._otraVez(d, `No te entendí. ¿Es para tu solicitud de ${NOMBRES[servicio]} en ${zona}? (sí / no)`, 'confirmar el servicio');
        return this._avanzar(e, d, actual);
    }

    async _en_servicio(e, d, mensaje, t, actual) {
        const hallado = await this._tomarDatos(d, mensaje);
        if (!hallado.servicio) {
            if (esPregunta(t) && !hallado.zona && !hallado.fecha) return null;
            const ia = await this.s.asistenteIA.extraer(mensaje, { pregunta: PEDIR_SERVICIO });
            if (ia.servicio_codigo) d.servicio = ia.servicio_codigo;
            else if (ia.candidatos.length > 1) d.candidatos = ia.candidatos;
            else if (!hallado.zona && !hallado.fecha) return this._otraVez(d, noSabe(mensaje) ? 'Cuéntame qué has visto. Por ejemplo: cucarachas, excrementos, hormigas…' : `No te entendí. ${PEDIR_SERVICIO}`, 'saber qué servicio necesita');
        }
        d.intentos = 0;
        return this._avanzar(e, d, actual);
    }

    async _en_confirmarZona(e, d, mensaje, t, actual) {
        const hallado = await this._tomarDatos(d, mensaje);
        if (!hallado.zona && !d.zona && !d.fuera) {
            if (/\b(otr[oa]|diferente|distint[oa])\b/.test(t) || siNo(mensaje) === 'no') d.otraZona = true;
            else if (siNo(mensaje) === 'si' || /\b(registrada|misma|mi (casa|direccion)|esa|ahi)\b/.test(t)) await this._usarRegistrada(d);
            else return esPregunta(t) ? null : this._otraVez(d, 'No te entendí. ¿Es en tu dirección registrada? (sí / no)', 'confirmar la ubicación');
        }
        d.intentos = 0;
        return this._avanzar(e, d, actual);
    }

    async _usarRegistrada(d) {
        const c = await this.s.zonaCobertura.verificarCobertura(d.registrada);
        if (c.resultado === 'cubierta') d.zona = c.zona;
        else if (c.resultado === 'fuera') d.fuera = true;
        else d.otraZona = true; // la ubicación guardada no dice la localidad: se pregunta
    }

    async _en_zona(e, d, mensaje, t, actual) {
        const hallado = await this._tomarDatos(d, mensaje);
        if (!hallado.zona && !d.zona) {
            if (esPregunta(t)) return null;
            return this._otraVez(d, `No reconozco ese lugar. ${PEDIR_ZONA}`, 'confirmar la cobertura', 'No pude confirmar que lleguemos a ese lugar, así que no te muestro horarios.');
        }
        d.intentos = 0;
        return this._avanzar(e, d, actual);
    }

    async _en_fecha(e, d, mensaje, t, actual) {
        if (d.opcionDudosa && (/\bopcion\b/.test(t) || new RegExp(`^(la )?(numero )?${d.opcionDudosa}$`).test(t))) return this._elegir(e, d, d.opcionDudosa, actual);
        if (this._pideMas(t) && d.opciones.length && d.hayMas) return this._mas(e, d, actual);
        const hallado = await this._tomarDatos(d, mensaje, { preferencia: false });
        const p = this.s.ctrlInterpretacion.interpretar(mensaje, { pendiente: d.pendiente });
        if (p.ambiguo) return this._preguntarFecha(e, d, p.pregunta, p.pendiente);
        if (p.preferencia) return this._buscar(e, d, p.preferencia, actual);
        if (hallado.servicio || hallado.zona) return this._avanzar(e, d, actual);
        if (siNo(mensaje) === 'no' && !d.pendiente) return this._cerrar(e, 'Está bien.', actual);
        if (noSabe(mensaje)) return this._buscar(e, d, {}, actual);
        if (siNo(mensaje) === 'si' && !d.pendiente) return { texto: PEDIR_FECHA };
        if (/[?¿]/.test(mensaje) && !d.pendiente) return null; // preguntó otra cosa
        return { ...this._preguntarFecha(e, d, `No entendí la fecha. ${PEDIR_FECHA}`, d.pendiente), noEntendi: true };
    }

    async _en_opciones(e, d, mensaje, t, actual) {
        if (this._pideMas(t)) return this._mas(e, d, actual);
        const numero = /^(?:(?:quiero|prefiero|elijo|me sirve) )?(?:la|el) ultim[oa]( opcion)?[.!]*$/.test(t) ? d.opciones.length : this._numero(t);
        if (numero) return this._elegir(e, d, numero, actual);
        // "El 5" puede ser la opción 5 o el día 5.
        const elDia = /^(?:para )?el (\d{1,2})\.?$/.exec(t);
        const p = this.s.ctrlInterpretacion.interpretar(mensaje);
        if (elDia && p.ambiguo && Number(elDia[1]) <= d.opciones.length && p.pendiente.opciones) {
            d.opcionDudosa = Number(elDia[1]);
            return this._preguntarFecha(e, d, `¿Quieres la opción ${elDia[1]}, o te refieres al ${p.pendiente.opciones.map((f) => diaParaCliente(f, false)).join(' o al ')}?`, p.pendiente);
        }
        const hallado = await this._tomarDatos(d, mensaje, { preferencia: false });
        if (p.ambiguo) return this._preguntarFecha(e, d, p.pregunta, p.pendiente);
        if (p.preferencia) {
            // Si solo cambia la hora, se mantiene el día que ya había pedido.
            const soloHora = !['fecha', 'diaSemana', 'semana', 'desde', 'hasta', 'fechaInexistente'].some((k) => k in p.preferencia) && Object.keys(p.preferencia).length;
            const { hora, jornada, horaDesde, horaHasta, ...dia } = d.preferencia;
            return this._buscar(e, d, soloHora ? { ...dia, ...p.preferencia } : p.preferencia, actual);
        }
        if (hallado.servicio || hallado.zona) return this._avanzar(e, d, actual);
        if (pideOtra(t) || siNo(mensaje) === 'no') return this._pedirOtraFecha(d);
        if (siNo(mensaje) === 'si') return { texto: d.elegido ? AGENDAR : COMO_ELEGIR };
        return null;
    }

    async _en_asesor(e, d, mensaje, t, actual) {
        const hallado = await this._tomarDatos(d, mensaje);
        if (hallado.servicio || hallado.zona || hallado.fecha) {
            if (hallado.servicio) d.fuera = d.fuera && !hallado.zona;
            d.fallos = 0;
            return this._avanzar(e, d, actual);
        }
        if (siNo(mensaje) === 'si') return this._derivar(e, d, d.motivoAsesor, mensaje);
        if (siNo(mensaje) === 'no') return this._cerrar(e, 'Está bien.', actual);
        return pideOtra(t) && d.servicio && d.zona ? this._pedirOtraFecha(d) : null;
    }

    // Ya se le avisó a un asesor. Si quiere, puede seguir mirando horarios.
    async _en_avisado(e, d, mensaje, t, actual) {
        if (/^(ver |quiero ver )?(los )?horarios\b/.test(t)) return this._avanzar(e, Object.assign(d, { preferencia: {}, pregunta: null, pendiente: null }), actual);
        const hallado = await this._tomarDatos(d, mensaje);
        return hallado.fecha || (hallado.servicio && hallado.zona) ? this._avanzar(e, d, actual) : null;
    }

    async _en_precio(e, d, mensaje, t, actual) {
        const r = siNo(mensaje);
        if (r === 'si') {
            d.paso = 'pausa';
            if (actual) return { texto: await this._cierreSolicitud(actual, 'Sigamos con tu solicitud') };
            return { cotizar: `quiero cotizar ${NOMBRES[d.servicio] || ''}`.trim() };
        }
        d.paso = d.pasoPrevio;
        if (r === 'no') return { texto: d.opciones.length ? `Está bien. ${COMO_ELEGIR}` : 'Está bien. ¿En qué más te ayudo?' };
        return hablaDePrecio(t) ? this._precio(d) : this[`_en_${d.paso}`](e, d, mensaje, t, actual);
    }

    // ───────────── Fechas ─────────────
    // CA-14: a la segunda vez que no se entiende, deja de insistir.
    _preguntarFecha(e, d, pregunta, pendiente = d.pendiente) {
        d.fallos += 1;
        Object.assign(d, { paso: 'fecha', pendiente, pregunta: null });
        if (d.fallos < MAX_FALLOS) return { texto: pregunta };
        Object.assign(d, { pendiente: null, opcionDudosa: null });
        this._registrar(e, d, 'fecha_no_entendida');
        return this._ofrecerAsesor(d, 'No se entendió la fecha', 'No logré entender la fecha. Un asesor te puede ayudar mejor.');
    }

    _pedirOtraFecha(d) {
        Object.assign(d, { paso: 'fecha', pendiente: null, opcionDudosa: null });
        return { texto: PEDIR_FECHA };
    }

    _buscar(e, d, preferencia, actual) {
        Object.assign(d, { preferencia, pendiente: null, pregunta: null, opcionDudosa: null, fallos: 0 });
        return this._avanzar(e, d, actual);
    }

    // ───────────── Mostrar horarios ─────────────
    async _consultar(e, d, actual, offset = 0) {
        const r = await this.s.ctrlDisponibilidad.consultarDisponibilidad(d.servicio, d.zona, d.preferencia, { offset });
        this._registrar(e, d, r.tipo === 'fecha_invalida' ? `fecha_${r.motivo}` : r.tipo);
        if (r.tipo === 'sin_cobertura') return this._avanzar(e, Object.assign(d, { zona: null, fuera: true }), actual);
        Object.assign(d, { offset, hayMas: r.hayMas, opciones: (r.opciones || []).map((f) => f.fechaHora), pendiente: null });
        const donde = `${NOMBRES[d.servicio]} en ${d.zona}`;
        const lista = (r.opciones || []).map((f, i) => `${i + 1}. ${f.texto}`).join('\n');
        if (!d.opciones.length) {
            d.paso = 'fecha';
            d.motivoAsesor = 'Sin horarios disponibles';
            const motivo = r.tipo === 'fecha_invalida' ? `${this._motivo(r)} Y tampoco hay` : 'No hay';
            return { texto: `${motivo} horarios libres para ${donde} en ese periodo.\n\nEscribe otra fecha para buscar de nuevo, o "asesor" para hablar con alguien.` };
        }
        d.paso = 'opciones';
        const titulo = r.tipo === 'fecha_invalida' ? `${this._motivo(r)} Los horarios más próximos para ${donde} son:` : offset ? `Más horarios para ${donde}:` : `Horarios libres para ${donde}:`;
        const precio = d.conPrecio ? `\n${PRECIO} Para cotizar, escribe "quiero cotizar".` : '';
        d.conPrecio = false;
        return { texto: `${titulo}\n${lista}\n\n${NO_RESERVA}${precio}\n${d.hayMas ? COMO_ELEGIR : 'Escribe el número que prefieres u "otra fecha".'}` };
    }

    _motivo({ motivo, fecha, texto, festivo, hasta }) {
        const dia = fecha && diaParaCliente(fecha, false);
        return {
            pasada: `El ${dia} ya pasó.`,
            inexistente: `La fecha "${texto}" no existe.`,
            mismo_dia: 'Para hoy no hay horarios: se necesitan al menos 24 horas. Si es urgente, escribe "urgente".',
            domingo: 'Los domingos no atendemos.',
            festivo: `El ${dia} es festivo (${festivo}) y no atendemos.`,
            fuera_de_ventana: hasta && `Solo puedo mostrar horarios hasta el ${diaParaCliente(hasta, false)}.`,
            anticipacion: 'Se necesitan al menos 24 horas para una visita.',
        }[motivo];
    }

    _pideMas(t) {
        return /\b(mas|otras) (opciones|horarios|alternativas)\b|\botros horarios\b|\b(ver|muestra\w*|dame) mas\b|^(mas|siguientes?)$/.test(t);
    }

    async _mas(e, d, actual) {
        return this._cuidado(e, d, async () => {
            if (d.hayMas) return this._consultar(e, d, actual, d.offset + MAX_OPCIONES);
            d.paso = 'opciones';
            return { texto: `No hay más horarios${Object.keys(d.preferencia).length ? ' para esa fecha' : ''}. Escribe "otra fecha" o el número que prefieres.` };
        }, actual);
    }

    // Número de la opción, o null. "a las 3" no es una opción.
    _numero(t) {
        const m = /^(?:(?:la|opcion|numero|quiero|prefiero|elijo|escojo|me quedo con|dame|seria|me sirve|por favor)\s+)*#?(\d{1,2})(?: por favor)?[.!]*$/.exec(t);
        if (m) return Number(m[1]);
        const orden = /^(?:(?:la|el|opcion|quiero|prefiero|elijo|escojo|me quedo con|me sirve)\s+)+(primer|segund|tercer|cuart|quint)[oa]?\b(?: opcion)?[.!]*$/.exec(t);
        return orden ? ORDINALES.indexOf(orden[1]) + 1 : null;
    }

    // Toma la franja y la recuerda en esta conversación. No crea ninguna cita (eso es la HU 0402).
    async _elegir(e, d, numero, actual) {
        const fechaHora = d.opciones[numero - 1];
        if (!fechaHora) {
            d.paso = 'opciones';
            return { texto: d.opciones.length === 1 ? 'Solo está la opción 1. Escribe "1" u "otra fecha".' : `Escribe un número del 1 al ${d.opciones.length}, u "otra fecha".` };
        }
        Object.assign(d, { pendiente: null, opcionDudosa: null, fallos: 0 });
        const { libre } = await this.s.ctrlDisponibilidad.verificarFranja(d.servicio, d.zona, fechaHora.slice(0, 10), fechaHora.slice(11));
        if (!libre) {
            const r = await this._consultar(e, d, actual);
            return { texto: `Ese horario se acaba de ocupar.\n\n${r.texto}` };
        }
        d.paso = 'opciones';
        d.elegido = fechaHora;
        // Lo que usará la HU 0402 para crear la cita.
        e.horario_elegido = { servicio: d.servicio, zona: d.zona, fechaHora };
        this._registrar(e, d, 'horario_elegido');
        const elegido = `Elegiste: ${franjaParaCliente(fechaHora)}`; // la hora ya termina en punto
        if (actual) {
            d.paso = 'pausa'; // lo que escriba ahora ya es para su solicitud
            return { texto: `${elegido} Todavía no está reservado.\n\n${await this._cierreSolicitud(actual, 'Para reservarlo, terminemos primero tu solicitud')}` };
        }
        return { texto: `${elegido}\n${AGENDAR}\n\n${PASOS}` };
    }

    // ───────────── Precio, asesor y urgencia ─────────────
    _precio(d) {
        Object.assign(d, { pasoPrevio: d.paso, paso: 'precio' });
        return { texto: `${PRECIO} ¿Quieres iniciar una cotización? (sí / no)` };
    }

    _ofrecerAsesor(d, motivo, texto) {
        Object.assign(d, { paso: 'asesor', motivoAsesor: motivo });
        return { texto: `${texto} ${AVISAR}` };
    }

    // Vuelve a preguntar una vez. A la segunda, ofrece un asesor.
    _otraVez(d, texto, motivo, final = 'No te estoy entendiendo. Un asesor te puede ayudar mejor.') {
        d.intentos = (d.intentos || 0) + 1;
        return d.intentos < MAX_FALLOS ? { texto, noEntendi: true } : this._ofrecerAsesor(Object.assign(d, { intentos: 0 }), `No se pudo ${motivo}`, final);
    }

    async _completarParaResumen(e, d, actual, previo) {
        const s = (!d.servicio || !d.zona) && await this._solicitudRelacionada(e, actual);
        d.servicio ||= previo?.servicio || (s && s.servicio) || null;
        if (!d.zona && !d.fuera) d.zona = previo?.zona || (s && s.zona) || null;
    }

    async _derivarUrgencia(e, d, mensaje) {
        const r = await this._derivar(e, d, 'Urgencia', mensaje, 'urgencia');
        return { texto: `Para hoy no puedo agendar, porque se necesitan al menos 24 horas. ${r.texto}\n\nSi quieres, escribe "ver horarios" para los próximos días.` };
    }

    async _derivar(e, d, motivo, mensaje, resultado = 'asesor') {
        const c = e.clienteId ? await this.s.clienteDAO.buscarPorId(e.clienteId) : null;
        const util = (v) => (v && !/^pendiente$/i.test(v.trim()) ? v : null);
        const lugar = d.zona || (d.fuera ? 'fuera de cobertura' : [util(c?.direccion), util(c?.ubicacion)].filter(Boolean).join(', ') || 'no indicada');
        const resumen = `Cliente: ${c ? `${c.nombre} (${c.telefono})` : `sin registrar, chat ${e.conversacionId ?? 'sin número'}`}. Servicio: ${d.servicio ? NOMBRES[d.servicio] : 'no indicado'}. `
            + `Ubicación: ${lugar}. Mensaje: "${recortar(mensaje, 300)}".`;
        const abierto = await this.s.derivacionService.enHorario();
        if (d.derivado !== motivo) {
            try {
                await this.s.derivacionService.crear({ clienteId: e.clienteId, conversacionId: e.conversacionId, motivo, resumen });
            } catch (error) {
                console.error('⚠️ No se pudo avisar al asesor:', error.message);
                d.paso = 'avisado';
                return { texto: `No pude avisarle al asesor. Comunícate con nosotros: ${ATENCION}` };
            }
        }
        Object.assign(d, { paso: 'avisado', derivado: motivo });
        this._registrar(e, d, resultado);
        return { texto: `Ya le avisé a un asesor y le pasé el resumen de tu caso. ${abierto ? 'Te escribirá por aquí.' : `Ahora está fuera de horario: te escribirá cuando abramos. Atendemos de ${ATENCION}`}` };
    }

    // ───────────── Cierre y apoyo ─────────────
    async _cerrar(e, texto, actual) {
        e.disp.paso = 'pausa';
        return { texto: actual ? await this._cierreSolicitud(actual, `${texto} Sigamos con tu solicitud`) : `${texto} ${PASOS}` };
    }

    async _cierreSolicitud(actual, texto) {
        return `${texto} ${actual.numero}. ${await this.s.preguntaDeSolicitud(actual)}`;
    }

    // CA-13: si algo falla al consultar, no se muestran horarios.
    async _cuidado(e, d, tarea, actual) {
        try {
            return await tarea();
        } catch (error) {
            console.error('⚠️ Disponibilidad:', error.message, error.detalle?.causa || '');
            Object.assign(d, { opciones: [], hayMas: false });
            this._registrar(e, d, 'error');
            return this._ofrecerAsesor(d, 'No se pudo consultar la agenda', SIN_AGENDA.replace(` ${AVISAR}`, ''));
        }
    }

    // No se espera ni interrumpe: si falla, el cliente recibe su respuesta igual.
    _registrar(e, d, resultado) {
        this.ultimoRegistro = this.s.consultaDisponibilidad.registrar(d.texto, 'consultar_disponibilidad', d.preferencia,
            { clienteId: e.clienteId, conversacionId: e.conversacionId, servicio: d.servicio, zona: d.zona, resultado });
    }
}

module.exports = { FlujoDisponibilidad };
