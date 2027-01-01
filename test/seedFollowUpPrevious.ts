import { COLUMN_FIXES } from '../migrations/0023_seed_metadata_sync'
import type { FollowUpFix } from '../migrations/0024_seed_metadata_follow_up'

/** The value a column of migration 0024 held right before it (after 0023). */
export function previousValue(later: FollowUpFix): string {
  const synced = COLUMN_FIXES.find(fix =>
    fix.roadmap === later.roadmap && fix.module === later.module && fix.column === later.column)
  if (synced) return String(synced.to)
  if (later.column === 'deliverable_evidence') {
    return JSON.stringify([
      '3 repositorios públicos o internos documentados.',
      '1 artículo LinkedIn por proyecto.',
      'CV actualizado con bloque AI Platform / LLMOps.',
      'Diagrama C4 o arquitectura por proyecto.',
      'Demo grabada de 3-5 minutos.'
    ])
  }
  return later.to.replace('Levantar Prometheus y Grafana con Docker Compose.', 'Instalar Prometheus y Grafana en un clúster local.')
}
