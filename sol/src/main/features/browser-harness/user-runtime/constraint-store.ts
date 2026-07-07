import type { ConstraintStore } from './facades/verify.ts'
import type { BrowserRunSession } from './sandbox/session.ts'
import type { CellGuard } from './cell-guard.ts'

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
        const needle = covered.toLowerCase()
        for (const entry of session.taskConstraints) {
          const text = entry.text.toLowerCase()
          if (text === needle || text.includes(needle) || needle.includes(text)) entry.met = true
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
