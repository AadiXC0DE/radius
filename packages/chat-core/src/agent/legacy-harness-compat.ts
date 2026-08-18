import type { ToolKind, ToolMetadata } from './types'

/**
 * Legacy harness compatibility — the ONE quarantine for harness tool names.
 *
 * Before the ToolKind vocabulary grew row-semantics kinds (subagent,
 * compaction, skill, plan, question), host code recognized those rows by the
 * tool NAMES each harness happened to use. Journaled transcripts written in
 * that era carry no kind, so the names can't be deleted — but they live only
 * here, applied at the hydration chokepoint
 * (`projectCanonicalRadiusEventToAgentEvents`) and as the trailing fallback in
 * kind-first helpers. Live normalizers declare kinds directly; nothing new
 * may be added to these tables.
 *
 * @deprecated for new code — declare `ToolMetadata.kind` in the harness
 * normalizer instead.
 */
export const LEGACY_TOOL_NAME_TO_KIND: Readonly<Record<string, ToolKind>> = {
  // Subagents: Claude Code's `Agent` (SDK 0.3.x rename of `Task`), the old
  // SDK/Pi `Task`, and the `CursorAgent` name minted for Cursor task calls.
  task: 'subagent',
  agent: 'subagent',
  cursoragent: 'subagent',
  // Context compaction: Pi emits `PiCompaction`; Claude Code emits `Compaction`.
  picompaction: 'compaction',
  compaction: 'compaction',
  skill: 'skill',
  enterplanmode: 'plan',
  exitplanmode: 'plan',
  askuserquestion: 'question',
}

const ROW_SEMANTICS_KINDS: ReadonlySet<ToolKind> = new Set([
  'subagent',
  'compaction',
  'skill',
  'plan',
  'question',
])

/** Kind a legacy tool name maps to, or undefined for names not in the table. */
export function legacyToolKindForName(toolName: string | undefined): ToolKind | undefined {
  if (!toolName) return undefined
  return LEGACY_TOOL_NAME_TO_KIND[toolName.toLowerCase()]
}

/**
 * Legacy Explore-subagent detection for MINTED metadata only (journaled
 * events that predate ToolMetadata entirely): a `Task`/`Agent` spawned with
 * subagent_type "Explore" grouped into explore batches, and must keep doing
 * so when we mint metadata for it.
 */
function legacyExploreSubagent(args: Record<string, unknown> | undefined): boolean {
  const subagentType = args?.subagent_type
  return typeof subagentType === 'string' && subagentType.toLowerCase() === 'explore'
}

/**
 * Upgrade journaled-era tool metadata to the current vocabulary: assign the
 * row-semantics kind the tool name implies (unless the metadata already
 * declares one) and backfill `provider` from the event source.
 *
 * Deliberately touches ONLY `kind` and `provider` on existing metadata.
 * Flags like `isExploreLike`/`background`/`protocol` must survive unchanged —
 * e.g. old OpenCode `task` rows are explore-like and their journaled batch
 * membership must not move.
 */
export function upgradeLegacyToolMetadata(
  toolName: string | undefined,
  metadata: ToolMetadata | undefined,
  source: string | undefined,
  args?: Record<string, unknown>,
): ToolMetadata | undefined {
  const provider = metadata?.provider ?? source
  const legacyKind = legacyToolKindForName(toolName)
  const needsKind = legacyKind !== undefined
    && !(metadata && ROW_SEMANTICS_KINDS.has(metadata.kind))
  if (!needsKind) {
    if (!metadata || metadata.provider === provider) return metadata
    return { ...metadata, provider }
  }
  const base: ToolMetadata = metadata ?? {
    kind: 'unknown',
    protocol: 'native',
    isExploreLike: legacyKind === 'subagent' && legacyExploreSubagent(args),
  }
  return { ...base, kind: legacyKind, ...(provider !== undefined ? { provider } : {}) }
}

export type InterleavedToolGrouping = 'off' | 'explore-and-edits' | 'all'

/**
 * Adapter ids that used interleaved batching before harnesses declared
 * `runtime.transcript.interleavedTools` on their manifests.
 *
 * @deprecated for new code — the mode rides `turn.started` payloads; this
 * list backs `legacyInterleavedModeForSource` for journaled turns only.
 */
export const INTERLEAVED_ADAPTER_IDS = ['codex', 'codex-bridge', 'claude-code', 'cursor', 'opencode', 'pi'] as const
export type InterleavedAdapterId = typeof INTERLEAVED_ADAPTER_IDS[number]

/**
 * Interleaved-batching mode implied by a canonical event source / adapter id,
 * for turns journaled before harnesses declared
 * `runtime.transcript.interleavedTools`.
 *
 * @deprecated for new code — harness manifests declare the mode; this map
 * serves old journals only.
 */
export function legacyInterleavedModeForSource(source: string | undefined): InterleavedToolGrouping {
  switch (source) {
    case 'codex':
    case 'codex-bridge':
    case 'claude-code':
    case 'opencode':
    case 'pi':
      return 'all'
    case 'cursor':
      return 'explore-and-edits'
    default:
      return 'off'
  }
}

/**
 * Brand mark implied by a legacy subagent tool name, for journaled rows whose
 * metadata carries no `provider`.
 *
 * @deprecated for new code — resolve the brand from `ToolMetadata.provider`
 * via the harness catalog.
 */
export function legacySubagentBrandForToolName(toolName: string | undefined): 'claude' | 'cursor' {
  return toolName?.toLowerCase() === 'cursoragent' ? 'cursor' : 'claude'
}

/**
 * Brand mark id for a subagent/question row. Provenance-declared providers
 * resolve through the host's harness catalog and NOTHING else — a provider
 * the catalog has no brand for stays undefined (generic mark), it must not
 * fall into the legacy name map (which reads as Claude for almost any name).
 * The name map serves only rows with no provider at all: journaled turns
 * from before provider provenance and live legacy adapters that emit no
 * ToolMetadata.
 */
export function resolveHarnessBrand(
  provider: string | undefined,
  toolName: string | undefined,
  brandForProvider: ((provider?: string) => string | undefined) | undefined,
): string | undefined {
  if (provider) return brandForProvider?.(provider)
  return legacySubagentBrandForToolName(toolName)
}
