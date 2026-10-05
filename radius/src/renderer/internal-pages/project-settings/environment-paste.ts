import type { ProjectEnvironmentVariable } from '@shared/project-settings/contracts'

export type EnvironmentEntry = { name: string; value: string }
export type EnvironmentPasteResult =
  | { kind: 'text' }
  | { kind: 'variables'; entries: EnvironmentEntry[] }
  | { kind: 'error'; message: string }

export const MAX_ENVIRONMENT_PASTE_LENGTH = 1024 * 1024
const MAX_ENVIRONMENT_VARIABLES = 1000

/** Parse locally, without evaluating shell commands or expanding variables.
 * Reject the whole import on malformed lines; errors never include values. */
export function parseEnvironmentPaste(text: string, allowSingleAssignment = true): EnvironmentPasteResult {
  if (!allowSingleAssignment && !/[\r\n]/.test(text.trim())) return { kind: 'text' }
  if (!/^[\t ]*(?:export[\t ]+)?[A-Za-z_][A-Za-z0-9_]*[\t ]*=/m.test(text.replace(/^\uFEFF/, ''))) {
    return { kind: 'text' }
  }
  if (text.length > MAX_ENVIRONMENT_PASTE_LENGTH) {
    return { kind: 'error', message: 'This .env is too large to paste. Import a smaller block of variables.' }
  }
  const invalid = (line: number, reason: string): EnvironmentPasteResult => ({
    kind: 'error', message: `Could not import .env: ${reason} on line ${line}. No variables were added.`,
  })
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const entries = new Map<string, string>()
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimStart()
    if (!line || line.startsWith('#')) continue
    const startLine = index + 1
    const match = /^(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_]*)[\t ]*=[\t ]*(.*)$/.exec(line)
    if (!match) return invalid(startLine, 'expected NAME=value')
    const [, name, raw] = match
    let value: string
    const quote = raw[0]
    if (quote === '"' || quote === "'") {
      const parts: string[] = []
      let rest = raw.slice(1)
      for (;;) {
        let end = 0
        for (; end < rest.length; end += 1) {
          if (rest[end] === '\\' && (rest[end + 1] === quote || rest[end + 1] === '\\')) {
            end += 1
          } else if (rest[end] === quote) {
            break
          }
        }
        parts.push(rest.slice(0, end))
        if (end < rest.length) {
          const trailing = rest.slice(end + 1).trim()
          if (trailing && !trailing.startsWith('#')) return invalid(index + 1, 'unexpected text after a quoted value')
          break
        }
        index += 1
        if (index >= lines.length) return invalid(startLine, 'unclosed quoted value')
        rest = lines[index]
      }
      value = parts.join('\n')
      if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r')
    } else {
      value = raw.split('#', 1)[0].trim()
    }
    if (value.includes('\0')) return invalid(startLine, 'unsupported null character')
    entries.set(name, value)
    if (entries.size > MAX_ENVIRONMENT_VARIABLES) {
      return { kind: 'error', message: 'Import at most 1,000 environment variables at a time. No variables were added.' }
    }
  }
  return { kind: 'variables', entries: Array.from(entries, ([name, value]) => ({ name, value })) }
}

/** Keep unrelated rows and stable identities; imported values replace matching
 * names, including redacted placeholders, but never unhide an existing secret. */
export function mergeEnvironmentEntries(
  previous: readonly ProjectEnvironmentVariable[],
  entries: readonly EnvironmentEntry[],
  secret: boolean,
  createId: () => string,
): ProjectEnvironmentVariable[] {
  const next = new Map(previous.map(variable => [variable.name, variable]))
  for (const entry of entries) {
    const existing = next.get(entry.name)
    next.set(entry.name, {
      ...entry,
      id: existing?.id ?? createId(),
      secret: secret || existing?.secret === true,
    })
  }
  return Array.from(next.values())
}
