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
/**
 * How the first `browser.tabs.release` of a turn is gated.
 *   full       defer the first release unconditionally (the original "Final check")
 *   veto-only  defer while a decisive checkpoint is red or page evidence is weak
 *   off        never defer (default)
 * The unconditional deferral was measured on a 50-task fleet run: it fired on
 * 50/50 tasks, produced zero additional checkpoints (49 immediate re-releases),
 * and cost two turns per task. Both gated modes remain
 * selectable for A/B reruns via RADIUS_HARNESS_RELEASE_GATE.
 */
export type ReleaseGateMode = 'full' | 'veto-only' | 'off'

export function resolveReleaseGateMode(env: NodeJS.ProcessEnv = process.env): ReleaseGateMode {
  const raw = env.RADIUS_HARNESS_RELEASE_GATE?.trim().toLowerCase()
  if (raw === 'full' || raw === 'off' || raw === 'veto-only') return raw
  // Default OFF since 2026-10-07: across fleet-250-1006 and the two fleet-fvs
  // reruns the deferral never changed behaviour (decisive checkpoints passed in
  // 38/40 judged failures; 0/4 page-evidence vetoes were acted on — the agent
  // released again) and it cost a model turn per task. `full` and `veto-only`
  // stay selectable for A/B reruns via RADIUS_HARNESS_RELEASE_GATE.
  return 'off'
}

export type ReleaseGuardState = {
  decisiveFailed: boolean
  releaseDeferred: boolean
  decisivePassed: boolean
  gateSatisfied: boolean
  /**
   * The page-state final check already told the model once this turn (at the
   * cell that recorded a green decisive checkpoint) that its constraints are
   * not page-backed. One-shot like `releaseDeferred`; an explicit release that
   * follows is not vetoed a second time for the same reason.
   */
  finalCheckIssued?: boolean
}

export function resetReleaseGuard(guard: ReleaseGuardState): void {
  guard.decisiveFailed = false
  guard.releaseDeferred = false
  guard.decisivePassed = false
  guard.gateSatisfied = false
  guard.finalCheckIssued = false
}

export type FinalCheckNotice = { blocked: true; reason: string; weak: Array<{ constraint: string; evidence: string }> }

/**
 * The release gate's page-state veto, evaluated without a release call.
 *
 * Tabs under agent control are released by the host when the turn ends, so
 * the agent no longer spends a cell on `browser.tabs.release` (50 of 804 cells
 * in the Oct 6 2026 rerun were release-only; the veto fired on 3 of 50 tasks).
 * The veto still has to reach the model while it can act on it: call this at
 * the end of a cell that recorded a green decisive checkpoint — the moment the
 * agent is about to stop — with the constraint store already folded over fresh
 * page facts. Returns the notice once per turn when a constraint is covered
 * only by a search term, an unapplied facet or an approximate range (`veto-only`
 * and `full`), or null when the page backs the checklist or the mode is `off`.
 */
export function evaluateFinalCheck(args: {
  releaseGuard: ReleaseGuardState
  constraintStore?: ConstraintStore | null
  mode?: ReleaseGateMode
}): FinalCheckNotice | null {
  const { releaseGuard, constraintStore } = args
  const mode = args.mode ?? resolveReleaseGateMode()
  if (mode === 'off' || !constraintStore) return null
  if (releaseGuard.finalCheckIssued || releaseGuard.releaseDeferred || releaseGuard.gateSatisfied) return null
  const snapshot = constraintStore.snapshot()
  const weak = snapshot?.pageEvidence?.weak ?? []
  if (weak.length === 0) return null
  releaseGuard.finalCheckIssued = true
  return { blocked: true, reason: releaseGateReason(releaseGuard, snapshot?.unmet ?? [], weak), weak }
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

function weakEvidenceReason(weak: Array<{ constraint: string; evidence: string }>): string {
  const items = weak.slice(0, 6).map((entry) => `${JSON.stringify(entry.constraint)} — ${entry.evidence}`).join('; ')
  const approximate = weak.filter((entry) => entry.evidence.startsWith('approximate'))
  const rangeNudge = approximate.length
    ? ` The applied range does not match the requested one for ${approximate.map((entry) => JSON.stringify(entry.constraint)).join(', ')}: a wider or narrower preset bucket does not count. Use the site's custom min/max fields (tab.radiuswright.setRange({ minField, maxField, min, max, apply })) or the preset whose numbers equal the request, then confirm the exact numbers in observed.appliedFilters or the URL.`
    : ''
  const available = weak.filter((entry) => entry.evidence.startsWith('filter-available'))
  const facetNudge = available.length
    ? ` A matching facet is visible and unapplied (${available.map((entry) => entry.evidence.replace(/^filter-available \(|\)$/g, '')).join('; ')}) — open it and apply the option.`
    : ''
  return `The page was NOT released: the page state does not back these constraints as filters: ${items}.${rangeNudge}${facetNudge} A constraint the site exposes as a filter counts only when the filter is applied and shows in observed.appliedFilters or the URL — a search-box term or a matching item does not. Apply the filter, confirm it in observed.appliedFilters, then release. If the site truly has no such filter, say so in your final answer and release again.`
}

function releaseGateReason(guard: ReleaseGuardState, unmetConstraints: string[], weak: Array<{ constraint: string; evidence: string }> = []): string {
  const unmetNote = unmetConstraints.length > 0
    ? ` Your declared constraint checklist still has UNMET entries: ${unmetConstraints.map((item) => JSON.stringify(item)).join(', ')}.`
    : ''
  if (!guard.decisiveFailed && weak.length > 0) return weakEvidenceReason(weak) + unmetNote + RELEASE_GATE_ESCAPE_HATCH
  const core = guard.decisiveFailed
    ? 'A decisive checkpoint failed in this run, so the page was NOT released. Resolve the failing assertions and re-verify before releasing. Call release again to force it.'
    : !guard.decisivePassed
      ? 'The page was NOT released: no decisive checkpoint has been recorded. Re-read the task statement word by word and record a decisive tab.checkpoint whose assertions cover every constraint and qualifier in it — exact item names, filters, superlatives, and specific facts. Verify table values with toHaveTableCell({row, column}, expected), including relevant exceptions. Text presence alone does not verify relationships or viewport visibility. Then call release again.'
      : 'Final check — the page was NOT released yet. Re-read the task statement word by word: does a passing assertion cover every constraint and qualifier — exact item names, filters, superlatives, and each requested fact or value, including values you scraped rather than saw on-page? If anything is uncovered, record a decisive checkpoint for it now, then call release again. If everything is covered, call release again to proceed.'
  return core + unmetNote + RELEASE_GATE_ESCAPE_HATCH
}

/**
 * Wraps `browser.tabs.release` with the verification gate (and the stale-cell
 * fence). Gated modes can defer the first release once, with a message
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
  mode?: ReleaseGateMode
  /** Fresh page facts at release time (bounded by the caller); folded into the constraint store before the gate decides. */
  observePage?: () => Promise<Record<string, unknown> | undefined>
}): void {
  const { tabs, releaseGuard, cellGuard, constraintStore, onReleaseDeferred, observePage } = args
  const mode = args.mode ?? resolveReleaseGateMode()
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
    // Page-state veto: a constraint covered only by the search query, or with a
    // matching facet visible but unapplied, is the judges' top rejection. Read
    // the page now (the release usually sits in the final action cell) and
    // defer once so the agent applies the filter instead of asserting it.
    let weak: Array<{ constraint: string; evidence: string }> = []
    if (mode !== 'off' && constraintStore && !releaseGuard.releaseDeferred && !releaseGuard.finalCheckIssued) {
      if (observePage) {
        try { constraintStore.observe(await observePage()) } catch { /* evidence is best-effort */ }
      }
      weak = constraintStore.snapshot()?.pageEvidence?.weak ?? []
    }
    // A final-check notice already delivered this turn counts as the one
    // deferral: the model has seen the reason, so an explicit release now
    // goes through instead of being vetoed twice for the same page state.
    const shouldDefer = mode === 'full' || (mode === 'veto-only' && (releaseGuard.decisiveFailed || weak.length > 0))
    if (shouldDefer && !releaseGuard.releaseDeferred && (!releaseGuard.finalCheckIssued || releaseGuard.decisiveFailed)) {
      releaseGuard.releaseDeferred = true
      const reason = releaseGateReason(releaseGuard, constraintStore?.snapshot()?.unmet ?? [], weak)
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
