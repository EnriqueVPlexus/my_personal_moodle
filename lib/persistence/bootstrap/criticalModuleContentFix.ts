import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0022_critical_module_content.ts (SQLite does not run
 * the Kysely migrations); see that file for the reasons. Keep both in sync: the
 * migration is self-contained (production images ship `migrations/` without
 * `lib/`), so the values live in both and a test compares their effect.
 *
 * A column is written only while it holds exactly the old bundled value: admin
 * edits are kept, and it is a no-op when nothing matches.
 */
export type ModuleColumnFix = {
  roadmap: string
  module: string
  column: 'evaluation' | 'quiz_bank' | 'practical_activity' | 'official_resources'
  from: string
  to: string
}

export const CRITICAL_MODULE_CONTENT_FIXES: ModuleColumnFix[] = [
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

/** Returns how many module columns were updated. */
export async function fixCriticalModuleContent(db: DatabaseClient): Promise<number> {
  if ((await findPending(db)).length === 0) return 0 // cheap check outside the lock

  return withBootstrapLock(db, CATALOG_SEED_LOCK, async (tx) => {
    let updated = 0
    for (const { fix, moduleId } of await findPending(tx)) {
      // `column` comes from the constants above, never from input.
      const result = await tx.run(
        `UPDATE modules SET ${fix.column} = ? WHERE id = ? AND ${fix.column} = ?`,
        [fix.to, moduleId, fix.from]
      )
      if (!result.changes) continue
      console.info(`Critical module content fix: module ${moduleId} ${fix.column} updated`)
      updated += result.changes
    }
    return updated
  })
}

async function findPending(db: Pick<DatabaseClient, 'all'>) {
  const pending: Array<{ fix: ModuleColumnFix; moduleId: number }> = []
  for (const fix of CRITICAL_MODULE_CONTENT_FIXES) {
    const rows = await db.all<{ id: number; module: string; roadmap: string }>(
      `SELECT m.id, m.title AS module, r.title AS roadmap
       FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE m.${fix.column} = ?`,
      [fix.from]
    )
    for (const row of rows) {
      if (norm(row.roadmap) === norm(fix.roadmap) && norm(row.module) === norm(fix.module)) {
        pending.push({ fix, moduleId: row.id })
      }
    }
  }
  return pending
}
