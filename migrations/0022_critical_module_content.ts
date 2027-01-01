import { Kysely } from 'kysely'

/**
 * Corrects module columns of two bundled roadmaps:
 *  - AI roadmap, two modules: `evaluation` showed the quiz answers to the
 *    learner, and the quiz entries had no options, explanation or type.
 *  - AWS roadmap, "AWS CLI": activity, evaluation and resources only offered IAM
 *    Identity Center, which moves a standalone Free plan account to the paid
 *    plan; `aws login` is now included.
 *
 * New installs get these values from the seeds; this migration brings EXISTING
 * Postgres databases in line (SQLite gets the same fix at startup from
 * lib/persistence/bootstrap/criticalModuleContentFix.ts). Lesson text is not
 * handled here: backfillLessonContent propagates it.
 *
 * Safe by construction: roadmaps and modules are matched by title (trim and
 * case-insensitive), and a column is written only while it holds exactly the
 * old bundled value, so admin edits stay and a second run changes nothing.
 * Self-contained because production images ship `migrations/` without `lib/`.
 *
 * `down` is a no-op: restoring the wrong values is not worth it.
 */
type ColumnFix = {
  roadmap: string
  module: string
  column: 'evaluation' | 'quiz_bank' | 'practical_activity' | 'official_resources'
  from: string
  to: string
}

const FIXES: ColumnFix[] = [
  {
    roadmap: 'Roadmap IA para SRE/DevOps - Versión 2.0',
    module: 'Fundamentos de IA, GenAI y modelos fundacionales',
    column: 'evaluation',
    from: '¿Cuándo tiene más sentido usar RAG frente a fine-tuning? Cuando se necesita responder con información privada, reciente o cambiante sin reentrenar el modelo. ¿Qué problema resuelven los embeddings? Representan texto u otros datos como vectores para poder buscar similitud semántica.',
    to: 'Quiz sobre RAG, fine-tuning y embeddings, y revisión de los entregables del módulo.'
  },
  {
    roadmap: 'Roadmap IA para SRE/DevOps - Versión 2.0',
    module: 'Fundamentos de IA, GenAI y modelos fundacionales',
    column: 'quiz_bank',
    from: '[{"question":"¿Cuándo tiene más sentido usar RAG frente a fine-tuning?","answer":"Cuando se necesita responder con información privada, reciente o cambiante sin reentrenar el modelo."},{"question":"¿Qué problema resuelven los embeddings?","answer":"Representan texto u otros datos como vectores para poder buscar similitud semántica."}]',
    to: '[{"question":"¿Cuándo tiene más sentido usar RAG frente a fine-tuning?","options":["Cuando se quiere fijar un tono o formato de respuesta que el modelo base no sigue de forma estable.","Cuando se necesita responder con información privada, reciente o cambiante sin reentrenar el modelo.","Cuando se busca reducir la latencia eliminando cualquier consulta a sistemas externos.","Cuando no existe documentación y el modelo debe aprender la tarea solo con ejemplos etiquetados."],"answer":"Cuando se necesita responder con información privada, reciente o cambiante sin reentrenar el modelo.","explanation":"RAG recupera la información en el momento de la consulta, por lo que basta con actualizar los documentos. El fine-tuning ajusta el comportamiento del modelo y no es una buena vía para datos que cambian.","type":"multiple_choice"},{"question":"¿Qué problema resuelven los embeddings?","options":["Comprimen el modelo para que pueda ejecutarse en equipos con menos memoria.","Cifran los documentos para que el proveedor del modelo no pueda leerlos.","Representan texto u otros datos como vectores para poder buscar similitud semántica.","Dividen los documentos en fragmentos que caben en la ventana de contexto."],"answer":"Representan texto u otros datos como vectores para poder buscar similitud semántica.","explanation":"Un embedding convierte el contenido en un vector: los textos con significado parecido quedan cerca y se pueden recuperar por similitud. Dividir en fragmentos es un paso distinto (chunking).","type":"multiple_choice"}]'
  },
  {
    roadmap: 'Roadmap IA para SRE/DevOps - Versión 2.0',
    module: 'RAG para documentación, runbooks y troubleshooting',
    column: 'evaluation',
    from: '¿Por qué es importante guardar metadata en un vector store? Permite filtrar por sistema, entorno, equipo, fecha, criticidad o tipo de documento. ¿Qué riesgo reduce una respuesta con fuentes? Reduce alucinaciones y facilita validación humana.',
    to: 'Quiz sobre metadatos y respuestas con fuentes en RAG, y revisión de los entregables del módulo.'
  },
  {
    roadmap: 'Roadmap IA para SRE/DevOps - Versión 2.0',
    module: 'RAG para documentación, runbooks y troubleshooting',
    column: 'quiz_bank',
    from: '[{"question":"¿Por qué es importante guardar metadata en un vector store?","answer":"Permite filtrar por sistema, entorno, equipo, fecha, criticidad o tipo de documento."},{"question":"¿Qué riesgo reduce una respuesta con fuentes?","answer":"Reduce alucinaciones y facilita validación humana."}]',
    to: '[{"question":"¿Por qué es importante guardar metadata en un vector store?","options":["Permite filtrar por sistema, entorno, equipo, fecha, criticidad o tipo de documento.","Evita tener que recalcular los embeddings cuando cambia el contenido de un documento.","Aumenta la dimensión de los vectores y con ello la precisión de la búsqueda semántica.","Sustituye a la búsqueda por similitud cuando el índice contiene muchos documentos."],"answer":"Permite filtrar por sistema, entorno, equipo, fecha, criticidad o tipo de documento.","explanation":"Los metadatos acotan la búsqueda a los documentos pertinentes y ayudan a citar la fuente. No sustituyen a la similitud ni evitan recalcular los embeddings si cambia el texto.","type":"multiple_choice"},{"question":"¿Qué riesgo reduce una respuesta con fuentes?","options":["La exposición de documentos confidenciales a usuarios sin permiso para leerlos.","El aumento del coste por consulta al incluir más contexto en el prompt.","La caída del servicio cuando el proveedor del modelo no está disponible.","Las alucinaciones que pasan inadvertidas, porque una persona puede validar el origen."],"answer":"Las alucinaciones que pasan inadvertidas, porque una persona puede validar el origen.","explanation":"Las fuentes permiten contrastar la respuesta con el documento original. No controlan el acceso a los datos ni reducen el coste o las caídas del servicio.","type":"multiple_choice"}]'
  },
  {
    roadmap: 'Roadmap AWS para cantera junior DevOps',
    module: 'AWS CLI',
    column: 'practical_activity',
    from: '["Instalar AWS CLI","Configurar un perfil con aws configure sso e iniciar sesión con aws sso login","Ejecutar comando para listar buckets","Ejecutar comando para listar instancias"]',
    to: '["Instalar AWS CLI","Iniciar sesión con credenciales temporales: aws login en una cuenta propia, o aws configure sso y aws sso login si la empresa ya usa IAM Identity Center","Ejecutar comando para listar buckets","Ejecutar comando para listar instancias"]'
  },
  {
    roadmap: 'Roadmap AWS para cantera junior DevOps',
    module: 'AWS CLI',
    column: 'evaluation',
    from: 'Quiz sobre perfiles, credenciales temporales (IAM Identity Center) y comandos básicos.',
    to: 'Quiz sobre perfiles, credenciales temporales (aws login e IAM Identity Center) y comandos básicos.'
  },
  {
    roadmap: 'Roadmap AWS para cantera junior DevOps',
    module: 'AWS CLI',
    column: 'official_resources',
    from: '[{"label":"Configurar la AWS CLI con IAM Identity Center (aws configure sso)","url":"https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html"},{"label":"Introducción a IAM Identity Center","url":"https://docs.aws.amazon.com/singlesignon/latest/userguide/getting-started.html"},{"label":"Protección de sus claves de acceso en AWS","url":"https://aws.amazon.com/es/blogs/aws-spanish/proteccion-de-sus-claves-de-acceso-en-aws/"},{"label":"Cómo rotar las claves de acceso para usuarios de IAM","url":"https://aws.amazon.com/es/blogs/aws-spanish/como-rotar-las-claves-de-acceso-para-los-usuarios-de-iam/"}]',
    to: '[{"label":"Iniciar sesión en la AWS CLI con credenciales de la consola (aws login)","url":"https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html"},{"label":"Configurar la AWS CLI con IAM Identity Center (aws configure sso)","url":"https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html"},{"label":"Introducción a IAM Identity Center","url":"https://docs.aws.amazon.com/singlesignon/latest/userguide/getting-started.html"},{"label":"Protección de sus claves de acceso en AWS","url":"https://aws.amazon.com/es/blogs/aws-spanish/proteccion-de-sus-claves-de-acceso-en-aws/"},{"label":"Cómo rotar las claves de acceso para usuarios de IAM","url":"https://aws.amazon.com/es/blogs/aws-spanish/como-rotar-las-claves-de-acceso-para-los-usuarios-de-iam/"}]'
  }
]

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

export async function up(db: Kysely<any>): Promise<void> {
  const roadmaps = await db.selectFrom('roadmaps').select(['id', 'title']).execute()

  for (const fix of FIXES) {
    const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(fix.roadmap)).map(row => row.id)
    if (roadmapIds.length === 0) continue

    const modules = await db
      .selectFrom('modules')
      .select(['id', 'title'])
      .where('roadmap_id', 'in', roadmapIds)
      .where(fix.column, '=', fix.from)
      .execute()

    for (const mod of modules.filter(row => norm(row.title) === norm(fix.module))) {
      await db
        .updateTable('modules')
        .set({ [fix.column]: fix.to })
        .where('id', '=', mod.id)
        .where(fix.column, '=', fix.from)
        .execute()
      console.info(`0022: module ${mod.id} ${fix.column} updated`)
    }
  }
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: the wrong values are not restored.
}
