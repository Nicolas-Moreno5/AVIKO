// Arma las piezas de la HU 0401 y las suma a las que ya existen.
const AgendaTecnicaDAO = require('../../dao/AgendaTecnicaDAO');
const OcupacionDAO = require('../../dao/OcupacionDAO');
const ConsultaDisponibilidadDAO = require('../../dao/ConsultaDisponibilidadDAO');
const DerivacionDAO = require('../../dao/DerivacionDAO');
const { OcupacionAgenda } = require('./ocupacionAgenda');
const { FranjaService } = require('./franjaService');
const { Servicio, ZonaCobertura } = require('./modelos');
const { CtrlDisponibilidad } = require('./ctrlDisponibilidad');
const { CtrlInterpretacion } = require('./ctrlInterpretacion');
const { ConsultaDisponibilidad } = require('./consultaDisponibilidad');
const { DerivacionService } = require('./derivacionService');

// Lo mínimo para leer la agenda. Lo usa también disponibilidadService (revisión, HU 0505).
function crearAgenda({ pool, reloj, catalogoDAO, coberturaService }) {
    const p = { pool, reloj, catalogoDAO, coberturaService, agendaTecnicaDAO: new AgendaTecnicaDAO(pool), ocupacionDAO: new OcupacionDAO(pool) };
    p.ocupacionAgenda = new OcupacionAgenda(p);
    p.servicioCatalogo = new Servicio(p);
    p.zonaCobertura = new ZonaCobertura(p);
    p.franjaService = new FranjaService(p);
    return p;
}

function conectarDisponibilidad(p) {
    const n = crearAgenda(p);
    n.consultaDisponibilidadDAO = new ConsultaDisponibilidadDAO(p.pool);
    n.derivacionDAO = new DerivacionDAO(p.pool);
    n.notificacionService = p.notificacionService;
    n.ctrlDisponibilidad = new CtrlDisponibilidad(n);
    n.ctrlInterpretacion = new CtrlInterpretacion(n);
    n.consultaDisponibilidad = new ConsultaDisponibilidad(n);
    n.derivacionService = new DerivacionService(n);
    return Object.assign(p, n);
}

module.exports = { crearAgenda, conectarDisponibilidad };
