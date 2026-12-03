// Cómo se le muestran los días y las horas al cliente.
const { diaSemana, minutosDe } = require('../fechas');

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const mayuscula = (t) => t[0].toUpperCase() + t.slice(1);

// 480 → "8:00 a. m.", 720 → "12:00 m.", 900 → "3:00 p. m."
function horaParaCliente(minutos) {
    const h = Math.floor(minutos / 60) % 24;
    const texto = `${h % 12 || 12}:${String(minutos % 60).padStart(2, '0')}`;
    return minutos === 720 ? `${texto} m.` : `${texto} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

// "Martes 1 de diciembre"
function diaParaCliente(dia, conMayuscula = true) {
    const texto = `${DIAS[diaSemana(dia)]} ${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]}`;
    return conMayuscula ? mayuscula(texto) : texto;
}

// "Martes 1 de diciembre, 8:00 a. m."
const franjaParaCliente = (fechaHora, conMayuscula = true) => `${diaParaCliente(fechaHora, conMayuscula)}, ${horaParaCliente(minutosDe(fechaHora))}`;

module.exports = { horaParaCliente, diaParaCliente, franjaParaCliente };
