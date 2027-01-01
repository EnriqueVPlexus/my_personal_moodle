import type { LessonContentSet } from '../lessonContentBackfill'
import aws from './aws.json'
import azure from './azure.json'
import devops from './devops.json'
import devsecops from './devsecops.json'
import ai from './ai.json'
import kubernetes from './kubernetes.json'
import sre from './sre.json'
import terraform from './terraform.json'
import gitops from './gitops.json'
import finops from './finops.json'
import cloud from './cloud.json'
import linux from './linux.json'

/**
 * Bundled lesson study material (Markdown), one JSON file per roadmap.
 *
 * To add content: create `<roadmap-slug>.json` in this folder, import it below
 * and add it to `lessonContentSets`. File format (see LessonContentSet):
 *
 *   {
 *     "roadmapTitle": "Roadmap desde 0 a DevOps Junior",
 *     "modules": {
 *       "<exact module title>": {
 *         "<exact lesson title>": "# Markdown...\n\nBody of the lesson."
 *       }
 *     }
 *   }
 *
 * Titles are matched case-insensitively after trimming. The backfill writes
 * `lessons.content` when it is NULL/empty or still holds an earlier bundled
 * text, so admin edits are never overwritten.
 *
 * After ANY text change run `npm run content:history` and commit
 * ../lessonContentHistory.json too: that is how existing databases recognise
 * the previous text and receive the new one (a unit test enforces it).
 * Keep each lesson under 50_000 characters (same limit as the API).
 */
export const lessonContentSets: LessonContentSet[] = [aws, azure, devops, devsecops, ai, kubernetes, sre, terraform, gitops, finops, cloud, linux]
