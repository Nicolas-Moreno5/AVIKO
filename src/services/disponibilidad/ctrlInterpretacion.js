// Entiende días, jornadas y horas escritos en español. No usa IA: la misma frase siempre da lo mismo.
// Devuelve una de estas tres cosas:
//   { preferencia }                        se entendió (puede estar vacía si al cliente le da igual)
//   { ambiguo: true, pregunta, pendiente } hay que preguntar antes de consultar
//   { nada: true }                         el mensaje no habla de fechas
const { normalizar } = require('../textos');
const { DIAS, ahoraBogota, sumarDias, diaSemana, aMinutos } = require('../fechas');
const { HORA_INICIO, HORA_FIN, BLOQUE, ATENCION } = require('../../config/agenda');
const { horaParaCliente, diaParaCliente } = require('./formato');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const NUMEROS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis',
    'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete',
    'veintiocho', 'veintinueve', 'treinta', 'treinta y uno'];
const numeroEnPalabras = (p) => ({ primero: 1, una: 1 }[p] ?? NUMEROS.indexOf(p));
const PALABRAS = ['primero', 'una', ...NUMEROS.slice(1)].sort((a, b) => b.length - a.length).join('|');
const MES = `(${MESES.join('|')}|setiembre|ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)\\b\\.?`;
const numeroDeMes = (t) => MESES.findIndex((m) => m.slice(0, 3) === t.slice(0, 3).replace('set', 'sep')) + 1;
const DIA = `(${DIAS.join('|')})`;

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const enSemana = (n) => ((n % 7) + 7) % 7;

// null si el día no existe (por ejemplo, 31 de noviembre).
function fecha(a, m, d) {
    const f = new Date(Date.UTC(a, m - 1, d));
    return f.getUTCMonth() === m - 1 && f.getUTCDate() === d ? f.toISOString().slice(0, 10) : null;
}

const distancia = (a, b) => Math.abs(Date.parse(a) - Date.parse(b));

// Sin año, se toma el que quede más cerca de hoy: "28 de diciembre" dicho el 3 de enero ya pasó.
function fechaSinAnio(m, d, hoy) {
    const anio = Number(hoy.slice(0, 4));
    const posibles = [anio, anio + 1, anio - 1].map((a) => fecha(a, m, d)).filter(Boolean);
    return posibles.sort((x, y) => distancia(x, hoy) - distancia(y, hoy))[0] || null;
}

// Una dirección ("Calle 5 # 12-12") no es una fecha.
const sinDireccion = (t) => t.replace(/\b(calle|cll?|carrera|cra|kr|diagonal|dg|transversal|tv|avenida|av|autopista)\b\.?\s*\d+\s?[a-z]?\b(\s*(bis|sur|norte|este|oeste))*(\s*(#|no\.?|n\.?)?\s*\d+\s?[a-z]?\s*-\s*\d+)?/g, ' ');

function preparar(texto) {
    let t = sinDireccion(normalizar(texto)).replace(/(\d)t(\d{2}:\d{2})/, '$1 $2');
    t = t.replace(new RegExp(`\\b(a|para|de|entre|desde|hasta|antes de|despues de|y)( las? )(${PALABRAS})\\b`, 'g'), (x, a, b, n) => (numeroEnPalabras(n) <= 12 ? a + b + numeroEnPalabras(n) : x));
    t = t.replace(new RegExp(`\\b(${PALABRAS}) de ${MES}`, 'g'), (_, n, mes) => `${numeroEnPalabras(n)} de ${mes}`);
    t = t.replace(new RegExp(`\\b(el|dia|${DIAS.join('|')}) (${PALABRAS})\\b`, 'g'), (x, a, n) => (['una', 'uno'].includes(n) ? x : `${a} ${numeroEnPalabras(n)}`));
    return ` ${t.replace(/\bmedio dia\b/g, 'mediodia').replace(/[¿?¡!,;()"]/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

// ───────────── Horas ─────────────
const MER = '(a\\.?\\s?m\\b\\.?|p\\.?\\s?m\\b\\.?|m\\b\\.?)';
const PARTE = '(?:(?:de|en|por) la (manana|tarde|noche))';
const HORA = `(\\d{1,2})(?::(\\d{2})| y (media|cuarto))?\\s*(?:${MER}|${PARTE})?`;

// En horario de trabajo: de 1 a 7 es p. m., de 8 a 11 es a. m. y 12 es mediodía.
function minutos([h, min, fraccion, mer, parte]) {
    const m = fraccion === 'media' ? 30 : fraccion === 'cuarto' ? 15 : Number(min || 0);
    if (Number(h) === 12 && parte === 'noche') return m;
    return aMinutos(h, m, mer ? mer[0] : parte ? (parte === 'manana' ? 'a' : 'p') : null);
}

// Saca del texto la hora que encuentre. Devuelve { resto, ...datos } o { resto, duda }.
function leerHoras(t) {
    // "entre las 2 y las 4", "de 9 a 11 de la mañana"
    let m = new RegExp(`\\b(?:entre|de|desde) (?:las? )?${HORA}\\s*(?:y|a|hasta) (?:las? )?${HORA}(?=[ .])`).exec(t);
    if (m && (/\blas?\b/.test(m[0].replace(/(de|en|por) la/g, '')) || m[4] || m[5] || m[9] || m[10])) {
        const hasta = minutos(m.slice(6, 11));
        const desde = minutos([m[1], m[2], m[3], m[4], m[5] || (m[10] === 'manana' ? 'manana' : null)]);
        if (desde !== null && hasta !== null && desde < hasta) return { resto: t.replace(m[0], ' '), horaDesde: desde, horaHasta: hasta };
    }
    // "después de las 3", "antes del mediodía"
    m = new RegExp(`\\b(despues de|luego de|a partir de|desde|antes de|hasta) las? ${HORA}(?=[ .])`).exec(t) || /\b(despues|luego|a partir|desde|antes|hasta) del? (?:almuerzo|mediodia)(?=[ .])/.exec(t);
    if (m) {
        const h = m.length > 2 ? minutos(m.slice(2, 7)) : 720;
        if (h !== null) return { resto: t.replace(m[0], ' '), ...(/antes|hasta/.test(m[1]) ? { horaHasta: h } : { horaDesde: h }) };
    }
    if (/\bmediodia\b/.test(t)) return { resto: t.replace(/\b(al |a |el )?mediodia\b/, ' '), hora: 720 };
    m = new RegExp(`\\b(?:(?:a|para|hacia|sobre|como a|tipo) )?las? ${HORA}(?=[ .])`).exec(t)
        || new RegExp(`\\b(\\d{1,2}):(\\d{2})()\\s*(?:${MER}|${PARTE})?(?=[ .])`).exec(t)
        // "el 5 en la tarde" es el día 5; "5 de la tarde" es la hora.
        || new RegExp(`(?<!\\b(?:el|dia|${DIAS.join('|')}) )\\b(\\d{1,2})()(?: y (media|cuarto))?\\s*(?:${MER}|de la (manana|tarde|noche))(?=[ .])`).exec(t);
    if (!m) return { resto: t };
    const h = minutos(m.slice(1, 6));
    const resto = t.replace(m[0], ' ');
    const duda = (pregunta, hora) => ({ resto, duda: { pregunta, hora } });
    const ultima = HORA_FIN - BLOQUE;
    if (h === null) return duda(`No entendí esa hora. Atendemos de ${ATENCION} ¿A qué hora prefieres?`);
    if (h === HORA_FIN) return duda(`A las ${horaParaCliente(h)} cerramos. La última visita empieza a las ${horaParaCliente(ultima)} ¿Te sirve a esa hora? (sí, u otra hora)`, ultima);
    if (h < HORA_INICIO || h > HORA_FIN) return duda(`A las ${horaParaCliente(h)} no atendemos. Atendemos de ${ATENCION} ¿Qué hora prefieres?`);
    if (h % BLOQUE === 0) return { resto, hora: h };
    const antes = h - (h % BLOQUE);
    if (antes >= ultima) return duda(`Las visitas empiezan en punto y la última es a las ${horaParaCliente(ultima)} ¿Te sirve a esa hora? (sí, u otra hora)`, ultima);
    return duda(`Las visitas empiezan en punto. ¿Prefieres a las ${horaParaCliente(antes)} o a las ${horaParaCliente(antes + BLOQUE)}?`);
}

// ───────────── Días ─────────────
const proximo = (dia, hoy) => sumarDias(hoy, enSemana(dia - diaSemana(hoy)) || 7); // el siguiente, sin contar hoy
const lunesDe = (hoy) => sumarDias(hoy, -enSemana(diaSemana(hoy) - 1));

// 0 = esta semana, 1 = la próxima, 2 = en dos semanas… null si no habla de semanas.
function semanaDe(t) {
    if (/\b(en|dentro de) (2|dos|quince) semanas\b/.test(t)) return 2;
    const m = /\b(?:en|dentro de) (\d) semanas\b/.exec(t);
    if (m) return Number(m[1]);
    if (/\b(proxima|otra|siguiente) semana\b|\bsemana (que viene|proxima|siguiente|entrante|que entra)\b|\b(en|dentro de) una semana\b/.test(t)) return 1;
    return /\b(esta|la presente) (misma )?semana\b/.test(t) ? 0 : null;
}

// El día 5 de este mes y el del siguiente, sin los que ya pasaron.
function opcionesDelDia(n, hoy) {
    const [a, m] = hoy.slice(0, 7).split('-').map(Number);
    return [0, 1, 2].map((k) => fecha(a + Math.floor((m - 1 + k) / 12), ((m - 1 + k) % 12) + 1, n)).filter((f) => f && f >= hoy).slice(0, 2);
}

const preguntaEntre = (opciones) => `¿Te refieres al ${opciones.map((f) => diaParaCliente(f, false)).join(' o al ')}?`;

function dudaDelDia(n, hoy) {
    const opciones = n >= 1 && n <= 31 ? opcionesDelDia(n, hoy) : [];
    return opciones.length ? { pregunta: preguntaEntre(opciones), opciones } : { pregunta: `El día ${n} no existe. ¿Qué día prefieres? Por ejemplo: "viernes en la tarde".` };
}

const NO_ES_DIA = '(?! ?(?::|am\\b|pm\\b|a\\. ?m|p\\. ?m|de la\\b|personas|cuartos|pisos|horas|\\d))';

// Devuelve { fecha } | { diaSemana } | { semana } | { fechaInexistente } | { duda } | null, y en qué lugar del texto estaba.
function leerDia(t, hoy) {
    const usado = (m, datos) => ({ ...datos, lugar: m.index });
    const conValor = (m, f) => usado(m, f ? { fecha: f } : { fechaInexistente: m[0].trim() });
    let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t);
    if (m) return conValor(m, fecha(+m[1], +m[2], +m[3]));
    m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(t);
    if (m) return conValor(m, fecha(m[3].length === 2 ? 2000 + Number(m[3]) : +m[3], +m[2], +m[1]));
    m = /(?<![\d#-])\b(\d{1,2})[/-](\d{1,2})\b(?![\d/-])/.exec(t);
    if (m) return conValor(m, fechaSinAnio(+m[2], +m[1], hoy));

    m = new RegExp(`\\b(\\d{1,2}) ?(?:del? )?(?:mes de )?${MES}(?: (?:del? )?(\\d{4})\\b)?`).exec(t);
    if (!m) {
        const i = new RegExp(`\\b${MES} (\\d{1,2})\\b(?!:)(?: (?:del? )?(\\d{4})\\b)?`).exec(t);
        if (i) m = Object.assign([i[0], i[2], i[1], i[3]], { index: i.index });
    }
    if (m) {
        const mes = numeroDeMes(m[2]);
        const f = m[3] ? fecha(+m[3], mes, +m[1]) : fechaSinAnio(mes, +m[1], hoy);
        const dicho = new RegExp(`\\b${DIA} (?:el )?$`).exec(t.slice(0, m.index));
        const d = dicho ? DIAS.indexOf(dicho[1]) : null;
        if (f && d !== null && d !== diaSemana(f)) {
            // "lunes 4 de diciembre" cuando el 4 es viernes: no se adivina.
            const cerca = [1, -1, 2, -2, 3, -3].map((k) => sumarDias(f, k)).find((x) => diaSemana(x) === d && x >= hoy);
            const opciones = [f, cerca].filter(Boolean);
            const [nombre, ...resto] = diaParaCliente(f, false).split(' ');
            return usado(m, { duda: { pregunta: `El ${resto.join(' ')} es ${nombre}. ${preguntaEntre(opciones)}`, opciones } });
        }
        return conValor(m, f);
    }
    if ((m = /\b(anteayer|antier|antes de ayer)\b/.exec(t))) return usado(m, { fecha: sumarDias(hoy, -2) });
    if ((m = /\bayer\b/.exec(t))) return usado(m, { fecha: sumarDias(hoy, -1) });
    if ((m = /\b(?:en|dentro de) (\d{1,2}) dias\b/.exec(t))) return usado(m, { fecha: sumarDias(hoy, Number(m[1])) });
    if ((m = /\bpasado manana\b/.exec(t))) return usado(m, { fecha: sumarDias(hoy, 2) });

    const semana = semanaDe(t);
    const conSemana = semana === null ? {} : { semana };
    const nombrados = [...t.matchAll(new RegExp(`\\b${DIA}s?\\b`, 'g'))];
    if (nombrados.length) {
        const primero = nombrados[0];
        const n = nombrados.length === 1 && new RegExp(`\\b${DIA} (?:el )?(?:dia )?(\\d{1,2})\\b${NO_ES_DIA}`).exec(t);
        if (n) { // "viernes 11"
            const d = DIAS.indexOf(n[1]);
            const f = Array.from({ length: 62 }, (_, k) => sumarDias(hoy, k)).find((x) => Number(x.slice(8)) === Number(n[2]));
            if (f && diaSemana(f) === d) return usado(n, { fecha: f });
            const opciones = f ? [f, proximo(d, hoy)].sort() : null;
            return usado(n, { duda: f ? { pregunta: preguntaEntre(opciones), opciones } : dudaDelDia(Number(n[2]), hoy) });
        }
        const rango = new RegExp(`\\b(?:(de|entre)(?: el)? )?${DIA} (a|al|y|hasta)(?: el)? ${DIA}\\b`).exec(t);
        if (rango && (rango[3] !== 'y' || rango[1] === 'entre')) {
            const dias = [];
            for (let d = DIAS.indexOf(rango[2]); dias.length < 7; d = enSemana(d + 1)) {
                dias.push(d);
                if (d === DIAS.indexOf(rango[4])) break;
            }
            return usado(rango, { diaSemana: dias, ...conSemana });
        }
        const distintos = [...new Set(nombrados.map((x) => DIAS.indexOf(x[1])))];
        if (distintos.length > 1) return usado(primero, { diaSemana: distintos, ...conSemana });
        const d = distintos[0];
        if (semana !== null) return usado(primero, { fecha: sumarDias(lunesDe(hoy), semana * 7 + enSemana(d - 1)) });
        if (d !== 0 && new RegExp(`\\b(los|cualquier|algun) ${DIAS[d]}`).test(t)) return usado(primero, { diaSemana: d });
        return usado(primero, { fecha: proximo(d, hoy) });
    }
    if ((m = /\b(proximo |otro )?fin de semana\b/.exec(t))) return usado(m, { fecha: proximo(6, hoy) });
    if ((m = /\bentre semana\b/.exec(t))) return usado(m, { diaSemana: [1, 2, 3, 4, 5], ...conSemana });
    if (semana !== null) return { semana, lugar: t.indexOf('semana') };
    if ((m = /\bmanana\b/.exec(t))) return usado(m, { fecha: sumarDias(hoy, 1) });
    if ((m = /\b(hoy|esta (tarde|noche|manana))\b/.exec(t))) return usado(m, { fecha: hoy });
    m = /\b(puente|fin de mes|fin de ano|quincena|(proximo|otro|este) mes|mes (que viene|entrante)|navidad|semana santa|festivos?|vacaciones|a principios|a mediados|a finales|en unos dias)\b/.exec(t);
    if (m) return usado(m, { duda: { pregunta: `¿Qué día exactamente? Por ejemplo: "${diaParaCliente(proximo(5, hoy), false)}".` } });
    m = /^ (?:el |dia |el dia |para el )?(\d{1,2})\.? $/.exec(t) || new RegExp(`\\b(?:el|dia|del|para el)(?: dia)? (\\d{1,2})\\b${NO_ES_DIA}`).exec(t);
    return m ? usado(m, { duda: dudaDelDia(Number(m[1]), hoy) }) : null;
}

const CUALQUIERA = /\bcualquier\w*\b|\bcuando (puedan|sea|quieran|haya|tengan)\b|\blo (antes posible|mas (pronto|rapido|cercano))\b|\bme da (igual|lo mismo)\b|\b(el|lo|la) (primer[oa]|mas cercan[oa]|mas proxim[oa])\b|\b(sin|no tengo) preferencia\b|\bno importa\b|\bindiferente\b|\bproxim[oa]s (dias|fechas)\b|\bcuanto antes\b/;
const DE_DIA = ['fecha', 'diaSemana', 'semana', 'fechaInexistente', 'desde', 'hasta'];
const DE_HORA = ['hora', 'jornada', 'horaDesde', 'horaHasta'];
const quitar = (objeto, claves) => Object.fromEntries(Object.entries(objeto).filter(([k]) => !claves.includes(k)));

class CtrlInterpretacion {
    constructor({ reloj = ahoraBogota } = {}) {
        this.reloj = reloj;
    }

    // `pendiente`: lo que quedó esperando si la vez anterior hubo que preguntar.
    interpretar(texto, { pendiente = null } = {}) {
        const hoy = this.reloj().slice(0, 10);
        const t = preparar(texto);
        const elegida = pendiente && this._responder(t, pendiente, hoy);
        if (elegida) return elegida;
        const r = this._leer(t, hoy);
        if (!pendiente || r.nada) return r;
        // Lo nuevo completa lo que ya había dicho ("el viernes" + "a las 3").
        const nuevo = r.ambiguo ? r.pendiente.preferencia : r.preferencia;
        let antes = pendiente.preferencia || {};
        if (DE_DIA.some((k) => k in nuevo)) antes = quitar(antes, DE_DIA);
        if (DE_HORA.some((k) => k in nuevo)) antes = quitar(antes, DE_HORA);
        const junta = { ...antes, ...nuevo };
        return r.ambiguo ? { ...r, pendiente: { ...r.pendiente, preferencia: junta } } : { preferencia: junta };
    }

    // Respuesta a "¿te refieres al 5 de diciembre o al 5 de enero?" o a "¿te sirve a las 5?".
    _responder(t, { opciones, hora, preferencia }, hoy) {
        const acepta = /^ (si|claro|dale|ok|bueno|listo|esta bien|perfecto|me sirve|sirve|de una|correcto|exacto|esa|ese)\b/.test(t) && !/\b(pero|no)\b/.test(t);
        if (hora !== undefined && acepta && !/\d/.test(t)) return { preferencia: { ...preferencia, hora: hhmm(hora) } };
        if (!opciones) return null;
        const dice = opciones.map((f) => {
            const mes = MESES[Number(f.slice(5, 7)) - 1];
            return {
                f, mes: new RegExp(`\\b(${mes}|${mes.slice(0, 3)})\\b`).test(t), dia: new RegExp(`\\b${DIAS[diaSemana(f)]}\\b`).test(t),
                numero: new RegExp(`\\b${Number(f.slice(8))}\\b`).test(t),
            };
        });
        const sinHoras = leerHoras(t);
        if (/\d/.test(sinHoras.resto) && !dice.some((x) => x.numero)) return null; // escribió otra fecha
        const unica = (clave) => {
            const si = dice.filter((x) => x[clave]);
            return si.length === 1 ? si[0].f : null;
        };
        const porOrden = /\b(primer[oa]?|este mes)\b/.test(t) ? opciones[0] : /\b(segund[oa]?|(otro|proximo|siguiente) mes)\b/.test(t) ? opciones[1] : null;
        const f = unica('mes') || unica('dia') || (dice.some((x) => x.mes || x.dia) || opciones.some((x) => x.slice(8) !== opciones[0].slice(8)) ? unica('numero') : null)
            || porOrden || (opciones.length === 1 && acepta ? opciones[0] : null);
        if (!f) return null;
        const extra = this._leer(` ${sinHoras.resto.replace(/\d+/g, ' ')} `, hoy).preferencia || {}; // "el de diciembre, en la tarde"
        return {
            preferencia: {
                ...preferencia, ...(extra.jornada ? { jornada: extra.jornada } : {}),
                ...(sinHoras.hora === undefined ? {} : { hora: hhmm(sinHoras.hora) }), fecha: f,
            },
        };
    }

    _leer(t, hoy) {
        const p = {};
        const horas = leerHoras(t);
        let resto = ` ${horas.resto} `.replace(/\s+/g, ' ');
        for (const k of ['hora', 'horaDesde', 'horaHasta']) if (horas[k] !== undefined) p[k] = hhmm(horas[k]);

        // "en la mañana" es la jornada; "mañana" sola es el día siguiente.
        const deHoy = /\besta (tarde|noche|manana)\b/.test(resto);
        const jornada = /\b(?:en|por|de|a|para|durante) las? (manana|tarde|noche)s?\b|\bla (manana|tarde|noche)\b|\b(mananas|tardes|temprano|tempranito)\b|\ba (primera) hora\b|\b(tarde|noche)\b|\ben (am|pm)\b/.exec(resto);
        const palabra = jornada && jornada.slice(1).find(Boolean);
        let parte = palabra ? (/^(manana|temprano|tempranito|primera|am)/.test(palabra) ? 'manana' : palabra === 'noche' ? 'noche' : 'tarde') : null;
        if (!parte && new RegExp(`\\b${DIA}s? manana\\b`).test(resto)) { // "el viernes mañana": ya hay un día, así que es la jornada
            parte = 'manana';
            resto = resto.replace(/\bmanana\b/, ' ');
        } else if (jornada && !deHoy) {
            resto = resto.replace(jornada[0], ' ');
        }
        if (['manana', 'tarde'].includes(parte) && !DE_HORA.some((k) => k in p) && !horas.duda) p.jornada = parte;
        const duda = parte === 'noche' && !horas.duda && p.hora === undefined
            ? { pregunta: `En la noche no atendemos. Atendemos de ${ATENCION} ¿Prefieres en la mañana o en la tarde?` } : horas.duda;

        resto = ` ${resto} `.replace(/\s+/g, ' ');
        const dia = leerDia(resto, hoy);
        if (dia?.duda) return { ambiguo: true, pregunta: dia.duda.pregunta, pendiente: { preferencia: p, opciones: dia.duda.opciones } };
        if (dia) {
            const { lugar, ...datos } = dia;
            const limite = datos.fecha && /\b(despues|luego|a partir|desde|antes|hasta)(?: del?)?(?: el| la)?(?: dia)? $/.exec(resto.slice(0, lugar));
            if (!limite) Object.assign(p, datos);
            else if (limite[1] === 'antes') p.hasta = sumarDias(datos.fecha, -1);
            else if (limite[1] === 'hasta') p.hasta = datos.fecha;
            else p.desde = /despues|luego/.test(limite[1]) ? sumarDias(datos.fecha, 1) : datos.fecha;
        }
        // "El viernes no puedo": se sabe cuándo no, pero falta saber cuándo sí.
        if (Object.keys(p).length && /\b(no (puedo|podria|me (sirve|queda)|estoy|estare|quiero)|excepto|salvo|menos el|ni (el|en))\b/.test(t)) {
            return { ambiguo: true, pregunta: 'Entendido. ¿Qué día u hora sí te sirve?', pendiente: { preferencia: {} } };
        }
        if (duda) return { ambiguo: true, pregunta: duda.pregunta, pendiente: { preferencia: p, hora: duda.hora } };
        if (Object.keys(p).length) return { preferencia: p };
        return CUALQUIERA.test(t) ? { preferencia: {} } : { nada: true };
    }
}

module.exports = { CtrlInterpretacion };
