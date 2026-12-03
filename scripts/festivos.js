// Calcula los festivos de Colombia de un año. Uso: node scripts/festivos.js 2026 2027
// - Unos tienen fecha fija.
// - Otros pasan al lunes siguiente (Ley 51 de 1983, "ley Emiliani").
// - Otros dependen del Domingo de Pascua.
const { sumarDias, diaSemana } = require('../src/services/fechas');

const FIJOS = [['01-01', 'Año Nuevo'], ['05-01', 'Día del Trabajo'], ['07-20', 'Día de la Independencia'], ['08-07', 'Batalla de Boyacá'],
    ['12-08', 'Inmaculada Concepción'], ['12-25', 'Navidad']];
const AL_LUNES = [['01-06', 'Reyes Magos'], ['03-19', 'San José'], ['06-29', 'San Pedro y San Pablo'], ['08-15', 'Asunción de la Virgen'],
    ['10-12', 'Día de la Raza'], ['11-01', 'Todos los Santos'], ['11-11', 'Independencia de Cartagena']];
const DESDE_PASCUA = [[-3, 'Jueves Santo'], [-2, 'Viernes Santo'], [43, 'Ascensión del Señor'], [64, 'Corpus Christi'], [71, 'Sagrado Corazón']];

// Domingo de Pascua (algoritmo gregoriano de Meeus, Jones y Butcher).
function pascua(anio) {
    const a = anio % 19;
    const b = Math.floor(anio / 100);
    const c = anio % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const g = Math.floor((8 * b + 13) / 25);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;
    return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const lunesSiguiente = (dia) => sumarDias(dia, (8 - diaSemana(dia)) % 7); // si ya es lunes, se queda

// [{ fecha: 'YYYY-MM-DD', nombre }] en orden. Si dos caen el mismo día, quedan juntos.
function festivosDe(anio) {
    const porFecha = new Map();
    const agregar = (fecha, nombre) => porFecha.set(fecha, porFecha.has(fecha) ? `${porFecha.get(fecha)} / ${nombre}` : nombre);
    for (const [md, nombre] of FIJOS) agregar(`${anio}-${md}`, nombre);
    for (const [md, nombre] of AL_LUNES) agregar(lunesSiguiente(`${anio}-${md}`), nombre);
    for (const [n, nombre] of DESDE_PASCUA) agregar(sumarDias(pascua(anio), n), nombre);
    return [...porFecha].map(([fecha, nombre]) => ({ fecha, nombre })).sort((x, y) => x.fecha.localeCompare(y.fecha));
}

if (require.main === module) {
    for (const anio of process.argv.slice(2).map(Number)) for (const f of festivosDe(anio)) console.log(f.fecha, f.nombre);
}

module.exports = { festivosDe, pascua };
