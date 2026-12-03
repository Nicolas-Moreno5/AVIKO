// Calcula las horas libres de la agenda. Todo se calcula aquí, nunca con IA.
const reglas = require('../../config/agenda');
const { ErrorNegocio } = require('../errores');
const { ahoraBogota, sumarDias, diaSemana, conHora } = require('../fechas');
const { FranjaHoraria, Tecnico, chocan } = require('./modelos');

const { ANTICIPACION_HORAS, VENTANA_DIAS, MAX_OPCIONES, BLOQUE, DIAS_LABORALES, HORA_INICIO, HORA_FIN } = reglas;

const masHoras = (fechaHora, horas) => new Date(Date.parse(`${fechaHora.replace(' ', 'T')}:00Z`) + horas * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const lista = (v) => (Array.isArray(v) ? v : [v]);
const minutosDeHora = (hora) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));

class FranjaService {
    constructor({ agendaTecnicaDAO, ocupacionAgenda, servicioCatalogo, zonaCobertura, reloj = ahoraBogota }) {
        Object.assign(this, { agendaTecnicaDAO, ocupacionAgenda, servicioCatalogo, zonaCobertura, reloj });
    }

    // Entre qué momentos se puede ofrecer: desde 24 horas después de ahora, hasta 15 días calendario.
    limites() {
        const ahora = this.reloj();
        const hoy = ahora.slice(0, 10);
        return { ahora, hoy, inicioMinimo: masHoras(ahora, ANTICIPACION_HORAS), fin: sumarDias(hoy, VENTANA_DIAS) };
    }

    // ───────────── Consulta del cliente ─────────────
    // Devuelve { tipo, opciones, hayMas, ... }. tipo: opciones, sin_visita, sin_cobertura, fecha_invalida o sin_cupos.
    async consultar({ servicio, zona, preferencia = {}, desde, hasta, limite = MAX_OPCIONES, offset = 0 }) {
        return this._conError(async () => {
            if (!(await this.servicioCatalogo.requiereVisitaTecnica(servicio))) return { tipo: 'sin_visita' };
            const cobertura = await this.zonaCobertura.verificarCobertura(zona);
            if (cobertura.resultado !== 'cubierta') return { tipo: 'sin_cobertura' };

            const { codigo } = await this.servicioCatalogo.buscar(servicio);
            const { hoy, fin } = this.limites();
            const dias = await this._cargar({ servicio: codigo, zona: cobertura.zona, desde: hoy, hasta: fin });
            const todas = this._libres(dias, this.limites(), desde, hasta);
            const pagina = (franjas) => ({ opciones: franjas.slice(offset, offset + limite), hayMas: franjas.length > offset + limite, total: franjas.length });

            const malo = this._motivo(preferencia, dias.festivos);
            if (malo) return { tipo: 'fecha_invalida', ...malo, ...pagina(this._cercanas(todas, malo, preferencia)) };
            const libres = this._filtrar(todas, preferencia);
            if (!libres.length) return { tipo: 'sin_cupos', opciones: [], hayMas: false, total: 0 };
            return { tipo: 'opciones', ...pagina(libres) };
        });
    }

    // Todas las horas libres que cumplen la preferencia (CtrlDisponibilidad.buscarLibres).
    async buscarLibres({ servicio = null, zona = null, preferencia = {}, desde, hasta }, cx) {
        return this._conError(async () => {
            const { hoy, fin } = this.limites();
            return this._filtrar(this._libres(await this._cargar({ servicio, zona, desde: hoy, hasta: fin }, cx), this.limites(), desde, hasta), preferencia);
        });
    }

    // Técnicos que atienden ese servicio, en esa zona y a esa hora. `libre` dice si además no tienen cita. No asigna nada.
    async tecnicosHabilitados(servicio, zona, fechaHora, cx) {
        return this._conError(async () => {
            const dia = fechaHora.slice(0, 10);
            const agenda = await this._cargar({ servicio, zona, desde: dia, hasta: dia }, cx);
            if (agenda.festivos.has(dia)) return [];
            const inicio = minutosDeHora(fechaHora.slice(11));
            return agenda.tecnicos.filter((t) => t.trabaja(dia, inicio)).map((t) => ({ id: t.id, nombre: t.nombre, libre: !t.tieneCita(dia, inicio) }));
        });
    }

    // ───────────── Para la revisión (HU 0505) ─────────────
    // Misma agenda, pero con el técnico y sin los límites de 24 horas y 15 días, que son de la HU 0401.
    async libresPorTecnico(desde, hasta) {
        const agenda = await this._cargar({ desde, hasta });
        const ahora = this.reloj();
        const horarios = [];
        for (const { dia, inicio, fechaHora } of this._bloques(desde, hasta, agenda.festivos)) {
            if (fechaHora <= ahora) continue;
            for (const t of agenda.tecnicos) if (t.trabaja(dia, inicio) && !t.tieneCita(dia, inicio)) horarios.push({ tecnicoId: t.id, tecnico: t.nombre, fechaHora });
        }
        return horarios;
    }

    async tecnicoLibre(tecnicoId, fechaHora, cx) {
        const dia = fechaHora.slice(0, 10);
        const agenda = await this._cargar({ desde: dia, hasta: dia }, cx);
        const bloque = [...this._bloques(dia, dia, agenda.festivos)].find((b) => b.fechaHora === fechaHora);
        const t = agenda.tecnicos.find((x) => x.id === tecnicoId);
        return Boolean(bloque && t && fechaHora > this.reloj() && t.trabaja(dia, bloque.inicio) && !t.tieneCita(dia, bloque.inicio));
    }

    // ───────────── Por dentro ─────────────
    async _conError(tarea) {
        try {
            return await tarea();
        } catch (error) {
            if (error instanceof ErrorNegocio) throw error;
            throw new ErrorNegocio('AGENDA_NO_DISPONIBLE', 'No se pudo consultar la agenda.', { causa: error.message });
        }
    }

    async _cargar({ servicio = null, zona = null, desde, hasta }, cx) {
        const porId = new Map();
        for (const h of await this.agendaTecnicaDAO.horarios({ servicio, zona }, cx)) {
            if (!porId.has(h.id)) porId.set(h.id, new Tecnico(h));
            porId.get(h.id).horarios.push(h);
        }
        const tecnicos = [...porId.values()];
        const festivos = new Map((await this.agendaTecnicaDAO.festivos(desde, hasta, cx)).map((f) => [f.fecha, f.nombre]));
        const sinTecnico = [];
        // Se compara contra todos los técnicos, para no contar como "sin técnico" la cita de alguien de otra zona.
        const todos = servicio || zona ? await this._todos(cx) : tecnicos;
        for (const o of await this.ocupacionAgenda.ocupados(todos, cx)) {
            if (o.tecnicoId === null) sinTecnico.push(o);
            else porId.get(o.tecnicoId)?.ocupado.push(o);
        }
        return { tecnicos, festivos, sinTecnico };
    }

    async _todos(cx) {
        const vistos = new Map((await this.agendaTecnicaDAO.horarios({}, cx)).map((h) => [h.id, { id: h.id, nombre: h.nombre }]));
        return [...vistos.values()];
    }

    // Horas de trabajo: lunes a sábado, sin festivos, de 8 a 18.
    * _bloques(desde, hasta, festivos) {
        for (let dia = desde.slice(0, 10), n = 0; dia <= hasta.slice(0, 10) && n < 62; dia = sumarDias(dia, 1), n++) {
            if (!DIAS_LABORALES.includes(diaSemana(dia)) || festivos.has(dia)) continue;
            for (const inicio of FranjaHoraria.horas()) yield { dia, inicio, fechaHora: conHora(dia, inicio) };
        }
    }

    _libres({ tecnicos, festivos, sinTecnico }, { hoy, inicioMinimo, fin }, desde, hasta) {
        const a = desde && desde.slice(0, 10) > hoy ? desde : hoy;
        const b = hasta && hasta.slice(0, 10) < fin ? hasta : fin;
        const franjas = [];
        for (const { dia, inicio, fechaHora } of this._bloques(a, b, festivos)) {
            if (fechaHora < inicioMinimo) continue;
            const libres = tecnicos.filter((t) => t.trabaja(dia, inicio) && !t.tieneCita(dia, inicio)).length;
            // Una cita que no dice de qué técnico es gasta un cupo.
            if (libres > sinTecnico.filter((o) => chocan(o, dia, inicio)).length) franjas.push(new FranjaHoraria(fechaHora));
        }
        return franjas;
    }

    _rangoDeSemana(n) {
        const { hoy } = this.limites();
        const lunes = sumarDias(hoy, -((diaSemana(hoy) + 6) % 7) + n * 7);
        return [lunes, sumarDias(lunes, 6)];
    }

    // Por qué no se puede la fecha que pidió (CA-08). null si está bien.
    _motivo(p, festivos) {
        const { hoy, inicioMinimo, fin } = this.limites();
        if (p.fechaInexistente) return { motivo: 'inexistente', texto: p.fechaInexistente };
        const semana = Number.isInteger(p.semana) ? this._rangoDeSemana(p.semana) : null;
        const inicio = p.fecha || semana?.[0] || p.desde;
        if (inicio && inicio > fin) return { motivo: 'fuera_de_ventana', fecha: inicio, hasta: fin, esSemana: !p.fecha };
        if (p.hasta && p.hasta < hoy) return { motivo: 'pasada', fecha: p.hasta };
        if (!p.fecha) {
            return lista(p.diaSemana ?? 1).every((d) => d === 0) ? { motivo: 'domingo' } : null;
        }
        if (p.fecha < hoy) return { motivo: 'pasada', fecha: p.fecha };
        if (p.fecha === hoy) return { motivo: 'mismo_dia', fecha: p.fecha };
        if (diaSemana(p.fecha) === 0) return { motivo: 'domingo', fecha: p.fecha };
        if (festivos.has(p.fecha)) return { motivo: 'festivo', fecha: p.fecha, festivo: festivos.get(p.fecha) };
        // La última hora que le sirve de ese día todavía no cumple las 24 horas.
        const ultima = p.hora ? minutosDeHora(p.hora) : p.jornada === 'manana' ? reglas.MEDIODIA - BLOQUE : HORA_FIN - BLOQUE;
        if (conHora(p.fecha, Math.max(ultima, HORA_INICIO)) < inicioMinimo) return { motivo: 'anticipacion', fecha: p.fecha };
        return null;
    }

    _filtrar(franjas, p) {
        const semana = Number.isInteger(p.semana) ? this._rangoDeSemana(p.semana) : null;
        return this._filtrarHora(franjas.filter((f) => (!p.fecha || f.dia === p.fecha)
            && (p.diaSemana === undefined || lista(p.diaSemana).includes(diaSemana(f.dia)))
            && (!semana || (f.dia >= semana[0] && f.dia <= semana[1]))
            && (!p.desde || f.dia >= p.desde) && (!p.hasta || f.dia <= p.hasta)), p);
    }

    _filtrarHora(franjas, p) {
        return franjas.filter((f) => (!p.jornada || f.jornada === p.jornada)
            && (!p.hora || f.minutos === minutosDeHora(p.hora))
            && (!p.horaDesde || f.minutos >= minutosDeHora(p.horaDesde))
            && (!p.horaHasta || f.minutos + BLOQUE <= minutosDeHora(p.horaHasta)));
    }

    // Las horas más próximas a lo que pidió, en orden. Si se puede, respeta la jornada o la hora.
    _cercanas(todas, { motivo, fecha }, p) {
        const conHoraPedida = this._filtrarHora(todas, p);
        const franjas = conHoraPedida.length ? conHoraPedida : todas;
        if (motivo === 'fuera_de_ventana') return franjas.slice(-MAX_OPCIONES);
        const despues = fecha ? franjas.filter((f) => f.dia > fecha) : franjas;
        return despues.length ? despues : franjas.slice(-MAX_OPCIONES);
    }
}

module.exports = { FranjaService };
