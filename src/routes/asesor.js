// Panel del asesor: rutas /api/asesor/* y avisos en tiempo real. Todo exige la sesión, menos el ingreso.
const express = require('express');
const { AccesoAsesor } = require('../services/accesoAsesor');
const { ErrorNegocio } = require('../services/errores');
const { ahoraBogota, esFechaHora } = require('../services/fechas');
const { recortar } = require('../services/textos');

const ESTADO_HTTP = { NO_EXISTE: 404, NO_ENCONTRADO: 404, DATO_INVALIDO: 400, FECHA_INVALIDA: 400, FECHA_PASADA: 400, FALTA_VISITA: 400 };

function entero(valor) {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new ErrorNegocio('DATO_INVALIDO', 'El número no es válido.');
    return n;
}

const textoOpcional = (valor, maximo) => (typeof valor === 'string' && valor.trim() ? recortar(valor, maximo) : null);

function crearRutas({ servicios: s, flujos, acceso, reloj = ahoraBogota }) {
    const rutas = express.Router();
    rutas.use(express.json({ limit: '20kb' }));
    rutas.use((req, res, next) => {
        res.set('Cache-Control', 'no-store'); // datos de clientes: no se guardan en el navegador
        next();
    });

    rutas.post('/login', (req, res) => {
        if (!acceso.configurado) return res.status(503).json({ error: 'Falta configurar ASESOR_USER y ASESOR_PASS en el archivo .env.' });
        const r = acceso.entrar(req.body?.usuario, req.body?.clave, req.ip);
        if (!r) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        if (r.bloqueado) return res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
        return res.json(r);
    });

    rutas.use((req, res, next) => {
        const [tipo, token] = (req.get('authorization') || '').split(' ');
        req.asesor = tipo === 'Bearer' ? acceso.verificar(token) : null;
        if (!req.asesor) return res.status(401).json({ error: 'Debes iniciar sesión.' });
        return next();
    });

    const actor = (req) => recortar(`asesor ${req.asesor.usuario}`, 60);

    async function leerVisita(cuerpo) {
        const { fechaHora } = cuerpo || {};
        if (!fechaHora) return {};
        if (!esFechaHora(fechaHora)) throw new ErrorNegocio('FECHA_INVALIDA', 'La fecha de la visita no es válida.');
        if (fechaHora <= reloj()) throw new ErrorNegocio('FECHA_PASADA', 'La fecha de la visita ya pasó.');
        const tecnicoId = cuerpo.tecnicoId ? entero(cuerpo.tecnicoId) : null;
        if (tecnicoId && !(await s.agendaDAO.tecnicos()).some((t) => t.id === tecnicoId)) throw new ErrorNegocio('DATO_INVALIDO', 'Ese técnico no existe.');
        return { fechaHora, tecnicoId, direccion: textoOpcional(cuerpo.direccion, 200) };
    }

    const paraPanel = (servicio) => ({ ...servicio, transiciones: s.servicioService.transicionesValidas(servicio.estado) });

    // Avisos
    rutas.get('/notificaciones', async (req, res) => res.json(await s.notificacionService.pendientes()));
    rutas.post('/notificaciones/:id/leida', async (req, res) => {
        await s.notificacionService.marcarLeida(entero(req.params.id));
        res.json({ ok: true });
    });

    // Solicitudes procesadas (HU 0305)
    rutas.get('/solicitudes', async (req, res) => res.json(await s.solicitudService.procesadasConResumen()));

    // Servicios y cambio de estado (HU 0502 CA-6)
    rutas.get('/tecnicos', async (req, res) => res.json(await s.agendaDAO.tecnicos()));
    rutas.get('/servicios', async (req, res) => res.json((await s.servicioService.listar()).map(paraPanel)));
    rutas.get('/servicios/:id/historial', async (req, res) => res.json(await s.servicioDAO.historial(entero(req.params.id))));
    rutas.post('/servicios/:id/estado', async (req, res) => {
        const servicio = await s.servicioService.cambiarEstado(entero(req.params.id), String(req.body?.estado ?? ''), {
            actor: actor(req), nota: textoOpcional(req.body?.nota, 500), visita: await leerVisita(req.body),
        });
        res.json({ servicio: paraPanel(servicio), envio: await flujos.alCambiarServicio(servicio) });
    });
    rutas.post('/servicios/:id/reprogramar', async (req, res) => {
        const servicio = await s.servicioService.reprogramar(entero(req.params.id), await leerVisita(req.body), { actor: actor(req) });
        res.json({ servicio: paraPanel(servicio), envio: await flujos.alCambiarServicio(servicio) });
    });
    rutas.post('/servicios/:id/requiere-revision', async (req, res) => {
        if (typeof req.body?.requiere !== 'boolean') throw new ErrorNegocio('DATO_INVALIDO', 'Indica si requiere revisión.');
        const servicio = await s.servicioService.marcarRequiereRevision(entero(req.params.id), req.body.requiere);
        if (!servicio) throw new ErrorNegocio('NO_EXISTE', 'No encontré ese servicio.');
        await flujos.alRequerirRevision(servicio);
        res.json({ servicio: paraPanel(servicio) });
    });

    // Incidentes, valoraciones y revisiones
    rutas.get('/incidentes', async (req, res) => res.json(await s.incidenteService.listar()));
    rutas.post('/incidentes/:id/atender', async (req, res) => res.json(await s.incidenteService.atender(entero(req.params.id), actor(req))));
    rutas.get('/valoraciones', async (req, res) => res.json(await s.valoracionService.listar()));
    rutas.post('/valoraciones/:id/gestionada', async (req, res) => {
        if (!(await s.valoracionService.marcarGestionada(entero(req.params.id)))) throw new ErrorNegocio('NO_ENCONTRADO', 'Esa valoración no existe o no tiene alerta.');
        res.json({ ok: true });
    });
    rutas.get('/revisiones', async (req, res) => res.json(await s.revisionService.listar()));

    rutas.use((req, res) => res.status(404).json({ error: 'No existe.' }));
    // eslint-disable-next-line no-unused-vars
    rutas.use((error, req, res, next) => {
        if (error instanceof ErrorNegocio) return res.status(ESTADO_HTTP[error.codigo] || 409).json({ error: error.message, codigo: error.codigo });
        if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'La petición no es válida.' });
        console.error('⚠️ Panel del asesor:', error.message);
        return res.status(500).json({ error: 'Algo falló. Intenta de nuevo.' });
    });
    return rutas;
}

// Canal aparte (/asesor) para que los avisos no lleguen a los clientes del chat.
function conectarAvisos({ io, acceso, notificacionService }) {
    const canal = io.of('/asesor');
    canal.use((socket, next) => {
        const sesion = acceso.verificar(socket.handshake.auth?.token);
        if (!sesion) return next(new Error('no autorizado'));
        socket.data.vence = sesion.vence;
        return next();
    });
    canal.on('connection', (socket) => {
        socket.join('asesores');
        const cierre = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.vence - Date.now()));
        socket.on('disconnect', () => clearTimeout(cierre));
    });
    notificacionService.alCrear((n) => canal.to('asesores').emit('notificacion', n));
}

function montarPanelAsesor({ app, io, flujos, acceso = new AccesoAsesor(), reloj }) {
    app.use('/api/asesor', crearRutas({ servicios: flujos.s, flujos, acceso, reloj }));
    conectarAvisos({ io, acceso, notificacionService: flujos.s.notificacionService });
}

module.exports = { montarPanelAsesor };
