import type { ImportOutcome } from './flow'
import type { ImportProgress } from './progress'

/** Sign-ins are attempted first so a tab's first request can carry its cookies,
 * but they do not gate the tabs. Imported tabs are saved unloaded: nothing is
 * requested until the user opens one, and a profile with thousands of cookies
 * nearly always has a few the browser refuses. Withholding every tab for that
 * leaves an empty profile and no way forward. A sign-in problem is reported
 * beside the tabs that were brought in; retry reruns only what did not finish.
 */
export async function runSpaceImportStages(
  progress: ImportProgress,
  label: string,
  stages: {
    signIns: () => Promise<ImportOutcome>
    spaces: () => Promise<ImportOutcome>
  },
): Promise<ImportOutcome> {
  await progress.stage('sign-ins', stages.signIns, { countMode: 'replace' })
  await progress.stage('spaces and tabs', stages.spaces)
  return progress.result(label)
}
