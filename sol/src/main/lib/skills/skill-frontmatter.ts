export type SkillFrontmatter = {
  name?: string
  description?: string
  author?: string
  version?: string
  hidden?: boolean
  system?: boolean
  toolsets?: string[]
  tools?: string[]
}

function stripQuotes(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function parseFrontmatterBoolean(value: string): boolean | undefined {
  const normalized = stripQuotes(value).toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  return undefined
}

function parseFrontmatterListValue(value: string): string[] {
  const trimmed = stripQuotes(value)
  if (!trimmed) return []
  const unwrapped = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed
  return unwrapped
    .split(',')
    .map((item) => stripQuotes(item))
    .filter(Boolean)
}

export function stripSkillFrontmatter(content: string): string {
  if (!content.startsWith('---')) return content
  const end = content.indexOf('\n---', 3)
  if (end === -1) return content
  return content.slice(end + '\n---'.length).replace(/^(?:\r?\n)+/, '')
}

export function parseSkillFrontmatter(content: string): SkillFrontmatter | null {
  if (!content.startsWith('---')) return null
  const end = content.indexOf('\n---', 3)
  if (end === -1) return null

  const frontmatter = content.slice(3, end).trim()
  const result: SkillFrontmatter = {}
  const lines = frontmatter.split(/\r?\n/)
  let inSkillport = false
  let listKey: 'toolsets' | 'tools' | null = null

  for (const line of lines) {
    const topLevel = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (topLevel) {
      inSkillport = false
      listKey = null
      const [, key, rawValue] = topLevel
      const value = stripQuotes(rawValue)
      if (key === 'name') result.name = value
      if (key === 'description') result.description = value
      if (key === 'author') result.author = value
      if (key === 'version') result.version = value
      if (key === 'system') result.system = parseFrontmatterBoolean(rawValue)
      if (key === 'hidden' || key === 'metadata.skillport.hidden') {
        result.hidden = parseFrontmatterBoolean(rawValue)
      }
      if (key === 'toolsets' || key === 'tools') {
        const values = parseFrontmatterListValue(rawValue)
        result[key] = values
        if (values.length === 0) listKey = key
      }
      continue
    }

    if (/^\s+skillport:\s*$/.test(line)) {
      inSkillport = true
      listKey = null
      continue
    }

    if (listKey) {
      const nested = line.match(/^\s+-\s*(.+)$/)
      if (nested) result[listKey]?.push(stripQuotes(nested[1]))
    }

    if (inSkillport) {
      const nested = line.match(/^\s+hidden:\s*(.+)$/)
      if (nested) result.hidden = parseFrontmatterBoolean(nested[1])
    }
  }

  return result
}
