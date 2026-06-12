const MEMORY_PATH_MARKERS = [
  '/memories/',
  '/memory-rollouts/',
  '/.codex/memories/',
]

export function isMemoryFilePath(value: string | undefined | null): boolean {
  if (!value) return false
  const normalized = value.trim().replace(/\\/g, '/')
  if (!normalized) return false

  if (
    normalized === 'MEMORY.md' ||
    normalized === 'memory_summary.md' ||
    normalized.startsWith('rollout_summaries/') ||
    normalized.startsWith('skills/')
  ) {
    return true
  }

  if (MEMORY_PATH_MARKERS.some((marker) => normalized.includes(marker))) {
    return true
  }

  return /(?:^|\/)(?:MEMORY\.md|memory_summary\.md)(?::\d+(?:-\d+)?|\s|$)/.test(normalized)
}

export function isMemoryReadShellCommand(command: string | undefined | null): boolean {
  if (!command || !isMemoryFilePath(command)) return false
  return /(?:^|[;&|]\s*)(?:cat|head|tail|less|more|nl|sed)\b/.test(command)
}
