/** The bundled catalog as it was before 0027, and a way to compare two catalogs. */
import { bundledRoadmaps, seedModuleLevels, type BundledRoadmap } from '../../lib/persistence/bootstrap/roadmapSeed'
import { APPENDED_LESSONS, NEW_MODULES } from '../../migrations/0027_roadmap_expansion_modules'
import before0027 from '../fixtures/seed-values-before-0027.json'
import type { DatabaseClient } from '../../lib/persistence/database'

const isNew = (roadmap: string, module: string) =>
  NEW_MODULES.some(item => item.roadmap === roadmap && item.columns.title === module)

const oldValue = (roadmap: string, column: string) =>
  before0027.find(item => item.roadmap === roadmap && !('module' in item) && item.column === column)?.value

const oldActivity = (roadmap: string, module: string) => before0027.find(item =>
  item.roadmap === roadmap && 'module' in item && item.module === module && item.column === 'practical_activity')?.value

/** The seeds without the ten new modules, the appended lesson and later roadmaps, with the old durations and texts. */
export function bundledBefore0027(): BundledRoadmap[] {
  return bundledRoadmaps.filter(({ key }) => key !== 'linuxNetworkingFundamentals').map(({ key, seed }) => {
    const modules = seed.modules
      .map((module, index) => ({ ...module, level: module.level ?? seedModuleLevels[seed.title]?.[index] }))
      .filter(module => !isNew(seed.title, module.title))
      .map((module, position) => {
        const appended = APPENDED_LESSONS.find(item => item.roadmap === seed.title && item.module === module.title)
        const without = (list?: string[]) => list?.filter(title => title !== appended?.lesson)
        const activity = oldActivity(seed.title, module.title)
        return {
          ...module,
          position,
          ...(activity === undefined ? {} : { practical_activity: JSON.parse(String(activity)) as string[] }),
          ...(module.contents ? { contents: without(module.contents) } : {}),
          ...(module.topics ? { topics: without(module.topics) } : {})
        }
      })
    const old: Record<string, unknown> = {}
    for (const column of ['duration', 'duration_weeks_min', 'duration_weeks_max']) {
      const value = oldValue(seed.title, column)
      if (value !== undefined) old[column] = value
    }
    const methodology = oldValue(seed.title, 'methodology')
    if (methodology !== undefined) old.methodology = JSON.parse(String(methodology))
    return { key, seed: { ...seed, ...old, modules } }
  })
}

/**
 * The whole catalog without ids: roadmaps by title, modules in the order the
 * application shows them and lessons in id order, every column.
 */
export async function catalog(db: Pick<DatabaseClient, 'all'>) {
  const roadmaps = await db.all<Record<string, unknown>>('SELECT * FROM roadmaps ORDER BY title')
  const modules = await db.all<Record<string, unknown>>('SELECT * FROM modules ORDER BY COALESCE(position, id), id')
  const lessons = await db.all<Record<string, unknown>>('SELECT * FROM lessons ORDER BY id')
  return roadmaps.map(({ id: roadmapId, category_id: _category, published_at: _published, ...roadmap }) => ({
    ...roadmap,
    modules: modules
      .filter(row => row.roadmap_id === roadmapId)
      .map(({ id: moduleId, roadmap_id: _roadmap, ...module }) => ({
        ...module,
        lessons: lessons
          .filter(row => row.module_id === moduleId)
          .map(({ id: _id, module_id: _module, ...lesson }) => lesson)
      }))
  }))
}
