import type { ToolKind, ToolMetadata } from './types'
import { legacyToolKindForName } from './legacy-harness-compat'

const ROW_SEMANTICS_KINDS: ReadonlySet<ToolKind> = new Set([
  'subagent',
  'compaction',
  'skill',
  'plan',
  'question',
])

/**
 * Kind-first semantic classification — the ONLY sanctioned way for host code
 * to ask "is this row a subagent/compaction/skill/plan/question".
 *
 * Precedence mirrors `upgradeLegacyToolMetadata`: a declared row-semantics
 * kind always wins; otherwise the quarantined legacy name table may imply one
 * (journaled events that predate the vocabulary, and AgentEvent paths that
 * bypass the hydration chokepoint); otherwise whatever work kind was
 * declared.
 */
function semanticKind(tool: ToolMetadata | undefined, toolName: string | undefined): ToolKind | undefined {
  const declared = tool?.kind
  if (declared && ROW_SEMANTICS_KINDS.has(declared)) return declared
  return legacyToolKindForName(toolName) ?? declared
}

export function isSubagentItem(tool: ToolMetadata | undefined, toolName: string | undefined): boolean {
  return semanticKind(tool, toolName) === 'subagent'
}

export function isCompactionItem(tool: ToolMetadata | undefined, toolName: string | undefined): boolean {
  return semanticKind(tool, toolName) === 'compaction'
}

export function isSkillItem(tool: ToolMetadata | undefined, toolName: string | undefined): boolean {
  return semanticKind(tool, toolName) === 'skill'
}

export function isPlanItem(tool: ToolMetadata | undefined, toolName: string | undefined): boolean {
  return semanticKind(tool, toolName) === 'plan'
}

export function isQuestionItem(tool: ToolMetadata | undefined, toolName: string | undefined): boolean {
  return semanticKind(tool, toolName) === 'question'
}
