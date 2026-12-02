// Simula el chat sin navegador: conecta clientes al ControladorChat igual que lo hace app.js.
const { crearControladorChat } = require('../../../src/flujos/controladorChat');

let conexiones = 0;

function crearChat(m) {
    const sesiones = {};
    const controlador = crearControladorChat({ io: { emit() {} }, sesiones, servicios: m.s });

    function conectar(c = null) {
        const recibidos = [];
        const socket = { id: `s${++conexiones}`, emit: (evento, texto) => { if (evento === 'bot message') recibidos.push(texto); } };
        const ultimoDespuesDe = async (accion) => {
            const antes = recibidos.length;
            const r = await accion();
            return { r, texto: recibidos.slice(antes).at(-1) ?? null };
        };
        return {
            c, socket, recibidos,
            sesion: () => sesiones[socket.id],
            // Texto con que respondió el flujo nuevo, o null si el mensaje sigue al bot de siempre.
            async dice(texto) {
                sesiones[socket.id] ||= { id: socket.id, nombre: 'Cliente Web', telefono: 'N/A', mensajes: [] };
                const { r, texto: respuesta } = await ultimoDespuesDe(() => controlador.interceptar(socket, texto));
                return r ? respuesta : null;
            },
            async respondeBot(texto) {
                return (await ultimoDespuesDe(() => controlador.alResponderBot(socket, texto))).texto;
            },
            async cierra() {
                delete sesiones[socket.id];
                await controlador.alDesconectar(socket);
            },
        };
    }

    async function vuelve(c) {
        const u = conectar(c);
        sesiones[u.socket.id] = { id: u.socket.id, nombre: c.nombre, telefono: c.telefono, mensajes: [] };
        await controlador.alIdentificar(u.socket, { telefono: c.telefono });
        return u;
    }

    async function cliente({ nombre, ...perfil } = {}) {
        let c = await m.cliente(nombre);
        for (const [columna, valor] of Object.entries(perfil)) {
            if (!['ubicacion', 'direccion', 'tipo_inmueble'].includes(columna)) throw new Error(columna);
            await m.pool.query(`UPDATE clientes SET ${columna} = $2 WHERE codigo = $1`, [c.id, valor]);
        }
        c = await m.clienteDAO.buscarPorId(c.id);
        return vuelve(c);
    }

    return { controlador, cliente, vuelve, anonimo: () => conectar() };
}

module.exports = { crearChat };
