const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { Server } = require('socket.io');
const { montar } = require('./ayuda/baseDePrueba');
const { crearChat } = require('./ayuda/chat');
const { montarPanelAsesor } = require('../../src/routes/asesor');
const { AccesoAsesor } = require('../../src/services/accesoAsesor');
const { PREVIAS, POSTERIORES } = require('../../src/services/seguimientoService');

const CREDENCIALES = { usuario: 'asesor', clave: 'clave-de-prueba' };
let m; let chat; let server; let io; let base; let token;
const acceso = new AccesoAsesor({ ...CREDENCIALES, secreto: 'secreto-de-prueba' });

before(async () => {
    m = await montar();
    chat = crearChat(m);
    const app = express();
    server = http.createServer(app);
    io = new Server(server);
    montarPanelAsesor({ app, io, flujos: chat.controlador, acceso, reloj: () => m.reloj.ahora });
    await new Promise((ok) => server.listen(0, ok));
    base = `http://localhost:${server.address().port}`;
    token = (await pedir('/login', CREDENCIALES, null)).datos.token;
});
after(async () => { await io.close(); await m.cerrar(); });

async function pedir(ruta, cuerpo, t = token) {
    const r = await fetch(`${base}/api/asesor${ruta}`, {
        method: cuerpo === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    });
    return { estado: r.status, datos: await r.json() };
}

// Conexión Socket.IO al canal /asesor, sin dependencias nuevas.
async function conectar(t) {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
    const recibidos = [];
    ws.onmessage = ({ data }) => {
        if (data[0] === '0') ws.send(`40/asesor,${JSON.stringify(t === undefined ? {} : { token: t })}`);
        else if (data === '2') ws.send('3');
        else recibidos.push(data);
    };
    for (let i = 0; i < 40 && !recibidos.length; i++) await new Promise((ok) => setTimeout(ok, 25));
    return { recibidos, cerrar: () => ws.close() };
}

const visita = { fechaHora: '2026-12-04 09:00', direccion: 'Calle 1 # 2-3', tecnicoId: 3 };
const pasar = (id, estado, extra = {}) => pedir(`/servicios/${id}/estado`, { estado, ...extra });

test('Todas las rutas exigen la sesión', async () => {
    const rutas = ['/notificaciones', '/solicitudes', '/servicios', '/tecnicos', '/incidentes', '/valoraciones', '/revisiones', '/servicios/1/historial', '/no-existe'];
    const acciones = ['/servicios/1/estado', '/servicios/1/reprogramar', '/servicios/1/requiere-revision', '/incidentes/1/atender', '/valoraciones/1/gestionada', '/notificaciones/1/leida'];
    const [datos, firma] = token.split('.');
    const vencido = new AccesoAsesor({ ...CREDENCIALES, secreto: 'secreto-de-prueba', reloj: () => Date.now() - 9 * 3600 * 1000 }).entrar(CREDENCIALES.usuario, CREDENCIALES.clave).token;
    const otro = new AccesoAsesor({ ...CREDENCIALES, secreto: 'otro-secreto' }).entrar(CREDENCIALES.usuario, CREDENCIALES.clave).token;
    const inventado = `${Buffer.from(JSON.stringify({ u: 'asesor', exp: Date.now() + 1e9 })).toString('base64url')}.${firma}`;
    for (const t of [null, 'basura', `${datos}.`, `${datos}.x`, `${token}.x`, inventado, vencido, otro]) {
        for (const r of rutas) assert.equal((await pedir(r, undefined, t)).estado, 401, r);
        for (const r of acciones) assert.equal((await pedir(r, {}, t)).estado, 401, r);
    }
    assert.equal((await pedir('/servicios')).estado, 200);
    assert.equal((await pedir('/no-existe')).estado, 404);
});

test('Ingreso: rechaza datos malos, se bloquea tras 5 fallos y avisa si falta configurarlo', async () => {
    for (const malo of [{}, { usuario: 'asesor' }, { usuario: 'asesor', clave: 'x' }, { usuario: ['asesor'], clave: { a: 1 } }]) assert.equal((await pedir('/login', malo, null)).estado, 401);
    assert.equal((await pedir('/login', '{mal json', null)).estado, 400);
    assert.equal((await pedir('/login', { usuario: 'x', clave: 'x' }, null)).estado, 401);
    assert.equal((await pedir('/login', CREDENCIALES, null)).estado, 429);
    let hora = 1e12;
    const a = new AccesoAsesor({ ...CREDENCIALES, reloj: () => hora });
    for (let i = 0; i < 5; i++) assert.equal(a.entrar('asesor', 'mala', 'ip'), null);
    assert.deepEqual(a.entrar(CREDENCIALES.usuario, CREDENCIALES.clave, 'ip'), { bloqueado: true });
    assert.ok(a.entrar(CREDENCIALES.usuario, CREDENCIALES.clave, 'otra ip').token);
    hora += 61000;
    assert.ok(a.entrar(CREDENCIALES.usuario, CREDENCIALES.clave, 'ip').token);
    const sinClave = new AccesoAsesor({ usuario: '', clave: '' });
    assert.deepEqual([sinClave.configurado, sinClave.entrar('', ''), sinClave.verificar(token)], [false, null, null]);
});

test('CA-0305-2 y 3, RN-17 y 18: solicitudes con resumen; historial solo en prioridad alta', async () => {
    const perfil = { ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar' };
    const a = await chat.cliente(perfil);
    for (const t of ['quiero cotizar', 'sí', 'cucarachas', 'leve', 'sí', 'sí', 'acepto']) await a.dice(t);
    const b = await chat.cliente(perfil);
    for (const t of ['quiero cotizar', 'sí', 'ratas', 'severo', 'sí', 'sí', 'lunes 9 am', 'sí']) await b.dice(t);
    const { datos } = await pedir('/solicitudes');
    const [alta, baja] = datos;
    assert.deepEqual([alta.cliente, alta.prioridad, alta.decision, alta.franja_preferida], [b.c.nombre, 'Alta', 'visita', 'lunes 9 am']);
    assert.ok(alta.historial.length > 10 && alta.historial.some((h) => h.contenido === 'severo'));
    assert.deepEqual([baja.prioridad, baja.historial, baja.cotizacion.valor_minimo, baja.ubicacion, baja.plaga], ['Baja', [], 90000, 'Suba', 'Cucarachas']);
});

test('RN-17: avisos en tiempo real solo con sesión, y pendientes hasta marcarlos', async () => {
    const asesor = await conectar(token);
    for (const malo of [undefined, 'basura']) {
        const x = await conectar(malo);
        assert.match(x.recibidos[0], /^44\/asesor,.*no autorizado/);
        x.cerrar();
    }
    assert.match(asesor.recibidos[0], /^40\/asesor/);
    await m.notificacionService.crearYEmitir('contacto_asesor', 'SOL-X', 'aviso de prueba');
    for (let i = 0; i < 40 && asesor.recibidos.length < 2; i++) await new Promise((ok) => setTimeout(ok, 25));
    assert.match(asesor.recibidos[1], /"notificacion",.*aviso de prueba/);
    asesor.cerrar();
    const n = (await pedir('/notificaciones')).datos.find((x) => x.referencia === 'SOL-X');
    await pedir(`/notificaciones/${n.id}/leida`, {});
    assert.equal((await pedir('/notificaciones')).datos.some((x) => x.id === n.id), false);
});

test('CA-0502-6 y 7: cambia el estado con transiciones válidas y deja historial con el asesor', async () => {
    const s = await m.servicioEn('Registrada');
    const ver = async () => (await pedir('/servicios')).datos.find((x) => x.id === s.id);
    assert.deepEqual((await ver()).transiciones, ['Pendiente de programación', 'Cancelada']);
    const mala = await pasar(s.id, 'Finalizada');
    assert.deepEqual([mala.estado, mala.datos.codigo, (await ver()).estado], [409, 'TRANSICION_INVALIDA', 'Registrada']);
    assert.equal((await pasar(s.id, 'Pendiente de programación')).datos.envio, null);
    assert.equal((await pasar(s.id, 'Agendada')).datos.codigo, 'FALTA_VISITA');
    assert.equal((await pasar(s.id, 'Agendada', { ...visita, fechaHora: '2026-12-01 09:00' })).datos.codigo, 'FECHA_PASADA');
    assert.equal((await pasar(s.id, 'Agendada', { ...visita, fechaHora: '2026-02-31 09:00' })).datos.codigo, 'FECHA_INVALIDA');
    assert.equal((await pasar(s.id, 'Agendada', { ...visita, tecnicoId: 99 })).datos.codigo, 'DATO_INVALIDO');
    assert.equal((await pasar(s.id, 'Agendada', visita)).estado, 200);
    const h = (await pedir(`/servicios/${s.id}/historial`)).datos;
    assert.deepEqual(h.map((x) => [x.estado_nuevo, x.actor]), [['Registrada', 'sistema'], ['Pendiente de programación', 'asesor asesor'], ['Agendada', 'asesor asesor']]);
});

test('Datos raros no rompen el servidor', async () => {
    for (const id of ['0', '-1', 'abc', '1.5', '99999999999', "1'--"]) assert.equal((await pasar(encodeURIComponent(id), 'Agendada')).estado, 400, id);
    assert.equal((await pasar(999999, 'Cancelada')).estado, 404);
    for (const estado of [null, {}, ['Agendada'], '__proto__', 'constructor']) assert.equal((await pasar((await m.servicioEn('Registrada')).id, estado)).estado, 409);
    assert.equal((await pedir('/servicios/999999/requiere-revision', { requiere: true })).estado, 404);
    assert.equal((await pedir('/servicios/1/requiere-revision', { requiere: 'sí' })).estado, 400);
    assert.equal((await pedir('/servicios/1/estado', 'x'.repeat(30000))).estado, 413);
});

test('CA-0501-1 y CA-0503-1: si el cliente está conectado le llega de inmediato, una sola vez', async () => {
    const s = await m.servicioEn('Pendiente de programación');
    const u = await chat.vuelve(await m.clienteDAO.buscarPorId(s.cliente_id));
    const ajeno = await chat.cliente();
    const r = await pasar(s.id, 'Agendada', visita);
    assert.equal(r.datos.envio, 'enviado');
    assert.match(u.recibidos.at(-1), /viernes 4 de diciembre[\s\S]*1\. Guardar y sellar alimentos/);
    assert.ok(u.sesion().mensajes.some((x) => /Guardar y sellar/.test(x.texto))); // también lo ve admin.html
    await pasar(s.id, 'En proceso');
    assert.equal((await pasar(s.id, 'Finalizada')).datos.envio, 'enviado');
    assert.match(u.recibidos.at(-2), /1\. Ventilar el área de 2 a 4 horas/);
    assert.match(u.recibidos.at(-1), /¿Cómo calificas/);
    assert.deepEqual((await m.envioSeguimientoDAO.listar(s.id)).map((e) => [e.tipo, e.origen]), [[PREVIAS, 'automatico'], [POSTERIORES, 'automatico']]);
    assert.deepEqual(ajeno.recibidos, []); // a otros clientes no les llega nada
});

test('CA-0501-1: si no está conectado, queda pendiente y no se registra', async () => {
    const s = await m.servicioEn('Pendiente de programación');
    assert.equal((await pasar(s.id, 'Agendada', visita)).datos.envio, 'pendiente');
    assert.deepEqual([(await m.envioSeguimientoDAO.listar(s.id)).length, (await m.seguimientoService.pendientes(s.cliente_id)).length], [0, 1]);
});

test('CA-0501-6: al cambiar la fecha se reenvía con la nueva', async () => {
    const s = await m.servicioEn('Pendiente de programación');
    const u = await chat.vuelve(await m.clienteDAO.buscarPorId(s.cliente_id));
    await pasar(s.id, 'Agendada', visita);
    const r = await pedir(`/servicios/${s.id}/reprogramar`, { ...visita, fechaHora: '2026-12-09 15:00' });
    assert.equal(r.datos.envio, 'enviado');
    assert.match(u.recibidos.at(-1), /se mantienen[\s\S]*miércoles 9 de diciembre de 2026, 3:00 p\. m\./);
    assert.equal((await pedir(`/servicios/${s.id}/reprogramar`, {})).datos.codigo, 'FALTA_VISITA');
});

test('CA-0501-5: sin protocolo, el asesor recibe el aviso', async () => {
    const s = await m.servicioEn('Pendiente de programación', { servicio_codigo: 'tanques', plaga: 'tanques' });
    await chat.vuelve(await m.clienteDAO.buscarPorId(s.cliente_id));
    await pasar(s.id, 'Agendada', visita);
    assert.ok((await pedir('/notificaciones')).datos.some((n) => n.tipo === 'protocolo_faltante' && n.referencia.startsWith(s.numero)));
});

test('RN-66: marcar y quitar "requiere revisión"', async () => {
    const s = await m.servicioEn('Finalizada');
    for (const requiere of [true, false]) assert.equal((await pedir(`/servicios/${s.id}/requiere-revision`, { requiere })).datos.servicio.requiere_revision, requiere);
});

test('CA-0503-5: lista y atiende incidentes', async () => {
    const s = await m.servicioEn('Finalizada');
    const i = await m.incidenteService.registrar({ clienteId: s.cliente_id, servicioId: s.id, descripcion: '<img src=x onerror=alert(1)> mareo' });
    const r = await pedir(`/incidentes/${i.id}/atender`, {});
    assert.deepEqual([r.datos.estado, r.datos.atendido_por], ['Atendido', 'asesor asesor']);
    assert.equal((await pedir(`/incidentes/${i.id}/atender`, {})).estado, 404);
    assert.ok((await pedir('/incidentes')).datos.some((x) => x.id === i.id && x.fecha_atencion));
});

test('CA-0504-8 y 9: valoraciones con alerta y botón gestionada', async () => {
    const s = await m.servicioEn('Finalizada');
    const v = await m.valoracionService.registrar(s.id, s.cliente_id, 1, 'mal');
    const ver = async () => (await pedir('/valoraciones')).datos.find((x) => x.id === v.id);
    const x = await ver();
    assert.deepEqual([x.calificacion, x.comentario, x.alerta, x.gestionada, Boolean(x.servicio && x.cliente && x.fecha_registro)], [1, 'mal', true, false, true]);
    assert.equal((await pedir(`/valoraciones/${v.id}/gestionada`, {})).estado, 200);
    assert.equal((await ver()).gestionada, true);
    const bien = await m.servicioEn('Finalizada');
    const buena = await m.valoracionService.registrar(bien.id, bien.cliente_id, 5);
    assert.equal((await pedir(`/valoraciones/${buena.id}/gestionada`, {})).estado, 404);
});

test('CA-0505-5: el asesor ve las revisiones', async () => {
    const s = await m.servicioEn('Finalizada', { plaga: 'ratas', servicio_codigo: 'roedores' });
    await m.revisionService.programar(s.id, s.cliente_id, { tecnicoId: 3, fechaHora: '2026-12-21 10:00' });
    const [r] = (await pedir('/revisiones')).datos;
    assert.deepEqual([r.numero, r.fecha_hora, r.estado, r.tecnico], [s.numero, '2026-12-21 10:00', 'Programada', 'Téc. Andrés Silva']);
});
