-- AVIKO · Sprint 3 (solicitud de servicio) y Sprint 5 (seguimiento).
-- Migración ADITIVA e IDEMPOTENTE: no borra ni renombra nada y se puede ejecutar varias veces.
-- Las fechas se guardan como hora local de Bogotá.

-- ───────────── Catálogo y tarifas ─────────────
CREATE TABLE IF NOT EXISTS catalogo_servicio (
    codigo            varchar(30) PRIMARY KEY,
    nombre            varchar(80) NOT NULL UNIQUE,      -- igual a plagas_protocolos.servicio_asociado cuando hay protocolo
    requiere_nivel    boolean NOT NULL DEFAULT true,
    requiere_revision boolean NOT NULL DEFAULT false,   -- RN-66: el protocolo del servicio pide seguimiento
    orden             integer NOT NULL
);
INSERT INTO catalogo_servicio (codigo, nombre, requiere_nivel, requiere_revision, orden) VALUES
    ('cucarachas', 'Fumigación de Cucarachas',               true,  false, 1),
    ('roedores',   'Control de Roedores',                    true,  true,  2),
    ('insectos',   'Fumigación de Insectos',                 true,  false, 3),
    ('preventivo', 'Control Preventivo de Plagas',           false, true,  4),
    ('tanques',    'Limpieza y Desinfección de Tanques',     false, false, 5),
    ('curso',      'Curso de Manipulación de Alimentos',     false, false, 6)
ON CONFLICT DO NOTHING;

-- Mismos valores que hoy están en el prompt de iaController.js (RN-11)
CREATE TABLE IF NOT EXISTS tarifa (
    id              serial PRIMARY KEY,
    servicio_codigo varchar(30) NOT NULL REFERENCES catalogo_servicio(codigo),
    tipo_inmueble   varchar(20) NOT NULL CHECK (tipo_inmueble IN ('Hogar', 'Comercio', 'Todos')),
    minimo          integer NOT NULL CHECK (minimo > 0),
    maximo          integer NOT NULL,
    unidad          varchar(40) NOT NULL DEFAULT 'servicio',
    UNIQUE (servicio_codigo, tipo_inmueble),
    CHECK (maximo >= minimo)
);
INSERT INTO tarifa (servicio_codigo, tipo_inmueble, minimo, maximo, unidad) VALUES
    ('cucarachas', 'Hogar',     90000, 150000, 'servicio'),
    ('cucarachas', 'Comercio', 160000, 280000, 'servicio'),
    ('roedores',   'Todos',    140000, 260000, 'servicio'),
    ('insectos',   'Todos',    100000, 170000, 'servicio'),
    ('preventivo', 'Todos',    150000, 320000, 'servicio'),
    ('curso',      'Todos',     50000,  70000, 'persona'),
    ('tanques',    'Todos',    180000, 380000, 'servicio, según capacidad')
ON CONFLICT DO NOTHING;

-- ───────────── Solicitud (Sprint 3) ─────────────
CREATE TABLE IF NOT EXISTS solicitud (
    id                       serial PRIMARY KEY,
    numero                   text GENERATED ALWAYS AS ('SOL-' || lpad(id::text, greatest(6, length(id::text)), '0')) STORED UNIQUE,
    cliente_id               integer NOT NULL REFERENCES clientes(codigo),
    telefono                 varchar(20) NOT NULL,
    canal                    varchar(20) NOT NULL DEFAULT 'web',
    estado                   varchar(30) NOT NULL DEFAULT 'Iniciada' CHECK (estado IN
        ('Iniciada','En recopilación','Clasificada','Cotizada','Requiere evaluación','Procesada','Cancelada','Abandonada')),
    estado_previo            varchar(30),          -- estado al que vuelve si se retoma
    paso                     varchar(40),          -- pregunta en curso
    datos                    jsonb NOT NULL DEFAULT '{}'::jsonb,   -- datos auxiliares de la conversación
    ubicacion                varchar(150),
    direccion                varchar(200),
    tipo_inmueble            varchar(50),
    plaga                    varchar(100),
    descripcion_plaga        text,
    servicio_codigo          varchar(30) REFERENCES catalogo_servicio(codigo),
    nivel                    varchar(20) CHECK (nivel IN ('Leve','Moderado','Severo','Preventivo','No sabe')),
    area                     varchar(100),
    requerimiento_sanitario  boolean,
    prioridad                varchar(10) CHECK (prioridad IN ('Baja','Media','Alta')),
    franja_preferida         varchar(150),
    decision                 varchar(20) CHECK (decision IN ('cotizacion','visita')),
    motivo_decision          text,
    motivo_cancelacion       text,
    retomo_ofrecido          boolean NOT NULL DEFAULT false,
    retomo_descartado        boolean NOT NULL DEFAULT false,
    created_at               timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota'),
    updated_at               timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_solicitud_telefono ON solicitud (telefono);
CREATE INDEX IF NOT EXISTS ix_solicitud_cliente ON solicitud (cliente_id);
CREATE INDEX IF NOT EXISTS ix_solicitud_estado ON solicitud (estado);
-- Un cliente solo puede tener una solicitud en curso
CREATE UNIQUE INDEX IF NOT EXISTS ux_solicitud_en_curso ON solicitud (cliente_id)
    WHERE estado IN ('Iniciada','En recopilación','Clasificada','Cotizada','Requiere evaluación');

CREATE TABLE IF NOT EXISTS historial_estado_solicitud (
    id              serial PRIMARY KEY,
    solicitud_id    integer NOT NULL REFERENCES solicitud(id),
    estado_anterior varchar(30),
    estado_nuevo    varchar(30) NOT NULL,
    actor           varchar(60) NOT NULL,
    fecha           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_hist_solicitud ON historial_estado_solicitud (solicitud_id);

-- ───────────── Conversaciones ─────────────
CREATE TABLE IF NOT EXISTS conversacion (
    id          serial PRIMARY KEY,
    cliente_id  integer REFERENCES clientes(codigo),
    telefono    varchar(20),
    canal       varchar(20) NOT NULL DEFAULT 'web',
    inicio      timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_conversacion_telefono ON conversacion (telefono);
CREATE TABLE IF NOT EXISTS mensaje (
    id              serial PRIMARY KEY,
    conversacion_id integer NOT NULL REFERENCES conversacion(id),
    solicitud_id    integer REFERENCES solicitud(id),
    rol             varchar(20) NOT NULL CHECK (rol IN ('cliente','bot','asesor')),
    contenido       text NOT NULL,
    fecha           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_mensaje_conversacion ON mensaje (conversacion_id);
CREATE INDEX IF NOT EXISTS ix_mensaje_solicitud ON mensaje (solicitud_id);

-- ───────────── Cotización (tabla existente: solo columnas nuevas) ─────────────
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS solicitud_id integer REFERENCES solicitud(id);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS servicio_codigo varchar(30);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS decision varchar(20);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS valor_minimo integer;
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS valor_maximo integer;
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS unidad varchar(40);
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS alcance text;
ALTER TABLE cotizacion ADD COLUMN IF NOT EXISTS motivo text;
CREATE INDEX IF NOT EXISTS ix_cotizacion_solicitud ON cotizacion (solicitud_id);

-- ───────────── Servicio (tabla existente: solo columnas nuevas) ─────────────
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS solicitud_id integer REFERENCES solicitud(id);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS visita_id integer REFERENCES visitas_tecnicas(id) ON DELETE SET NULL;
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS servicio_codigo varchar(30) REFERENCES catalogo_servicio(codigo);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS plaga varchar(100);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS direccion varchar(200);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS tecnico_id integer REFERENCES tecnicos(id);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS fecha_visita timestamp;
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS fecha_visita_texto varchar(100);
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS ciclo_visita integer NOT NULL DEFAULT 1;
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS requiere_revision boolean;  -- NULL: lo decide el catálogo
ALTER TABLE servicio ADD COLUMN IF NOT EXISTS updated_at timestamp;
CREATE UNIQUE INDEX IF NOT EXISTS ux_servicio_solicitud ON servicio (solicitud_id) WHERE solicitud_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_servicio_cliente ON servicio (cod_cli);
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_servicio_estado_rn57' AND conrelid = 'servicio'::regclass) THEN
        ALTER TABLE servicio ADD CONSTRAINT ck_servicio_estado_rn57 CHECK (estado IN
            ('Registrada','Pendiente de programación','Agendada','En proceso','Finalizada','Cancelada')) NOT VALID;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS historial_estado_servicio (
    id              serial PRIMARY KEY,
    servicio_id     integer NOT NULL REFERENCES servicio(codigo),
    estado_anterior varchar(30),
    estado_nuevo    varchar(30) NOT NULL,
    actor           varchar(60) NOT NULL,
    nota            text,
    fecha           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE INDEX IF NOT EXISTS ix_hist_servicio ON historial_estado_servicio (servicio_id);

-- ───────────── Seguimiento (Sprint 5) ─────────────
CREATE TABLE IF NOT EXISTS envio_seguimiento (
    id          serial PRIMARY KEY,
    servicio_id integer NOT NULL REFERENCES servicio(codigo),
    visita_id   integer REFERENCES visitas_tecnicas(id) ON DELETE SET NULL,
    ciclo       integer NOT NULL DEFAULT 1,       -- cada reprogramación abre un ciclo nuevo
    tipo        varchar(30) NOT NULL CHECK (tipo IN ('instrucciones_previas','recomendaciones_posteriores')),
    origen      varchar(20) NOT NULL CHECK (origen IN ('automatico','reenvio')),
    respaldo    boolean NOT NULL DEFAULT false,   -- true: se usaron las indicaciones generales
    contenido   text NOT NULL,
    fecha       timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_envio_automatico ON envio_seguimiento (servicio_id, tipo, ciclo) WHERE origen = 'automatico';

-- PENDIENTE DE VALIDAR POR LA EMPRESA
CREATE TABLE IF NOT EXISTS indicacion_general (
    tipo  varchar(20) PRIMARY KEY CHECK (tipo IN ('previa','posterior')),
    texto text NOT NULL
);
INSERT INTO indicacion_general (tipo, texto) VALUES
    ('previa', 'Facilitar el acceso del técnico al lugar del servicio. Mantener a niños y mascotas alejados del área. Seguir las indicaciones del técnico al llegar.'),
    ('posterior', 'Seguir las indicaciones que entregó el técnico al terminar. Mantener a niños y mascotas alejados del área hasta que el técnico lo autorice. Ante cualquier duda, hablar con un asesor.')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS incidente (
    id             serial PRIMARY KEY,
    servicio_id    integer REFERENCES servicio(codigo),
    cliente_id     integer NOT NULL REFERENCES clientes(codigo),
    descripcion    text NOT NULL,
    estado         varchar(20) NOT NULL DEFAULT 'Registrado' CHECK (estado IN ('Registrado','Atendido')),
    fecha          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota'),
    fecha_atencion timestamp,
    atendido_por   varchar(60)
);
CREATE INDEX IF NOT EXISTS ix_incidente_cliente ON incidente (cliente_id);

CREATE TABLE IF NOT EXISTS valoracion_servicio (
    id                   serial PRIMARY KEY,
    servicio_id          integer NOT NULL UNIQUE REFERENCES servicio(codigo),
    cliente_id           integer NOT NULL REFERENCES clientes(codigo),
    calificacion         integer CHECK (calificacion BETWEEN 1 AND 5),
    comentario           varchar(500),
    estado               varchar(20) NOT NULL DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente','Registrada')),
    alerta               boolean GENERATED ALWAYS AS (calificacion IS NOT NULL AND calificacion <= 2) STORED,
    contacto_solicitado  boolean,
    gestionada           boolean NOT NULL DEFAULT false,
    recordatorio_enviado boolean NOT NULL DEFAULT false,
    fecha                timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota'),
    fecha_registro       timestamp,
    CHECK (estado = 'Pendiente' OR calificacion IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS revision_servicio (
    id          serial PRIMARY KEY,
    servicio_id integer NOT NULL REFERENCES servicio(codigo),
    cliente_id  integer NOT NULL REFERENCES clientes(codigo),
    tecnico_id  integer NOT NULL REFERENCES tecnicos(id),
    direccion   varchar(200) NOT NULL,
    fecha_hora  timestamp NOT NULL,
    estado      varchar(20) NOT NULL DEFAULT 'Programada' CHECK (estado IN ('Programada','Realizada','Cancelada')),
    created_at  timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_revision_activa ON revision_servicio (servicio_id) WHERE estado = 'Programada';
CREATE UNIQUE INDEX IF NOT EXISTS ux_revision_tecnico_hora ON revision_servicio (tecnico_id, fecha_hora) WHERE estado = 'Programada';

CREATE TABLE IF NOT EXISTS notificacion (
    id          serial PRIMARY KEY,
    tipo        varchar(30) NOT NULL CHECK (tipo IN ('solicitud_procesada','prioridad_alta','protocolo_faltante',
                    'incidente','valoracion_baja','revision_programada','contacto_asesor')),
    referencia  varchar(60) NOT NULL,
    mensaje     text NOT NULL,
    leida       boolean NOT NULL DEFAULT false,
    fecha       timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota'),
    fecha_leida timestamp
);
CREATE INDEX IF NOT EXISTS ix_notificacion_pendiente ON notificacion (leida, fecha);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notificacion_protocolo ON notificacion (referencia) WHERE tipo = 'protocolo_faltante';

-- ───────────── Índices sobre tablas existentes ─────────────
CREATE INDEX IF NOT EXISTS ix_visitas_telefono ON visitas_tecnicas (telefono_cliente);
CREATE INDEX IF NOT EXISTS ix_autorizacion_contacto ON autorizacion_datos (numero_contacto);
