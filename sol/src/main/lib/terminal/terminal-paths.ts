import { existsSync, realpathSync, statSync } from 'node:fs'

export function normalizeTerminalProjectPath(projectPath: string): string {
  const trimmed = projectPath.trim()
  if (!trimmed) throw new Error('Attach a project before opening the terminal.')
  if (!existsSync(trimmed)) throw new Error(`Project path does not exist: ${trimmed}`)
  const stat = statSync(trimmed)
  if (!stat.isDirectory()) throw new Error(`Project path is not a directory: ${trimmed}`)
  return realpathSync(trimmed)
}

export function buildTerminalSessionKey(input: {
  conversationId: string
  scopeId: string
  projectPath: string
  terminalInstanceId?: string
}): string {
  return `${input.scopeId}:${input.conversationId}:${input.projectPath}:${input.terminalInstanceId ?? 'default'}`
}
