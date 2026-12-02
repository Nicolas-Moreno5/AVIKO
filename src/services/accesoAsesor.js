// Acceso al panel: usuario y contraseña desde .env, y una sesión firmada (HMAC) que vence sola.
const crypto = require('node:crypto');

const DURACION = 8 * 60 * 60 * 1000; // una jornada
const MAX_INTENTOS = 5;
const BLOQUEO = 60 * 1000;

const resumen = (texto) => crypto.createHash('sha256').update(String(texto)).digest();
// Compara sin revelar por el tiempo cuántas letras coinciden.
const iguales = (a, b) => crypto.timingSafeEqual(resumen(a), resumen(b));

class AccesoAsesor {
    constructor({ usuario = process.env.ASESOR_USER, clave = process.env.ASESOR_PASS, secreto = process.env.ASESOR_SECRET, reloj = Date.now } = {}) {
        Object.assign(this, { usuario, clave, reloj });
        this.secreto = secreto || crypto.randomBytes(32).toString('hex');
        this.intentos = new Map(); // ip -> { fallos, hasta }
    }

    get configurado() {
        return Boolean(this.usuario && this.clave);
    }

    // { token } si entró; { bloqueado: true } tras varios fallos; null si los datos están mal.
    entrar(usuario, clave, ip = '') {
        const registro = this.intentos.get(ip);
        if (registro && registro.hasta > this.reloj()) return { bloqueado: true };
        const correcto = this.configurado && typeof usuario === 'string' && typeof clave === 'string'
            && [iguales(usuario, this.usuario), iguales(clave, this.clave)].every(Boolean);
        if (correcto) {
            this.intentos.delete(ip);
            return { token: this._firmar({ u: this.usuario, exp: this.reloj() + DURACION }) };
        }
        const fallos = (registro?.fallos || 0) + 1;
        this.intentos.set(ip, fallos >= MAX_INTENTOS ? { fallos: 0, hasta: this.reloj() + BLOQUEO } : { fallos, hasta: 0 });
        return null;
    }

    // Devuelve { usuario, vence } o null si la sesión es falsa o venció.
    verificar(token) {
        if (!this.configurado || typeof token !== 'string') return null;
        const [datos, firma, sobra] = token.split('.');
        if (!datos || !firma || sobra !== undefined || !iguales(firma, this._hmac(datos))) return null;
        try {
            const { u, exp } = JSON.parse(Buffer.from(datos, 'base64url').toString());
            return u === this.usuario && Number.isFinite(exp) && exp > this.reloj() ? { usuario: u, vence: exp } : null;
        } catch {
            return null;
        }
    }

    _hmac(datos) {
        return crypto.createHmac('sha256', this.secreto).update(datos).digest('base64url');
    }

    _firmar(contenido) {
        const datos = Buffer.from(JSON.stringify(contenido)).toString('base64url');
        return `${datos}.${this._hmac(datos)}`;
    }
}

module.exports = { AccesoAsesor };
