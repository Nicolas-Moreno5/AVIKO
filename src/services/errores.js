// Error de una regla de negocio. `codigo` sirve para decidir en código; `message`, para mostrar.
class ErrorNegocio extends Error {
    constructor(codigo, mensaje, detalle = {}) {
        super(mensaje);
        this.name = 'ErrorNegocio';
        this.codigo = codigo;
        this.detalle = detalle;
    }
}

module.exports = { ErrorNegocio };
