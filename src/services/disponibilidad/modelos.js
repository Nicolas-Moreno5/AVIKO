// Clases del diseño de la HU 0401.
const { BLOQUE, HORA_INICIO, HORA_FIN, MEDIODIA, SIN_VISITA } = require('../../config/agenda');
const { minutosDe, diaSemana } = require('../fechas');
const { normalizar } = require('../textos');
const { franjaParaCliente } = require('./formato');

// Una hora de la agenda. No lleva técnico ni precio: es lo que ve el cliente (CA-11).
class FranjaHoraria {
    constructor(fechaHora) {
        this.fechaHora = fechaHora;
        this.texto = franjaParaCliente(fechaHora);
    }

    get dia() { return this.fechaHora.slice(0, 10); }

    get minutos() { return minutosDe(this.fechaHora); }

    get jornada() { return this.minutos < MEDIODIA ? 'manana' : 'tarde'; }

    static horas() {
        const horas = [];
        for (let m = HORA_INICIO; m + BLOQUE <= HORA_FIN; m += BLOQUE) horas.push(m);
        return horas;
    }
}

class Tecnico {
    constructor({ id, nombre }) {
        Object.assign(this, { id, nombre, horarios: [], ocupado: [] });
    }

    // Su horario cubre la hora completa.
    trabaja(dia, inicio) {
        const d = diaSemana(dia);
        return this.horarios.some((h) => h.dia === d && inicio >= h.desde && inicio + BLOQUE <= h.hasta);
    }

    tieneCita(dia, inicio) {
        return this.ocupado.some((o) => chocan(o, dia, inicio));
    }
}

const chocan = (o, dia, inicio) => o.dia === dia && (o.minutos === null || Math.abs(o.minutos - inicio) < BLOQUE);

class Servicio {
    constructor({ catalogoDAO }) {
        this.dao = catalogoDAO;
    }

    // Acepta el código ("cucarachas") o el nombre del catálogo. null si no existe.
    async buscar(servicio, cx) {
        const t = normalizar(servicio);
        return (await this.dao.servicios(cx)).find((s) => s.codigo === t || normalizar(s.nombre) === t) || null;
    }

    async requiereVisitaTecnica(servicio, cx) {
        const s = await this.buscar(servicio, cx);
        return Boolean(s) && !SIN_VISITA.includes(s.codigo);
    }
}

class ZonaCobertura {
    constructor({ coberturaService }) {
        this.cobertura = coberturaService;
    }

    // { resultado: 'cubierta' | 'fuera' | 'ambigua' | 'desconocida', zona?, candidatas? }
    verificarCobertura(localidad) {
        return this.cobertura.verificar(localidad);
    }
}

module.exports = { FranjaHoraria, Tecnico, Servicio, ZonaCobertura, chocan };
