const { HORA_INICIO, HORA_FIN, DIAS_LABORALES } = require('../../config/agenda');
const { ahoraBogota, diaSemana, minutosDe } = require('../fechas');
const { recortar } = require('../textos');

// Pasa un caso a un asesor: queda guardado y le llega un aviso a su panel.
class DerivacionService {
    constructor({ derivacionDAO, agendaTecnicaDAO, notificacionService, reloj = ahoraBogota }) {
        Object.assign(this, { dao: derivacionDAO, agendaTecnicaDAO, notificacionService, reloj });
    }

    async crear({ clienteId, conversacionId, motivo, resumen }) {
        const d = await this.dao.crear({ clienteId, conversacionId, motivo: recortar(motivo, 60), resumen: recortar(resumen, 2000) });
        await this.notificacionService.crearYEmitir('contacto_asesor', `DER-${String(d.id).padStart(6, '0')}`, `${motivo}. ${recortar(resumen, 1500)}`);
        return d;
    }

    // ¿La empresa está atendiendo en este momento?
    async enHorario() {
        const ahora = this.reloj();
        const dia = ahora.slice(0, 10);
        const minutos = minutosDe(ahora);
        if (!DIAS_LABORALES.includes(diaSemana(dia)) || minutos < HORA_INICIO || minutos >= HORA_FIN) return false;
        try {
            return (await this.agendaTecnicaDAO.festivos(dia, dia)).length === 0;
        } catch {
            return true; // si no se pueden leer los festivos, basta con el día y la hora
        }
    }
}

module.exports = { DerivacionService };
