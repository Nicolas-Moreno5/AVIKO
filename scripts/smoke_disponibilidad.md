# Prueba manual de la HU 0401 (consultar disponibilidad)

Dura unos 5 minutos. Sigue los pasos en orden.

## Antes de empezar

1. En la terminal: `npm run migrate`
2. Después: `node src/app.js`
3. Abre dos pestañas:
   - **A (cliente):** http://localhost:3000
   - **B (asesor):** http://localhost:3000/asesor.html

Regístrate en A con un teléfono nuevo, ubicación **Suba**.

## 1. Ver y elegir horarios

| # | Escribe en A | Debe pasar |
|---|---|---|
| 1 | `¿qué días pueden venir para cucarachas en Chapinero?` | 5 horarios numerados y el aviso de que ver no es reservar |
| 2 | `más opciones` | 5 horarios más |
| 3 | `el viernes en la tarde` | Solo el viernes, desde las 12:00 m. |
| 4 | `el 5` | Pregunta si es la opción 5 o el día 5, y de qué mes |
| 5 | `la opción 1` o `diciembre` | Elige la opción, o busca ese día |
| 6 | `el domingo` | Dice que no se atiende y muestra los más próximos |
| 7 | `otra fecha` y luego `mañana en la mañana` | Horarios con mínimo 24 horas de anticipación |
| 8 | `1` | Dice cuál elegiste y que **todavía no está reservado** |

## 2. Casos especiales

| # | Escribe en A | Debe pasar |
|---|---|---|
| 9 | `¿cuánto cuesta?` | Dice que depende del diagnóstico y ofrece cotizar. Responde `no` |
| 10 | `es urgente, hoy mismo` | No agenda. Avisa al asesor (y dice el horario si está cerrado) |
| 11 | Mira **Avisos** en B | Sale "Urgencia" con cliente, servicio, lugar y mensaje |
| 12 | `¿qué días tienen para el curso de manipulación de alimentos?` | Dice que lo programa el personal y ofrece un asesor. Responde `no` |
| 13 | `¿qué horarios tienen para ratas?` | Pregunta si es en tu dirección registrada o en otra |
| 14 | `en Medellín` | Dice que no llega a ese lugar. No muestra horarios |
| 15 | `en Suba` | Muestra horarios |
| 16 | `otra fecha`, luego `blabla`, luego `blabla` | A la segunda deja de insistir y ofrece un asesor |

## 3. Lo de siempre debe seguir igual

| Escribe en A | Debe pasar |
|---|---|
| `hola` | Responde el bot de siempre |
| `¿cuál es el horario de atención?` | Responde el bot de siempre |
| `quiero agendar una visita` | La agenda el bot de siempre |
| `quiero cotizar` | Empieza la solicitud del Sprint 3 |
| Botón **Mi Perfil** | Muestra tus datos y visitas |
