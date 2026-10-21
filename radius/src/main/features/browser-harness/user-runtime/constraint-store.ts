import type { ConstraintStore } from './facades/verify.ts'
import type { BrowserRunSession } from './sandbox/session.ts'
import type { CellGuard } from './cell-guard.ts'
import { classifyConstraintEvidence, mergeEvidence, type PageFactsLike } from './constraint-evidence.ts'

function alphanumTokens(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? []
}

/**
 * A cover marks a declared constraint met only when the cover's tokens appear
 * as a contiguous run within the constraint's tokens (or they are token-equal).
 * Whole-token matching, not raw substring: raw `String.includes` let a cover
 * like "red" mark an unrelated constraint like "hundred dollars" met, silently
 * emptying the unmet checklist before that requirement was ever verified.
 */
function coverMatchesConstraint(constraintText: string, coverText: string): boolean {
  const constraintTokens = alphanumTokens(constraintText)
  const coverTokens = alphanumTokens(coverText)
  if (coverTokens.length === 0 || coverTokens.length > constraintTokens.length) return false
  for (let start = 0; start + coverTokens.length <= constraintTokens.length; start += 1) {
    if (coverTokens.every((token, offset) => constraintTokens[start + offset] === token)) return true
  }
  return false
}

/**
 * Task-constraint checklist declared by the agent (`tab.constraints`), marked
 * met only by passing checkpoints. Backed by turn-scoped session state so the
 * unmet remainder can be echoed in every cell result; stale (timed-out) cells
 * are fenced out of mutations.
 */
export function createConstraintStore(
  session: BrowserRunSession,
  cellGuard: CellGuard,
): ConstraintStore & { observeHost: (facts: unknown) => void } {
  // This host-only writer is never exposed in the user VM. Ending user-code
  // authority does not end the host's evidence read, but a newer cell does.
  const applyEvidence = (facts: unknown) => {
    if (!facts || typeof facts !== 'object' || session.taskConstraints.length === 0) return
    for (const entry of session.taskConstraints) {
      const next = mergeEvidence(entry.evidence, classifyConstraintEvidence(entry.text, facts as PageFactsLike))
      if (entry.evidence?.kind === 'filter' && next.kind !== 'filter') entry.met = false
      entry.evidence = next
    }
  }
  return {
    observeHost: (facts) => { if (session.cellEpoch === cellGuard.epoch) applyEvidence(facts) },
    declare: (items: string[]) => {
      if (!cellGuard.isCurrent()) {
        cellGuard.noteStale(`Blocked tab.constraints declaration from timed-out cell #${cellGuard.epoch}.`)
        return { total: session.taskConstraints.length, unmet: session.taskConstraints.filter((entry) => !entry.met).map((entry) => entry.text) }
      }
      for (const text of items) {
        if (!session.taskConstraints.some((entry) => entry.text.toLowerCase() === text.toLowerCase())) {
          session.taskConstraints.push({ text, met: false })
        }
      }
      return {
        total: session.taskConstraints.length,
        unmet: session.taskConstraints.filter((entry) => !entry.met).map((entry) => entry.text),
      }
    },
    cover: (items: string[]) => {
      if (!cellGuard.isCurrent()) {
        cellGuard.noteStale(`Blocked constraint coverage from timed-out cell #${cellGuard.epoch}.`)
        return
      }
      for (const covered of items) {
        for (const entry of session.taskConstraints) {
          if (coverMatchesConstraint(entry.text, covered)) entry.met = true
        }
      }
    },
    observe: (facts) => {
      if (!cellGuard.isCurrent()) return
      applyEvidence(facts)
    },
    snapshot: () => {
      if (session.taskConstraints.length === 0) return null
      // Page-backed evidence (an applied filter / URL param) counts as met;
      // an agent cover alone no longer does when the page contradicts it.
      const contradicted = (entry: typeof session.taskConstraints[number]) => entry.evidence?.invalidated || entry.evidence?.kind === 'search-only' || entry.evidence?.kind === 'filter-available' || entry.evidence?.kind === 'approximate'
      const unmet = session.taskConstraints
        .filter((entry) => !(entry.met && !contradicted(entry)) && entry.evidence?.kind !== 'filter')
        .map((entry) => entry.text)
      const observed = session.taskConstraints.filter((entry) => entry.evidence)
      const pageEvidence = observed.length
        ? {
            filter: observed.filter((entry) => entry.evidence?.kind === 'filter' && !entry.evidence.historical).map((entry) => entry.text),
            historicalFilter: observed.filter((entry) => entry.evidence?.historical).map((entry) => ({ constraint: entry.text, via: entry.evidence?.via, scope: entry.evidence?.scope })),
            searchOnly: observed.filter((entry) => entry.evidence?.kind === 'search-only').map((entry) => entry.text),
            filterAvailable: observed.filter((entry) => entry.evidence?.kind === 'filter-available').map((entry) => entry.text),
            approximate: observed.filter((entry) => entry.evidence?.kind === 'approximate').map((entry) => entry.text),
            unobserved: observed.filter((entry) => entry.evidence?.kind === 'unobserved').map((entry) => entry.text),
            weak: observed
              .filter((entry) => contradicted(entry))
              .map((entry) => ({ constraint: entry.text, evidence: entry.evidence?.via ? `${entry.evidence.kind} (${entry.evidence.via})` : String(entry.evidence?.kind) })),
          }
        : undefined
      return { total: session.taskConstraints.length, met: session.taskConstraints.length - unmet.length, unmet, ...(pageEvidence ? { pageEvidence } : {}) }
    },
  }
}
