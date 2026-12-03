// Reglas de la agenda (HU 0401). Es el único lugar donde están estos números.
module.exports = Object.freeze({
    HORA_INICIO: 8 * 60, // 8:00 a. m., en minutos
    HORA_FIN: 18 * 60, // 6:00 p. m.
    BLOQUE: 60, // minutos que dura cada franja
    MEDIODIA: 12 * 60, // antes es "mañana"; desde aquí es "tarde"
    ANTICIPACION_HORAS: 24,
    VENTANA_DIAS: 15, // días calendario
    MAX_OPCIONES: 5, // por mensaje
    DIAS_LABORALES: Object.freeze([1, 2, 3, 4, 5, 6]), // lunes a sábado
    SIN_VISITA: Object.freeze(['curso']), // servicios que no son una visita técnica
    ATENCION: 'lunes a sábado, de 8:00 a. m. a 6:00 p. m.',
});
