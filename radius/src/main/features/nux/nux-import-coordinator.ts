import type { BrowserShellProfileRecord } from '../../../shared/profiles/contracts'
import type { NativeNuxAnalytics } from './nux-analytics'
import type { BrowserImportOutcome, NuxImportDecision } from './nux-import-outcome'

export type BrowserImportWizardOutcome = {
  profiles: BrowserShellProfileRecord[]
  outcome: BrowserImportOutcome
}

/** Invalidate UI ownership immediately, but drain an executor before replaying. */
export function createNuxImportLifecycle() {
  let generation = 0
  let acceptingStarts = false
  let active: { generation: number; done: Promise<void> } | undefined
  return {
    startSession() {
      generation++
      acceptingStarts = true
      const sessionGeneration = generation
      return () => acceptingStarts && generation === sessionGeneration
    },
    invalidate() { acceptingStarts = false; generation++ },
    async begin() {
      if (!acceptingStarts) return null
      const requestedGeneration = generation
      while (active) {
        if (active.generation === requestedGeneration) return null
        await active.done
        if (generation !== requestedGeneration) return null
      }
      let resolveDone = () => {}
      const run = {
        generation: requestedGeneration,
        done: new Promise<void>((resolve) => { resolveDone = resolve }),
      }
      active = run
      return {
        isCurrent: () => acceptingStarts && generation === requestedGeneration && active === run,
        finish() {
          if (active === run) active = undefined
          resolveDone()
        },
      }
    },
  }
}

/** One explicit source-selection attempt. Retrying never executes an import itself. */
export async function runNuxImportAttempt(deps: {
  runWizard: () => Promise<BrowserImportWizardOutcome>
  prepareProfiles: (profiles: BrowserShellProfileRecord[]) => Promise<void>
  analytics: Pick<NativeNuxAnalytics, 'interaction' | 'stepFailed'>
  /** Legacy caller compatibility only; NUX no longer presents result pages. */
  acknowledge?: (outcome: BrowserImportOutcome) => Promise<NuxImportDecision>
  isCurrent?: () => boolean
}): Promise<{ outcome: BrowserImportOutcome; advance: boolean; abandoned: boolean }> {
  const isCurrent = deps.isCurrent ?? (() => true)
  let outcome: BrowserImportOutcome = { status: 'failed', reason: 'unexpected-error' }
  const abandoned = () => ({ outcome, advance: false, abandoned: true })
  if (!isCurrent()) return abandoned()
  try {
    const result = await deps.runWizard()
    outcome = result.outcome
    if (!isCurrent()) return abandoned()
    const committedIds = new Set('importedProfileIds' in outcome ? outcome.importedProfileIds : [])
    const committedProfiles = result.profiles.filter((profile) => committedIds.has(profile.id))
    if (committedProfiles.length > 0) {
      try {
        await deps.prepareProfiles(committedProfiles)
      } catch {
        // Keep the reported counts if only the post-import launch setup failed.
        outcome = { ...outcome, status: 'failed', reason: 'setup-failed' }
      }
    }
  } catch {
    // Do not turn thrown errors into skip, or expose exception text in telemetry.
    outcome = { status: 'failed', reason: 'unexpected-error' }
  }

  if (!isCurrent()) return abandoned()
  switch (outcome.status) {
    case 'completed':
      deps.analytics.interaction('import_completed')
      break
    case 'skipped':
      deps.analytics.interaction('import_skipped')
      break
    case 'cancelled':
      deps.analytics.interaction('import_cancelled')
      break
    case 'partial':
    case 'failed':
      // Existing analytics vocabulary accepts a coarse failure reason, not a
      // fabricated completion event or a schema expansion outside this feature.
      deps.analytics.stepFailed('import_started', `import_${outcome.status}`)
      break
  }
  // Every settled attempt continues setup without a result interstitial. This
  // advances the NUX, not the import status: failed/cancelled outcomes and their
  // telemetry remain unchanged. Closing/replaying the host still abandons the
  // attempt, including invalidation during the final telemetry callback.
  if (!isCurrent()) return abandoned()
  return { outcome, advance: true, abandoned: false }
}
