import type { BrowserRunVerificationEntry } from './facades/verify.ts'
import type { ConstraintStore } from './facades/verify.ts'
import { staleCellRefusal, type CellGuard } from './cell-guard.ts'

/**
 * Per-session gate that lets a failed *decisive* checkpoint veto an
 * end-of-turn `browser.tabs.release()` once, so the agent cannot tear the page
 * down and stop on red. The agent can still force the release by calling it
 * again (the veto is one-shot), keeping a genuinely stuck tab releasable.
 * `decisivePassed` tracks whether a green decisive checkpoint currently
 * stands, so the first release is gated on verification coverage, not just
 * redness; `gateSatisfied` marks that one release has been negotiated this
 * turn, letting cleanup releases of remaining tabs flow freely.
 */
export type ReleaseGuardState = {
  decisiveFailed: boolean
  releaseDeferred: boolean
  decisivePassed: boolean
  gateSatisfied: boolean
}

export function resetReleaseGuard(guard: ReleaseGuardState): void {
  guard.decisiveFailed = false
  guard.releaseDeferred = false
  guard.decisivePassed = false
  guard.gateSatisfied = false
}

/**
 * Folds a recorded checkpoint into the gate: a green decisive checkpoint
 * supersedes an earlier red and stands the guard down; a red one arms it.
 */
export function applyCheckpointToReleaseGuard(
  guard: ReleaseGuardState,
  entry: BrowserRunVerificationEntry,
): void {
  if (!entry.decisive) return
  if (entry.ok) {
    guard.decisiveFailed = false
    guard.decisivePassed = true
  } else {
    guard.decisiveFailed = true
    guard.decisivePassed = false
  }
}

// Escape hatch: the gate must not train the model to bluff past it — an
// honestly-reported partial with a stated blocker is a legitimate exit.
const RELEASE_GATE_ESCAPE_HATCH =
  ' If a requirement is genuinely blocked or does not exist on this site, do not force a weaker claim past this check — state the blocker explicitly in a checkpoint note and in your final answer, then call release again; a verified partial with a stated blocker beats an overclaimed success.'

function releaseGateReason(guard: ReleaseGuardState, unmetConstraints: string[]): string {
  const unmetNote = unmetConstraints.length > 0
    ? ` Your declared constraint checklist still has UNMET entries: ${unmetConstraints.map((item) => JSON.stringify(item)).join(', ')}.`
    : ''
  const core = guard.decisiveFailed
    ? 'A decisive checkpoint failed in this run, so the page was NOT released. Resolve the failing assertions and re-verify before releasing. Call release again to force it.'
    : !guard.decisivePassed
      ? 'The page was NOT released: no decisive checkpoint has been recorded. Re-read the task statement word by word and record a decisive tab.checkpoint whose assertions cover every constraint and qualifier in it — exact item names, filters, superlatives, and the specific facts or values requested (assert scraped values with toContainText or state them in the claim). Then call release again.'
      : 'Final check — the page was NOT released yet. Re-read the task statement word by word: does a passing assertion cover every constraint and qualifier — exact item names, filters, superlatives, and each requested fact or value, including values you scraped rather than saw on-page? If anything is uncovered, record a decisive checkpoint for it now, then call release again. If everything is covered, call release again to proceed.'
  return core + unmetNote + RELEASE_GATE_ESCAPE_HATCH
}

/**
 * Wraps `browser.tabs.release` with the verification gate (and the stale-cell
 * fence). The first release of a turn is always deferred once, with a message
 * keyed to the verification state — forcing the model to confront the task
 * text and its ledger at teardown, the moment it has stopped re-reading the
 * task, instead of ending the turn on "I saw the answer".
 */
export function installReleaseGate(args: {
  tabs: Record<string, unknown> & { release?: (input?: unknown) => Promise<unknown> }
  releaseGuard: ReleaseGuardState
  cellGuard?: CellGuard
  constraintStore?: ConstraintStore
  onReleaseDeferred?: (reason: string) => void
}): void {
  const { tabs, releaseGuard, cellGuard, constraintStore, onReleaseDeferred } = args
  if (typeof tabs.release !== 'function') return
  const realRelease = tabs.release.bind(tabs)
  tabs.release = async (input?: unknown) => {
    if (cellGuard && !cellGuard.isCurrent()) {
      cellGuard.noteStale(`Blocked browser.tabs.release from timed-out cell #${cellGuard.epoch}.`)
      return staleCellRefusal('browser.tabs.release')
    }
    // One verification cycle per turn: once the primary release has been
    // negotiated, cleanup releases of remaining tabs are not re-gated.
    if (releaseGuard.gateSatisfied) {
      return realRelease(input)
    }
    if (!releaseGuard.releaseDeferred) {
      releaseGuard.releaseDeferred = true
      const reason = releaseGateReason(releaseGuard, constraintStore?.snapshot()?.unmet ?? [])
      onReleaseDeferred?.(reason)
      return {
        ok: false,
        released: false,
        releaseDeferred: true,
        reason,
      }
    }
    const released = await realRelease(input)
    // The tab is gone; stand the guard down so a future run in this session
    // does not inherit stale state. gateSatisfied stays up for the rest of
    // the turn so cleanup releases flow freely.
    releaseGuard.decisiveFailed = false
    releaseGuard.releaseDeferred = false
    releaseGuard.decisivePassed = false
    releaseGuard.gateSatisfied = true
    return released
  }
}
