/**
 * Canonical Event Grammar
 *
 * Sequencing contract for canonical Radius agent event streams: which event
 * orderings are legal, independent of which harness adapter produced them.
 * The schema types in canonical-radius-events.ts define the vocabulary; this
 * module defines the grammar, so an adapter bug like "a tool from a cancelled
 * turn keeps streaming into the next run" becomes a named violation instead
 * of a rendering glitch.
 *
 * Severity tiers reflect what the transcript reducer tolerates:
 * - 'error': unambiguously illegal orderings (streaming after the turn
 *   completed, duplicate terminals, deltas after an item completed, seq
 *   regressions). These have all caused real chat-surface bugs.
 * - 'warning': tolerated by the reducer but suspicious (orphan completions,
 *   tools left dangling at turn end, unresolved permissions). Adapters
 *   legitimately emit some of these on resume/abort paths, so they are
 *   surfaced without failing conformance.
 *
 * Works over full CanonicalRadiusAgentEvent streams (turnId/seq present) and
 * over adapter RuntimeAgentCanonicalEventInput streams (turnId/seq absent —
 * the stream is treated as a single turn scope, seq checks are skipped).
 * Lifecycle pairing only applies when an event carries a stable identity
 * (payload.toolId / payload.itemId / parentId), matching the reducer's own
 * keying; events without one are never flagged for pairing rules.
 */

import type { CanonicalRadiusEventStatus, RadiusAgentEventKind } from './canonical-radius-events'

export type CanonicalEventGrammarSeverity = 'error' | 'warning'

export type CanonicalEventGrammarRule =
  | 'stream-event-after-turn-completed'
  | 'duplicate-turn-completed'
  | 'delta-after-item-completed'
  | 'seq-regression'
  | 'orphan-item-completion'
  | 'dangling-tool-at-turn-completed'
  | 'orphan-permission-resolution'
  | 'unresolved-permission-at-turn-completed'

export interface CanonicalEventGrammarEvent {
  kind: RadiusAgentEventKind
  status?: CanonicalRadiusEventStatus
  seq?: number
  turnId?: string
  parentId?: string
  eventId?: string
  payload?: Record<string, unknown>
}

export interface CanonicalEventGrammarViolation {
  rule: CanonicalEventGrammarRule
  severity: CanonicalEventGrammarSeverity
  message: string
  eventIndex: number
  kind: RadiusAgentEventKind
  turnId?: string
  itemKey?: string
}

const STREAMING_KINDS: ReadonlySet<RadiusAgentEventKind> = new Set([
  'message.started',
  'message.delta',
  'message.completed',
  'reasoning.started',
  'reasoning.delta',
  'reasoning.completed',
  'tool.started',
  'tool.output.delta',
  'tool.completed',
  'turn.heartbeat',
])

const PERMISSION_RESOLUTION_KINDS: ReadonlySet<RadiusAgentEventKind> = new Set([
  'permission.resolved',
  'permission.expired',
  'permission.cancelled',
])

type ItemFamily = 'tool' | 'message' | 'reasoning'
type ItemPhase = 'started' | 'completed'

interface TurnScope {
  completedAtIndex: number | null
  lastSeq: number | null
  itemPhases: Map<string, ItemPhase>
  openPermissions: Set<string>
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function itemFamilyForKind(kind: RadiusAgentEventKind): ItemFamily | null {
  if (kind.startsWith('tool.')) return 'tool'
  if (kind.startsWith('message.')) return 'message'
  if (kind.startsWith('reasoning.')) return 'reasoning'
  return null
}

/**
 * Stable identity for lifecycle pairing, mirroring the transcript reducer:
 * tools key on payload.toolId, message/reasoning segments on payload.itemId,
 * both falling back to parentId. No eventId fallback — a synthetic per-event
 * id cannot pair a started with its completed.
 */
function itemKeyForEvent(event: CanonicalEventGrammarEvent, family: ItemFamily): string | null {
  const payloadId = family === 'tool'
    ? stringField(event.payload?.toolId)
    : stringField(event.payload?.itemId)
  const identity = payloadId ?? stringField(event.parentId)
  return identity ? `${family}:${identity}` : null
}

function permissionKeyForEvent(event: CanonicalEventGrammarEvent): string | null {
  return stringField(event.payload?.permissionId)
    ?? stringField(event.parentId)
    ?? null
}

export class CanonicalEventGrammarValidator {
  private readonly turnScopes = new Map<string, TurnScope>()
  private eventIndex = -1

  observe(event: CanonicalEventGrammarEvent): CanonicalEventGrammarViolation[] {
    this.eventIndex += 1
    const violations: CanonicalEventGrammarViolation[] = []
    const turnKey = event.turnId ?? ''
    const scope = this.scopeFor(turnKey)
    const report = (
      rule: CanonicalEventGrammarRule,
      severity: CanonicalEventGrammarSeverity,
      message: string,
      itemKey?: string,
    ): void => {
      violations.push({
        rule,
        severity,
        message,
        eventIndex: this.eventIndex,
        kind: event.kind,
        ...(event.turnId ? { turnId: event.turnId } : {}),
        ...(itemKey ? { itemKey } : {}),
      })
    }

    if (typeof event.seq === 'number') {
      if (scope.lastSeq !== null && event.seq <= scope.lastSeq) {
        report(
          'seq-regression',
          'error',
          `seq ${event.seq} does not advance past ${scope.lastSeq} within the turn`,
        )
      }
      scope.lastSeq = event.seq
    }

    if (scope.completedAtIndex !== null && STREAMING_KINDS.has(event.kind)) {
      report(
        'stream-event-after-turn-completed',
        'error',
        `${event.kind} arrived after turn.completed (event ${scope.completedAtIndex}) in the same turn`,
      )
    }

    if (event.kind === 'turn.completed') {
      if (scope.completedAtIndex !== null) {
        report(
          'duplicate-turn-completed',
          'error',
          `turn.completed already seen at event ${scope.completedAtIndex}`,
        )
      } else {
        scope.completedAtIndex = this.eventIndex
        for (const [itemKey, phase] of scope.itemPhases) {
          if (phase === 'started' && itemKey.startsWith('tool:')) {
            report(
              'dangling-tool-at-turn-completed',
              'warning',
              `${itemKey} started but never completed before turn.completed`,
              itemKey,
            )
          }
        }
        for (const permissionKey of scope.openPermissions) {
          report(
            'unresolved-permission-at-turn-completed',
            'warning',
            `permission ${permissionKey} requested but never resolved before turn.completed`,
            permissionKey,
          )
        }
      }
      return violations
    }

    if (event.kind === 'transcript.retracted' && Array.isArray(event.payload?.targets)) {
      for (const target of event.payload.targets) {
        if (target && typeof target.kind === 'string' && typeof target.id === 'string') scope.itemPhases.delete(`${target.kind}:${target.id}`)
      }
    }
    const family = itemFamilyForKind(event.kind)
    if (family) {
      const itemKey = itemKeyForEvent(event, family)
      if (itemKey) {
        const phase = scope.itemPhases.get(itemKey)
        if (event.kind.endsWith('.started')) {
          scope.itemPhases.set(itemKey, 'started')
        } else if (event.kind.endsWith('.completed')) {
          if (phase === undefined) {
            report(
              'orphan-item-completion',
              'warning',
              `${event.kind} for ${itemKey} without a preceding started or delta event`,
              itemKey,
            )
          }
          scope.itemPhases.set(itemKey, 'completed')
        } else if (phase === 'completed') {
          report(
            'delta-after-item-completed',
            'error',
            `${event.kind} for ${itemKey} after that item already completed`,
            itemKey,
          )
        } else if (phase === undefined) {
          // Adapters legally open message/reasoning segments with a bare
          // delta (codex emits no message.started); the delta establishes
          // the item so its later completion is not an orphan.
          scope.itemPhases.set(itemKey, 'started')
        }
      }
    }

    if (event.kind === 'permission.requested') {
      const permissionKey = permissionKeyForEvent(event)
      if (permissionKey) scope.openPermissions.add(permissionKey)
    } else if (PERMISSION_RESOLUTION_KINDS.has(event.kind)) {
      const permissionKey = permissionKeyForEvent(event)
      if (permissionKey) {
        if (!scope.openPermissions.delete(permissionKey)) {
          report(
            'orphan-permission-resolution',
            'warning',
            `${event.kind} for ${permissionKey} without a preceding permission.requested`,
            permissionKey,
          )
        }
      }
    }

    return violations
  }

  /**
   * End-of-stream hook. A stream may legally end without turn.completed
   * (aborts, crashes mid-turn), so nothing is flagged here today; the hook
   * exists so stream owners can call one shape now and gain end-of-stream
   * rules without changing call sites.
   */
  finish(): CanonicalEventGrammarViolation[] {
    return []
  }

  private scopeFor(turnKey: string): TurnScope {
    let scope = this.turnScopes.get(turnKey)
    if (!scope) {
      scope = {
        completedAtIndex: null,
        lastSeq: null,
        itemPhases: new Map(),
        openPermissions: new Set(),
      }
      this.turnScopes.set(turnKey, scope)
    }
    return scope
  }
}

export function validateCanonicalEventStream(
  events: readonly CanonicalEventGrammarEvent[],
): CanonicalEventGrammarViolation[] {
  const validator = new CanonicalEventGrammarValidator()
  const violations: CanonicalEventGrammarViolation[] = []
  for (const event of events) {
    violations.push(...validator.observe(event))
  }
  violations.push(...validator.finish())
  return violations
}

export function canonicalEventGrammarErrors(
  violations: readonly CanonicalEventGrammarViolation[],
): CanonicalEventGrammarViolation[] {
  return violations.filter((violation) => violation.severity === 'error')
}
