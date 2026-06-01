import type { AgentEvent, AgentToolCallEvent } from '@inspector/chat-core'

import { notifyProjectGitChanged } from './project-git-change-service.ts'

const EDIT_LIKE_TOOL_NAMES = new Set([
  'edit',
  'write',
  'patch',
  'codexapplypatch',
  'apply_patch',
])

const PATH_KEYS = new Set([
  'path',
  'filePath',
  'file_path',
  'filepath',
  'filename',
  'target_file',
])

export function notifyProjectGitChangedFromAgentEvent(
  projectPath: string,
  event: AgentEvent,
): void {
  if (!isEditLikeToolEvent(event)) return

  const paths = extractChangedPaths(event)
  if (paths.length === 0) return

  notifyProjectGitChanged({
    projectPath,
    source: 'agent',
    reason: `agent:${event.toolName}:${event.subtype}`,
    paths,
  })
}

function isEditLikeToolEvent(event: AgentEvent): event is AgentToolCallEvent {
  if (event.type !== 'tool_call') return false
  if (event.subtype !== 'streaming' && event.subtype !== 'completed') return false
  if (event.tool?.kind === 'edit' || event.tool?.kind === 'write') return true
  return EDIT_LIKE_TOOL_NAMES.has(event.toolName.toLowerCase())
}

function extractChangedPaths(event: AgentToolCallEvent): string[] {
  const paths = new Set<string>()
  collectPaths(event.args, paths, 0)
  collectPaths(event.result, paths, 0)
  return [...paths]
}

function collectPaths(value: unknown, paths: Set<string>, depth: number): void {
  if (depth > 4 || value == null) return

  if (typeof value === 'string') return

  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, paths, depth + 1)
    return
  }

  if (typeof value !== 'object') return

  const record = value as Record<string, unknown>
  for (const [key, child] of Object.entries(record)) {
    if (PATH_KEYS.has(key) && typeof child === 'string' && child.trim()) {
      paths.add(child)
      continue
    }

    if ((key === 'files' || key === 'changes') && Array.isArray(child)) {
      collectPaths(child, paths, depth + 1)
      continue
    }

    if (key === 'success' || key === 'data' || key === 'result') {
      collectPaths(child, paths, depth + 1)
    }
  }
}
