const { EventEmitter } = require('node:events');

// Avisos para el asesor. `crear` guarda; `emitir` avisa en tiempo real y se llama solo después de confirmar la transacción.
class NotificacionService {
    constructor({ notificacionDAO }) {
        this.dao = notificacionDAO;
        this.eventos = new EventEmitter();
    }

    // Devuelve una lista (vacía si el aviso ya existía) para poder juntar varias y emitirlas al final.
    async crear(tipo, referencia, mensaje, cx) {
        const fila = await this.dao.crear({ tipo, referencia, mensaje }, cx);
        return fila ? [fila] : [];
    }

    emitir(notificaciones) {
        for (const n of notificaciones) {
            try {
                this.eventos.emit('nueva', n);
            } catch (error) {
                console.error('⚠️ No se pudo avisar al asesor en tiempo real:', error.message); // queda guardada como pendiente
            }
        }
    }

    async crearYEmitir(tipo, referencia, mensaje) {
        this.emitir(await this.crear(tipo, referencia, mensaje));
    }

    alCrear(funcion) {
        this.eventos.on('nueva', funcion);
    }

    pendientes() {
        return this.dao.pendientes();
    }

    marcarLeida(id) {
        return this.dao.marcarLeida(id);
    }
}

module.exports = NotificacionService;
