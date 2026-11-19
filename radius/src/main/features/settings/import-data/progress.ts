import type { ImportOutcome } from './flow'

/** A retry resumes individual stores in the same destination profile. */
export class ImportProgress {
  private stages = new Map<string, ImportOutcome>()

  async stage(
    id: string,
    run: () => Promise<ImportOutcome>,
    options: { countMode?: 'accumulate' | 'replace' } = {},
  ): Promise<boolean> {
    const previous = this.stages.get(id)
    if (previous && (!previous.warnings.length || previous.retryable === false))
      return previous.warnings.length === 0
    try {
      const next = await run()
      this.stages.set(id, {
        ...next,
        // Upsert stages can replay the entire source on retry. Their latest
        // reported count must not be added to the previously written subset.
        count: options.countMode === 'replace' ? next.count : (previous?.count ?? 0) + next.count,
      })
    } catch {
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
