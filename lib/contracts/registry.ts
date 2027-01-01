import { z } from 'zod'
import {
  auditLogsQuerySchema,
  courseContentQuerySchema,
  courseIdQuerySchema,
  createGroupBodySchema,
  createLessonBodySchema,
  createIssueBodySchema,
  createModuleBodySchema,
  createRoadmapBodySchema,
  createUserBodySchema,
  evidenceListQuerySchema,
  evidenceModuleQuerySchema,
  evidenceReviewQuerySchema,
  groupIdQuerySchema,
  importCourseBodySchema,
  issueIdQuerySchema,
  issueListQuerySchema,
  lessonIdQuerySchema,
  lessonListQuerySchema,
  lessonProgressBodySchema,
  lessonProgressQuerySchema,
  quizAttemptsExportQuerySchema,
  loginBodySchema,
  moduleIdQuerySchema,
  moduleListQuerySchema,
  quizAttemptBodySchema,
  quizModuleQuerySchema,
  reportPreviewQueryContractSchema,
  reviewEvidenceBodySchema,
  roadmapCatalogQuerySchema,
  roadmapIdQuerySchema,
  roadmapImportBodyContractSchema,
  saveCourseProgressBodySchema,
  saveEvidenceBodySchema,
  setupBodySchema,
  updateCourseBodySchema,
  updateGroupBodySchema,
  updateLessonBodySchema,
  updateIssueBodySchema,
  updateModuleBodySchema,
  updateModuleQuizBankBodySchema,
  updateRoadmapBodySchema,
  updateUserBodySchema,
  userIdQuerySchema
} from '../validation'
import {
  adminUserListResponseSchema,
  adminUserWithAccessSchema,
  auditLogEntrySchema,
  dashboardResponseSchema,
  userActivityDetailResponseSchema,
  userActivityListResponseSchema
} from './admin'
import {
  heartbeatResponseSchema,
  loginResponseSchema,
  logoutResponseSchema,
  meResponseSchema,
  setupRequestExtraSchema,
  setupResponseSchema,
  setupStatusResponseSchema
} from './auth'
import { issueListResponseSchema, issueReportSchema } from './issues'
import {
  adminCourseListResponseSchema,
  courseListResponseSchema,
  courseProgressEnvelopeSchema,
  scormContentBinarySchema,
  trainingCourseAdminSummarySchema,
  trainingCourseWithProgressSchema
} from './courses'
import { userGroupDetailSchema, userGroupListResponseSchema } from './groups'
import {
  reportExportBinarySchema,
  reportFilterOptionsSchema,
  reportPreviewResponseSchema
} from './reports'
import {
  errorBodySchema,
  messageBodySchema,
  importConflictBodySchema,
  quizNotEligibleBodySchema
} from './common'
import {
  catalogMetadataSchema,
  catalogRoadmapSchema,
  importPreviewResponseSchema,
  importResultResponseSchema,
  lessonRecordSchema,
  moduleRecordSchema,
  roadmapDocumentSchema,
  roadmapRecordSchema
} from './content'
import './models'
import {
  evidenceListItemSchema,
  lessonProgressResponseSchema,
  moduleDetailResponseSchema,
  moduleEvidenceResponseSchema,
  moduleEvidenceSchema,
  moduleQuizBankResponseSchema,
  moduleQuizResponseSchema,
  portfolioResponseSchema,
  quizResultsExportSchema,
  quizAttemptResponseSchema,
  roadmapDetailResponseSchema,
  userRoadmapProgressSchema
} from './progress'

/**
 * Route registry: the single description of every `pages/api` endpoint
 * (method, path, auth, request, responses). The OpenAPI document, the shared
 * types and the contract tests are all derived from it.
 *
 * It documents what the API does today; it never drives runtime behavior.
 */

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

/**
 * - `public`: no session needed.
 * - `read`: session required by default unless the server explicitly sets `REQUIRE_AUTH_FOR_READS=false`.
 *   Non-admin users with restricted access only see the roadmaps they were granted.
 * - `user`: any signed-in active user.
 * - `mentor`: signed-in `admin` or `mentor` assigned to the target roadmap.
 * - `admin`: signed-in user with the `admin` role.
 */
export type AuthLevel = 'public' | 'read' | 'user' | 'mentor' | 'admin'

export type ContractResponse = {
  description: string
  /** Body schema. Omitted for bodiless responses (204). */
  schema?: z.ZodType
  /** Defaults to `application/json`. */
  contentType?: string
  /** Response headers worth documenting, name -> description. */
  headers?: Record<string, string>
}

export type RequestContract = {
  /** Path parameters (validated from `req.query`). */
  params?: z.ZodObject
  query?: z.ZodObject
  body?: z.ZodType
}

export type ApiOperation = {
  operationId: string
  method: HttpMethod
  /** OpenAPI path template, e.g. `/api/roadmaps/{id}`. */
  path: string
  tag: string
  summary: string
  description?: string
  auth: AuthLevel
  /** Set while the operation is being retired. See `API_CONTRACTS.md`, "Deprecación". */
  deprecated?: { since: string; sunset?: string; replacement?: string }
  request: RequestContract
  /** Every documented status, including the cross-cutting ones added by `operation()`. */
  responses: Record<number, ContractResponse>
}

type OperationInput = Omit<ApiOperation, 'responses' | 'request'> & {
  request?: RequestContract
  responses: Record<number, ContractResponse>
}

const MUTATING = new Set<HttpMethod>(['post', 'put', 'patch', 'delete'])

const json = (description: string, schema: z.ZodType): ContractResponse => ({ description, schema })
const error = (description: string): ContractResponse => ({ description, schema: errorBodySchema })
const noContent = (description: string): ContractResponse => ({ description })

/**
 * Adds the statuses every operation of the same kind shares (400 validation,
 * 401/403 auth, 403 origin, 500 unexpected failure). Explicit entries in
 * `responses` win (e.g. the domain-specific 500 of the create endpoints).
 */
function crossCutting(input: OperationInput): Record<number, ContractResponse> {
  const { auth, method } = input
  const request = input.request ?? {}
  const extra: Record<number, ContractResponse> = {}

  if (request.params || request.query || request.body) {
    extra[400] = error(
      'Datos de entrada no válidos. `error` resume el problema y `issues` lista cada campo con su `path` y `message` (máximo 20).'
    )
  }

  if (auth === 'user' || auth === 'mentor' || auth === 'admin') {
    extra[401] = error('No hay sesión válida (`Debes iniciar sesión.`).')
  } else if (auth === 'read') {
    extra[401] = error(
      'No hay sesión válida (`Debes iniciar sesión.`), salvo que el servidor defina `REQUIRE_AUTH_FOR_READS=false`.'
    )
  }

  const forbidden: string[] = []
  if (auth === 'admin') forbidden.push('`Necesitas permisos de administrador.`: el usuario no es administrador.')
  if (auth === 'mentor') {
    forbidden.push(
      '`Necesitas permisos de mentor o administrador.` o `No tienes permisos para gestionar este roadmap.`: el usuario no es administrador ni mentor asignado al roadmap.'
    )
  }
  if (MUTATING.has(method)) {
    forbidden.push(
      'Comprobación de origen: `El origen de la petición no es válido.`, `Origen de la petición no permitido.` o `No se pudo comprobar el origen de la petición.` cuando la cabecera `Origin` no coincide con el servidor (o con `ALLOWED_ORIGIN`).'
    )
  }
  if (forbidden.length > 0) extra[403] = error(forbidden.join(' '))

  extra[500] = error(
    'Fallo inesperado (`Error interno del servidor.`). Cuerpo JSON `{ error }` con un texto genérico: el detalle solo se registra en el servidor.'
  )

  return { ...extra, ...input.responses }
}

function operation(input: OperationInput): ApiOperation {
  return { ...input, request: input.request ?? {}, responses: crossCutting(input) }
}

const rateLimited = (limit: string): ContractResponse =>
  error(`Demasiados intentos (${limit}): \`Demasiados intentos. Inténtalo de nuevo más tarde.\`. No se aplica en entorno de test.`)

const notFound = (message: string): ContractResponse => error(`No existe o no es visible para el usuario. Mensaje: \`${message}\`.`)

const attachment = (description: string, contentType: string, schema: z.ZodType): ContractResponse => ({
  description,
  contentType,
  schema,
  headers: { 'Content-Disposition': 'Descarga con `attachment; filename="..."`.' }
})

// Request schemas that extend a validation schema without redefining its rules.
const setupRequestBodySchema = setupBodySchema.extend(setupRequestExtraSchema.shape)

export const operations: ApiOperation[] = [
  // --- Autenticación ---------------------------------------------------------
  operation({
    operationId: 'getSetupStatus',
    method: 'get',
    path: '/api/auth/setup-status',
    tag: 'Autenticación',
    summary: 'Estado de la configuración inicial',
    description: 'Indica si aún no hay usuarios (`needsSetup`) y si la creación del primer administrador exige token.',
    auth: 'public',
    responses: { 200: json('Estado de la configuración inicial.', setupStatusResponseSchema) }
  }),
  operation({
    operationId: 'createFirstAdmin',
    method: 'post',
    path: '/api/auth/setup',
    tag: 'Autenticación',
    summary: 'Crear el primer administrador',
    description:
      'Solo funciona mientras no exista ningún usuario. Abre sesión (cookie `moodle_session`) y registra la acción en la auditoría. ' +
      'El token de configuración se comprueba antes que el origen y la validación del resto del cuerpo.',
    auth: 'public',
    request: { body: setupRequestBodySchema },
    responses: {
      201: json('Administrador creado y sesión iniciada.', setupResponseSchema),
      403: error('`Se requiere el token de configuración inicial.` (token ausente o incorrecto) o error de comprobación de origen.'),
      409: error('La configuración inicial ya se completó (`La configuración inicial ya se completó.`).'),
      429: rateLimited('3 por minuto y dirección IP'),
      500: error('No se pudo crear el usuario (`No se pudo crear el usuario.`).')
    }
  }),
  operation({
    operationId: 'login',
    method: 'post',
    path: '/api/auth/login',
    tag: 'Autenticación',
    summary: 'Iniciar sesión',
    description: 'Con credenciales válidas responde con el usuario y fija la cookie de sesión `moodle_session` (HttpOnly, SameSite=Lax).',
    auth: 'public',
    request: { body: loginBodySchema },
    responses: {
      200: { ...json('Sesión iniciada.', loginResponseSchema), headers: { 'Set-Cookie': 'Cookie de sesión `moodle_session`.' } },
      401: error('Credenciales incorrectas (`Credenciales no válidas.`).'),
      429: rateLimited('5 por minuto y dirección IP')
    }
  }),
  operation({
    operationId: 'logout',
    method: 'post',
    path: '/api/auth/logout',
    tag: 'Autenticación',
    summary: 'Cerrar sesión',
    description: 'Borra la sesión y la cookie. Responde 200 aunque no hubiera sesión.',
    auth: 'public',
    responses: { 200: json('Sesión cerrada.', logoutResponseSchema) }
  }),
  operation({
    operationId: 'getCurrentUser',
    method: 'get',
    path: '/api/auth/me',
    tag: 'Autenticación',
    summary: 'Usuario de la sesión actual',
    description: 'Siempre responde 200: `user` es `null` si no hay sesión válida.',
    auth: 'public',
    responses: { 200: json('Usuario actual o `null`.', meResponseSchema) }
  }),
  operation({
    operationId: 'recordHeartbeat',
    method: 'post',
    path: '/api/auth/heartbeat',
    tag: 'Autenticación',
    summary: 'Registrar pulso de actividad de conexión',
    description: 'Actualiza la sesión de actividad abierta del usuario autenticado (ventana de 15 minutos) o abre una nueva visita.',
    auth: 'user',
    responses: { 200: json('Actividad de conexión registrada.', heartbeatResponseSchema) }
  }),

  // --- Catálogo y contenido --------------------------------------------------
  operation({
    operationId: 'listRoadmaps',
    method: 'get',
    path: '/api/roadmaps',
    tag: 'Catálogo',
    summary: 'Buscar roadmaps del catálogo',
    description:
      'Devuelve los roadmaps visibles para el lector, filtrados y ordenados. Los filtros desconocidos se ignoran. ' +
      'Los parámetros admiten valores repetidos (`?topic=a&topic=b`).',
    auth: 'read',
    request: { query: roadmapCatalogQuerySchema },
    responses: { 200: json('Lista de roadmaps.', z.array(catalogRoadmapSchema)) }
  }),
  operation({
    operationId: 'createRoadmap',
    method: 'post',
    path: '/api/roadmaps',
    tag: 'Catálogo',
    summary: 'Crear un roadmap',
    description: 'Registra `roadmap.create` en la auditoría.',
    auth: 'admin',
    request: { body: createRoadmapBodySchema },
    responses: {
      201: json('Roadmap creado.', roadmapRecordSchema),
      500: error('No se pudo crear el roadmap (`No se pudo crear el roadmap.`).')
    }
  }),
  operation({
    operationId: 'getCatalogMetadata',
    method: 'get',
    path: '/api/roadmaps/metadata',
    tag: 'Catálogo',
    summary: 'Metadatos y contadores de los filtros del catálogo',
    description: 'Admite opcionalmente `q` y los filtros activos para recalcular contadores disyuntivos por faceta.',
    auth: 'read',
    request: { query: roadmapCatalogQuerySchema },
    responses: { 200: json('Categorías, temas, niveles, duraciones y estados con su número de roadmaps.', catalogMetadataSchema) }
  }),
  operation({
    operationId: 'importRoadmap',
    method: 'post',
    path: '/api/roadmaps/import',
    tag: 'Catálogo',
    summary: 'Previsualizar o publicar la importación de un roadmap',
    description:
      '`action: preview` valida el documento y devuelve lo normalizado (200). `action: publish` con `strategy: create|update` lo guarda ' +
      '(201 al crear, 200 al actualizar). El documento no puede superar 1 MB. Los errores del documento se devuelven como `issues` con 400.',
    auth: 'admin',
    request: { body: roadmapImportBodyContractSchema },
    responses: {
      200: json(
        'Vista previa (`action: preview`) o resultado de actualizar (`strategy: update`).',
        z.union([importPreviewResponseSchema, importResultResponseSchema])
      ),
      201: json('Roadmap creado (`strategy: create`).', importResultResponseSchema),
      400: error('Cuerpo no válido o roadmap con errores. `issues` indica cada problema del documento (`modules[0].title`...).'),
      409: { description: 'Ya existe (create) o no existe (update) un roadmap con ese título. `code` indica cuál.', schema: importConflictBodySchema },
      413: error('El JSON supera 1 MB (`El JSON no puede superar 1 MB.`).')
    }
  }),
  operation({
    operationId: 'getRoadmap',
    method: 'get',
    path: '/api/roadmaps/{id}',
    tag: 'Catálogo',
    summary: 'Detalle de un roadmap con sus módulos y progreso',
    description: 'Con sesión, registra la visita y añade el progreso del alumno.',
    auth: 'read',
    request: { params: roadmapIdQuerySchema },
    responses: {
      200: json('Detalle del roadmap.', roadmapDetailResponseSchema),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'updateRoadmap',
    method: 'put',
    path: '/api/roadmaps/{id}',
    tag: 'Catálogo',
    summary: 'Actualizar un roadmap',
    description: 'Los campos omitidos conservan su valor. Registra `roadmap.update` en la auditoría.',
    auth: 'mentor',
    request: { params: roadmapIdQuerySchema, body: updateRoadmapBodySchema },
    responses: {
      200: json('Roadmap actualizado.', roadmapRecordSchema),
      404: notFound('Roadmap no encontrado.')
    }
  }),
  operation({
    operationId: 'deleteRoadmap',
    method: 'delete',
    path: '/api/roadmaps/{id}',
    tag: 'Catálogo',
    summary: 'Eliminar un roadmap',
    description:
      'Idempotente: nunca responde 404. `204` sin cuerpo si el roadmap existía y se ha borrado (registra `roadmap.delete` en la auditoría); ' +
      '`200` con `{ message }` si no existía (no hay nada que borrar y no se audita).',
    auth: 'admin',
    request: { params: roadmapIdQuerySchema },
    responses: {
      200: json('El roadmap no existía; no había nada que borrar.', messageBodySchema),
      204: noContent('Roadmap borrado.')
    }
  }),
  operation({
    operationId: 'exportRoadmap',
    method: 'get',
    path: '/api/roadmaps/{id}/export',
    tag: 'Catálogo',
    summary: 'Exportar un roadmap como JSON',
    description: 'Copia de seguridad solo para administradores: descarga el documento normalizado, aceptado de nuevo por la importación. Incluye las preguntas de los quizzes con su respuesta correcta (`quiz[].answer`), por eso no es accesible para alumnos.',
    auth: 'admin',
    request: { params: roadmapIdQuerySchema },
    responses: {
      200: attachment('Documento del roadmap (`<slug>.json`).', 'application/json', roadmapDocumentSchema),
      404: notFound('Roadmap no encontrado')
    }
  }),
  operation({
    operationId: 'listModules',
    method: 'get',
    path: '/api/modules',
    tag: 'Catálogo',
    summary: 'Listar módulos',
    description: 'Sin `roadmap_id` devuelve todos los visibles; con él, solo los de ese roadmap (lista vacía si no es visible).',
    auth: 'read',
    request: { query: moduleListQuerySchema },
    responses: { 200: json('Lista de módulos.', z.array(moduleRecordSchema)) }
  }),
  operation({
    operationId: 'createModule',
    method: 'post',
    path: '/api/modules',
    tag: 'Catálogo',
    summary: 'Crear un módulo',
    description: 'Registra `module.create` en la auditoría.',
    auth: 'mentor',
    request: { body: createModuleBodySchema },
    responses: { 201: json('Módulo creado.', moduleRecordSchema) }
  }),
  operation({
    operationId: 'getModule',
    method: 'get',
    path: '/api/modules/{id}',
    tag: 'Catálogo',
    summary: 'Detalle de un módulo con lecciones, progreso y cuestionario',
    description:
      '`quiz` es una vista previa estable y pública (nunca incluye las respuestas correctas); para responder hay que usar `GET /api/quizzes/modules/{id}`. ' +
      'Con sesión, registra la visita.',
    auth: 'read',
    request: { params: moduleIdQuerySchema },
    responses: {
      200: json('Detalle del módulo.', moduleDetailResponseSchema),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'updateModule',
    method: 'put',
    path: '/api/modules/{id}',
    tag: 'Catálogo',
    summary: 'Actualizar un módulo',
    description: 'Registra `module.update` en la auditoría.',
    auth: 'mentor',
    request: { params: moduleIdQuerySchema, body: updateModuleBodySchema },
    responses: {
      200: json('Módulo actualizado.', moduleRecordSchema),
      404: notFound('Módulo no encontrado.')
    }
  }),
  operation({
    operationId: 'deleteModule',
    method: 'delete',
    path: '/api/modules/{id}',
    tag: 'Catálogo',
    summary: 'Eliminar un módulo',
    auth: 'mentor',
    request: { params: moduleIdQuerySchema },
    responses: {
      204: noContent('Eliminado.'),
      404: notFound('Módulo no encontrado.')
    }
  }),
  operation({
    operationId: 'listLessons',
    method: 'get',
    path: '/api/lessons',
    tag: 'Catálogo',
    summary: 'Listar las lecciones de un módulo',
    description: '`module_id` es obligatorio. Lista vacía si el módulo no existe o no es visible.',
    auth: 'read',
    request: { query: lessonListQuerySchema },
    responses: { 200: json('Lecciones del módulo.', z.array(lessonRecordSchema)) }
  }),
  operation({
    operationId: 'createLesson',
    method: 'post',
    path: '/api/lessons',
    tag: 'Catálogo',
    summary: 'Crear una lección',
    description: 'Registra `lesson.create` en la auditoría.',
    auth: 'mentor',
    request: { body: createLessonBodySchema },
    responses: {
      201: json('Lección creada.', lessonRecordSchema),
      404: notFound('Módulo no encontrado.')
    }
  }),
  operation({
    operationId: 'getLesson',
    method: 'get',
    path: '/api/lessons/{id}',
    tag: 'Catálogo',
    summary: 'Obtener una lección',
    auth: 'read',
    request: { params: lessonIdQuerySchema },
    responses: {
      200: json('Lección.', lessonRecordSchema),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'updateLesson',
    method: 'put',
    path: '/api/lessons/{id}',
    tag: 'Catálogo',
    summary: 'Actualizar una lección',
    description: 'Registra `lesson.update` en la auditoría. Si se omite `completed` se guarda `false`. Si el material de estudio (`content`) cambia, registra además `lesson.content_update` con el Markdown anterior.',
    auth: 'mentor',
    request: { params: lessonIdQuerySchema, body: updateLessonBodySchema },
    responses: {
      200: json('Lección actualizada.', lessonRecordSchema),
      404: notFound('Lección no encontrada.')
    }
  }),
  operation({
    operationId: 'deleteLesson',
    method: 'delete',
    path: '/api/lessons/{id}',
    tag: 'Catálogo',
    summary: 'Eliminar una lección',
    auth: 'mentor',
    request: { params: lessonIdQuerySchema },
    responses: {
      204: noContent('Eliminada.'),
      404: notFound('Lección no encontrada.')
    }
  }),

  // --- Progreso del alumno ---------------------------------------------------
  operation({
    operationId: 'listRoadmapProgress',
    method: 'get',
    path: '/api/progress/roadmaps',
    tag: 'Progreso',
    summary: 'Progreso del alumno en sus roadmaps',
    auth: 'user',
    responses: { 200: json('Resumen de progreso por roadmap iniciado.', z.array(userRoadmapProgressSchema)) }
  }),
  operation({
    operationId: 'exportQuizAttempts',
    method: 'get',
    path: '/api/progress/quiz-attempts/export',
    tag: 'Progreso',
    summary: 'Exportar mis resultados de quizzes',
    description:
      'Descarga los intentos de quiz **del usuario autenticado** (no acepta ningún id de usuario) para enviárselos al mentor. ' +
      'Con `format=json` (por defecto) devuelve el documento descrito abajo; con `format=csv` devuelve un CSV UTF-8 con BOM, ' +
      'una fila por intento y las columnas `user_email`, `user_name`, `attempt_id`, `roadmap_id`, `roadmap_title`, `module_id`, ' +
      '`module_title`, `quiz_scope`, `score`, `max_score`, `percentage`, `submitted_at` (las celdas de texto que empiezan por ' +
      '`=`, `+`, `-` o `@` llevan un `\'` delante para evitar inyección de fórmulas). No incluye las respuestas enviadas.',
    auth: 'user',
    request: { query: quizAttemptsExportQuerySchema },
    responses: {
      200: attachment('Fichero `quiz-results-<AAAA-MM-DD>.json` o `.csv`.', 'application/json', quizResultsExportSchema)
    }
  }),
  operation({
    operationId: 'setLessonProgress',
    method: 'put',
    path: '/api/progress/lessons/{id}',
    tag: 'Progreso',
    summary: 'Marcar una lección como completada o pendiente',
    description:
      'Suma `time_spent_seconds` (máximo 30 minutos por llamada). Los parámetros se validan antes de comprobar la sesión: ' +
      'un id no válido responde 400 aunque no haya sesión.',
    auth: 'user',
    request: { params: lessonProgressQuerySchema, body: lessonProgressBodySchema },
    responses: {
      200: json('Progreso de la lección y totales del roadmap.', lessonProgressResponseSchema),
      403: error('El usuario no está matriculado como alumno en este roadmap.'),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'getModuleQuiz',
    method: 'get',
    path: '/api/quizzes/modules/{id}',
    tag: 'Progreso',
    summary: 'Cuestionario público de un módulo',
    description:
      '`summary`, `eligibility` y `attempt_id` solo se rellenan con sesión; sin ella se devuelve una vista previa estable. ' +
      'Con sesión, el servidor elige hasta 5 preguntas del banco al azar (con las opciones mezcladas) y guarda lo servido en un intento ' +
      'válido 24 horas: recargar devuelve el mismo intento hasta enviarlo o caducar. El cuestionario nunca incluye las respuestas correctas.',
    auth: 'read',
    request: { params: quizModuleQuerySchema },
    responses: {
      200: json('Cuestionario, resumen e idoneidad para un nuevo intento.', moduleQuizResponseSchema),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'submitQuizAttempt',
    method: 'post',
    path: '/api/quizzes/modules/{id}',
    tag: 'Progreso',
    summary: 'Enviar un intento de cuestionario',
    description:
      '`answers` asocia cada `question.id` con el índice de la opción elegida. Hay que responder todas las preguntas del intento. ' +
      '`attempt_id` (opcional) es el intento devuelto por `GET`; se corrige contra lo que se sirvió y solo se puede enviar una vez. ' +
      'Sin `attempt_id` (clientes antiguos) se corrige el cuestionario determinista de siempre, exactamente como antes de la 3.4.0, sin tocar ningún intento. ' +
      'Los parámetros se validan antes de comprobar la sesión.',
    auth: 'user',
    request: { params: quizModuleQuerySchema, body: quizAttemptBodySchema },
    responses: {
      201: json('Intento corregido, con resumen y elegibilidad actualizados.', quizAttemptResponseSchema),
      400: error(
        'Cuerpo no válido (`issues`) o respuestas incompletas/inválidas (`Responde a todas las preguntas del cuestionario con una opción válida.`, sin `issues`).'
      ),
      403: error('El usuario no está matriculado como alumno en este roadmap.'),
      404: notFound('No encontrado.'),
      409: error('El `attempt_id` no existe, es de otro alumno o módulo, ya se envió o ha caducado (`El intento ya se envió o ha caducado. Recarga el cuestionario para empezar uno nuevo.`).'),
      422: error('El módulo no tiene preguntas de cuestionario (`El módulo no tiene preguntas de cuestionario.`).'),
      429: {
        description: 'Límite de intentos alcanzado o periodo de espera activo. `eligibility` detalla cuándo se puede reintentar.',
        schema: quizNotEligibleBodySchema
      }
    }
  }),
  operation({
    operationId: 'getModuleQuizBank',
    method: 'get',
    path: '/api/quizzes/modules/{id}/bank',
    tag: 'Progreso',
    summary: 'Leer el banco editable y las reglas del quiz de un módulo',
    description:
      'Incluye preguntas, respuestas correctas y configuración (`pass_percentage`, `max_attempts`, `cooldown_minutes`). ' +
      'Solo accesible para administradores y mentores asignados al roadmap.',
    auth: 'mentor',
    request: { params: quizModuleQuerySchema },
    responses: {
      200: json('Banco de preguntas y configuración del quiz.', moduleQuizBankResponseSchema),
      404: notFound('Módulo no encontrado.')
    }
  }),
  operation({
    operationId: 'updateModuleQuizBank',
    method: 'put',
    path: '/api/quizzes/modules/{id}/bank',
    tag: 'Progreso',
    summary: 'Actualizar el banco de preguntas y las reglas del quiz de un módulo',
    description:
      'Solo accesible para administradores y mentores asignados al roadmap. Descarta intentos en curso sin enviar ' +
      'y registra `module.update_quiz` en la auditoría.',
    auth: 'mentor',
    request: { params: quizModuleQuerySchema, body: updateModuleQuizBankBodySchema },
    responses: {
      200: json('Banco de preguntas y configuración actualizados.', moduleQuizBankResponseSchema),
      404: notFound('Módulo no encontrado.')
    }
  }),

  // --- Evidencias ------------------------------------------------------------
  operation({
    operationId: 'getModuleEvidence',
    method: 'get',
    path: '/api/evidences/modules/{id}',
    tag: 'Evidencias',
    summary: 'Evidencia del alumno para un módulo',
    description: 'Los parámetros se validan antes de comprobar la sesión. `evidence` es `null` si aún no hay entrega.',
    auth: 'user',
    request: { params: evidenceModuleQuerySchema },
    responses: {
      200: json('Evidencia del alumno (o `null`).', moduleEvidenceResponseSchema),
      401: error('Sin sesión (`Debes iniciar sesión.`).'),
      404: notFound('No encontrado.')
    }
  }),
  operation({
    operationId: 'saveModuleEvidence',
    method: 'put',
    path: '/api/evidences/modules/{id}',
    tag: 'Evidencias',
    summary: 'Guardar (crear o reemplazar) la evidencia de un módulo',
    description:
      '`evidence_type` es obligatorio y hace falta al menos una `url` (http/https, máximo 2048) o una `note` (máximo 4000). ' +
      'Los parámetros se validan antes de comprobar la sesión. Si la entrega ya fue aprobada devuelve `409`.',
    auth: 'user',
    request: { params: evidenceModuleQuerySchema, body: saveEvidenceBodySchema },
    responses: {
      200: json('Evidencia guardada.', moduleEvidenceResponseSchema),
      403: error('El usuario no está matriculado como alumno en este roadmap.'),
      404: notFound('No encontrado.'),
      409: error('La entrega ya fue aprobada y no se puede modificar (`No puedes modificar una entrega ya aprobada.`).')
    }
  }),
  operation({
    operationId: 'deleteModuleEvidence',
    method: 'delete',
    path: '/api/evidences/modules/{id}',
    tag: 'Evidencias',
    summary: 'Eliminar la evidencia del alumno en un módulo',
    description:
      'Los parámetros se validan antes de comprobar la sesión. 404 también cuando no había evidencia que borrar. ' +
      'Si la entrega ya fue aprobada devuelve `409`.',
    auth: 'user',
    request: { params: evidenceModuleQuerySchema },
    responses: {
      204: noContent('Eliminada.'),
      403: error('El usuario no está matriculado como alumno en este roadmap.'),
      404: notFound('No encontrado.'),
      409: error('La entrega ya fue aprobada y no se puede eliminar (`No puedes eliminar una entrega ya aprobada.`).')
    }
  }),
  operation({
    operationId: 'listEvidences',
    method: 'get',
    path: '/api/evidences',
    tag: 'Evidencias',
    summary: 'Listar evidencias de alumnos (revisión)',
    description: 'Los administradores ven todas las evidencias; los mentores solo ven las de sus alumnos asignados en sus roadmaps asignados.',
    auth: 'mentor',
    request: { query: evidenceListQuerySchema },
    responses: { 200: json('Evidencias, de la más reciente a la más antigua.', z.array(evidenceListItemSchema)) }
  }),
  operation({
    operationId: 'reviewEvidence',
    method: 'put',
    path: '/api/evidences/{id}/review',
    tag: 'Evidencias',
    summary: 'Revisar una evidencia',
    description: 'Registra `evidence.review` en la auditoría. Los mentores solo pueden revisar evidencias de sus alumnos y roadmaps asignados, y nunca sus propias entregas.',
    auth: 'mentor',
    request: { params: evidenceReviewQuerySchema, body: reviewEvidenceBodySchema },
    responses: {
      200: json('Evidencia revisada.', moduleEvidenceSchema),
      404: notFound('Evidencia no encontrada'),
    }
  }),
  operation({
    operationId: 'getPortfolio',
    method: 'get',
    path: '/api/portfolio',
    tag: 'Evidencias',
    summary: 'Portfolio de evidencias del alumno',
    auth: 'user',
    responses: {
      200: json('Portfolio agrupado por roadmap.', portfolioResponseSchema),
      404: notFound('Usuario no encontrado')
    }
  }),
  operation({
    operationId: 'exportPortfolio',
    method: 'get',
    path: '/api/portfolio/export',
    tag: 'Evidencias',
    summary: 'Exportar el portfolio como Markdown',
    auth: 'user',
    responses: {
      200: attachment('Documento Markdown (`portfolio-<slug>.md`).', 'text/markdown', z.string()),
      404: notFound('Usuario no encontrado')
    }
  }),

  // --- Administración --------------------------------------------------------
  operation({
    operationId: 'getAdminDashboard',
    method: 'get',
    path: '/api/admin/dashboard',
    tag: 'Administración',
    summary: 'Panel de métricas de administración y mentoría',
    description: 'Los administradores ven métricas globales; los mentores ven únicamente métricas de sus alumnos a cargo en sus roadmaps asignados.',
    auth: 'mentor',
    responses: { 200: json('Métricas de uso y alumnos estancados.', dashboardResponseSchema) }
  }),
  operation({
    operationId: 'listUserActivity',
    method: 'get',
    path: '/api/admin/activity',
    tag: 'Administración',
    summary: 'Listado de actividad y sesiones de conexión de usuarios',
    description: 'Los administradores ven mentores y alumnos con métricas globales; los mentores solo ven a sus alumnos a cargo con el avance acotado a sus roadmaps asignados.',
    auth: 'mentor',
    responses: { 200: json('Resumen de conexiones y progreso por usuario.', userActivityListResponseSchema) }
  }),
  operation({
    operationId: 'getUserActivityDetail',
    method: 'get',
    path: '/api/admin/users/{id}/activity',
    tag: 'Administración',
    summary: 'Detalle de conexiones y avances de un usuario',
    description: 'Los administradores pueden consultar cualquier usuario; los mentores solo sus alumnos a cargo con progreso y avances acotados a sus roadmaps asignados.',
    auth: 'mentor',
    request: { params: userIdQuerySchema },
    responses: {
      200: json('Sesiones recientes, avance por roadmap y últimos hitos de aprendizaje.', userActivityDetailResponseSchema),
      404: notFound('Usuario no encontrado')
    }
  }),
  operation({
    operationId: 'listAuditLogs',
    method: 'get',
    path: '/api/audit-logs',
    tag: 'Administración',
    summary: 'Registros de auditoría',
    description:
      'Registros de auditoría ordenados del más reciente al más antiguo. ' +
      'Admite filtro por rango de fechas (`from`, `to`) y paginación (`limit`, `offset`). ' +
      'Las entradas `lesson.content_update` guardan el Markdown anterior en `details.previous_content`, que el listado omite salvo con `include_previous_content=true`. ' +
      'La cabecera `X-Has-More` indica si existen más registros.',
    auth: 'admin',
    request: { query: auditLogsQuerySchema },
    responses: {
      200: {
        ...json('Registros de auditoría.', z.array(auditLogEntrySchema)),
        headers: {
          'X-Has-More': 'Indica `true` si existen más registros tras el bloque devuelto o `false` en caso contrario.'
        }
      }
    }
  }),
  operation({
    operationId: 'listUsers',
    method: 'get',
    path: '/api/users',
    tag: 'Administración',
    summary: 'Listar usuarios',
    description: 'Los administradores ven todas las cuentas; los mentores solo ven a sus alumnos a cargo con las matrículas acotadas a sus roadmaps asignados.',
    auth: 'mentor',
    responses: { 200: json('Usuarios con su acceso a roadmaps y asignaciones de mentor.', adminUserListResponseSchema) }
  }),
  operation({
    operationId: 'createUser',
    method: 'post',
    path: '/api/users',
    tag: 'Administración',
    summary: 'Crear un usuario',
    description: 'Acepta roles `admin`, `mentor` o `user`. Un `role` ausente o desconocido se guarda como `user`. Registra `user.create` en la auditoría.',
    auth: 'admin',
    request: { body: createUserBodySchema },
    responses: {
      201: json('Usuario creado, con los mismos campos que en el listado y en `PATCH` (`can_view_all_roadmaps` efectivo, `roadmap_access_ids`, `managed_roadmap_ids` y `managed_student_ids` vacíos al crearlo).', adminUserWithAccessSchema),
      409: error('Ya existe un usuario con ese correo (`Ya existe un usuario con ese correo electrónico.`).'),
      500: error('No se pudo crear el usuario (`No se pudo crear el usuario.`).')
    }
  }),
  operation({
    operationId: 'updateUser',
    method: 'patch',
    path: '/api/users/{id}',
    tag: 'Administración',
    summary: 'Actualizar estado, rol, contraseña, acceso a roadmaps o asignaciones de mentor',
    description:
      'El campo `action` elige la operación: `set_active`, `reset_password`, `set_role`, `set_roadmap_access`, `set_mentor_roadmaps` o `set_mentor_students`. ' +
      'Los mentores solo pueden usar `set_roadmap_access` sobre sus alumnos a cargo y dentro de sus roadmaps asignados (preservando las matrículas en otros roadmaps). ' +
      'Desactivar, cambiar el rol o cambiar la contraseña cierra las sesiones del usuario. Cambiar el rol limpia además las asignaciones del rol anterior. ' +
      'La respuesta es siempre el mismo usuario con sus campos de acceso y asignaciones (`can_view_all_roadmaps`, `roadmap_access_ids`, `managed_roadmap_ids`, `managed_student_ids`), sea cual sea la acción.',
    auth: 'mentor',
    request: { params: userIdQuerySchema, body: updateUserBodySchema },
    responses: {
      200: json('Usuario actualizado.', adminUserWithAccessSchema),
      400: error(
        'Cuerpo no válido (`issues`) o regla de negocio incumplida: no desactivarse ni degradarse a uno mismo, no modificar al último admin activo, ' +
          'los admin y mentores tienen acceso completo de lectura, los alumnos requieren acceso explícito, las asignaciones de mentor requieren rol `mentor`, ' +
          'roadmaps inexistentes o alumnos inválidos (estos dos últimos incluyen `issues`).'
      ),
      404: notFound('Usuario no encontrado.')
    }
  }),

  // --- Incidencias -----------------------------------------------------------
  operation({
    operationId: 'listIssues',
    method: 'get',
    path: '/api/issues',
    tag: 'Incidencias',
    summary: 'Listar incidencias y avisos',
    description:
      'Los usuarios autenticados ven únicamente los tickets que han abierto. Los administradores pueden ver todos, filtrar por estado/categoría/búsqueda o pasar `mine=1` para ver solo los propios.',
    auth: 'user',
    request: { query: issueListQuerySchema },
    responses: { 200: json('Listado de incidencias visibles para el usuario.', issueListResponseSchema) }
  }),
  operation({
    operationId: 'createIssue',
    method: 'post',
    path: '/api/issues',
    tag: 'Incidencias',
    summary: 'Reportar una incidencia o mejora',
    description: 'Permite a cualquier usuario autenticado abrir un ticket (`bug`, `content_errata` o `improvement`). Registra `issue.create` en la auditoría.',
    auth: 'user',
    request: { body: createIssueBodySchema },
    responses: { 201: json('Incidencia creada.', issueReportSchema) }
  }),
  operation({
    operationId: 'updateIssue',
    method: 'patch',
    path: '/api/issues/{id}',
    tag: 'Incidencias',
    summary: 'Revisar o cambiar el estado de una incidencia',
    description: 'Exclusivo para administradores. Actualiza estado (`open`, `in_review`, `resolved`, `dismissed`) y/o nota de revisión, registrando `issue.update` en la auditoría.',
    auth: 'admin',
    request: { params: issueIdQuerySchema, body: updateIssueBodySchema },
    responses: {
      200: json('Incidencia actualizada.', issueReportSchema),
      404: notFound('Incidencia no encontrada.')
    }
  }),

  // --- Cursos de formación (SCORM) -------------------------------------------
  operation({
    operationId: 'listCourses',
    method: 'get',
    path: '/api/courses',
    tag: 'Cursos de formación',
    summary: 'Listar cursos SCORM accesibles para el usuario',
    description: 'Devuelve los cursos publicados visibles para el usuario (`visibility=all` o asignados explícitamente) junto con su progreso SCORM.',
    auth: 'user',
    responses: { 200: json('Catálogo de cursos SCORM visibles para el usuario.', courseListResponseSchema) }
  }),
  operation({
    operationId: 'listAdminCourses',
    method: 'get',
    path: '/api/admin/courses',
    tag: 'Cursos de formación',
    summary: 'Listar todos los cursos SCORM para administración',
    description: 'Exclusivo para administradores. Incluye borradores, usuarios asignados y métricas básicas de inicio y finalización.',
    auth: 'admin',
    responses: { 200: json('Listado completo de cursos SCORM para administración.', adminCourseListResponseSchema) }
  }),
  operation({
    operationId: 'importCourse',
    method: 'post',
    path: '/api/courses/import',
    tag: 'Cursos de formación',
    summary: 'Importar un paquete SCORM 1.2 o 2004 (.zip)',
    description:
      'Exclusivo para administradores. Acepta `multipart/form-data` (campo `file`) o JSON (`zip_base64`), valida el ZIP contra Zip Slip / Zip Bombs, parsea `imsmanifest.xml` y registra `course.import`.',
    auth: 'admin',
    request: { body: importCourseBodySchema },
    responses: {
      201: json('Curso SCORM importado correctamente.', trainingCourseAdminSummarySchema),
      413: error('El paquete ZIP supera el límite máximo permitido.')
    }
  }),
  operation({
    operationId: 'getCourse',
    method: 'get',
    path: '/api/courses/{id}',
    tag: 'Cursos de formación',
    summary: 'Obtener detalle de un curso SCORM y progreso del usuario',
    description: 'Devuelve los metadatos del curso y el último estado SCORM del usuario autenticado.',
    auth: 'user',
    request: { params: courseIdQuerySchema },
    responses: {
      200: json('Detalle del curso SCORM.', trainingCourseWithProgressSchema),
      403: error('El curso está programado o tu acceso ha caducado.'),
      404: notFound('Curso no encontrado.')
    }
  }),
  operation({
    operationId: 'updateCourse',
    method: 'patch',
    path: '/api/courses/{id}',
    tag: 'Cursos de formación',
    summary: 'Actualizar metadatos, visibilidad o usuarios asignados de un curso',
    description: 'Exclusivo para administradores. Registra `course.update` en la auditoría.',
    auth: 'admin',
    request: { params: courseIdQuerySchema, body: updateCourseBodySchema },
    responses: {
      200: json('Curso actualizado.', trainingCourseAdminSummarySchema),
      404: notFound('Curso no encontrado.')
    }
  }),
  operation({
    operationId: 'deleteCourse',
    method: 'delete',
    path: '/api/courses/{id}',
    tag: 'Cursos de formación',
    summary: 'Eliminar un curso SCORM y sus archivos extraídos',
    description: 'Exclusivo para administradores. Elimina el curso, su historial y su carpeta en disco, registrando `course.delete`.',
    auth: 'admin',
    request: { params: courseIdQuerySchema },
    responses: {
      204: noContent('Curso eliminado.'),
      404: notFound('Curso no encontrado.')
    }
  }),
  operation({
    operationId: 'getCourseProgress',
    method: 'get',
    path: '/api/courses/{id}/progress',
    tag: 'Cursos de formación',
    summary: 'Consultar el progreso SCORM del usuario en un curso',
    description: 'Devuelve el estado CMI guardado (`status`, `lesson_location`, `suspend_data`, puntuaciones y tiempo total).',
    auth: 'user',
    request: { params: courseIdQuerySchema },
    responses: {
      200: json('Progreso del usuario en el curso.', courseProgressEnvelopeSchema),
      403: error('El curso está programado o tu acceso ha caducado.'),
      404: notFound('Curso no encontrado.')
    }
  }),
  operation({
    operationId: 'saveCourseProgress',
    method: 'put',
    path: '/api/courses/{id}/progress',
    tag: 'Cursos de formación',
    summary: 'Guardar avance SCORM 1.2 / 2004 del usuario',
    description: 'Fusiona las claves CMI enviadas por el reproductor SCORM y actualiza estado, porcentaje, puntuación y tiempo dedicado.',
    auth: 'user',
    request: { params: courseIdQuerySchema, body: saveCourseProgressBodySchema },
    responses: {
      200: json('Progreso guardado.', courseProgressEnvelopeSchema),
      403: error('El curso está programado o tu acceso ha caducado.'),
      404: notFound('Curso no encontrado.')
    }
  }),
  operation({
    operationId: 'getCourseContentFile',
    method: 'get',
    path: '/api/courses/{id}/content/{file}',
    tag: 'Cursos de formación',
    summary: 'Servir un archivo del paquete SCORM dentro del visor iframe',
    description: 'Entrega HTML, scripts, CSS o multimedia del paquete SCORM con cabeceras `X-Frame-Options: SAMEORIGIN` y CSP `frame-ancestors \'self\'`.',
    auth: 'user',
    request: { params: courseContentQuerySchema },
    responses: {
      200: {
        description: 'Archivo estático del paquete SCORM.',
        contentType: 'application/octet-stream',
        schema: scormContentBinarySchema
      },
      403: error('El curso está programado o tu acceso ha caducado.'),
      404: notFound('Archivo o curso no encontrado.')
    }
  }),

  // --- Grupos ----------------------------------------------------------------
  operation({
    operationId: 'listGroups',
    method: 'get',
    path: '/api/admin/groups',
    tag: 'Grupos',
    summary: 'Listar grupos visibles para administración o mentoría',
    description:
      'Los administradores ven todos los grupos. Los mentores ven los grupos asignados por administración (`can_edit: false`) y sus propios subgrupos (`can_edit: true`).',
    auth: 'mentor',
    responses: { 200: json('Listado de grupos con miembros, mentores y accesos heredados.', userGroupListResponseSchema) }
  }),
  operation({
    operationId: 'createGroup',
    method: 'post',
    path: '/api/admin/groups',
    tag: 'Grupos',
    summary: 'Crear un nuevo grupo de usuarios',
    description:
      'Los administradores crean grupos base (`admin`) asignando alumnos, mentores, roadmaps y cursos SCORM. Los mentores crean grupos propios (`mentor`) seleccionando únicamente alumnos bajo su supervisión y roadmaps que gestionan. Registra `group.create`.',
    auth: 'mentor',
    request: { body: createGroupBodySchema },
    responses: {
      201: json('Grupo creado.', userGroupDetailSchema),
      400: error('Datos o referencias del grupo no válidas.'),
      409: error('Ya existe un grupo con ese nombre; se compara sin distinguir mayúsculas, tildes ni espacios repetidos (`Ya existe un grupo llamado «…». Elige otro nombre para poder distinguirlos.`).')
    }
  }),
  operation({
    operationId: 'getGroup',
    method: 'get',
    path: '/api/admin/groups/{id}',
    tag: 'Grupos',
    summary: 'Consultar el detalle completo de un grupo',
    description: 'Devuelve miembros, mentores, roadmaps y cursos SCORM asociados al grupo.',
    auth: 'mentor',
    request: { params: groupIdQuerySchema },
    responses: {
      200: json('Detalle del grupo.', userGroupDetailSchema),
      404: notFound('Grupo no encontrado.')
    }
  }),
  operation({
    operationId: 'updateGroup',
    method: 'patch',
    path: '/api/admin/groups/{id}',
    tag: 'Grupos',
    summary: 'Actualizar nombre, descripción o asignaciones de un grupo',
    description:
      'Los administradores pueden editar cualquier grupo; los mentores solo los grupos propios que crearon. Registra `group.update`.',
    auth: 'mentor',
    request: { params: groupIdQuerySchema, body: updateGroupBodySchema },
    responses: {
      200: json('Grupo actualizado.', userGroupDetailSchema),
      400: error('Datos o referencias del grupo no válidas.'),
      404: notFound('Grupo no encontrado.'),
      409: error('El nuevo nombre ya lo usa otro grupo (`Ya existe un grupo llamado «…». Elige otro nombre para poder distinguirlos.`).')
    }
  }),
  operation({
    operationId: 'deleteGroup',
    method: 'delete',
    path: '/api/admin/groups/{id}',
    tag: 'Grupos',
    summary: 'Eliminar un grupo de usuarios',
    description:
      'Los administradores pueden eliminar cualquier grupo; los mentores solo los propios. Registra `group.delete`.',
    auth: 'mentor',
    request: { params: groupIdQuerySchema },
    responses: {
      204: noContent('Grupo eliminado.'),
      404: notFound('Grupo no encontrado.')
    }
  }),

  // --- Reportes --------------------------------------------------------------
  operation({
    operationId: 'getReportOptions',
    method: 'get',
    path: '/api/admin/reports/options',
    tag: 'Reportes',
    summary: 'Listar opciones de filtrado disponibles para reportes',
    description:
      'Devuelve tipos de reporte, bloques de columnas, roadmaps, cursos SCORM, grupos, usuarios y mentores visibles según el rol (admin: todo; mentor: su ámbito asignado).',
    auth: 'mentor',
    responses: {
      200: json('Opciones de filtrado para reportes.', reportFilterOptionsSchema)
    }
  }),
  operation({
    operationId: 'previewAdminReport',
    method: 'get',
    path: '/api/admin/reports/preview',
    tag: 'Reportes',
    summary: 'Previsualizar un reporte paginado con resumen KPI',
    description:
      'Genera la vista previa paginada del reporte indicado aplicando filtros combinables y selección de bloques de columnas. No registra auditoría.',
    auth: 'mentor',
    request: { query: reportPreviewQueryContractSchema },
    responses: {
      200: json('Vista previa paginada del reporte.', reportPreviewResponseSchema),
      400: error('Parámetros o rangos de filtro no válidos.')
    }
  }),
  operation({
    operationId: 'exportAdminReport',
    method: 'get',
    path: '/api/admin/reports/export',
    tag: 'Reportes',
    summary: 'Descargar un reporte en XLSX, CSV o JSON',
    description:
      'Exporta todas las filas que cumplen los filtros en Excel (.xlsx con hojas Resumen y Datos), CSV UTF-8 con BOM (protegido frente a inyección de fórmulas) o JSON. Registra `report.export` en auditoría.',
    auth: 'mentor',
    request: { query: reportPreviewQueryContractSchema },
    responses: {
      200: attachment('Archivo de reporte descargado (.xlsx, .csv o .json).', 'application/octet-stream', reportExportBinarySchema),
      400: error('Parámetros o rangos de filtro no válidos.')
    }
  }),

  // --- Contrato -------------------------------------------------------------
  operation({
    operationId: 'getOpenApiDocument',
    method: 'get',
    path: '/api/openapi.json',
    tag: 'Contrato',
    summary: 'Documento OpenAPI 3.1 de esta API',
    description:
      'Público y de solo lectura: describe rutas y esquemas, no contiene datos ni secretos. Es el mismo contenido que `openapi.json` en la raíz del repositorio.',
    auth: 'public',
    responses: { 200: json('Documento OpenAPI 3.1.', z.object({ openapi: z.string() }).loose()) }
  })
]

/** Every distinct path with the methods it implements (used for the `Allow` header of 405). */
export function methodsByPath(source: readonly ApiOperation[] = operations): Map<string, HttpMethod[]> {
  const map = new Map<string, HttpMethod[]>()
  for (const op of source) {
    map.set(op.path, [...(map.get(op.path) ?? []), op.method])
  }
  return map
}

export const methodNotAllowedResponse: ContractResponse = {
  description: 'Método no admitido (`Método no permitido.`). Cuerpo JSON `{ error }`; la cabecera `Allow` lista los métodos válidos.',
  schema: errorBodySchema,
  headers: { Allow: 'Métodos admitidos en esta ruta, separados por comas.' }
}

export function findOperation(method: string, path: string): ApiOperation | undefined {
  return operations.find(op => op.method === method.toLowerCase() && op.path === path)
}
