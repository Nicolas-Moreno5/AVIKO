// Dice qué horas de qué técnico ya están tomadas.
const { ahoraBogota, minutosDe, leerFechaLibre } = require('../fechas');
const { mismoTecnico } = require('../disponibilidadService');

const NO_EXISTE = ['42P01', '42703']; // la tabla o la columna todavía no existe

class OcupacionAgenda {
    constructor({ ocupacionDAO, reloj = ahoraBogota }) {
        Object.assign(this, { dao: ocupacionDAO, reloj });
    }

    // Para agregar otra fuente de citas (por ejemplo, la tabla que cree la HU 0402): escribe su consulta en OcupacionDAO
    // y súmala a esta lista. Cada fila: { tecnico_id o tecnico (nombre), fecha_hora 'YYYY-MM-DD HH:MM' o texto libre }.
    _fuentes() {
        return [
            ['cita', (cx) => this.dao.citas(cx)],
            ['visitas_tecnicas', (cx) => this.dao.visitas(cx)],
            ['revision_servicio', (cx) => this.dao.revisiones(cx)],
            ['servicio', (cx) => this.dao.servicios(cx)],
        ];
    }

    // [{ tecnicoId, dia, minutos }]. `tecnicoId` null: hay una cita, pero no se sabe de quién.
    // `minutos` null: se sabe el día pero no la hora, así que ocupa todo el día.
    async ocupados(tecnicos, cx) {
        const todas = [];
        for (const [nombre, consultar] of this._fuentes()) {
            let filas = [];
            try {
                filas = await consultar(cx);
            } catch (error) {
                // Si la tabla no existe, no hay citas ahí. Cualquier otro error se avisa:
                // no se pueden mostrar como libres horas que no se pudieron revisar (CA-13).
                if (!NO_EXISTE.includes(error.code)) throw error;
                console.error(`⚠️ Agenda: no existe ${nombre}, se sigue sin ella.`);
            }
            for (const f of filas) todas.push(...this._leer(f, tecnicos));
        }
        return todas;
    }

    _leer(fila, tecnicos) {
        const cuando = fila.fecha_hora
            ? { dia: fila.fecha_hora.slice(0, 10), minutos: minutosDe(fila.fecha_hora) }
            : leerFechaLibre(fila.texto, fila.fecha_registro || this.reloj());
        if (!cuando) return []; // un texto que no se entiende no dice qué hora ocupa
        if (fila.tecnico_id) return [{ tecnicoId: fila.tecnico_id, ...cuando }];
        const suyos = fila.tecnico ? tecnicos.filter((t) => mismoTecnico(fila.tecnico, t.nombre)) : [];
        return suyos.length ? suyos.map((t) => ({ tecnicoId: t.id, ...cuando })) : [{ tecnicoId: null, ...cuando }];
    }
}

module.exports = { OcupacionAgenda };
