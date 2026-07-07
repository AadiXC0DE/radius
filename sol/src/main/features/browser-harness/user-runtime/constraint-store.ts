import type { ConstraintStore } from './facades/verify.ts'
import type { BrowserRunSession } from './sandbox/session.ts'
import type { CellGuard } from './cell-guard.ts'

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
): ConstraintStore {
  return {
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
    snapshot: () => {
      if (session.taskConstraints.length === 0) return null
      const unmet = session.taskConstraints.filter((entry) => !entry.met).map((entry) => entry.text)
      return { total: session.taskConstraints.length, met: session.taskConstraints.length - unmet.length, unmet }
    },
  }
}
