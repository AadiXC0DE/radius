import { redactDiagnosticText } from '@inspector/observability'
import type {
  NativeBrowserShellCommandResult,
  NativeBrowserShellIntent,
} from '@shared/native-shell/contracts'
import type {
  closeDiagnosticError,
  readNativeCloseDiagnostics,
  summarizeCloseShell,
  TabCloseAttemptDiagnostic,
} from '../tabs/runtime/tab-close-diagnostics'

export function isNativeTabCloseIntent(intent: NativeBrowserShellIntent): boolean {
  return intent.action === 'close-tab' || intent.action === 'close-split-cell' ||
    (intent.action === 'tab-command' && intent.command === 'close') ||
    (intent.action === 'group-command' && intent.command === 'close-group')
}

export function summarizeNativeCommand(intent: NativeBrowserShellIntent) {
  return {
    commandId: intent.commandId,
    action: intent.action,
    command: 'command' in intent ? intent.command : undefined,
    tabId: 'tabId' in intent ? intent.tabId : undefined,
    groupId: 'groupId' in intent ? intent.groupId : undefined,
    cellId: 'cellId' in intent ? intent.cellId : undefined,
    sourceRevision: intent.sourceRevision,
    sourceNativeRevision: intent.sourceNativeRevision,
    sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision,
  }
}

export type NativeTabCloseCommandTrace = ReturnType<typeof summarizeNativeCommand> & {
  receivedAt: number
  status: string
}

export type NativeTabCloseFailure = {
  schemaVersion: 1
  shellId: string
  command: NativeTabCloseCommandTrace
  result: NativeBrowserShellCommandResult
  durationMs: number
  before: ReturnType<typeof summarizeCloseShell>
  after: ReturnType<typeof summarizeCloseShell> | null
  error?: ReturnType<typeof closeDiagnosticError>
  recentCommands: NativeTabCloseCommandTrace[]
  closeAttemptSequenceAtDispatch: number
  closeAttempts: TabCloseAttemptDiagnostic[]
  native?: ReturnType<typeof readNativeCloseDiagnostics>
}

function aliasFailureGroupIds(failure: NativeTabCloseFailure): NativeTabCloseFailure {
  // Renderer group IDs may embed URI-encoded project paths. Use one local map
  // for the entire event so comparisons survive without sending those IDs or
  // a reversible alias dictionary. Native numeric group IDs are a separate namespace.
  const aliases = new Map<string, string>()
  const alias = (id: string): string => {
    let value = aliases.get(id)
    if (value === undefined) {
      value = `group-${aliases.size + 1}`
      aliases.set(id, value)
    }
    return value
  }
  const command = (value: NativeTabCloseCommandTrace): NativeTabCloseCommandTrace => ({
    ...value,
    groupId: typeof value.groupId === 'string' ? alias(value.groupId) : value.groupId,
  })
  const state = (value: NativeTabCloseFailure['before']): NativeTabCloseFailure['before'] => ({
    ...value,
    groups: value.groups.map((group) => ({ ...group, id: alias(group.id) })),
    targets: value.targets.map((target) => ({ ...target, groupIds: target.groupIds.map(alias) })),
  })
  return {
    ...failure,
    command: command(failure.command),
    before: state(failure.before),
    after: failure.after ? state(failure.after) : null,
    recentCommands: failure.recentCommands.map(command),
  }
}

/** Same budget the serializer enforces; the attachment is never cut shorter than the report. */
const DIAGNOSTICS_MAX_CHARS = 64_000
export const TAB_CLOSE_DIAGNOSTICS_ATTACHMENT = 'tab-close-diagnostics.json'

/**
 * The attempt that refused this command. Its attempts start after dispatch and before the
 * acknowledgement; a later or overlapping close (a queued duplicate, another command) is
 * history, not the cause. A command can start several attempts (a group close), so the
 * first one that did not close is the refusal; fall back to the first of them.
 */
function closeAttemptForCommand(failure: NativeTabCloseFailure) {
  const acknowledgedAt = failure.command.receivedAt + failure.durationMs
  const tabId = failure.command.tabId
  const owned = failure.closeAttempts.filter((attempt) => (
    attempt.sequence > failure.closeAttemptSequenceAtDispatch &&
    attempt.startedAt <= acknowledgedAt &&
    (tabId === undefined || attempt.tabIds.includes(tabId))
  ))
  return owned.find((attempt) => attempt.status !== 'closed' && attempt.status !== 'pending') ?? owned[0]
}

/**
 * The three facts that say which close step refused, as tags. Sentry cuts every string in
 * `extra` to 1,024 characters (SDK maxValueLength and the shared sanitizer), which used to
 * drop these from the end of the serialized report on every event.
 */
export function closeFailureFacts(failure: NativeTabCloseFailure) {
  const attempt = closeAttemptForCommand(failure)
  const handles = attempt?.handles
  const handle = !attempt ? 'no-attempt'
    : handles === undefined ? 'not-resolved'
    : handles.length === 0 ? 'missing'
    : handles.some((entry) => 'unavailable' in entry || entry.destroyed) ? 'destroyed'
    : 'live'
  const native = failure.native
  const tabId = failure.command.tabId
  let nativeListsTab = 'unknown'
  // Unreadable native authority carries only `error`; a capped id list cannot prove absence.
  const ids = native && 'orderedTabIds' in native ? native.orderedTabIds : undefined
  const count = native && 'tabCount' in native ? native.tabCount : undefined
  if (tabId !== undefined && Array.isArray(ids)) {
    if (ids.includes(tabId)) nativeListsTab = 'yes'
    else if (typeof count === 'number' && ids.length >= count) nativeListsTab = 'no'
  }
  return {
    closeStatus: attempt?.status ?? 'no-attempt',
    closePhase: attempt?.phase ?? 'none',
    closePath: attempt?.path ?? 'none',
    closeHandle: handle,
    nativeListsTab,
  }
}

/** Longest single string kept in the attachment (error stacks run to a few thousand). */
const DIAGNOSTIC_STRING_MAX_CHARS = 8_000

/**
 * Attachments skip beforeSend, so redact here. Redact each string value, never the
 * serialized JSON: the patterns do not stop at quotes and would break the document.
 */
function stringifyRedacted(report: unknown): string {
  return JSON.stringify(report, (_key, value: unknown) => (
    typeof value === 'string' ? redactDiagnosticText(value, DIAGNOSTIC_STRING_MAX_CHARS) : value
  ))
}

function serializeFailure(failure: NativeTabCloseFailure): string {
  // Stay comfortably below Sentry's event limit even for very large groups or
  // repeated long exception stacks. Preserve this command's snapshots first.
  const report = {
    ...aliasFailureGroupIds(failure), closeAttempts: [...failure.closeAttempts],
    omittedCloseAttempts: 0, structureTruncated: false,
  }
  let serialized = stringifyRedacted(report)
  while (serialized.length > DIAGNOSTICS_MAX_CHARS && report.closeAttempts.length > 1) {
    report.closeAttempts.shift()
    report.omittedCloseAttempts++
    serialized = stringifyRedacted(report)
  }
  if (serialized.length > DIAGNOSTICS_MAX_CHARS) {
    const compact = (state: NativeTabCloseFailure['before']) => ({
      ...state,
      tabsTruncated: true,
      tabs: state.tabs.slice(0, 10),
      targets: state.targets.slice(0, 10),
      groups: state.groups.slice(0, 10),
      layout: { ...state.layout, slots: state.layout.slots.slice(0, 10) },
    })
    report.structureTruncated = true
    report.before = compact(report.before)
    report.after = report.after ? compact(report.after) : null
    serialized = stringifyRedacted(report)
  }
  return serialized
}

export function nativeTabCloseFailureEvent(failure: NativeTabCloseFailure) {
  const facts = closeFailureFacts(failure)
  return {
    // Unique message prevents SDK consecutive-event deduplication. The explicit
    // fingerprint still groups every occurrence into the same actionable issue.
    message: `Native tab close failed (${failure.command.commandId})`,
    level: 'error' as const,
    fingerprint: ['radius-native-tab-close-failure'],
    tags: {
      component: 'native-tab-sidebar',
      operation: failure.command.action,
      command: failure.command.command ?? failure.command.action,
      status: failure.result.status,
      closeStatus: facts.closeStatus,
      closeHandle: facts.closeHandle,
      nativeListsTab: facts.nativeListsTab,
    },
    extra: {
      commandId: failure.command.commandId,
      shellId: failure.shellId,
      popupMessage: failure.result.message,
      closePhase: facts.closePhase,
      closePath: facts.closePath,
      diagnosticsAttachment: TAB_CLOSE_DIAGNOSTICS_ATTACHMENT,
    },
  }
}

/**
 * The full report, sent as an event attachment: attachments are not subject to Sentry's
 * per-value limit. They also skip beforeSend, so serializeFailure redacts every string
 * value. Every field was already an explicit projection (no titles, URLs or project paths).
 */
export function nativeTabCloseFailureAttachment(failure: NativeTabCloseFailure) {
  return {
    filename: TAB_CLOSE_DIAGNOSTICS_ATTACHMENT,
    contentType: 'application/json',
    data: serializeFailure(failure),
  }
}
