# HU 0401: consultar disponibilidad

El cliente pregunta qué días hay cupo y ve horarios libres. **Solo consulta: no reserva ni crea citas.**

Rama: `sprint-4-disponibilidad` (sale de `sprint-3-5`). No se borró ninguna línea existente.

## Cómo ponerlo a andar

1. `npm run migrate` (crea las tablas y llena la agenda; se puede repetir)
2. `node src/app.js`
3. Pruebas: `npm run test:disponibilidad`. A mano: [scripts/smoke_disponibilidad.md](../scripts/smoke_disponibilidad.md)

No hay variables nuevas en `.env`.

## Dónde está cada cosa

| Archivo | Qué hace |
|---|---|
| `src/config/agenda.js` | Las reglas: 8 a 18, bloques de 1 hora, 24 horas, 15 días, 5 opciones |
| `src/services/disponibilidad/ctrlInterpretacion.js` | Entiende fechas y horas en español, sin IA |
| `src/services/disponibilidad/franjaService.js` | Calcula los horarios libres |
| `src/services/disponibilidad/ocupacionAgenda.js` | Revisa qué horas ya están ocupadas |
| `src/services/disponibilidad/ctrlDisponibilidad.js` | Las funciones para las otras historias |
| `src/flujos/flujoDisponibilidad.js` | La conversación |
| `migrations/003_sprint4_disponibilidad.sql` | Las tablas nuevas |
| `scripts/sembrarAgenda.js` y `scripts/festivos.js` | Llenan la agenda y calculan los festivos |

## Cómo cambiar la agenda a mano (pgAdmin)

| Quiero… | Tabla |
|---|---|
| Cambiar el horario de un técnico | `tecnico_horario` (1 = lunes … 6 = sábado) |
| Cambiar sus zonas o servicios | `tecnico_zona`, `tecnico_servicio` |
| Agregar o quitar un festivo | `festivo` |

`npm run migrate` no pisa estos cambios. Un técnico nuevo recibe su agenda la próxima vez que se corra.

## Para quien haga la 0402 (agendar)

`crearServicios()` ya trae `ctrlDisponibilidad`:

| Función | Para qué |
|---|---|
| `verificarFranja(servicio, zona, 'AAAA-MM-DD', 'HH:MM', cx)` | Confirmar que sigue libre **justo antes de guardar**. Da `{ libre, motivo }` |
| `tecnicosHabilitados(servicio, zona, 'AAAA-MM-DD HH:MM', cx)` | Lista `{ id, nombre, libre }`. Elige uno con `libre: true` |
| `consultarDisponibilidad(servicio, zona, preferencia, { offset })` | Horarios de 5 en 5 |
| `buscarLibres`, `estaLibre` | Todas las franjas, o una sola |

- El horario que eligió el cliente queda en `e.horario_elegido = { servicio, zona, fechaHora }` (estado de la conversación en `ControladorChat`).
- Guarda la cita en la tabla `cita` con una columna `tecnico_id` (y `estado` si se puede cancelar). `ocupacionAgenda` la lee sola. Si usas otra tabla, agrégala donde dice el comentario de `ocupacionAgenda.js`.
- La base no impide dos citas iguales al mismo tiempo: la 0402 debe agregar un índice único o bloquear dentro de la transacción.

## Supuestos por validar con la empresa

1. Cada técnico atiende **todas** las zonas y **todos** los servicios con visita. Los datos actuales de `tecnicos` dicen zonas y especialidades distintas.
2. El horario de cada técnico sale de su texto en `tecnicos`.
3. Los festivos de 2026 y 2027 se calcularon con la ley. `node scripts/festivos.js 2026 2027` los muestra.
4. Una cita que no dice de qué técnico es gasta un cupo de esa hora.
5. "El viernes" es el próximo viernes. Un día sin mes ("el 5") siempre se pregunta.

## Líneas agregadas en archivos que ya existían

| Archivo | Líneas | Para qué |
|---|---|---|
| `src/flujos/controladorChat.js` | 13 | Conectar la conversación nueva y avisar si falla la base |
| `src/services/index.js` | 1 | Cargar la agenda |
| `src/services/disponibilidadService.js` | 12 | Que la revisión (0505) use la misma agenda |
| `scripts/migrate.js` | 1 | Llenar la agenda al migrar |
| `package.json` | 1 | El comando `test:disponibilidad` |
| `tests/sprint3-5/seguimiento.test.js` | 1 | El horario de la prueba ahora sale de `tecnico_horario` |

El `TODO` de `disponibilidadService.js` no se borró, para cumplir "0 líneas eliminadas". Debajo dice `HECHO`.
