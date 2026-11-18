import type { ImportOutcome } from './flow'
import type { ImportProgress } from './progress'

/** Publishing a restorable tab is an effect: its first request may use cookies.
 * Awaiting the sign-in attempt is insufficient because stages absorb failures.
 * Keep the dependency here so both retries and the first attempt fail closed.
 */
export async function runSpaceImportStages(
  progress: ImportProgress,
  label: string,
  stages: {
    signIns: () => Promise<ImportOutcome>
    spaces: () => Promise<ImportOutcome>
  },
): Promise<ImportOutcome> {
  const ready = await progress.stage('sign-ins', stages.signIns, { countMode: 'replace' })
  if (!ready) return progress.result(label)
  await progress.stage('spaces and tabs', stages.spaces)
  return progress.result(label)
}
