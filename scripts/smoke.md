# Prueba manual de los Sprints 3 y 5

Dura unos 10 minutos. Sigue los pasos en orden.

## Antes de empezar

1. En la terminal: `npm run migrate`
2. Después: `node src/app.js`
3. Debe decir `Servidor web listo en el puerto 3000` y `Base de datos conectada exitosamente`.
4. Abre dos pestañas:
   - **A (cliente):** http://localhost:3000
   - **B (asesor):** http://localhost:3000/asesor.html (usuario y contraseña del archivo `.env`)

Usa un teléfono que no hayas usado antes.

## 1. Pedir el servicio (Sprint 3)

| # | Pestaña | Haz esto | Debe pasar |
|---|---|---|---|
| 1 | A | Regístrate en **Suba** y marca la autorización | Se abre el chat |
| 2 | A | `quiero cotizar` | Da un número SOL-… y pregunta si es en tu dirección |
| 3 | A | `sí` | Pregunta el tipo de inmueble |
| 4 | A | `una casa` | Pregunta la plaga |
| 5 | A | `ratas` | Pregunta el nivel |
| 6 | A | `leve` | Muestra el resumen |
| 7 | A | `sí` | Sugiere "Control de Roedores" y aclara que es una orientación |
| 8 | A | `sí` | Muestra $140.000 – $260.000 |
| 9 | A | `acepto` | Dice que quedó registrada |
| 10 | B | Mira **Avisos** y **Solicitudes** | Aparece sola, con el resumen |

## 2. La visita (Sprint 5)

| # | Pestaña | Haz esto | Debe pasar |
|---|---|---|---|
| 11 | A | `estado` | Dice "Registrada" |
| 12 | B | **Servicios** → "Pasar a Pendiente de programación" | Cambia el estado |
| 13 | B | "Pasar a Agendada", pon una fecha futura y guarda | En A llegan las instrucciones |
| 14 | A | `instrucciones` | Las repite |
| 15 | B | "Pasar a En proceso" | Cambia el estado |
| 16 | B | "Pasar a Finalizada" | En A llegan las recomendaciones y pide la nota |

## 3. Nota, revisión e incidente (Sprint 5)

| # | Pestaña | Haz esto | Debe pasar |
|---|---|---|---|
| 17 | A | `8` | Dice que debe ser de 1 a 5 |
| 18 | A | `2 llegaron tarde` | Pregunta si quieres que un asesor te contacte |
| 19 | A | `sí` | Ofrece programar la revisión |
| 20 | A | `sí` | Muestra horarios libres |
| 21 | A | `1` | "¡Listo! Tu revisión quedó programada" |
| 22 | A | `calificar` | Dice que ya calificaste |
| 23 | A | `mi gato está vomitando` | Orienta, no da consejos médicos y avisa al asesor |
| 24 | B | Mira **Valoraciones** | La nota 2 sale resaltada |
| 25 | B | Mira **Revisiones** | Sale la revisión |
| 26 | B | **Incidentes** → "Marcar como atendido" | Cambia a "Atendido" |

## 4. Casos especiales

| Haz esto | Debe pasar |
|---|---|
| Pide un servicio y cierra la pestaña a la mitad. Vuelve con el mismo teléfono | Ofrece retomarla |
| `quiero cotizar`, di que **no** es en tu dirección y escribe `Medellín` | Dice que no llega a esa zona |
| Pide un servicio con nivel `severo` | No muestra precio: propone una visita |
| Cierra la pestaña A, pasa un servicio a "Agendada" y vuelve a entrar | Las instrucciones llegan al entrar |
| `estado SOL-999999` | Dice que no la encuentra |
| Entra a `asesor.html` con una clave mala | No deja entrar |

## 5. Lo de siempre debe seguir igual

| Haz esto | Debe pasar |
|---|---|
| `hola` | Responde el bot de siempre |
| `quiero agendar una visita` y responde hasta el final | La agenda el bot de siempre |
| Botón **Mi Perfil** | Muestra tus datos y tus visitas |
| Cambia un dato del perfil y guarda | Dice que quedó actualizado |
| http://localhost:3000/admin.html → responde a un chat | El mensaje le llega al cliente |
