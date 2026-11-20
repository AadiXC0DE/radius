import { homedir } from 'node:os'
import {
  captureSettingsImportFailure,
  captureSettingsImportStep,
} from '@main/lib/observability/browser-import-sentry-adapter'
import type { ImportJob } from './flow'
import type { ImportStageReport } from './progress'

type StepTotal = { elapsedMs: number; runs: number; count: number; skipped: number; warningCount: number; failures: number }
const totals = new WeakMap<ImportJob, Map<string, StepTotal>>()

const sensitivePaths = (job: ImportJob) =>
  [job.candidate.profilePath, job.file ?? '', homedir()].filter(Boolean)

/** The Settings result only ever says a step "couldn't finish". The reason is
 * recorded here, the moment it happens, with source paths redacted. */
export function recordImportStage(job: ImportJob, stage: ImportStageReport): void {
  let steps = totals.get(job)
  if (!steps) totals.set(job, steps = new Map())
  const total = steps.get(stage.step) ?? { elapsedMs: 0, runs: 0, count: 0, skipped: 0, warningCount: 0, failures: 0 }
  total.elapsedMs += stage.elapsedMs
  total.runs++
  total.count += stage.count
  total.skipped += stage.skipped
  total.warningCount += stage.warningCount
  if (stage.failed) total.failures++
  steps.set(stage.step, total)
  if (!stage.failed) return
  const attributes = { kind: job.kind, step: stage.step, sourceBrowser: job.candidate.source, elapsedMs: stage.elapsedMs }
  console.warn('[imports] step failed', attributes, stage.error instanceof Error ? stage.error.message : stage.error)
  captureSettingsImportFailure(attributes, stage.error, sensitivePaths(job))
}

/** A job that threw outside any step, before or between them. */
export function recordImportJobFailure(job: ImportJob, error: unknown): void {
  const attributes = { kind: job.kind, step: 'job', sourceBrowser: job.candidate.source }
  console.warn('[imports] job failed', attributes, error instanceof Error ? error.message : error)
  captureSettingsImportFailure(attributes, error, sensitivePaths(job))
}

/** One line per step once a job ends: paged steps such as history are summed,
 * so a large profile produces a handful of events rather than hundreds. */
export function flushImportDiagnostics(job: ImportJob, jobElapsedMs: number): void {
  const steps = totals.get(job)
  totals.delete(job)
  if (!steps?.size) return
  for (const [step, total] of steps) {
    const attributes = {
      kind: job.kind, step, sourceBrowser: job.candidate.source,
      outcome: total.failures ? 'failed' as const : total.warningCount ? 'partial' as const : 'completed' as const,
      elapsedMs: total.elapsedMs, runs: total.runs, count: total.count, skipped: total.skipped,
      warningCount: total.warningCount,
    }
    console.info('[imports] step', attributes)
    captureSettingsImportStep(attributes)
  }
  console.info('[imports] job', { kind: job.kind, sourceBrowser: job.candidate.source, elapsedMs: Math.round(jobElapsedMs) })
}
