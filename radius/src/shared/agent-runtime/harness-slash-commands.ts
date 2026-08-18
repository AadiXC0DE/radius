/**
 * Slash commands a harness elevates into Radius's composer `/` popup.
 *
 * Commands ride the harness runtime catalog (`AgentHarnessRuntimeProviderRuntimeCatalog.commands`),
 * so they reach the renderer over the same settings-preferences → snapshot
 * pipe as models, refresh with `models.fetch`, and work for any harness —
 * bundled or third-party — without renderer changes. A harness declares them
 * in its shared catalog factory, its manifest `runtimeCatalog`, or the
 * `commands.list()` extension facet (which wins when present).
 *
 * Curation happens at the source: a harness returns only the commands Radius
 * should know about. CLI commands that only make sense in the harness's own
 * TUI (login, config, mcp pickers) must not be declared here.
 */

export type AgentHarnessSlashCommandSource = 'built-in' | 'user' | 'project' | 'plugin' | (string & {})

/**
 * `listed` (default) surfaces the command in the `/` popup. `unlisted` keeps
 * it out of the popup while still documenting that the harness accepts it as
 * message text when typed by hand.
 */
export type AgentHarnessSlashCommandVisibility = 'listed' | 'unlisted'

/**
 * What selecting the command does.
 *
 * - `passthrough` (default): the command is plain message text on the wire —
 *   the harness CLI recognizes it, not Radius. `invoke` picks the composer UX:
 *   `immediate` dispatches `/name` as its own turn on select; `composed`
 *   inserts `/name ` so the user can append arguments before sending. When
 *   `invoke` is omitted, commands with an `argumentHint` compose and the rest
 *   dispatch immediately.
 * - `radius-ui`: the command is backed by a dedicated Radius affordance named by
 *   `affordance`. A renderer only surfaces it when it has a handler registered
 *   for that affordance — an older renderer silently hides commands it cannot
 *   drive instead of degrading them to raw text.
 */
export type AgentHarnessSlashCommandHandling =
  | { kind: 'passthrough'; invoke?: 'immediate' | 'composed' }
  | { kind: 'radius-ui'; affordance: string }

export type AgentHarnessSlashCommand = {
  /** Canonical name without the leading slash, e.g. 'compact'. */
  name: string
  description?: string
  /** Argument placeholder shown after the name, e.g. '[instructions]'. */
  argumentHint?: string
  source?: AgentHarnessSlashCommandSource
  visibility?: AgentHarnessSlashCommandVisibility
  handling?: AgentHarnessSlashCommandHandling
}

export const DEFAULT_AGENT_HARNESS_SLASH_COMMAND_HANDLING: AgentHarnessSlashCommandHandling = {
  kind: 'passthrough',
}

/** Message text the command puts on the wire. */
export function slashCommandSendText(command: Pick<AgentHarnessSlashCommand, 'name'>): string {
  return `/${command.name}`
}

/** Composer UX for a passthrough command; see AgentHarnessSlashCommandHandling. */
export function slashCommandInvokeMode(command: AgentHarnessSlashCommand): 'immediate' | 'composed' {
  const handling = command.handling ?? DEFAULT_AGENT_HARNESS_SLASH_COMMAND_HANDLING
  if (handling.kind !== 'passthrough') return 'immediate'
  return handling.invoke ?? (command.argumentHint ? 'composed' : 'immediate')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function normalizeVisibility(value: unknown): AgentHarnessSlashCommandVisibility | undefined {
  return value === 'listed' || value === 'unlisted' ? value : undefined
}

function normalizeHandling(value: unknown): AgentHarnessSlashCommandHandling | undefined | null {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) return null
  if (value.kind === 'passthrough') {
    const invoke = value.invoke === 'immediate' || value.invoke === 'composed' ? value.invoke : undefined
    return { kind: 'passthrough', ...(invoke ? { invoke } : {}) }
  }
  if (value.kind === 'radius-ui') {
    const affordance = optionalString(value.affordance)
    // A radius-ui command without an affordance id can never be driven — drop
    // the whole command rather than degrading it to raw text.
    return affordance ? { kind: 'radius-ui', affordance } : null
  }
  return null
}

function normalizeSlashCommand(value: unknown): AgentHarnessSlashCommand | null {
  if (!isRecord(value)) return null
  const rawName = optionalString(value.name)
  if (!rawName) return null
  const name = rawName.replace(/^\/+/, '')
  if (!name) return null
  const handling = normalizeHandling(value.handling)
  if (handling === null) return null
  const description = optionalString(value.description)
  const argumentHint = optionalString(value.argumentHint)
  const source = optionalString(value.source)
  const visibility = normalizeVisibility(value.visibility)
  return {
    name,
    ...(description ? { description } : {}),
    ...(argumentHint ? { argumentHint } : {}),
    ...(source ? { source } : {}),
    ...(visibility ? { visibility } : {}),
    ...(handling ? { handling } : {}),
  }
}

/**
 * Normalize an untrusted `commands` payload (manifest YAML, settings
 * preferences, snapshot JSON). Malformed entries are dropped; duplicate names
 * keep the first declaration.
 */
export function normalizeAgentHarnessSlashCommands(
  value: unknown,
): readonly AgentHarnessSlashCommand[] | undefined {
  if (!Array.isArray(value)) return undefined
  const byName = new Map<string, AgentHarnessSlashCommand>()
  for (const entry of value) {
    const command = normalizeSlashCommand(entry)
    if (command && !byName.has(command.name)) byName.set(command.name, command)
  }
  return byName.size > 0 ? [...byName.values()] : undefined
}

/**
 * The commands a composer may surface in its `/` popup: listed commands whose
 * handling this renderer can honor. `radius-ui` commands are included only when
 * their affordance is in `supportedAffordances` — hiding beats mis-handling.
 */
export function composerVisibleSlashCommands(
  commands: readonly AgentHarnessSlashCommand[] | undefined,
  supportedAffordances: ReadonlySet<string>,
): AgentHarnessSlashCommand[] {
  if (!commands?.length) return []
  return commands.filter((command) => {
    if ((command.visibility ?? 'listed') !== 'listed') return false
    const handling = command.handling ?? DEFAULT_AGENT_HARNESS_SLASH_COMMAND_HANDLING
    return handling.kind !== 'radius-ui' || supportedAffordances.has(handling.affordance)
  })
}
