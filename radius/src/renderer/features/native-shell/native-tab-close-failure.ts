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

function serializeFailure(failure: NativeTabCloseFailure): string {
  // Stay comfortably below Sentry's event limit even for very large groups or
  // repeated long exception stacks. Preserve this command's snapshots first.
  const report = {
    ...aliasFailureGroupIds(failure), closeAttempts: [...failure.closeAttempts],
    omittedCloseAttempts: 0, structureTruncated: false,
  }
  let serialized = JSON.stringify(report)
  while (serialized.length > 64_000 && report.closeAttempts.length > 1) {
    report.closeAttempts.shift()
    report.omittedCloseAttempts++
    serialized = JSON.stringify(report)
  }
  if (serialized.length > 64_000) {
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
    serialized = JSON.stringify(report)
  }
  return serialized
}

export function nativeTabCloseFailureEvent(failure: NativeTabCloseFailure) {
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
    },
    extra: {
      commandId: failure.command.commandId,
      shellId: failure.shellId,
      popupMessage: failure.result.message,
      // JSON preserves nested native results/layouts beyond Sentry's normal
      // object normalization depth. All fields were explicitly projected.
      diagnostics: serializeFailure(failure),
    },
  }
}
