// Arma todas las piezas de los sprints 3 y 5. En las pruebas se pasan otro `pool`, otro `completar` u otro `reloj`.
const ClienteDAO = require('../dao/ClienteDAO');
const CatalogoDAO = require('../dao/CatalogoDAO');
const SolicitudDAO = require('../dao/SolicitudDAO');
const CotizacionDAO = require('../dao/CotizacionDAO');
const ServicioDAO = require('../dao/ServicioDAO');
const ProtocoloDAO = require('../dao/ProtocoloDAO');
const EnvioSeguimientoDAO = require('../dao/EnvioSeguimientoDAO');
const IncidenteDAO = require('../dao/IncidenteDAO');
const ValoracionDAO = require('../dao/ValoracionDAO');
const RevisionDAO = require('../dao/RevisionDAO');
const AgendaDAO = require('../dao/AgendaDAO');
const NotificacionDAO = require('../dao/NotificacionDAO');
const ConversacionDAO = require('../dao/ConversacionDAO');
const NotificacionService = require('./notificacionService');
const CoberturaService = require('./coberturaService');
const RevisionService = require('./revisionService');
const { TarifaService } = require('./tarifaService');
const { SolicitudService } = require('./solicitudService');
const { ServicioService } = require('./servicioService');
const { SeguimientoService } = require('./seguimientoService');
const { ValoracionService } = require('./valoracionService');
const { IncidenteService } = require('./incidenteService');
const { crearDisponibilidadService } = require('./disponibilidadService');
const { AsistenteIA } = require('./asistenteIA');

function crearServicios({ pool = require('../config/db'), completar, reloj } = {}) {
    const p = {
        pool, completar, reloj,
        clienteDAO: new ClienteDAO(pool), catalogoDAO: new CatalogoDAO(pool), solicitudDAO: new SolicitudDAO(pool), cotizacionDAO: new CotizacionDAO(pool),
        servicioDAO: new ServicioDAO(pool), protocoloDAO: new ProtocoloDAO(pool), envioSeguimientoDAO: new EnvioSeguimientoDAO(pool),
        incidenteDAO: new IncidenteDAO(pool), valoracionDAO: new ValoracionDAO(pool), revisionDAO: new RevisionDAO(pool), agendaDAO: new AgendaDAO(pool),
        notificacionDAO: new NotificacionDAO(pool), conversacionDAO: new ConversacionDAO(pool),
    };
    p.notificacionService = new NotificacionService(p);
    p.tarifaService = new TarifaService(p);
    p.coberturaService = new CoberturaService(p);
    p.disponibilidadService = crearDisponibilidadService(p);
    p.solicitudService = new SolicitudService(p);
    p.servicioService = new ServicioService(p);
    p.seguimientoService = new SeguimientoService(p);
    p.valoracionService = new ValoracionService(p);
    p.incidenteService = new IncidenteService(p);
    p.revisionService = new RevisionService(p);
    p.asistenteIA = new AsistenteIA(p);
    require('./disponibilidad').conectarDisponibilidad(p); // Sprint 4, HU 0401
    return p;
}

module.exports = { crearServicios };
