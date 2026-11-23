import type { ImportOutcome } from './flow'

/** What one attempt of one stage did. `error` is the thrown value, kept for
 * diagnostics only: it never reaches the result the user sees. */
export type ImportStageReport = {
  id: string
  /** The stage without its page cursor, e.g. `history` for `history:1500`. */
  step: string
  elapsedMs: number
  count: number
  skipped: number
  warningCount: number
  failed: boolean
  error?: unknown
}

/** A retry resumes individual stores in the same destination profile. */
export class ImportProgress {
  private stages = new Map<string, ImportOutcome>()

  /** Every attempt is reported, including the ones that throw: the result
   * shown to the user only says a stage could not finish, not why. */
  constructor(private report?: (stage: ImportStageReport) => void) {}

  async stage(
    id: string,
    run: () => Promise<ImportOutcome>,
    options: { countMode?: 'accumulate' | 'replace' } = {},
  ): Promise<boolean> {
    const previous = this.stages.get(id)
    if (previous && (!previous.warnings.length || previous.retryable === false))
      return previous.warnings.length === 0
    const startedAt = performance.now()
    const observe = (outcome: ImportOutcome | undefined, error?: unknown) => {
      // Diagnostics must never change what an import does.
      try {
        this.report?.({
          id,
          step: id.split(':')[0],
          elapsedMs: Math.round(performance.now() - startedAt),
          count: outcome?.count ?? 0,
          skipped: outcome?.skipped ?? 0,
          warningCount: outcome?.warnings.length ?? 0,
          failed: !outcome,
          ...(outcome ? {} : { error }),
        })
      } catch { /* Best-effort. */ }
    }
    try {
      const next = await run()
      observe(next)
      this.stages.set(id, {
        ...next,
        // Upsert stages can replay the entire source on retry. Their latest
        // reported count must not be added to the previously written subset.
        count: options.countMode === 'replace' ? next.count : (previous?.count ?? 0) + next.count,
      })
    } catch (error) {
      observe(undefined, error)
      this.stages.set(id, {
        label: id,
        count: previous?.count ?? 0,
        warnings: [`Couldn’t finish ${id}.`],
      })
    }
    return this.stages.get(id)?.warnings.length === 0
  }

  result(label: string): ImportOutcome {
    const outcomes = [...this.stages.values()]
    return {
      label,
      count: outcomes.reduce((sum, item) => sum + item.count, 0),
      skipped: outcomes.reduce((sum, item) => sum + (item.skipped ?? 0), 0),
      warnings: [...new Set(outcomes.flatMap((item) => item.warnings))],
      notes: [...new Set(outcomes.flatMap((item) => item.notes ?? []))],
      retryable: outcomes.some(
        (item) => item.warnings.length > 0 && item.retryable !== false,
      ),
    }
  }
}
