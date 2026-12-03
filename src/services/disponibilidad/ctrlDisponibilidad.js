// Punto de entrada de la agenda. Las historias 0402 a 0406 usan estas funciones.
const { HORA_FIN, HORA_INICIO, BLOQUE } = require('../../config/agenda');
const { esFechaHora } = require('../fechas');
const { ErrorNegocio } = require('../errores');

class CtrlDisponibilidad {
    constructor({ franjaService, servicioCatalogo, zonaCobertura }) {
        Object.assign(this, { franjas: franjaService, servicioCatalogo, zonaCobertura });
    }

    // Desde lo que escribe el cliente. `localidad` es texto libre: se busca en la lista oficial.
    async solicitarDisponibilidad(servicio, localidad, preferencia = {}, { offset = 0 } = {}) {
        return this.franjas.consultar({ servicio, zona: localidad, preferencia, offset });
    }

    // Con el servicio y la zona ya confirmados. `offset` es para "más opciones".
    async consultarDisponibilidad(servicio, zona, preferencia = {}, { offset = 0, desde, hasta } = {}) {
        return this.franjas.consultar({ servicio, zona, preferencia, offset, desde, hasta });
    }

    // Todas las franjas libres entre dos días 'YYYY-MM-DD'. Nunca dice el técnico.
    async buscarLibres(servicio, zona, preferencia = {}, desde, hasta) {
        return this.franjas.buscarLibres({ ...await this._exactos(servicio, zona), preferencia, desde, hasta });
    }

    // ¿Hay algún técnico libre en esa zona, ese día 'YYYY-MM-DD' y a esa hora 'HH:MM'? (para cualquier servicio)
    async estaLibre(fecha, hora, zona) {
        return this._hay(null, zona, fecha, hora);
    }

    // Vuelve a revisar una franja. La 0402 debe llamarla justo antes de guardar la cita.
    // { libre: true } o { libre: false, motivo }. `cx`: conexión dentro de una transacción.
    async verificarFranja(servicio, zona, fecha, hora, cx) {
        if (!(await this.servicioCatalogo.requiereVisitaTecnica(servicio, cx))) return { libre: false, motivo: 'sin_visita' };
        const cobertura = await this.zonaCobertura.verificarCobertura(zona);
        if (cobertura.resultado !== 'cubierta') return { libre: false, motivo: 'sin_cobertura' };
        const { codigo } = await this.servicioCatalogo.buscar(servicio, cx);
        return await this._hay(codigo, cobertura.zona, fecha, hora, cx) ? { libre: true } : { libre: false, motivo: 'no_disponible' };
    }

    // Técnicos que pueden atender esa franja: [{ id, nombre, libre }]. No asigna a nadie. Es solo para uso interno.
    async tecnicosHabilitados(servicio, zona, fechaHora, cx) {
        if (!esFechaHora(fechaHora)) return [];
        const { servicio: codigo, zona: oficial } = await this._exactos(servicio, zona, cx);
        return this.franjas.tecnicosHabilitados(codigo, oficial, fechaHora, cx);
    }

    async _exactos(servicio, zona, cx) {
        const s = await this.servicioCatalogo.buscar(servicio, cx);
        const cobertura = await this.zonaCobertura.verificarCobertura(zona);
        if (!s) throw new ErrorNegocio('SERVICIO_DESCONOCIDO', 'No conozco ese servicio.');
        if (cobertura.resultado !== 'cubierta') throw new ErrorNegocio('SIN_COBERTURA', 'No hay cobertura en esa zona.');
        return { servicio: s.codigo, zona: cobertura.zona };
    }

    async _hay(servicio, zona, fecha, hora, cx) {
        const fechaHora = `${fecha} ${hora}`;
        if (!esFechaHora(fechaHora)) return false;
        const minutos = Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
        if (minutos < HORA_INICIO || minutos + BLOQUE > HORA_FIN || minutos % BLOQUE) return false;
        return (await this.franjas.buscarLibres({ servicio, zona, desde: fecha, hasta: fecha }, cx)).some((f) => f.fechaHora === fechaHora);
    }
}

module.exports = { CtrlDisponibilidad };
