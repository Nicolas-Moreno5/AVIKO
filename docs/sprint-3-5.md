# Sprints 3 y 5 de AVIKO

- **Sprint 3:** el cliente pide un servicio y recibe una cotización o una visita.
- **Sprint 5:** el cliente recibe instrucciones, consulta el estado, califica y programa una revisión.

Rama: `sprint-3-5`. Todo es código nuevo: de los archivos originales no se borró ninguna línea.

## Cómo ponerlo a andar

1. `npm install`
2. Si la base no existe, créala vacía y carga `bd_aviko.sql`.
3. Copia `.env.example` como `.env` y llénalo.
4. `npm run migrate` (se puede repetir sin dañar nada)
5. `node src/app.js`

| Dirección | Para quién |
|---|---|
| http://localhost:3000 | Cliente |
| http://localhost:3000/asesor.html | Asesor (pide usuario y contraseña) |
| http://localhost:3000/admin.html | El panel de antes, sin cambios |

## Variables nuevas del `.env`

| Variable | Para qué | ¿Obligatoria? |
|---|---|---|
| `ASESOR_USER` | Usuario del panel | Sí, para entrar al panel |
| `ASESOR_PASS` | Contraseña del panel | Sí, para entrar al panel |
| `ASESOR_SECRET` | Firma la sesión del asesor | No. Sin ella, hay que volver a entrar cuando se reinicia AVIKO |
| `GROQ_MODEL_EXTRACTOR` | Modelo de IA que entiende los mensajes | No |

## Cómo probarlo

- **Automático:** `npm run test:sprint3-5`. Usa la base `aviko_test`, que **se borra y se crea de nuevo** cada vez. No usa tus datos ni internet.
- **A mano:** sigue [scripts/smoke.md](../scripts/smoke.md).

Cada prueba lleva el nombre de su criterio, por ejemplo `CA-0504-2`.

## Qué hay en cada carpeta

| Carpeta | Qué hace |
|---|---|
| `src/flujos/` | Las conversaciones. `controladorChat.js` decide si un mensaje lo atiende el código nuevo o el bot de siempre |
| `src/services/` | Las reglas del negocio |
| `src/dao/` | Las consultas a la base de datos |
| `src/routes/asesor.js` | Las rutas del panel |
| `src/public/asesor.html` | La página del panel |
| `migrations/` | Los cambios de la base de datos |
| `tests/sprint3-5/` | Las pruebas |

## Cómo se decide quién responde

1. Llega un mensaje.
2. Si avisa de síntomas o un accidente, se atiende primero.
3. Si hay una solicitud, una nota o una revisión a medias, sigue esa conversación.
4. Si pide algo nuevo (cotizar, estado, calificar…), lo atiende el código nuevo.
5. Si no es nada de eso, responde el bot de siempre, igual que antes.

Si el código nuevo falla, el mensaje también pasa al bot de siempre.

## Líneas agregadas en archivos que ya existían

**`src/app.js`: 10 agregadas, 0 borradas**

| Línea | Para qué |
|---|---|
| `const { crearControladorChat } = require('./flujos/controladorChat');` | Carga los flujos |
| `const { montarPanelAsesor } = require('./routes/asesor');` | Carga el panel |
| `const flujos = crearControladorChat({ io, sesiones: sesionesActivas });` | Crea los flujos |
| `montarPanelAsesor({ app, io, flujos });` | Activa el panel |
| `await flujos.alIdentificar(socket, datos);` | Guarda la autorización y entrega lo pendiente al entrar |
| `if (await flujos.interceptar(socket, msg) \|\| !sesionesActivas[socket.id]) return;` | Atiende el mensaje o lo deja pasar |
| `if (!sesionesActivas[socket.id]) return;` | Evita que AVIKO se apague si el cliente se va mientras el bot responde |
| `await flujos.alResponderBot(socket, respuestaIA);` | Guarda la respuesta y marca "Agendada" si se creó una visita |
| `flujos.alResponderAsesor(userId, texto);` | Guarda lo que escribe el asesor |
| `flujos.alDesconectar(socket);` | Marca "Abandonada" si el cliente cierra |

**`package.json`:** 2 líneas (los comandos `migrate` y `test:sprint3-5`). Sin dependencias nuevas.
**`.gitignore`:** 1 línea (`.env.test`).

## Estado por historia

| Historia | Estado |
|---|---|
| 0301 Registrar solicitud | Completa |
| 0302 Recopilar información | Completa |
| 0303 Clasificar plaga | Completa |
| 0304 Cotización o visita | Completa |
| 0305 Procesar solicitud | Completa |
| 0501 Instrucciones previas | Completa |
| 0502 Consultar estado | Completa |
| 0503 Recomendaciones | Completa |
| 0504 Valoración | Completa |
| 0505 Revisión | Completa, menos una parte del CA-4: la revisión se ve al escribir `estado`, pero no en la pantalla "Mi Perfil" |

## Decisiones que conviene confirmar con la empresa

1. Un **restaurante** paga la tarifa de comercio.
2. Si el cliente **no sabe el nivel**, la prioridad es media.
3. **Colegios, hospitales y fincas** van a visita, sin precio.
4. Una zona que no está en la tabla `cobertura` (por ejemplo, Usme) queda fuera.
5. **Roedores** y **control preventivo** necesitan revisión. Los demás, solo si el asesor lo marca.
6. Fuera de cobertura, la solicitud queda "Cancelada".
7. Las revisiones duran una hora, de lunes a sábado, de 8 a. m. a 6 p. m.

## Pendientes

| Pendiente | Quién |
|---|---|
| Protocolos de **limpieza de tanques** y **curso de alimentos**. Mientras tanto se usan indicaciones generales | La empresa debe entregarlos |
| Aprobar los textos de la tabla `indicacion_general` | La empresa |
| Mostrar la revisión en "Mi Perfil" (una línea más en `app.js`) | El equipo decide |
| `admin.html` no pide contraseña | El equipo decide |
| `app.js` envía todos los chats a todos los navegadores conectados | El equipo decide. **Hay que arreglarlo antes de usarlo con clientes reales** |
| El bot original a veces dice que agendó una visita sin guardarla (2 de 5 intentos en las pruebas) | El equipo decide |
| El plan gratis de Groq se agota si llegan muchos mensajes seguidos | El equipo decide |

## Para quien haga el Sprint 4

- Reemplaza `src/services/disponibilidadService.js` y `src/dao/AgendaDAO.js`. Están marcados con `TODO Sprint 4`.
- Conserva `obtenerHorariosLibres(desde, hasta)` y `estaLibre(tecnicoId, fechaHora)`: lo demás solo usa esas dos.
- `visitas_tecnicas.fecha_hora_programada` es texto. El código la interpreta, pero no la cambia.
- `tecnicos.disponibilidad` también es texto libre.
- Cambiar o cancelar una revisión es del módulo 4. Hoy se le pasa a un asesor.
