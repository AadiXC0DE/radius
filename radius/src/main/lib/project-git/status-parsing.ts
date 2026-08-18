export function countPorcelainStatusFiles(stdout: string): number {
  return parsePorcelainStatusFiles(stdout).length
}

export function parsePorcelainStatusFiles(stdout: string): string[] {
  if (stdout.includes('\0')) return parsePorcelainStatusFilesZ(stdout)

  const seen = new Set<string>()
  const files: string[] = []
  for (const raw of stdout.split(/\r?\n/)) {
    if (!raw.trim()) continue
    const path = normalizeGitPath(raw.slice(3).trim())
    if (!path || seen.has(path)) continue
    seen.add(path)
    files.push(path)
  }
  return files
}

function parsePorcelainStatusFilesZ(stdout: string): string[] {
  const seen = new Set<string>()
  const files: string[] = []
  const records = stdout.split('\0')
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (!record) continue
    const status = record.slice(0, 2)
    const path = normalizeGitPath(record.slice(3))
    if (path && !seen.has(path)) {
      seen.add(path)
      files.push(path)
    }
    if (status.includes('R') || status.includes('C')) {
      index += 1
    }
  }
  return files
}

export function extractCheckoutConflictedPaths(output: string): string[] {
  const paths: string[] = []
  let collecting = false
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (/would be overwritten by checkout/i.test(line)) {
      collecting = true
      continue
    }
    if (!collecting) continue
    if (!line) continue
    if (/^(please|aborting|error:)/i.test(line)) break
    paths.push(normalizeGitPath(line))
  }
  return Array.from(new Set(paths.filter(Boolean)))
}

export function normalizeGitPath(path: string): string {
  const renameSeparator = ' -> '
  if (path.includes(renameSeparator)) return path.slice(path.lastIndexOf(renameSeparator) + renameSeparator.length)
  return path.replace(/^"|"$/g, '')
}

export function parseNumstatFiles(stdout: string): Array<{ path: string; additions: number; deletions: number }> {
  if (stdout.includes('\0')) return parseNumstatFilesZ(stdout)

  const files: Array<{ path: string; additions: number; deletions: number }> = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const [rawAdditions, rawDeletions, ...pathParts] = line.split('\t')
    const path = normalizeGitPath(pathParts.join('\t').trim())
    if (!path) continue
    files.push({
      path,
      additions: parseNumstatCount(rawAdditions),
      deletions: parseNumstatCount(rawDeletions),
    })
  }
  return files
}

function parseNumstatFilesZ(stdout: string): Array<{ path: string; additions: number; deletions: number }> {
  const files: Array<{ path: string; additions: number; deletions: number }> = []
  const records = stdout.split('\0')
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (!record) continue
    const [rawAdditions, rawDeletions, ...pathParts] = record.split('\t')
    let path = normalizeGitPath(pathParts.join('\t').trim())
    if (!path) {
      index += 2
      path = normalizeGitPath(records[index] ?? '')
    }
    if (!path) continue
    files.push({
      path,
      additions: parseNumstatCount(rawAdditions),
      deletions: parseNumstatCount(rawDeletions),
    })
  }
  return files
}

function parseNumstatCount(value: string): number {
  return Number.parseInt(value, 10) || 0
}
