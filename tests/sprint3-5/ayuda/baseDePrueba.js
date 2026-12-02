// Crea desde cero una base de pruebas con la estructura real y SIN los clientes reales.
// Usa los datos de .env.test si existe; si no, los de .env con la base "<DB_NAME>_test". ESA BASE SE BORRA Y SE RECREA.
const fs = require('fs');
const path = require('path');
const { Client, Pool } = require('pg');
const { migrar } = require('../../../scripts/migrate');
const { crearServicios } = require('../../../src/services');

const RAIZ = path.join(__dirname, '..', '..', '..');
const leerEnv = (archivo) => (fs.existsSync(path.join(RAIZ, archivo)) ? require('dotenv').parse(fs.readFileSync(path.join(RAIZ, archivo))) : {});
const real = leerEnv('.env');
const prueba = leerEnv('.env.test');
const dato = (nombre) => prueba[nombre] || real[nombre];

const CON_DATOS = ['cobertura', 'plagas_protocolos', 'tecnicos']; // datos de la empresa, no de clientes
const NOMBRE = prueba.DB_NAME || `${real.DB_NAME}_test`;

const conexion = (database) => ({
    user: dato('DB_USER'), password: dato('DB_PASSWORD'), host: dato('DB_HOST'), port: dato('DB_PORT'), database,
});

async function conCliente(database, tarea) {
    const cx = new Client(conexion(database));
    await cx.connect();
    try { return await tarea(cx); } finally { await cx.end(); }
}

// Lee la copia bd_aviko.sql: la estructura por un lado y las filas permitidas por otro.
function leerCopia() {
    const lineas = fs.readFileSync(path.join(RAIZ, 'bd_aviko.sql'), 'utf8').split(/\r?\n/);
    const estructura = [];
    const filas = [];
    for (let i = 0; i < lineas.length; i++) {
        if (lineas[i].startsWith('\\')) continue; // comandos de psql
        if (!lineas[i].startsWith('COPY ')) { estructura.push(lineas[i]); continue; }
        let encabezado = lineas[i];
        while (!encabezado.includes('FROM stdin;')) encabezado += ` ${lineas[++i]}`;
        const [, tabla, columnas] = /^COPY public\.(\w+) \(([^)]*)\)/.exec(encabezado);
        for (i++; lineas[i] !== '\\.'; i++) {
            if (CON_DATOS.includes(tabla)) filas.push({ tabla, columnas, valores: lineas[i].split('\t').map((v) => (v === '\\N' ? null : v)) });
        }
    }
    return { estructura: estructura.join('\n'), filas };
}

async function prepararBase() {
    if (!/^\w+_test$/.test(NOMBRE) || NOMBRE === real.DB_NAME) throw new Error(`Por seguridad, la base de pruebas debe terminar en "_test" (es "${NOMBRE}").`);
    await conCliente('postgres', async (cx) => {
        const { rowCount } = await cx.query('SELECT 1 FROM pg_database WHERE datname = $1', [NOMBRE]);
        if (!rowCount) await cx.query(`CREATE DATABASE "${NOMBRE}"`);
    });
    const { estructura, filas } = leerCopia();
    await conCliente(NOMBRE, async (cx) => {
        await cx.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
        await cx.query(estructura);
        for (const f of filas) await cx.query(`INSERT INTO public.${f.tabla} (${f.columnas}) VALUES (${f.valores.map((_, i) => `$${i + 1}`)})`, f.valores);
    });
    await conCliente(NOMBRE, async (cx) => {
        await migrar(cx);
        await migrar(cx); // debe poder ejecutarse dos veces
    });
    return new Pool(conexion(NOMBRE));
}

// `ia.responder` simula a la IA: por defecto falla y se usan las reglas. Ninguna prueba usa internet.
async function montar({ ahora = '2026-12-02 10:00' } = {}) {
    const pool = await prepararBase();
    const ia = { llamadas: [], responder: null };
    const reloj = { ahora };
    const completar = async (mensajes) => {
        ia.llamadas.push(mensajes);
        if (!ia.responder) throw new Error('IA simulada apagada');
        return ia.responder(mensajes);
    };
    const s = crearServicios({ pool, completar, reloj: () => reloj.ahora });
    let n = 0;
    const cliente = (nombre = 'Cliente Prueba') => s.clienteDAO.crearSiNoExiste(nombre, `300000${String(++n).padStart(4, '0')}`);

    const COMPLETA = { ubicacion: 'Suba', direccion: 'Calle 1 # 2-3', tipo_inmueble: 'Hogar', plaga: 'cucarachas', servicio_codigo: 'cucarachas', nivel: 'Leve' };
    // Solicitud llevada hasta la decisión (Cotizada o Requiere evaluación).
    async function decidida(clienteId, cambios = {}) {
        const { solicitud } = await s.solicitudService.iniciar(clienteId);
        const datos = { ...COMPLETA, ...cambios };
        await s.solicitudService.guardarDatos(solicitud.id, datos);
        await s.solicitudService.confirmarResumen(solicitud.id);
        await s.solicitudService.clasificar(solicitud.id, { servicioCodigo: datos.servicio_codigo, plaga: datos.plaga });
        return s.solicitudService.decidir(solicitud.id);
    }
    // Servicio llevado hasta el estado pedido.
    async function servicioEn(estado, { clienteId, ...cambios } = {}) {
        const id = clienteId || (await cliente()).id;
        const d = await decidida(id, cambios);
        if (d.solicitud.estado === 'Requiere evaluación') await s.solicitudService.guardarDatos(d.solicitud.id, { franja_preferida: 'mañana' });
        let { servicio } = await s.solicitudService.aceptar(d.solicitud.id);
        for (const paso of ['Pendiente de programación', 'Agendada', 'En proceso', 'Finalizada']) {
            if (servicio.estado === estado) break;
            servicio = await s.servicioService.cambiarEstado(servicio.id, paso, { actor: 'asesor', visita: { fechaHora: '2026-12-04 09:00', tecnicoId: 3 } });
        }
        return servicio;
    }
    return { ...s, s, pool, ia, reloj, cliente, decidida, servicioEn, COMPLETA, cerrar: () => pool.end() };
}

module.exports = { montar };
