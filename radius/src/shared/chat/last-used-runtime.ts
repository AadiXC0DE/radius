/**
 * What the user last picked in a chat composer, so the next new chat starts
 * on it: one entry for chats outside a project, one per project or worktree.
 *
 * This is a seed for chats that have no messages yet. It never changes a chat
 * that already has its own selection, and it stores provider-neutral facts
 * only (ids as the provider catalogs spell them). Whether a remembered model
 * still exists, and which effort and speed it supports, is decided when the
 * seed is read, against the catalogs of whichever provider owns the model.
 */
export interface ChatLastUsedRuntime {
  /** Provider-qualified model id, e.g. `codex-bridge/…`, `claude-code/…`, `cursor-agent/…`. */
  model: string
  /** Which sign-in or configuration of that provider the pick was made under. */
  credentialSource?: string
  intelligenceLevel?: string
  speed?: string
}

export interface ChatLastUsedRuntimeMemory {
  /** Chats that are not attached to a project. Also the fallback for a project with no pick yet. */
  global?: ChatLastUsedRuntime
  /** Keyed by `chatLastUsedProjectKey`, oldest first. */
  projects: Record<string, ChatLastUsedRuntime>
}

export const CHAT_LAST_USED_PROJECT_LIMIT = 200
export const EMPTY_CHAT_LAST_USED_RUNTIME_MEMORY: ChatLastUsedRuntimeMemory = Object.freeze({
  projects: Object.freeze({}) as Record<string, ChatLastUsedRuntime>,
})

function readText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text && text.length <= maxLength ? text : undefined
}

export function chatLastUsedProjectKey(projectPath: string | null | undefined): string | null {
  const path = readText(projectPath, 4096)
  if (!path) return null
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized || '/'
}

export function parseChatLastUsedRuntime(value: unknown): ChatLastUsedRuntime | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const model = readText(record.model, 300)
  // A model id names its provider. Anything else cannot be routed.
  if (!model || model.indexOf('/') <= 0) return null
  const credentialSource = readText(record.credentialSource, 200)
  const intelligenceLevel = readText(record.intelligenceLevel, 40)
  const speed = readText(record.speed, 40)
  return {
    model,
    ...(credentialSource ? { credentialSource } : {}),
    ...(intelligenceLevel ? { intelligenceLevel } : {}),
    ...(speed ? { speed } : {}),
  }
}

export function parseChatLastUsedRuntimeMemory(value: unknown): ChatLastUsedRuntimeMemory {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY_CHAT_LAST_USED_RUNTIME_MEMORY
  const record = value as Record<string, unknown>
  const global = parseChatLastUsedRuntime(record.global)
  const projects: Record<string, ChatLastUsedRuntime> = {}
  const rawProjects = record.projects && typeof record.projects === 'object' && !Array.isArray(record.projects)
    ? Object.entries(record.projects as Record<string, unknown>) : []
  for (const [rawKey, rawEntry] of rawProjects.slice(-CHAT_LAST_USED_PROJECT_LIMIT)) {
    const key = chatLastUsedProjectKey(rawKey)
    const entry = parseChatLastUsedRuntime(rawEntry)
    if (key && entry) projects[key] = entry
  }
  return { ...(global ? { global } : {}), projects }
}

function sameRuntime(left: ChatLastUsedRuntime | undefined, right: ChatLastUsedRuntime): boolean {
  return left !== undefined
    && left.model === right.model
    && left.credentialSource === right.credentialSource
    && left.intelligenceLevel === right.intelligenceLevel
    && left.speed === right.speed
}

/**
 * Returns the same object when nothing changed. A pick in a project is
 * remembered for that project only; a pick outside any project is the one
 * new chats fall back to everywhere.
 */
export function recordChatLastUsedRuntime(
  memory: ChatLastUsedRuntimeMemory,
  projectPath: string | null | undefined,
  selection: unknown,
): ChatLastUsedRuntimeMemory {
  const entry = parseChatLastUsedRuntime(selection)
  if (!entry) return memory
  const key = chatLastUsedProjectKey(projectPath)
  if (!key) return sameRuntime(memory.global, entry) ? memory : { ...memory, global: entry }
  const keys = Object.keys(memory.projects)
  if (keys.at(-1) === key && sameRuntime(memory.projects[key], entry)) return memory
  const projects: Record<string, ChatLastUsedRuntime> = {}
  for (const existing of keys.filter((candidate) => candidate !== key).slice(-(CHAT_LAST_USED_PROJECT_LIMIT - 1))) {
    projects[existing] = memory.projects[existing]
  }
  projects[key] = entry
  return { ...memory, projects }
}

/**
 * The remembered picks a new chat should try, most specific first: its own
 * project or worktree, the project a worktree was created from, then chats
 * outside any project.
 */
export function chatLastUsedRuntimeCandidates(
  memory: ChatLastUsedRuntimeMemory | null | undefined,
  scope?: { projectPath?: string | null; sourceProjectPath?: string | null } | null,
): ChatLastUsedRuntime[] {
  if (!memory) return []
  const candidates: ChatLastUsedRuntime[] = []
  for (const path of [scope?.projectPath, scope?.sourceProjectPath]) {
    const key = chatLastUsedProjectKey(path)
    const entry = key ? memory.projects[key] : undefined
    if (entry) candidates.push(entry)
  }
  if (memory.global) candidates.push(memory.global)
  return candidates
}
