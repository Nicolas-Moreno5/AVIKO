// Ejecuta los .sql de /migrations en orden. Uso: npm run migrate
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const CARPETA = path.join(__dirname, '..', 'migrations');

async function migrar(cliente) {
    const archivos = fs.readdirSync(CARPETA).filter((f) => f.endsWith('.sql')).sort();
    for (const archivo of archivos) {
        await cliente.query('BEGIN');
        try {
            await cliente.query(fs.readFileSync(path.join(CARPETA, archivo), 'utf8'));
            await cliente.query('COMMIT');
        } catch (error) {
            await cliente.query('ROLLBACK');
            error.message = `${archivo}: ${error.message}`;
            throw error;
        }
    }
    await require('./sembrarAgenda').sembrarAgenda(cliente); // HU 0401: técnicos, horarios y festivos
    return archivos;
}

async function principal() {
    const cliente = new Client({
        user: process.env.DB_USER, password: process.env.DB_PASSWORD, host: process.env.DB_HOST,
        port: process.env.DB_PORT, database: process.env.DB_NAME,
    });
    await cliente.connect();
    try {
        const archivos = await migrar(cliente);
        console.log(`✅ Migración lista en "${process.env.DB_NAME}": ${archivos.join(', ')}`);
    } finally {
        await cliente.end();
    }
}

if (require.main === module) {
    principal().catch((e) => { console.error('❌ Error en la migración:', e.message); process.exit(1); });
}

module.exports = { migrar };
