// TODO Sprint 4: reemplazar por HU 0401. El resto del código solo usa obtenerHorariosLibres y estaLibre.
// HECHO (Sprint 4): obtenerHorariosLibres y estaLibre usan la agenda real de la HU 0401. El cálculo de abajo queda solo
// de respaldo, para una base donde todavía no se ha corrido la migración 003.
const { normalizar } = require('./textos');
const { DIAS, MERIDIANO, ahoraBogota, sumarDias, diaSemana, minutosDe, conHora, esFechaHora, aMinutos, leerFechaLibre } = require('./fechas');

const APERTURA = 8 * 60;
const CIERRE = 18 * 60;
const DURACION = 60;

// Entiende textos como "Lunes a Sábado: 8:00 a.m. - 12:00 m.". Si no entiende las horas, no ofrece a ese técnico.
function leerDisponibilidad(texto) {
    const t = normalizar(texto);
    const dias = new Set();
    let resto = t.replace(new RegExp(`\\b(${DIAS.join('|')}) a (${DIAS.join('|')})\\b`, 'g'), (_, desde, hasta) => {
        for (let d = DIAS.indexOf(desde); ; d = (d + 1) % 7) {
            dias.add(d);
            if (d === DIAS.indexOf(hasta)) break;
        }
        return ' ';
    });
    DIAS.forEach((nombre, d) => { if (new RegExp(`\\b${nombre}\\b`).test(resto)) dias.add(d); });
    if (!dias.size) [1, 2, 3, 4, 5, 6].forEach((d) => dias.add(d));
    dias.delete(0); // RN-67: no se atiende el domingo

    const horas = [...resto.matchAll(new RegExp(`\\b(\\d{1,2})(?::(\\d{2}))?\\s*${MERIDIANO}?`, 'g'))].map((m) => aMinutos(m[1], m[2], m[3] && m[3][0]));
    const franjas = [];
    for (let i = 0; i + 1 < horas.length; i += 2) {
        if (horas[i] === null || horas[i + 1] === null) continue;
        const desde = Math.max(horas[i], APERTURA);
        const hasta = Math.min(horas[i + 1], CIERRE);
        if (desde < hasta) franjas.push([desde, hasta]);
    }
    return { dias, franjas };
}

const sinTitulo = (nombre) => normalizar(nombre).replace(/\b(ing|tec|tecnico|tecnica|ingeniero|ingeniera)\b\.?/g, '').replace(/\s+/g, ' ').trim();

// Compara por palabras completas: "Laura" o "Laura Rodríguez" sirven para "Téc. Laura Rodríguez".
function mismoTecnico(escrito, tecnico) {
    const a = sinTitulo(escrito).split(' ').filter(Boolean);
    const b = sinTitulo(tecnico).split(' ').filter(Boolean);
    return a.length > 0 && (a.every((p) => b.includes(p)) || b.every((p) => a.includes(p)));
}

function crearDisponibilidadService({ agendaDAO, reloj = ahoraBogota }) {
    let agenda = null;
    async function agendaReal(cx) {
        if (!agenda && agendaDAO.pool) agenda = require('./disponibilidad').crearAgenda({ pool: agendaDAO.pool, reloj });
        return agenda && await agenda.agendaTecnicaDAO.existe(cx) ? agenda.franjaService : null;
    }

    async function cargar(cx) {
        const [tecnicos, visitas, exactas] = [await agendaDAO.tecnicos(cx), await agendaDAO.visitasVigentes(cx), await agendaDAO.ocupacionExacta(cx)];
        const ocupado = new Map(tecnicos.map((t) => [t.id, []]));
        for (const o of exactas) ocupado.get(o.tecnico_id)?.push({ dia: o.fecha_hora.slice(0, 10), minutos: minutosDe(o.fecha_hora) });
        for (const v of visitas) {
            const fecha = leerFechaLibre(v.fecha_hora_programada, v.fecha_registro || reloj());
            if (!fecha) continue; // texto que no se entiende: no se puede saber qué hora ocupa
            for (const t of tecnicos) if (mismoTecnico(v.tecnico_asignado, t.nombre)) ocupado.get(t.id).push(fecha);
        }
        return tecnicos.map((t) => ({ ...t, ...leerDisponibilidad(t.disponibilidad), ocupado: ocupado.get(t.id) }));
    }

    function libre(tecnico, fechaHora, ahora) {
        const dia = fechaHora.slice(0, 10);
        const inicio = minutosDe(fechaHora);
        if (fechaHora <= ahora || inicio % DURACION !== 0 || !tecnico.dias.has(diaSemana(dia))) return false;
        if (!tecnico.franjas.some(([desde, hasta]) => inicio >= desde && inicio + DURACION <= hasta)) return false;
        // Una visita con día pero sin hora clara ocupa todo el día de ese técnico.
        return !tecnico.ocupado.some((o) => o.dia === dia && (o.minutos === null || Math.abs(o.minutos - inicio) < DURACION));
    }

    // Franjas libres de 1 hora entre dos días 'YYYY-MM-DD' (incluidos).
    async function obtenerHorariosLibres(desde, hasta) {
        const real = await agendaReal();
        if (real) return real.libresPorTecnico(desde.slice(0, 10), hasta.slice(0, 10));
        const tecnicos = await cargar();
        const ahora = reloj();
        const horarios = [];
        for (let dia = desde.slice(0, 10), n = 0; dia <= hasta.slice(0, 10) && n < 62; dia = sumarDias(dia, 1), n++) {
            for (let m = APERTURA; m + DURACION <= CIERRE; m += DURACION) {
                const fechaHora = conHora(dia, m);
                for (const t of tecnicos) if (libre(t, fechaHora, ahora)) horarios.push({ tecnicoId: t.id, tecnico: t.nombre, fechaHora });
            }
        }
        return horarios;
    }

    async function estaLibre(tecnicoId, fechaHora, cx) {
        if (!esFechaHora(fechaHora)) return false;
        const real = await agendaReal(cx);
        if (real) return real.tecnicoLibre(tecnicoId, fechaHora, cx);
        const tecnico = (await cargar(cx)).find((t) => t.id === tecnicoId);
        return Boolean(tecnico) && libre(tecnico, fechaHora, reloj());
    }

    return { obtenerHorariosLibres, estaLibre };
}

module.exports = { crearDisponibilidadService, leerDisponibilidad, mismoTecnico };
