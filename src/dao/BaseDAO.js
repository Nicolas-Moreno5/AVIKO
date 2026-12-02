const pg = require('pg');

// Las columnas "timestamp" se leen como texto 'YYYY-MM-DD HH:MM' (hora de Bogotá).
// Solo aplica a estas consultas: no cambia cómo lee fechas el resto de la aplicación.
const TIMESTAMP = 1114;
const types = {
    getTypeParser: (oid, formato) => (oid === TIMESTAMP ? (v) => v.slice(0, 16) : pg.types.getTypeParser(oid, formato)),
};

const AHORA = "(now() AT TIME ZONE 'America/Bogota')";

class BaseDAO {
    constructor(pool) {
        this.pool = pool;
    }

    // `cx` es una conexión dentro de una transacción; sin ella se usa el pool.
    async varios(text, values = [], cx = this.pool) {
        return (await cx.query({ text, values, types })).rows;
    }

    async uno(text, values = [], cx = this.pool) {
        return (await this.varios(text, values, cx))[0] || null;
    }

    // Actualiza solo columnas permitidas: los nombres salen del código, nunca del cliente.
    async actualizarColumnas(tabla, columnaId, id, campos, permitidas, cx) {
        const columnas = Object.keys(campos);
        const ajena = columnas.find((c) => !permitidas.includes(c));
        if (ajena) throw new Error(`Columna no permitida en ${tabla}: ${ajena}`);
        if (!columnas.length) return;
        const asignaciones = columnas.map((c, i) => `${c} = $${i + 2}`).join(', ');
        await this.varios(`UPDATE ${tabla} SET ${asignaciones}, updated_at = ${AHORA} WHERE ${columnaId} = $1`,
            [id, ...columnas.map((c) => campos[c])], cx);
    }
}

async function enTransaccion(pool, tarea) {
    const cx = await pool.connect();
    let fallo;
    try {
        await cx.query('BEGIN');
        const resultado = await tarea(cx);
        await cx.query('COMMIT');
        return resultado;
    } catch (error) {
        await cx.query('ROLLBACK').catch((e) => { fallo = e; });
        throw error;
    } finally {
        cx.release(fallo);
    }
}

module.exports = { BaseDAO, AHORA, enTransaccion };
