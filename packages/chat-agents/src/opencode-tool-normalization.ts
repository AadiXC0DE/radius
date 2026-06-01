/**
 * Tool name inference and argument normalization for OpenCode SDK events.
 *
 * Pure functions with no side effects. Shared between the desktop SDK
 * adapter (`app/lib/ai/opencode-sdk-adapter.ts`) and the browser-shell
 * runner (`electron-dev/browser-shell/src/main/lib/opencode/opencode-runner.ts`)
 * so both surfaces emit the same `{ toolName, toolArgs }` shape to the
 * shared chat UI renderer.
 */

/**
 * Infer tool name from input structure when OpenCode doesn't provide one
 * (or provides a generic fallback like "Tool" / "Unknown").
 */
export function inferToolName(rawInput: Record<string, unknown>): string {
  const inputKeys = Object.keys(rawInput)

  if (inputKeys.includes('subagent_type') || inputKeys.includes('prompt')) {
    return 'task'
  }
  if (inputKeys.includes('todos') || (inputKeys.includes('merge') && !inputKeys.includes('content'))) {
    return 'todowrite'
  }
  if (inputKeys.includes('questions')) {
    return 'question'
  }
  if (inputKeys.includes('command') || inputKeys.includes('cmd')) {
    return 'bash'
  }
  if (
    inputKeys.includes('old_string') || inputKeys.includes('new_string') ||
    inputKeys.includes('oldString') || inputKeys.includes('newString')
  ) {
    return 'edit'
  }
  if (inputKeys.includes('path') && inputKeys.includes('content')) {
    return 'write'
  }
  if (
    inputKeys.includes('content') && !inputKeys.includes('pattern') &&
    (inputKeys.includes('path') || inputKeys.includes('filePath') || inputKeys.includes('file_path') || inputKeys.length === 1)
  ) {
    return 'write'
  }
  if (
    (inputKeys.includes('filePath') || inputKeys.includes('file_path') || inputKeys.includes('path')) &&
    (inputKeys.includes('offset') || inputKeys.includes('limit') || !inputKeys.includes('content'))
  ) {
    return 'read'
  }
  if (inputKeys.includes('pattern') && !inputKeys.includes('path')) {
    return 'grep'
  }
  if (inputKeys.includes('glob_pattern')) {
    return 'glob'
  }
  if (inputKeys.includes('url')) {
    return 'webfetch'
  }
  if (inputKeys.includes('directory') || inputKeys.includes('dir')) {
    return 'list'
  }
  if (inputKeys.includes('operation') && (inputKeys.includes('symbol') || inputKeys.includes('position'))) {
    return 'lsp'
  }
  if (inputKeys.includes('skillPath') || inputKeys.includes('skill_path')) {
    return 'skill'
  }
  if (inputKeys.includes('server') && (inputKeys.includes('toolName') || inputKeys.includes('name'))) {
    const server = rawInput.server as string
    const mcpToolName = (rawInput.toolName || rawInput.name) as string
    return `mcp__${server}__${mcpToolName}`
  }

  return ''
}

/**
 * Normalize tool name and arguments for UI display.
 *
 * Returns the display-ready `toolName` (capitalized) and `toolArgs` (with
 * consistent key names the UI expects, e.g. `path` instead of `filePath`).
 *
 * `pathFromRaw` is a path extracted from `state.raw` streaming JSON —
 * used as a fallback when the input hasn't fully populated yet.
 */
export function normalizeToolArgs(
  toolName: string,
  rawInput: Record<string, unknown>,
  pathFromRaw = '',
): { toolName: string; toolArgs: Record<string, unknown> } {
  const toolNameLower = toolName.toLowerCase()

  if (toolNameLower.startsWith('mcp__') || toolNameLower.startsWith('mcp_')) {
    return { toolName, toolArgs: rawInput }
  }

  if (toolNameLower === 'bash' || toolNameLower === 'shell') {
    const command = rawInput.command || rawInput.cmd || rawInput.script
    return { toolName: 'Bash', toolArgs: command ? { ...rawInput, command } : rawInput }
  }

  if (toolNameLower === 'read') {
    const path = rawInput.filePath || rawInput.file_path || rawInput.path || rawInput.file
    return { toolName: 'Read', toolArgs: path ? { ...rawInput, path } : rawInput }
  }

  if (toolNameLower === 'write') {
    const path = rawInput.filePath || rawInput.file_path || rawInput.path || rawInput.file || pathFromRaw
    return { toolName: 'Write', toolArgs: path ? { ...rawInput, path } : rawInput }
  }

  if (toolNameLower === 'edit' || toolNameLower === 'str_replace_editor') {
    const path = rawInput.filePath || rawInput.file_path || rawInput.path || rawInput.file || pathFromRaw
    const oldString = rawInput.oldString || rawInput.old_string || ''
    const newString = rawInput.newString || rawInput.new_string || ''
    return {
      toolName: 'Edit',
      toolArgs: { ...rawInput, path, old_string: oldString, new_string: newString },
    }
  }

  if (toolNameLower === 'patch') {
    const path = rawInput.filePath || rawInput.file_path || rawInput.path || rawInput.file
    return { toolName: 'Patch', toolArgs: path ? { ...rawInput, path } : rawInput }
  }

  if (toolNameLower === 'grep') {
    return { toolName: 'Grep', toolArgs: rawInput }
  }

  if (toolNameLower === 'glob') {
    return { toolName: 'Glob', toolArgs: rawInput }
  }

  if (toolNameLower === 'list') {
    const path = rawInput.path || rawInput.directory || '.'
    return { toolName: 'LS', toolArgs: { ...rawInput, path } }
  }

  if (toolNameLower === 'webfetch') {
    return { toolName: 'WebFetch', toolArgs: rawInput }
  }

  if (toolNameLower === 'todoread' || toolNameLower === 'todowrite') {
    return { toolName: toolNameLower === 'todoread' ? 'TodoRead' : 'TodoWrite', toolArgs: rawInput }
  }

  if (toolNameLower === 'skill' || toolNameLower === 'question' || toolNameLower === 'lsp') {
    return { toolName: toolName.charAt(0).toUpperCase() + toolName.slice(1), toolArgs: rawInput }
  }

  if (toolNameLower === 'task') {
    const description = rawInput.description || rawInput.prompt || 'Loading...'
    return { toolName: 'Task', toolArgs: { ...rawInput, description } }
  }

  return { toolName: toolName || 'Tool', toolArgs: rawInput }
}

/**
 * Combined inference + normalization. Convenience helper used by the
 * `OpenCodeEventTranslator`'s default `normalizeTool` so callers don't
 * have to wire both functions manually.
 */
export function inferAndNormalizeTool(
  toolName: string,
  rawInput: Record<string, unknown>,
  pathFromRaw = '',
): { toolName: string; toolArgs: Record<string, unknown> } {
  const inferred = !toolName || toolName.toLowerCase() === 'tool' || toolName.toLowerCase() === 'unknown'
    ? inferToolName(rawInput) || toolName || 'Tool'
    : toolName
  return normalizeToolArgs(inferred, rawInput, pathFromRaw)
}
