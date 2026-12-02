// Entiende el mensaje con palabras clave, sin IA. Es el respaldo si Groq no responde.
const { normalizar, tipoInmueble, nivelProblema, noSabe, siNo } = require('./textos');
const { pareceIncidente } = require('./incidenteService');

// Cada pista puede apuntar a uno o varios servicios del catálogo.
const PISTAS = [
    [/\b(cucarach|chiripa)/, ['cucarachas']],
    [/\b(ratas?|rat[oó]n|raton(es|cit\w*)?|roedor(es)?|madriguera\w*|roid[oa]s?|mordisque\w*)\b/, ['roedores']],
    [/\b(hormiga|zancudo|mosquito|mosca|pulga|chinche|garrapata|insecto|picadura|ronchas? de pica)/, ['insectos']],
    [/\b(prevent|prevencion)/, ['preventivo']],
    [/\btanques?\b/, ['tanques']],
    [/\b(curso|manipulacion de alimentos|manipular alimentos)\b/, ['curso']],
    [/\b(excremento|heces|caquitas|popo)/, ['cucarachas', 'roedores']],
];

function serviciosPosibles(texto) {
    const t = normalizar(texto).replace(/\ben curso\b/g, ' ');
    const directas = new Set();
    let rastros = null;
    for (const [patron, codigos] of PISTAS) {
        if (!patron.test(t)) continue;
        if (codigos.length === 1) directas.add(codigos[0]);
        else rastros = codigos;
    }
    return directas.size ? [...directas] : rastros || []; // "excrementos de ratón" ya dice cuál es
}

function intencion(t) {
    if (pareceIncidente(t)) return 'reporta_incidente';
    if (/\b(hablar|comunic\w+|conect\w+|contact\w+)\b.*\b(asesor|humano|persona|agente)\b/.test(t)) return 'hablar_asesor';
    if (/\bsol-?\s?\d+|\b(estado|como va|en que va)\b.*\b(solicitud|servicio|visita|pedido|fumigacion)\b|\b(solicitud|servicio)\b.*\ben que (va|estado)\b/.test(t)) return 'consultar_estado';
    if (/\binstrucciones\b/.test(t)) return 'pedir_instrucciones';
    if (/\brecomendaciones\b/.test(t)) return 'pedir_recomendaciones';
    if (/\b(program\w+|agend\w+|quiero|necesito|pedir)\b.*\brevision\b/.test(t)) return 'programar_revision';
    if (/\b(calificar|valorar|calificacion|valoracion)\b/.test(t)) return 'valorar';
    if (/\b(cancelar|cancela|ya no quiero)\b/.test(t)) return 'cancelar';
    if (/\b(cotizar|cotizacion|cotizarme|cotizame)\b|\b(quiero|necesito|quisiera|deseo|me interesa)\b.*\b(contratar|solicitar|fumigar|fumigacion|un servicio|el servicio|curso)\b|\b(contratar|solicitar)\b/.test(t)) return 'solicitar_servicio';
    return 'otro';
}

function extraerConReglas(texto) {
    const t = normalizar(texto);
    const candidatos = serviciosPosibles(t);
    const numero = /\bsol-?\s?(\d{1,9})\b/.exec(t);
    const nota = /^\s*([1-5])\s*(estrellas?)?\s*$/.exec(t);
    return {
        intencion: intencion(t),
        servicio_codigo: candidatos.length === 1 ? candidatos[0] : null,
        candidatos,
        plaga: null,
        tipo_inmueble: tipoInmueble(t),
        nivel: nivelProblema(t),
        ubicacion: null,
        direccion: null,
        area: null,
        requerimiento_sanitario: /\b(auditoria|requerimiento sanitario|secretaria de salud|visita sanitaria|sanidad)\b/.test(t) && !/\bcurso|manipulacion\b/.test(t) ? true : null,
        franja: null,
        calificacion: nota ? Number(nota[1]) : null,
        comentario: null,
        numero_solicitud: numero ? `SOL-${numero[1].padStart(6, '0')}` : null,
        no_sabe: noSabe(t),
        respuesta: siNo(t),
        origen: 'reglas',
    };
}

module.exports = { extraerConReglas, serviciosPosibles };
