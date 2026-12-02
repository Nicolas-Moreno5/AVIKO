// Entender respuestas cortas sin IA: se usa como respaldo y para validar lo que devuelve la IA.
const NO_SABE = 'No sabe';

const normalizar = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\p{Pd}/gu, '-').replace(/\s+/g, ' ').trim();

// El orden importa: lo más específico va primero ("bodega de restaurante" es bodega).
const INMUEBLES = [
    ['Bodega', /\b(bodegas?|almacenamiento|depositos?)\b/],
    ['Industria', /\b(industrias?|industrial|fabricas?|plantas? de produccion)\b/],
    ['Restaurante', /\b(restaurantes?|cafeterias?|panaderias?|comidas rapidas|asadero|pizzeria)\b/],
    ['Otro', /\b(colegios?|escuelas?|jardin infantil|universidad|hospital|clinica|iglesia|finca)\b/],
    ['Comercio', /\b(comercios?|comercial(es)?|locales|local|tiendas?|oficinas?|negocios?|almacen(es)?|hotel(es)?|supermercado|drogueria|peluqueria)\b/],
    ['Hogar', /\b(hogar(es)?|casas?|apartamentos?|aptos?|apartaestudio|vivienda|residencial|residencia|conjunto)\b/],
];
const TIPOS_INMUEBLE = INMUEBLES.map(([tipo]) => tipo);

function tipoInmueble(texto) {
    const t = normalizar(texto);
    const hallado = INMUEBLES.find(([, patron]) => patron.test(t));
    return hallado ? hallado[0] : null;
}

const NIVELES = ['Leve', 'Moderado', 'Severo', 'Preventivo'];

function nivelProblema(texto) {
    const t = normalizar(texto);
    const hallados = [
        ['Severo', /\b(sever[oa]|grave|fuerte|muchisim[oa]s?|invadid[oa]s?|infestad[oa]s?|por todas? partes?)\b/],
        ['Moderado', /\b(moderad[oa]|medi[oa]|regular|intermedi[oa])\b/],
        ['Leve', /\b(leve|poc[oa]s?|poquit[oa]s?|bajo|una que otra)\b/],
        ['Preventivo', /\b(preventiv[oa]|prevencion)\b/],
    ].filter(([, patron]) => patron.test(t));
    return hallados.length === 1 ? hallados[0][0] : null; // dos niveles a la vez es ambiguo
}

const noSabe = (texto) => /\b(no (lo )?se|no sabria|no sabe|ni idea|no (estoy|tengo) (segur[oa]|idea|claro)|desconozco)\b/.test(normalizar(texto));

// 'si', 'no' o null cuando no es una respuesta clara
function siNo(texto) {
    const t = normalizar(texto).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (noSabe(t) || /^no (entiendo|entendi|comprendo|hay problema|tengo problema|hay inconveniente)\b/.test(t)) return null;
    if (/^(si|claro|bueno|ok|listo) (que )?no\b/.test(t)) return /^(si|listo) no\b/.test(t) ? null : 'no'; // "claro que no"
    if (/^(no|nop|para nada|negativo|ahora no|mejor no|rechazo|incorrecto)\b/.test(t)) return 'no';
    if (/^(si|sip|claro|dale|ok|okay|listo|correcto|acepto|confirmo|de acuerdo|esta bien|perfecto|por supuesto|bueno|afirmativo|exacto|asi es|esa misma|la misma|ahi mismo)\b/.test(t)) return 'si';
    return null;
}

const recortar = (texto, maximo) => [...String(texto).trim()].slice(0, maximo).join('');

module.exports = { NO_SABE, NIVELES, TIPOS_INMUEBLE, normalizar, tipoInmueble, nivelProblema, noSabe, siNo, recortar };
