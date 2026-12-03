-- AVIKO · Sprint 4, HU 0401 "Consultar disponibilidad".
-- Migración ADITIVA e IDEMPOTENTE: no cambia tablas existentes y se puede ejecutar varias veces.
-- Los datos (técnicos, horarios y festivos) los llena scripts/sembrarAgenda.js, que corre con `npm run migrate`.
-- Las fechas se guardan como hora local de Bogotá.

-- ───────────── Agenda de los técnicos ─────────────
-- En qué zonas de cobertura trabaja cada técnico.
CREATE TABLE IF NOT EXISTS tecnico_zona (
    tecnico_id   integer NOT NULL REFERENCES tecnicos(id) ON DELETE CASCADE,
    cobertura_id integer NOT NULL REFERENCES cobertura(id) ON DELETE CASCADE,
    PRIMARY KEY (tecnico_id, cobertura_id)
);
CREATE INDEX IF NOT EXISTS ix_tecnico_zona_cobertura ON tecnico_zona (cobertura_id);

-- Qué servicios hace cada técnico. Solo servicios con visita (el curso no).
CREATE TABLE IF NOT EXISTS tecnico_servicio (
    tecnico_id      integer NOT NULL REFERENCES tecnicos(id) ON DELETE CASCADE,
    servicio_codigo varchar(30) NOT NULL REFERENCES catalogo_servicio(codigo) ON DELETE CASCADE,
    PRIMARY KEY (tecnico_id, servicio_codigo)
);
CREATE INDEX IF NOT EXISTS ix_tecnico_servicio_codigo ON tecnico_servicio (servicio_codigo);

-- En qué horario trabaja cada técnico. Día: 1 = lunes … 6 = sábado.
CREATE TABLE IF NOT EXISTS tecnico_horario (
    id          serial PRIMARY KEY,
    tecnico_id  integer NOT NULL REFERENCES tecnicos(id) ON DELETE CASCADE,
    dia_semana  smallint NOT NULL CHECK (dia_semana BETWEEN 1 AND 6),
    hora_inicio time NOT NULL,
    hora_fin    time NOT NULL,
    CHECK (hora_fin > hora_inicio),
    UNIQUE (tecnico_id, dia_semana, hora_inicio)
);

-- Días en que no se atiende. Se puede editar a mano.
CREATE TABLE IF NOT EXISTS festivo (
    fecha  date PRIMARY KEY,
    nombre varchar(80) NOT NULL
);

-- ───────────── Registro de las consultas ─────────────
CREATE TABLE IF NOT EXISTS consulta_disponibilidad (
    id              serial PRIMARY KEY,
    cliente_id      integer REFERENCES clientes(codigo) ON DELETE SET NULL,   -- vacío si no está registrado
    conversacion_id integer REFERENCES conversacion(id) ON DELETE SET NULL,
    texto           varchar(500),                 -- lo que escribió el cliente
    intencion       varchar(40) NOT NULL DEFAULT 'consultar_disponibilidad',
    servicio_codigo varchar(30),
    zona            varchar(100),
    preferencia     varchar(300),
    resultado       varchar(30) NOT NULL,         -- opciones, sin_cupos, fecha_invalida, sin_cobertura, sin_visita, urgencia, error…
    fecha           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_consulta_disponibilidad_fecha ON consulta_disponibilidad (fecha);
CREATE INDEX IF NOT EXISTS ix_consulta_disponibilidad_cliente ON consulta_disponibilidad (cliente_id);

-- ───────────── Casos que pasan a un asesor ─────────────
CREATE TABLE IF NOT EXISTS derivacion_asesor (
    id              serial PRIMARY KEY,
    cliente_id      integer REFERENCES clientes(codigo) ON DELETE SET NULL,
    conversacion_id integer REFERENCES conversacion(id) ON DELETE SET NULL,
    motivo          varchar(60) NOT NULL,
    resumen         text NOT NULL,
    estado          varchar(20) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'atendida')),
    fecha           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_derivacion_asesor_estado ON derivacion_asesor (estado, fecha);
