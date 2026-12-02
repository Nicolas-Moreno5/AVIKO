// Precios: salen de la tabla `tarifa` (RN-11), nunca de la IA.
const ALCANCE = 'Productos homologados, aplicación y certificado.';
const ADVERTENCIA = 'Es un valor estimado: no reemplaza el diagnóstico técnico y puede ajustarse.'; // RN-14

const CATEGORIA = { Hogar: 'Hogar', Comercio: 'Comercio', Restaurante: 'Comercio' };

const pesos = (n) => `$${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

class TarifaService {
    constructor({ catalogoDAO }) {
        this.dao = catalogoDAO;
    }

    // null si ese inmueble no se cotiza (RN-12) o no hay tarifa.
    async buscar(servicioCodigo, tipoInmueble, cx) {
        const categoria = CATEGORIA[tipoInmueble];
        return categoria && servicioCodigo ? this.dao.tarifa(servicioCodigo, categoria, cx) : null;
    }
}

// "por servicio" / "por persona" / "por servicio, según capacidad"
const rango = (t) => `${pesos(t.minimo)} – ${pesos(t.maximo)} COP por ${t.unidad}`;

module.exports = { TarifaService, ALCANCE, ADVERTENCIA, rango, pesos };
