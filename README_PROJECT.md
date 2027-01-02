# Documentación Técnica Del Proyecto

Este repositorio contiene **Plexus Academy**, una aplicación Next.js + TypeScript para gestionar roadmaps de aprendizaje, módulos, lecciones, usuarios, roles y auditoría.

## Estado Del Producto

La aplicación ya no es un scaffold: incluye una experiencia funcional con roadmap AWS precargado, autenticación, setup inicial, panel admin, auditoría y pruebas automatizadas con cobertura.

## Puesta En Marcha

1. Instala dependencias:

```bash
npm install
```

1. Crea configuración local:

```bash
cp .env.example .env.local
```

1. Arranca PostgreSQL local y aplica las migraciones:

```bash
npm run db:dev:up
```

La base de desarrollo usa un volumen Docker persistente independiente de la
base efímera de tests. Para detener el contenedor sin borrar los datos:

```bash
npm run db:dev:down
```

1. Arranca el servidor:

```bash
npm run dev
```

1. Abre `http://localhost:3000`.

Por defecto, `.env.example` configura PostgreSQL local en Docker. La aplicación
elige SQLite (`data/dev.db`) si `DATABASE_URL` está vacía; si apunta a una
instancia PostgreSQL, usa esa base. En este entorno, la base Docker persistente
es la base real de desarrollo. Los datos de `data/dev.db` se copiaron a ella;
SQLite se conserva como origen histórico y no se sincroniza automáticamente.
Las sesiones y los límites de tasa no se copian. No uses las credenciales
locales del compose en producción.

El código está organizado por dominios con servicios, puertos y repositorios;
ver [`ARCHITECTURE.md`](ARCHITECTURE.md).

La capa SQL estructurada usa Kysely para las nuevas consultas tipadas.
**Todos los dominios ya están migrados** por repositorios tipados
(`lib/domains/<dominio>/repositories/`), manteniendo compatibilidad entre
SQLite y PostgreSQL:
roadmaps, módulos, lecciones, auditoría, usuarios, progreso
(`lib/domains/progress/repositories/progressRepository.ts`, incluyendo el CTE con función ventana de
`listUserRoadmapProgress` y los upsert `ON CONFLICT` de progreso de
roadmap/lección), quizzes (`lib/domains/progress/repositories/quizRepository.ts`, intentos y estadísticas
por módulo), evidencias (`lib/domains/progress/repositories/evidenceRepository.ts`, incluyendo auditoría de
la revisión admin), el panel admin (`lib/domains/admin/repositories/dashboardRepository.ts`, con las 3 CTEs
de sus consultas agregadas traducidas a Postgres; el cálculo de días de
inactividad ya está verificado contra una PostgreSQL real —
`test/postgres-integration/inactivity-days.postgres-integration.test.ts` —,
lo que además destapó y corrigió un `GROUP BY` incompleto en la CTE
`learner_progress` que SQLite toleraba pero Postgres no),
portfolio (`lib/domains/progress/repositories/portfolioRepository.ts`, reutilizando `evidenceRepository.listEvidences`
en vez de duplicar el join) e import/export de roadmaps
(`lib/domains/content/repositories/importRepository.ts`/`metadataRepository.ts`, único dominio con
transacción multi-tabla; hoy usa `db.transaction()`, ver el párrafo de
transacciones más abajo).

Transacciones: `DatabaseClient.transaction(work)` (`lib/persistence`) da a
`work` un cliente `tx` ligado a una sola conexión (Postgres: un `PoolClient`;
SQLite: `BEGIN IMMEDIATE`) y hace `COMMIT`/`ROLLBACK` por ti; los repositorios
con Kysely participan sin cambios. Los servicios la usan a través del puerto
`UnitOfWork` (`lib/domains/shared/unitOfWork.ts`) para reemplazar accesos a
roadmaps, desactivar usuarios, guardar roadmaps con metadatos, importar y
guardar progreso del alumno de forma atómica. No se admiten transacciones
anidadas. Detalle y guía de uso en `ARCHITECTURE.md` ("Transacciones").
Tests de integración contra PostgreSQL real: cubiertos auth, contenido
(roadmaps/módulos/lecciones), progreso (incluyendo el CTE con función
ventana), quizzes, importación (incluyendo un `ROLLBACK` real forzado a
mitad de transacción) y el cálculo de `inactivity_days` del panel admin, en
`test/postgres-integration/*.postgres-integration.test.ts` (se saltan salvo
que exista `TEST_DATABASE_URL` o `DATABASE_URL`). Tienen su propia config,
`vitest.integration.config.ts`, que los ejecuta fichero a fichero
(`fileParallelism: false`, por conflictos de `migrate()` concurrente);
`npm run test:unit` los excluye y además vacía `DATABASE_URL`, así que los
tests unitarios siempre usan SQLite aunque `direnv` cargue la variable. Corren
contra una base PostgreSQL local aislada vía Docker
(`docker-compose.test.yml`, `postgres:16-alpine`, sin volumen persistente):

```bash
npm run test:db:up      # levanta el contenedor en localhost:55432 y aplica
                         # las migraciones formales (scripts/migrate.ts up)
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:55432/app_test \
  npm run test:integration:run
npm run test:db:down    # detiene el contenedor y descarta sus datos (-v)
```

o el atajo `npm run test:integration` (levanta, ejecuta y desmonta, y
devuelve el código de salida de los tests). Configura `TEST_DATABASE_URL` igual
que `DATABASE_URL` (vía `direnv`, ver `.envrc`) para no repetirlo en cada
comando. Si `TEST_DATABASE_URL` no está definida, los tests caen a
`DATABASE_URL` (la Supabase real compartida) — útil para quien aún no tiene
Docker configurado, pero no aislado. Detalle completo en
`test/postgres-integration/README.md` y en `backlog.md`.

`openDb()` (`lib/persistence/openDb.ts`) cachea la instancia `PostgresDb`/`Pool` por
proceso (antes creaba un pool nuevo en cada llamada); `PostgresDb` define
timeouts de conexión/idle y un listener de error en el pool — ver
`test/postgres-integration/connection-pool.postgres-integration.test.ts` y
`backlog.md` ("Gestion de conexiones y transacciones") para el detalle y lo
que queda pendiente (manejo de errores no uniforme en todas las rutas de
`pages/api/**`).

## Dominio Funcional

- **Roadmaps**: rutas formativas con descripción, objetivos, metodología y pesos de evaluación.
- **Módulos**: unidades ordenadas dentro de un roadmap, con duración, objetivo, contenidos y recursos.
- **Lecciones**: tareas simples asociadas a módulos, marcables como completadas por admin.
- **Progreso personal**: seguimiento por usuario de roadmaps iniciados, lecciones completadas y tiempo de estudio acumulado.
- **Usuarios**: cuentas con rol `admin` o `user`.
- **Auditoría**: registro de acciones sensibles como altas, cambios y borrados. Los cambios en el material de estudio de una lección (Markdown) se registran como `lesson.content_update` (añadido/modificado/eliminado, con nº de caracteres y el Markdown anterior en `details.previous_content`); borrar una lección guarda también su material. `GET /api/audit-logs` omite `previous_content` salvo con `?include_previous_content=true`.

## Roles Y Acceso

- `user`: puede consultar roadmaps, módulos y lecciones.
- `admin`: puede crear contenido, gestionar usuarios, activar/desactivar cuentas, resetear contraseñas y consultar auditoría.
- Si `REQUIRE_AUTH_FOR_READS=true`, las lecturas también requieren sesión.

## Setup Y Administración

- `/setup` crea el primer admin si no existe ningún usuario.
- En producción, configura `AUTH_SETUP_TOKEN` y úsalo en el formulario de setup.
- También se puede crear un admin inicial con `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
- `/admin/users` gestiona usuarios y contraseñas.
- `/admin/audit` muestra los últimos 200 eventos sensibles.

### Resetear Contraseña De Admin

Si pierdes acceso al usuario admin (ej. SQLite en desarrollo):

1. **En SQLite local** (`data/dev.db`):
   - Genera el hash con `npx tsx` y `hashPassword()` de `lib/domains/auth/password.ts`.
   - Ejecuta SQL directamente:
     ```bash
     sqlite3 ./data/dev.db "UPDATE users SET password_hash = '<HASH>', updated_at = datetime('now') WHERE role = 'admin';"
     ```

2. **En PostgreSQL/Supabase**:
   - Abre el SQL Editor de Supabase.
   - Ejecuta el mismo UPDATE en la tabla `users`.
   - Asegúrate de que `AUTH_PASSWORD_PEPPER` en `.env.local` sea el mismo que en producción.

La contraseña debe tener al menos 12 caracteres; el validador en `lib/domains/auth/password.ts` lo comprueba.

## Estructura Principal

Capas, reglas de dependencia, cómo añadir un caso de uso y estrategia de tests en
[`ARCHITECTURE.md`](ARCHITECTURE.md).

```text
pages/
  index.tsx                 Home.
  roadmaps/                 Listado y detalle de roadmaps.
  my-roadmaps.tsx           Resumen personal de progreso.
  modules/[id].tsx          Detalle de módulo y lecciones.
  login.tsx                 Login.
  setup.tsx                 Setup inicial.
  admin/                    Usuarios y auditoría.
  api/                      API Routes.

components/                 Layout, cabecera, formularios, cards y contenido de módulos.
lib/
  container.ts              Composición: createServices(db) conecta dominios y repositorios.
  http/                     Adaptadores HTTP (cookies, origen, IP, 401/403/429, auditoría).
  persistence/              DatabaseClient, openDb(), PostgresDb, esquema Kysely/SQLite y seed.
  domains/
    auth/                   Sesiones, login, setup, contraseñas, rate limit, alcance de lectura.
    content/                Roadmaps, módulos, lecciones, catálogo y búsqueda, import/export, quizzes.
    progress/               Progreso, intentos de quiz, evidencias, portfolio, vistas del alumno.
    admin/                  Administración de usuarios y panel de control.
    audit/                  Registro de auditoría.
                            (cada dominio: service.ts, ports.ts, types.ts, repositories/, index.ts)
  validation/               Esquemas Zod y contrato de error de la API (ver VALIDATION.md).
  contracts/                Respuestas Zod, registro de rutas y generador OpenAPI (ver API_CONTRACTS.md).
  branding.ts               Branding configurable por entorno.

test/                       Suite Vitest, helpers y guías curl.
styles/                     Tailwind y estilos globales.
public/brand/               Assets de marca por defecto.
scripts/                    Utilidades de mantenimiento (incluye generate-openapi.ts).
openapi.json                Contrato OpenAPI 3.1 generado (npm run contracts:generate).
```

## UI y Branding

- Header compacto con logo 50px, sin padding vertical.
- Nombres de la app: `NEXT_PUBLIC_PRODUCT_NAME` (ej. "Plexus Academy") y `NEXT_PUBLIC_COMPANY_NAME` (ej. "Plexus Tech") en `.env.local`.
- Admin links agrupados en dropdown con componente `AdminDropdown` que cierra al hacer click fuera.
- Usuario simplificado: muestra solo username (antes del @) con link "Log out".
- Brand assets en `public/brand/`: logo PNG/SVG, favicon.

## Base De Datos

`lib/persistence/` crea y migra estas tablas. El backend se selecciona así:

- Desarrollo: PostgreSQL local persistente en Docker cuando `DATABASE_URL`
  apunta a `localhost:55433`; SQLite local cuando `DATABASE_URL` está vacía.
- Tests de integración: PostgreSQL efímero separado en Docker (`55432`).
- Supabase/producción: PostgreSQL cuando `DATABASE_URL` existe.

No se deben configurar ambos backends para compartir datos automáticamente:
SQLite, PostgreSQL local y PostgreSQL remoto son bases independientes.

Para usar SQLite en desarrollo, deja `DATABASE_URL` vacía en `.env.local`.
Para reiniciar completamente la base PostgreSQL local y borrar sus datos,
ejecuta `docker compose -f docker-compose.dev.yml down -v` de forma explícita.

Variables mínimas para PostgreSQL:

```env
DATABASE_URL=postgresql://postgres:CONTRASENA@db.PROJECT_REF.supabase.co:5432/postgres
SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_PROJECT_REF=PROJECT_REF
```

La contraseña de la base de datos y cualquier clave privada deben permanecer
en `.env.local` o en los secretos del proveedor de despliegue.

Para copiar datos de una SQLite existente a PostgreSQL, aplica antes el
esquema formal en el destino (`npm run migrate:up`) y usa primero la simulación.
La simulación abre SQLite en modo solo lectura y no escribe en PostgreSQL;
informa de registros nuevos, conservados, preparados para copiar y relaciones
sin mapear:

```bash
npm run migrate:postgres
```

El comando omite las sesiones activas. Revisa todos los recuentos y resuelve
cualquier relación sin mapear antes de aplicar la copia con:

```bash
npm run migrate:postgres -- --apply
```

No ejecutes `--apply` sobre un proyecto Supabase que ya tenga contenido sin
comparar antes los IDs y recuentos de ambas bases.

Migración local realizada el 2026-10-17 desde `data/dev.db` hacia `app_dev`:
3 roadmaps, 34 módulos, 3 usuarios, 1 registro de progreso de roadmap y 6
registros de auditoría. No había categorías, temas, lecciones, evidencias,
intentos de quiz, accesos ni progreso de lección. La simulación no detectó
relaciones sin mapear; los recuentos PostgreSQL se verificaron después y
coinciden con el origen. Se omitió 1 sesión para forzar un nuevo inicio de
sesión; `rate_limits` tenía 0 filas y tampoco se importa. La copia se ejecuta
dentro de una transacción y SQLite queda sin modificar.

### Migraciones formales de PostgreSQL

Para levantar o actualizar el esquema de PostgreSQL de forma versionada
(en vez del bootstrap ad-hoc de `PostgresDb.migrate()`, pensado solo para
tests), usa el migrador basado en `Kysely` (`migrations/*.ts` +
`scripts/migrate.ts`):

```bash
npm run migrate:status   # qué migraciones están ejecutadas / pendientes
npm run migrate:up       # aplica las migraciones pendientes
npm run migrate:down     # revierte exactamente la última migración
```

Requiere `DATABASE_URL` (nunca cae a SQLite). En producción, ejecuta siempre
`migrate:status` antes de `migrate:up`. Detalle de diseño, el porqué de
`.ifNotExists()` y la prueba de bootstrap desde cero en
`backlog.md` ("Migraciones formales de PostgreSQL").

La migración `0003_dedupe_seeded_catalog` limpia el daño de la carrera de siembra
del primer arranque (v0.1.0/0.1.1): borra roadmaps duplicados exactos (mismo
título y contenido idéntico, módulos y temas incluidos), módulos duplicados
dentro de un roadmap (mismo `roadmap_id`, `position` y contenido) y el roadmap
legado `IA para DevOps` (sustituido por «Roadmap IA para SRE/DevOps - Versión
2.0»). Conserva siempre el id más bajo y no borra nada que tenga datos de
usuario (intentos, progreso, accesos, evidencias, sesiones de quiz) o lecciones:
esos casos se dejan y se avisan con `console.warn`. Es idempotente y su `down`
es un no-op (el borrado no es reversible).

La migración `0005_roadmap_content_fixes` lleva a las instalaciones existentes las
correcciones de contenido de los roadmaps (módulo nuevo de cuenta AWS/Free Tier/costes,
quizzes AWS, AWS CLI con IAM Identity Center, avisos de Trivy, AI-901, renombrado de
Vertex AI y enlaces redirigidos), porque el seed solo corre con la base vacía. Política
«solo campos corregidos»: aplica una instantánea congelada de los campos que cambiaron
y no toca el resto de lo que un admin haya editado. Empareja roadmaps y módulos solo por
título exacto (nunca por posición), no cambia ids ni borra filas (progreso, intentos y
evidencias siguen en el mismo módulo), omite con `console.warn` lo que no encuentra y solo
reemplaza un `quiz_bank` que siga siendo el del seed antiguo. En una base vacía no hace nada
(el seed inserta el contenido actual), es idempotente y su `down` es un no-op. Es autocontenida
porque la imagen de producción solo incluye `migrations/`.

`lib/persistence/sqliteSchema.ts` (SQLite) y `PostgresDb.migrate()`/`migrations/` (PostgreSQL) crean y migran estas tablas:

- `roadmaps`
- `modules`
- `lessons`
- `users`
- `sessions`
- `audit_logs`
- `user_lesson_progress`
- `user_roadmap_progress`
- `user_quiz_attempts`
- `quiz_attempt_sessions` (preguntas servidas a cada alumno; caducan a las 24 h y no se migran entre bases)
- `roadmap_categories`
- `topics`
- `roadmap_topics`

También siembra el catálogo inicial (12 roadmaps: Fundamentos de Linux y redes, Introducción a Cloud Computing, AWS, Azure, Kubernetes/OpenShift, DevSecOps, SRE y observabilidad cloud, Terraform/OpenTofu, GitOps y CI/CD avanzado, FinOps para AWS y cloud, IA para SRE/DevOps v2.0 y DevOps Junior) desde `lib/persistence/bootstrap/seeds/` (lógica en `lib/persistence/bootstrap/`).

**Roadmaps incluidos nuevos en bases existentes.** En cada arranque, `ensureBundledRoadmaps` añade los roadmaps incluidos que falten. Cada uno tiene una clave estable (`aws`, `ai`, `devops`, `azure`, `kubernetesPlatform`, `devsecopsSupplyChain`, `sreObservabilityCloud`, `terraformOpenTofuCloudEngineers`, `gitopsCicdAdvanced`, `finopsAwsCloud`, `cloudComputingIntro`, `linuxNetworkingFundamentals`; solo se añaden claves nuevas, nunca se cambian) y la tabla `bundled_roadmap_seeds` (migración `0015`) recuerda qué claves se sembraron o adoptaron ya en esa base. Para cada clave aún no registrada: si existe un roadmap con el mismo título (sin distinguir mayúsculas ni espacios) se **adopta** (se registra, sin modificarlo); si no, se **crea** completo como en una base nueva. Una clave registrada no se vuelve a tocar: un roadmap que un admin borró no reaparece (la fila de `bundled_roadmap_seeds` sobrevive con `roadmap_id` nulo, sin clave foránea) y uno que renombró no se duplica. Los roadmaps añadidos a una base existente dejan una entrada de auditoría del sistema (`roadmap.seed_added`, sin actor) y un `console.info`. **No se da acceso a ningún alumno**: los permisos siguen siendo explícitos (`user_roadmap_access` o grupos).

Limitación conocida: en el **primer arranque con esta funcionalidad** aún no hay marcas de borrado, así que un roadmap incluido que un admin hubiera borrado o renombrado antes se vuelve a crear (el renombrado, como un roadmap nuevo; el borrado solo se evita si quedó la entrada de auditoría `roadmap.delete` con su título, que se usa como señal). Desde ese arranque en adelante el comportamiento es el descrito arriba.

El arranque (`openDb()`) memoiza una única inicialización en vuelo por proceso, y `ensureBundledRoadmaps`/`seedInitialAdmin` se ejecutan en una transacción bajo un advisory lock de PostgreSQL (`pg_advisory_xact_lock`, `lib/persistence/bootstrap/bootstrapLock.ts`), leyendo `bundled_roadmap_seeds` después de obtener el lock. Así varias peticiones o procesos al arrancar no siembran un roadmap varias veces. En SQLite, `BEGIN IMMEDIATE` ya serializa las escrituras.

Quizzes del seed: cada módulo de los 12 roadmaps lleva 5 preguntas con 4 opciones en el campo `quiz` de su seed (`seeds/*RoadmapSeed.json`). `test/seed-coherence.test.ts` exige 5 preguntas por módulo, 4 opciones distintas de 140 caracteres como máximo con la respuesta entre ellas, una explicación que no cite posiciones (las opciones se barajan en cada intento) y que, por roadmap, la respuesta correcta sea la más larga en un 35 % de las preguntas como mucho. El seed no modifica roadmaps ya existentes: las instalaciones existentes reciben los cambios de contenido mediante migraciones de datos (`0005_roadmap_content_fixes`, `0022_critical_module_content`, `0023_seed_metadata_sync`, `0024_seed_metadata_follow_up`, `0025_seed_levels_durations_links`, `0026_module_quizzes_lesson_titles`, `0027_roadmap_expansion_modules`). El campo público `evaluation` nunca se genera a partir de las preguntas ni de las respuestas del quiz.

### Material de estudio de las lecciones

Cada lección tiene `description` (directrices cortas, texto plano, máx. 5000) y `content`
(material de estudio en Markdown GFM, nullable, máx. 50 000 caracteres; migración
`0014_lesson_content`). Se muestra en el panel de la lección con `components/MarkdownContent.tsx`
(`react-markdown` + `remark-gfm`; el HTML en bruto **no** se renderiza y los enlaces abren en
pestaña nueva con `rel="noopener noreferrer"`). Admins y mentores lo editan desde la propia lección
o vía API (`content` en `POST /api/lessons` y `PUT /api/lessons/{id}`). La importación/exportación
de roadmaps lo incluye (`lessons[].content`; en `update`, un `content` ausente conserva el existente).

**Módulo final del roadmap de IA.** «Proyecto final y posicionamiento profesional» define `topics` en el seed y tiene 5 lecciones (cómo afrontar el proyecto, los 3 proyectos y el posicionamiento profesional); antes el seed lo convertía en 26 fragmentos de una línea. Las bases existentes se actualizan con la migración `0016_ai_capstone_lessons` (Postgres) y `restructureAiCapstoneLessons` al arrancar (SQLite, que no ejecuta migraciones): solo reemplazan los 26 fragmentos si siguen intactos y ninguno tiene progreso (lección completada, fila en `user_lesson_progress` o `current_lesson_id`); si no, avisan con `console.warn` y no tocan nada.

**Enlace roto en el roadmap de SRE.** El recurso oficial «SLO Engineering» del módulo «SLI, SLO y presupuestos de error» devolvía HTTP 404; ahora apunta a `https://sre.google/workbook/slo-engineering-case-studies/`. Las bases existentes se actualizan con la migración `0017_sre_slo_engineering_url` (Postgres) y `fixSreResourceUrl` al arrancar (SQLite): solo cambian ese enlace, conservan el resto de recursos y su orden (y la etiqueta si un administrador la modificó), y son idempotentes.

**Enlace retirado en el roadmap de GitOps.** El recurso oficial «SLSA: especificación 1.0» de los módulos «Imágenes de contenedor: SBOM, firma y procedencia» y «Proyecto final: plataforma de entrega de commit a producción» apuntaba a una versión retirada; ahora es «SLSA: especificación 1.2» (`https://slsa.dev/spec/v1.2/`). Las bases existentes se actualizan con la migración `0018_gitops_slsa_spec_url` (Postgres) y `fixGitopsSlsaUrl` al arrancar (SQLite): solo cambian ese enlace, conservan el resto de recursos y su orden (y la etiqueta si un administrador la modificó), y son idempotentes.

**Enlace retirado en el roadmap de DevSecOps.** El recurso oficial «SLSA specification» de los módulos «Builds seguros, reproducibles y con procedencia» y «Proyecto final: pipeline de entrega verificable» apuntaba a la versión 1.1, ya retirada; ahora apunta a `https://slsa.dev/spec/v1.2/`. Las bases existentes se actualizan con la migración `0019_devsecops_slsa_spec_url` (Postgres) y `fixDevsecopsSlsaUrl` al arrancar (SQLite), con las mismas garantías que los arreglos anteriores.

**Correcciones en los módulos de IA y AWS CLI.** En dos módulos del roadmap de IA, el campo de evaluación mostraba las respuestas del quiz y las preguntas no tenían opciones ni explicación. En el módulo «AWS CLI», la actividad, la evaluación y los recursos solo contemplaban IAM Identity Center, que hace perder los créditos en una cuenta gratuita independiente; ahora incluyen `aws login`. Las bases existentes se actualizan con la migración `0022_critical_module_content` (Postgres) y `fixCriticalModuleContent` al arrancar (SQLite): cada columna cambia solo si conserva exactamente el valor anterior del seed.

**Metadatos, cuestionarios y demás cambios de los seeds.** La migración `0023_seed_metadata_sync` (Postgres) y `syncBundledSeedMetadata` al arrancar (SQLite, que ejecuta la misma lógica y los mismos datos exportados por la migración) ponen al día las bases existentes con los seeds actuales: columnas de roadmaps y módulos (incluidos niveles y cuestionarios vacíos), categoría y temas, y dos lecciones renombradas (SRE y Terraform), que conservan su identificador y su progreso. Una columna se escribe solo si está vacía o conserva un valor publicado antes; lo demás se considera edición de un admin, se respeta y se avisa por consola. El texto de duración y las semanas mínimas y máximas cambian juntos o no cambian. La categoría solo se asigna si el roadmap no tiene ninguna y los temas solo si no tiene ninguno. En SQLite esto se comprueba en cada arranque (en Postgres la migración se aplica una sola vez), por lo que un valor que un admin deje vacío, o devuelva a uno publicado antes, se vuelve a sobrescribir. Ocurre también al vaciar una lista que el seed publicó vacía en alguna versión, como los vídeos de apoyo de cuatro módulos de IA. El roadmap antiguo «IA para DevOps» no se toca. La migración `0024_seed_metadata_follow_up` aplica la misma regla, con sus propios datos, a cuatro columnas que cambiaron después (la actividad de monitorización de DevOps, el recurso OWASP 2026 y la actividad y los entregables del proyecto final de IA); al arrancar, SQLite encadena 0023 y 0024. La migración `0025_seed_levels_durations_links` repite la regla para los niveles, las duraciones declaradas (AWS, DevOps e IA, con el plan mensual y el stack en la metodología), los enlaces de recursos y vídeos y la actividad del proyecto final de IA. SQLite encadena las tres: cada columna la juzga solo la última migración que la gestiona, así que una edición de un admin se avisa una vez por arranque. Otra migración del mismo tipo se añade como un elemento más (`columnStep`) en la lista de `seedMetadataSync.ts`.

**Cuestionarios de 5 preguntas y títulos de lecciones.** La migración `0026_module_quizzes_lesson_titles` (Postgres; SQLite la ejecuta al arrancar desde la misma lista, antes del backfill de lecciones) pone el `quiz_bank` de todos los módulos con la misma regla que 0025: solo si está vacío o conserva un valor publicado antes; un cuestionario editado por un admin se respeta y se avisa. Los cuestionarios ya empezados conservan su copia de las preguntas. Además renombra dos lecciones («Microsoft Foundry / Azure OpenAI» y la de elegir el siguiente roadmap en «Introducción a Cloud Computing»), con su entrada en `modules.contents`, sin cambiar identificadores ni progreso. Si el módulo ya tiene una lección con el título nuevo no se toca; en una lista de contenidos editada solo se sustituye el elemento antiguo (si ya no está, la lista se conserva, se avisa y la lección se renombra igualmente). Vaciar un cuestionario desde la administración guarda `[]`, que cuenta como edición y no se vuelve a rellenar; los vaciados antes de este cambio quedaron como `NULL`, no se distinguen de los que nunca tuvieron cuestionario y reciben el del seed. Importar un roadmap sin preguntas en un módulo incluido también deja `NULL`.

**Módulos nuevos en bases existentes.** La migración `0027_roadmap_expansion_modules` (Postgres; SQLite la ejecuta al arrancar, antes del backfill de lecciones) añade a cada roadmap existente, identificado por título, los módulos nuevos que le falten (si varios comparten título, solo al primero por identificador, que es el que rellena el backfill de lecciones). Cada uno se coloca tras el módulo que le precede en el seed; si ese módulo ya no está, antes del proyecto final, y si tampoco, al final. Los módulos existentes no cambian su orden relativo, aunque un admin los haya reordenado o tengan posiciones vacías o repetidas. Las lecciones se crean sin texto y las rellena el backfill del arranque. También añade «Docker Compose para varios servicios» al módulo de Docker de DevOps (si el módulo no tiene ninguna lección, como en bases sembradas por versiones antiguas, solo se actualiza su lista de contenidos), sustituye «la app del módulo anterior» en la actividad de Helm por el nombre del módulo y actualiza duraciones, semanas y metodología con la misma regla que 0025: las ediciones de un admin se respetan y se avisan. No toca usuarios, progreso ni accesos. SQLite anota en la tabla `seed_item_ledger` cada módulo o lección ya insertado o encontrado (también al sembrar una base nueva), de modo que lo que un admin borre o renombre no vuelve a insertarse. También anota como tratados los elementos de un roadmap incluido ya sembrado que se hubiera borrado o renombrado, así que uno creado o importado después con ese título no recibe los módulos nuevos (tampoco si se recupera el título original). Postgres no necesita esa tabla porque aplica la migración una sola vez. `down` no hace nada.

**Criterio de niveles.** El nivel de un módulo indica los conocimientos previos que exige, medidos desde cero y no desde el inicio de su roadmap: `beginner`, ninguno técnico más allá del manejo habitual del ordenador; `intermediate`, manejo de una base que el módulo no enseña (Git, terminal, contenedores, nube, programación); `advanced`, experiencia práctica previa en la propia materia o varias de esas bases a la vez; `capstone`, proyecto final que integra el roadmap. Con este criterio se ha unificado el CI/CD básico (intermedio en DevOps, AWS y GitOps); el resto de módulos no se ha vuelto a auditar.

**Coherencia de los seeds.** `test/seed-coherence.test.ts` exige en todos los seeds que el texto de duración sea la suma de los módulos (las semanas mínima y máxima del roadmap solo tienen que contener esa suma), que no haya campos obligatorios vacíos, que los niveles sean válidos, que cada pregunta tenga su respuesta entre opciones únicas de 140 caracteres como máximo y que haya categoría y temas.

La migración es una foto de los seeds en el momento de crearla: cualquier cambio posterior en ellos necesita su propia migración de datos para llegar a las bases existentes. `test/seedMetadataSync.test.ts` solo lo detecta en las columnas, la categoría y los temas que la migración enumera (y entonces hay que ajustar el test); un cambio en cualquier otro campo no hace fallar ningún test.

**Contenido incluido en el repositorio (para autores).** Los textos viven en
`lib/persistence/bootstrap/lessonContent/`: un JSON por roadmap, registrado en `index.ts`
(`lessonContentSets`):

```json
{
  "roadmapTitle": "Roadmap desde 0 a DevOps Junior",
  "modules": {
    "<título exacto del módulo>": {
      "<título exacto de la lección>": "# Tema\n\nTexto en **Markdown**, basado en la documentación oficial."
    }
  }
}
```

En cada arranque (`openDb()`, tras `ensureBundledRoadmaps`, bajo el advisory lock `LESSON_CONTENT_LOCK`)
`backfillLessonContent` escribe `lessons.content` **solo** en dos casos: si está `NULL` o en
blanco, o si conserva intacto un texto anterior del repositorio. Empareja roadmap, módulo y
lección por título (sin distinguir mayúsculas ni espacios extremos). Nunca sobrescribe lo
editado por un admin ni crea filas; sin ficheros de contenido no hace nada. Añadir, ampliar o
corregir contenido no requiere migración: llega a bases nuevas y existentes en el siguiente
arranque.

Los textos anteriores se reconocen por su hash en `lessonContentHistory.json` (SHA-256 por
lección, del más antiguo al actual). **Después de editar un texto, ejecuta
`npm run content:history`** e incluye el fichero en el mismo commit; un test unitario falla si
falta. No borres hashes antiguos: las bases que conserven ese texto dejarían de actualizarse.
El título de una lección es su clave: si lo cambias, la lección existente no se actualiza.

Si un texto supera el límite, esa lección se omite y se
registra un aviso con roadmap, módulo y lección (el arranque no falla); un test unitario sobre
`lessonContentSets` lo detecta antes de publicar.

Duración declarada de los roadmaps ampliados: AWS 15 o 16 semanas, DevOps Junior 13, Kubernetes/OpenShift 14, IA 45 (11 meses), DevSecOps 14, SRE 18, Azure 14 y FinOps 17. Los módulos añadidos son:

- AWS: «Alta disponibilidad en AWS: balanceo de carga y Auto Scaling», «Bases de datos en AWS: Amazon RDS y DynamoDB» y «Contenedores y serverless: Amazon ECS, Fargate y Lambda».
- DevOps Junior: «Fase 3 - Configuración, salud y exposición en Kubernetes» (y la lección «Docker Compose para varios servicios» en el módulo de Docker).
- Kubernetes/OpenShift: «Migración a Gateway API y diagnóstico con kubectl debug».
- IA: «Operación de modelos propios y AI gateway».
- DevSecOps: «DAST, respuesta a dependencias comprometidas y Cyber Resilience Act».
- SRE: «Monitorización sintética y de usuarios reales».
- Azure: «Salida a Internet, balanceo de carga y secretos con Key Vault».
- FinOps: «FinOps para cargas de trabajo de IA».

Estado del material incluido (todos los roadmaps incluidos tienen material):

| Roadmap | Fichero | Lecciones |
| --- | --- | --- |
| Roadmap AWS para cantera junior DevOps | `aws.json` | 97 (15 módulos) |
| Microsoft Azure: fundamentos y servicios principales | `azure.json` | 79 (13 módulos) |
| Roadmap desde 0 a DevOps Junior | `devops.json` | 90 (13 módulos) |
| DevSecOps y seguridad de la cadena de suministro | `devsecops.json` | 80 (13 módulos) |
| Roadmap IA para SRE/DevOps - Versión 2.0 | `ai.json` | 100 (12 módulos) |
| Kubernetes y OpenShift para Platform Engineers | `kubernetes.json` | 79 (13 módulos) |
| SRE y observabilidad para entornos cloud | `sre.json` | 80 (13 módulos) |
| Terraform y OpenTofu para Cloud Engineers | `terraform.json` | 91 (15 módulos) |
| GitOps y CI/CD avanzado con GitHub Actions y Argo CD | `gitops.json` | 90 (12 módulos) |
| FinOps para entornos AWS y cloud | `finops.json` | 92 (13 módulos) |
| Introducción a Cloud Computing | `cloud.json` | 87 (12 módulos) |
| Fundamentos de Linux y redes | `linux.json` | 79 (13 módulos) |

En total, los 12 roadmaps suman 157 módulos, 1044 lecciones y 785 preguntas.
«Fundamentos de Linux y redes» declara 14 semanas y se practica en una máquina
virtual propia, sin cuenta cloud.

Los administradores pueden limitar cada cuenta de usuario a una selección de
roadmaps mediante `user_roadmap_access`; las cuentas admin conservan acceso total.

## Docker (distribución demo)

> **¿Eres alumno? Sigue [GUIA_ALUMNO.md](GUIA_ALUMNO.md); lo que sigue es documentación técnica.**
>
> Los alumnos instalan con un solo comando (`scripts/install/instalar.sh` en
> macOS/Linux, `scripts/install/instalar.ps1` en Windows). El script genera
> `.env.docker` con secretos aleatorios la primera vez y **nunca lo regenera**
> al volver a ejecutarlo (actualiza imagen y compose); elige el primer puerto
> libre entre 3000 y 3010.

Mientras no haya hosting, la app se distribuye como imagen Docker
(`ghcr.io/enriquevplexus/cantera-hub`) que cada persona ejecuta en su máquina con
`docker compose` contra un PostgreSQL **local** (un contenedor `db` con volumen
propio). Cada instancia es independiente: no comparte datos con las demás.
Para que el mentor vea resultados, el alumno exporta sus resultados de quizzes
desde la app (ver `GET /api/progress/quiz-attempts/export`) y envía el fichero.

Ficheros: `Dockerfile`, `docker-compose.yml`, `.env.docker.example`,
`.github/workflows/docker-publish.yml`. `docker-compose.test.yml` es otra cosa
(base de datos efímera para los tests de integración).

### Qué hay en el compose

- `db`: `postgres:16-alpine`, volumen `cantera_pgdata`, con healthcheck.
- `migrate`: one-shot que ejecuta `scripts/migrate.ts up` (migraciones Kysely,
  idempotente). Usa la **misma imagen** que `app` con otro `command`, así el
  usuario solo descarga un tag. La imagen incluye `migrations/`, `tsx` y las
  dependencias de producción (más pesada que un runner mínimo, pero un solo
  artefacto que versionar).
- `app`: servidor Next.js (`output: 'standalone'`) como usuario no root, en el
  puerto `APP_PORT` (3000 por defecto). Arranca solo si `migrate` termina bien.

La imagen no incluye `sqlite3` (módulo nativo opcional): solo funciona con
PostgreSQL.

### Primer arranque

Requisitos: Docker con `docker compose` (v2).

```bash
cp .env.docker.example .env.docker
# Genera dos secretos aleatorios y pégalos en .env.docker como
# AUTH_PASSWORD_PEPPER y AUTH_SETUP_TOKEN (uno distinto para cada uno):
openssl rand -hex 32
openssl rand -hex 32
# Cambia también POSTGRES_PASSWORD (y la misma contraseña en DATABASE_URL).
docker compose --env-file .env.docker pull
docker compose --env-file .env.docker up -d
```

`--env-file .env.docker` es necesario: compose lo usa para interpolar las
variables de `db` y `migrate` (que solo reciben `POSTGRES_*` y
`DATABASE_URL`/`DATABASE_SSL`, no los secretos de auth) y para
`CANTERA_VERSION`/`APP_PORT`. Se usa `.env.docker` y no `.env` porque Next.js
también carga `.env` en desarrollo.

En producción la app **se niega a funcionar** si `AUTH_PASSWORD_PEPPER` o
`AUTH_SETUP_TOKEN` siguen con un valor `change-me*`: el login/setup responde
`Error interno del servidor.` y el log del contenedor
(`docker compose --env-file .env.docker logs app`) indica qué variable cambiar.
`POSTGRES_PASSWORD` con valor de ejemplo es tolerable porque `db` no se publica
fuera de la red de compose, pero cámbiala igualmente.

Abre `http://localhost:3000`. Variables relevantes de `.env.docker`:

- `DATABASE_URL` debe apuntar al host `db` y coincidir con `POSTGRES_*`.
- `DATABASE_SSL=false`: el Postgres del compose no soporta SSL y su host (`db`)
  no es `localhost`, así que hay que desactivarlo explícitamente. Sin esta
  variable se mantiene el comportamiento anterior (SSL salvo en
  `localhost`/`127.0.0.1`, tanto con `postgres://` como con `postgresql://`),
  que es el que necesita Supabase. Admite
  `false|disable|0|off|no` (sin SSL) y `true|require|1|on|yes` (SSL).
- `COOKIE_SECURE=false`: en producción la cookie de sesión lleva `Secure` y el
  navegador no la guarda sobre `http://localhost`, lo que rompería el login.
  Déjalo en `false` en local; quítalo si pones la app detrás de HTTPS.
- `NEXT_PUBLIC_*` (marca) se fijan en el **build** de la imagen (`--build-arg`),
  no en runtime.

### Crear el primer admin

La app corre con `NODE_ENV=production`, así que `/setup` exige `AUTH_SETUP_TOKEN`:
abre `http://localhost:3000/setup`, introduce email, contraseña (12+ caracteres)
y el token definido en `.env.docker`. Alternativa sin pantalla: define
`ADMIN_EMAIL` y `ADMIN_PASSWORD` y reinicia `app`; el admin se crea (o se
promociona) al arrancar.

### Actualizar a una versión nueva

```bash
docker compose --env-file .env.docker pull
docker compose --env-file .env.docker up -d
```

`migrate` se vuelve a ejecutar y aplica solo las migraciones pendientes. Para
fijar versión: `CANTERA_VERSION=1.2.3` en `.env.docker` (por defecto `latest`).

Al arrancar, la nueva versión también **añade los roadmaps incluidos que falten**
en tu base (con su material de estudio), sin tocar los que ya tienes ni recrear los
que borraste. Los alumnos **no** los ven hasta que les concedas acceso (a ellos o a
su grupo) desde el panel de administración.

### Publicar una versión nueva

La versión vive en `package.json` (fuente única) y se muestra discretamente en el
pie de la app (`vX.Y.Z`). El workflow **falla** si el tag `vX.Y.Z` no coincide
exactamente con `version` de `package.json` (también para prerelease:
`v1.0.0-rc.1` exige `"version": "1.0.0-rc.1"`); no se comprueba en lanzamientos
manuales.

1. Probar en local desde `develop`: construir la imagen con tag `local`
   (`docker build -t ghcr.io/enriquevplexus/cantera-hub:local .`; el nombre
   debe coincidir con la `image` del compose), poner `CANTERA_VERSION=local` en
   `.env.docker` (o pasarlo por la shell, que tiene prioridad) y levantar con
   `docker compose --env-file .env.docker up -d --pull never`.
2. Fusionar `develop` en `main` (con `main` actualizado y probado).
3. Primera release (la versión actual de `package.json` ya es `0.1.0`):
   `git tag v0.1.0 && git push origin v0.1.0`.
4. Releases siguientes: en `main`, `npm version patch|minor|major` (sube
   `package.json`, hace commit y crea el tag `vX.Y.Z`) y
   `git push --follow-tags`. Alternativa: `npm version ... --no-git-tag-version`
   en `develop` (solo sube la versión), fusionar a `main` y crear el tag allí con
   `git tag vX.Y.Z && git push origin vX.Y.Z`.

El workflow `docker-publish.yml` construye y publica `ghcr.io/<owner>/cantera-hub`
con los tags `X.Y.Z` y `latest`. Un tag con prerelease (`vX.Y.Z-rc1`, cualquier
nombre con `-`) publica solo `X.Y.Z-rc1`, nunca `latest`. También puede lanzarse a mano
(`workflow_dispatch`), que publica solo un tag `sha-<corto>` (nunca `latest`).
La imagen es multi-arquitectura (`linux/amd64` y `linux/arm64`, esta última
emulada con QEMU en el build) para que funcione nativa en Macs con chip Apple;
la v0.1.0 solo se publicó para `linux/amd64`.

El paquete GHCR de este repositorio es **público**: la v0.1.0 se verificó con
un `docker pull` anónimo. En un fork el paquete nace privado: hazlo público en
GitHub (Packages > `cantera-hub` > Package settings > Change visibility >
Public) o los alumnos necesitarán `docker login ghcr.io` con un token
`read:packages`.

Los scripts de instalación descargan `docker-compose.yml` y
`.env.docker.example` desde la rama `main` (`raw.githubusercontent.com`), así
que **`main` solo debe moverse en una release**: cualquier cambio fusionado ahí
llega a los alumnos en su siguiente ejecución del instalador. Para probar con
la copia local: `CANTERA_DIR=<dir> CANTERA_RAW_BASE=file://$PWD bash scripts/install/instalar.sh`.

### Persistencia y reset

Los datos viven en el volumen `cantera-hub_cantera_pgdata`: sobreviven a
`docker compose --env-file .env.docker down` y a las actualizaciones. Para
borrarlo todo y empezar de cero: `docker compose --env-file .env.docker down -v`.

## Calidad Y Tests

La semantica, los rangos y la decision de rendimiento del catalogo se documentan
en `SEARCH_FILTERS.md`.

Comando principal:

```bash
npm test
```

Este comando ejecuta:

1. `npm run lint`
2. `node test/aws-roadmap-seed.test.mjs`
3. `npm run test:coverage`

La cobertura global mínima configurada es 80% para statements, branches, functions y lines. El scope de cobertura incluye `components`, `lib` y `pages`, incluyendo API routes y pantallas.

Comandos útiles:

```bash
npm run test:unit
npm run test:coverage
npm run contracts:generate   # regenera openapi.json
npm run build
```

## Validación De Entradas

Las API Routes validan cuerpo, query y parámetros `[id]` con `zod` antes de
ejecutar las consultas de negocio. Los esquemas viven en `lib/validation/` (uno por
dominio) y los errores siguen un contrato único: `400` con
`{ error: string, issues?: Array<{ path, message }> }`, con mensajes en español.
`error` es el mensaje del primer problema, porque la interfaz lo muestra tal cual.

Arquitectura, orden de validación, cómo añadir un esquema y decisiones en
`VALIDATION.md`. Los esquemas de respuesta y el contrato de la API están en
`lib/contracts` (`API_CONTRACTS.md`, versión actual 3.5.0).

Desde la 3.0.0 todos los errores de la API están en español, el `405` es JSON,
`DELETE /api/roadmaps/{id}` es idempotente (`204`/`200`) y `PATCH /api/users/{id}`
devuelve siempre la misma forma de usuario. La 3.1.0 documenta el documento completo
de la importación de roadmaps en OpenAPI: el importador valida ahora el JSON con un
esquema Zod (`lib/domains/content/importSchema.ts`) y mantiene los mismos errores por
campo que ve el administrador. La 3.2.0 hace que `POST /api/users` devuelva también
`roadmap_access_ids`, corrige el doble `401`+`404` de `PUT`/`DELETE`
`/api/evidences/modules/{id}` y comparte el formato de `version` y `published_at` entre
el importador, los roadmaps y el seed. La 3.3.0 envuelve todos los handlers de
`pages/api` con `withApiErrors` (`lib/http/errors.ts`): un fallo inesperado responde
el `500` JSON `{ error: 'Error interno del servidor.' }` en lugar del `500` no JSON de
Next, y el detalle solo se registra en el servidor. La 3.4.0 añade los intentos de quiz: con sesión,
`GET /api/quizzes/modules/{id}` sirve hasta 5 preguntas del banco elegidas al azar, con las opciones
barajadas, y devuelve un `attempt_id`; el servidor guarda lo servido (`quiz_attempt_sessions`) y
`POST` corrige contra eso, una sola vez (`409` si el intento ya se envió o caducó). Sin `attempt_id`
(clientes antiguos) se corrige siempre el quiz determinista de siempre, sin tocar intentos. El `quiz`
embebido en `GET /api/modules/{id}` queda como vista previa.

La 3.5.0 añade `GET /api/progress/quiz-attempts/export?format=json|csv` (sesión, `json` por defecto):
el alumno descarga **sus propios** intentos de quiz (id de intento, roadmap, módulo, `quiz_scope`, nota,
`max_score`, porcentaje y fecha, más su email y nombre para que el mentor identifique el fichero; sin las
respuestas enviadas). No acepta ningún id de usuario. El CSV va en UTF-8 con BOM, escapa comillas, comas y
saltos de línea y antepone `'` a las celdas de texto que empiezan por `=`, `+`, `-` o `@`. Hexagonal:
`QuizAttemptRepository.listForUser` (SQLite y Postgres en `quizRepository.ts`), `exportQuizResults` en el
servicio de progreso y serialización pura en `lib/domains/progress/quizExport.ts`. En la UI está en
`/portfolio` ("Exportar mis resultados de quizzes"). Pensado para la distribución demo con Docker, donde
cada alumno tiene su propia base de datos (ver "Docker (distribución demo)").

Desde la 2.0.0, `quiz_bank` (respuestas de los cuestionarios) no se expone en
ninguna respuesta de la API, `GET /api/roadmaps/{id}/export` es solo para
administradores y los contadores/`has_evidence` llegan normalizados (números y
booleano) con SQLite y PostgreSQL.

Desde la 4.0.0, las preguntas públicas (detalle de módulo y
`GET /api/quizzes/modules/{id}`) tampoco incluyen `explanation`: suele revelar la
respuesta. Llega en el `feedback` al enviar el intento; el editor del banco (admin y
mentor asignado) y la exportación de roadmaps (admin) la conservan.

## Endpoints Relevantes

La lista de endpoints ya no se mantiene a mano: el contrato de la API se genera
desde `lib/contracts` y cubre todas las rutas de `pages/api`.

- `openapi.json` (raíz del repositorio): documento OpenAPI 3.1 con parámetros,
  cuerpos, respuestas y errores de cada ruta. `npm run contracts:generate` lo
  regenera y un test falla si está desactualizado.
- `GET /api/openapi.json`: el mismo documento, público y de solo lectura.
- `API_CONTRACTS.md`: cómo se define el contrato, cómo añadir un endpoint, reglas
  de versionado y deprecación, e incoherencias conocidas.
- Tabla de endpoints por dominio y guía para consumidores: sección `API` de
  `README.md`.

Las escrituras pasan por comprobación de origen, los identificadores de ruta
(`:id`) deben ser enteros positivos y cualquier entrada inválida devuelve `400`
(ver `Validación De Entradas`).

## Seguridad Operativa

- No compartas `AUTH_PASSWORD_PEPPER`; trátalo como secreto.
- No cambies `AUTH_PASSWORD_PEPPER` en una instalación con usuarios activos salvo que fuerces reseteo de contraseñas.
- Usa contraseñas de al menos 12 caracteres.
- En producción define `AUTH_SETUP_TOKEN`.
- Revisa `data/dev.db` antes de mover datos entre entornos.

## Auditoría De Dependencias

`scripts/audit-fix-force.sh` crea una rama temporal, ejecuta `npm audit fix --force`, reinstala dependencias y prueba `npm run build`.

`--force` puede introducir majors incompatibles. Úsalo solo en una copia limpia y revisa los cambios antes de hacer merge.

```bash
chmod +x scripts/audit-fix-force.sh
./scripts/audit-fix-force.sh
```
