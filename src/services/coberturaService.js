const { normalizar } = require('./textos');

// Lugares conocidos que hoy no están en la tabla `cobertura`. Sirven para responder sin volver a preguntar.
// Si algún día se agregan a la tabla, la tabla manda.
const FUERA = ['usme', 'tunjuelito', 'rafael uribe uribe', 'rafael uribe', 'antonio narino', 'santa fe', 'la candelaria', 'los martires', 'sumapaz',
    'medellin', 'cali', 'barranquilla', 'cartagena', 'bucaramanga', 'pereira', 'manizales', 'ibague', 'villavicencio', 'cucuta', 'tunja', 'santa marta',
    'girardot', 'fusagasuga', 'facatativa', 'sibate', 'tabio', 'bojaca', 'choconta', 'melgar'];

const contiene = (texto, lugar) => new RegExp(`(^|[^a-z0-9])${lugar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(texto);

class CoberturaService {
    constructor({ catalogoDAO }) {
        this.dao = catalogoDAO;
    }

    // resultado: 'cubierta' | 'fuera' | 'ambigua' (hay que precisar) | 'desconocida' (no se reconoce el lugar)
    async verificar(texto) {
        const t = normalizar(texto);
        const zonas = await this.dao.zonasCobertura();
        const halladas = zonas.filter((z) => contiene(t, normalizar(z.zona)));
        if (halladas.length === 1) return { resultado: 'cubierta', zona: halladas[0].zona };
        if (halladas.length > 1) return { resultado: 'ambigua', candidatas: halladas.map((z) => z.zona) };
        if (FUERA.some((lugar) => contiene(t, lugar) || t === lugar.replace(/^(la|los) /, ''))) return { resultado: 'fuera' };
        if (contiene(t, 'bogota') || contiene(t, 'cundinamarca')) return { resultado: 'ambigua', candidatas: [] };
        return { resultado: 'desconocida' };
    }
}

module.exports = CoberturaService;
