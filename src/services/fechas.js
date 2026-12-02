// Fechas como texto 'YYYY-MM-DD HH:MM' en hora de Bogotá (UTC-5, sin horario de verano).
// Así el resultado no depende de la zona horaria del computador.
const { normalizar } = require('./textos');

const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const DIAS_TILDE = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dos = (n) => String(n).padStart(2, '0');

function ahoraBogota(ms = Date.now()) {
    return new Date(ms - 5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

function comoUTC(dia) {
    const [a, m, d] = dia.slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d));
}

function sumarDias(dia, n) {
    const f = comoUTC(dia);
    f.setUTCDate(f.getUTCDate() + n);
    return f.toISOString().slice(0, 10);
}

const diaSemana = (dia) => comoUTC(dia).getUTCDay(); // 0 = domingo

const minutosDe = (fechaHora) => Number(fechaHora.slice(11, 13)) * 60 + Number(fechaHora.slice(14, 16));

const conHora = (dia, minutos) => `${dia} ${dos(Math.floor(minutos / 60))}:${dos(minutos % 60)}`;

function fechaValida(a, m, d) {
    const f = new Date(Date.UTC(a, m - 1, d));
    return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d ? f.toISOString().slice(0, 10) : null;
}

function esFechaHora(texto) {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(texto ?? ''));
    return Boolean(m && fechaValida(+m[1], +m[2], +m[3]) && +m[4] < 24 && +m[5] < 60);
}

// meridiano: 'a' (a. m.), 'p' (p. m.), 'm' (mediodía) o nada
function aMinutos(hora, minuto, meridiano) {
    let h = Number(hora);
    const min = Number(minuto || 0);
    if (h > 23 || min > 59) return null;
    if (meridiano === 'a') h = h === 12 ? 0 : h;
    else if (meridiano === 'p') h = h < 12 ? h + 12 : h;
    else if (meridiano !== 'm' && h >= 1 && h <= 7) h += 12; // la empresa atiende de 8 a 18: un "3:00" sin más es de la tarde
    return h * 60 + min;
}

const MERIDIANO = '(a\\.?\\s*m\\b\\.?|p\\.?\\s*m\\b\\.?|m\\b\\.?)';

function leerHora(t) {
    if (/\bmedio\s?dia\b/.test(t)) return 720;
    const parteDelDia = /\b(?:de|en|por) la (manana|tarde|noche)\b/.exec(t);
    const porParte = parteDelDia ? (parteDelDia[1] === 'manana' ? 'a' : 'p') : null;
    const m = new RegExp(`\\b(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*${MERIDIANO}?`).exec(t)
        || new RegExp(`\\b(\\d{1,2})()\\s*${MERIDIANO}`).exec(t)
        || /\ba las? (\d{1,2})()()/.exec(t);
    return m ? aMinutos(m[1], m[2], (m[3] && m[3][0]) || porParte) : null;
}

function leerDia(t, referencia) {
    let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
    if (m) return fechaValida(+m[1], +m[2], +m[3]);
    m = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(t);
    if (m) return fechaValida(+m[3], +m[2], +m[1]);

    const meses = MESES.join('|').replace('septiembre', 'septiembre|setiembre');
    m = new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?(${meses})(?:\\s*(?:de|del|,)?\\s*(\\d{4}))?`).exec(t);
    if (!m) {
        const inverso = new RegExp(`\\b(${meses})\\s+(\\d{1,2})\\b(?!:)(?:\\s*(?:de|del|,)?\\s*(\\d{4}))?`).exec(t);
        if (inverso) m = [inverso[0], inverso[2], inverso[1], inverso[3]];
    }
    if (m) {
        const mes = MESES.indexOf(m[2] === 'setiembre' ? 'septiembre' : m[2]) + 1;
        if (m[3]) return fechaValida(+m[3], mes, +m[1]);
        const anio = Number(referencia.slice(0, 4));
        const dia = fechaValida(anio, mes, +m[1]);
        return dia && dia < referencia.slice(0, 10) ? fechaValida(anio + 1, mes, +m[1]) : dia;
    }

    const sinParte = t.replace(/\b(?:de|en|por) la manana\b/g, ' ');
    if (/\bpasado manana\b/.test(sinParte)) return sumarDias(referencia, 2);
    if (/\bmanana\b/.test(sinParte)) return sumarDias(referencia, 1);
    if (/\bhoy\b/.test(sinParte)) return referencia.slice(0, 10);
    const dia = DIAS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(sinParte));
    if (dia >= 0) return sumarDias(referencia, (dia - diaSemana(referencia) + 7) % 7 || 7);
    return null;
}

// Lee una fecha escrita por una persona. Devuelve { dia, minutos } (minutos puede ser null) o null si no se entiende.
function leerFechaLibre(texto, referencia = ahoraBogota()) {
    const t = normalizar(texto).replace(/(\d)t(\d{2}:\d{2})/, '$1 $2'); // formato 2026-12-05T14:00
    const dia = leerDia(t, referencia);
    return dia ? { dia, minutos: leerHora(t) } : null;
}

function fechaParaCliente(fechaHora) {
    const [a, m, d] = fechaHora.slice(0, 10).split('-').map(Number);
    const min = minutosDe(fechaHora);
    const h = Math.floor(min / 60);
    return `${DIAS_TILDE[diaSemana(fechaHora)]} ${d} de ${MESES[m - 1]} de ${a}, ${h % 12 || 12}:${dos(min % 60)} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

module.exports = { DIAS, MERIDIANO, ahoraBogota, sumarDias, diaSemana, minutosDe, conHora, esFechaHora, aMinutos, leerFechaLibre, fechaParaCliente };
