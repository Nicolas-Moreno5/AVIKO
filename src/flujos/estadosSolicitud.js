// Máquina de estados de la solicitud (Sprint 3). Para ajustar el flujo, se cambia solo esta tabla.
const TRANSICIONES = {
    'Iniciada': ['En recopilación', 'Cancelada', 'Abandonada'],
    'En recopilación': ['Clasificada', 'Cancelada', 'Abandonada'],
    'Clasificada': ['Cotizada', 'Requiere evaluación', 'Cancelada', 'Abandonada'],
    'Cotizada': ['Procesada', 'Cancelada', 'Abandonada'],
    'Requiere evaluación': ['Procesada', 'Cancelada', 'Abandonada'],
    'Procesada': [],
    'Cancelada': [],
    'Abandonada': [], // solo vuelve al estado que tenía: ver puedePasar
};

const EN_CURSO = ['Iniciada', 'En recopilación', 'Clasificada', 'Cotizada', 'Requiere evaluación'];

function puedePasar(solicitud, nuevo) {
    if (solicitud.estado === 'Abandonada') return EN_CURSO.includes(nuevo) && nuevo === solicitud.estado_previo;
    return (TRANSICIONES[solicitud.estado] || []).includes(nuevo);
}

module.exports = { TRANSICIONES, EN_CURSO, puedePasar };
