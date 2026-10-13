/** Filename matches beat directory matches; gaps and depth break ties. */
export function scoreFilePickerPath(path: string, rawQuery: string): number | null {
  const candidate = path.replace(/\\/g, '/').toLowerCase()
  const query = rawQuery.trim().replace(/\\/g, '/').toLowerCase()
  const basename = candidate.slice(candidate.lastIndexOf('/') + 1)
  const depth = candidate.split('/').length - 1
  if (!query) return 100 - depth * 4 - candidate.length / 100
  if (basename === query) return 1000 - depth
  if (basename.startsWith(query)) return 900 - basename.length / 10 - depth
  if (basename.includes(query)) return 800 - basename.indexOf(query) * 4 - depth
  if (candidate.includes(query)) return 650 - candidate.indexOf(query) - depth
  const tokens = query.split(/[\s/]+/).filter(Boolean)
  if (tokens.length > 1 && tokens.every(token => candidate.includes(token))) return 500 - depth - candidate.length / 100
  const subsequence = (value: string) => {
    let next = 0, previous = -1, score = 350
    for (const char of query) {
      const index = value.indexOf(char, next)
      if (index < 0) return null
      score -= (index - next) * 2
      if (index === previous + 1) score += 4
      previous = index; next = index + 1
    }
    return score - depth
  }
  return subsequence(basename) ?? subsequence(candidate)
}

export function parseFilePickerQuery(value: string): { query: string; line?: number; column?: number } {
  const match = /^(.*?):([1-9]\d*)(?::([1-9]\d*))?$/.exec(value.trim())
  if (!match) return { query: value.trim() }
  const line = Number(match[2]), column = match[3] ? Number(match[3]) : undefined
  if (!Number.isSafeInteger(line) || (column !== undefined && !Number.isSafeInteger(column))) return { query: value.trim() }
  return { query: match[1].trim(), line, column }
}
