import { execFileSync } from 'node:child_process'
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { writeUtf8Atomic } from '../encoding/safe-utf8.ts'

const SOL_HOME_DIR_NAME = '.sol'
const LEGACY_SOL_BROWSER_HOME_DIR_NAME = '.sol-browser'
const SOL_HOME_DATA_ENTRIES = new Set([
  'memories',
  'memory-rollouts',
  'pi',
  'pi-sessions',
  'pi-sessions-host-validation',
  'skills',
  'state',
  'worktrees',
])

type JsonObject = { [key: string]: JsonValue }
type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject

function isDirectory(candidate: string): boolean {
  try {
    return statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

function solHomeDirectoryHasData(solHome: string): boolean {
  try {
    return readdirSync(solHome, { withFileTypes: true })
      .some((entry) => {
        if (!SOL_HOME_DATA_ENTRIES.has(entry.name)) return false
        if (!entry.isDirectory()) return true
        return !isEffectivelyEmptyDirectory(path.join(solHome, entry.name))
      })
  } catch {
    return false
  }
}

function isEffectivelyEmptyDirectory(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).every((entry) => {
      if (entry.name === '.DS_Store') return true
      if (entry.isDirectory()) return isEffectivelyEmptyDirectory(path.join(dir, entry.name))
      return false
    })
  } catch {
    return false
  }
}

function solHomeDirectoryCanBeReplaced(solHome: string): boolean {
  try {
    return readdirSync(solHome, { withFileTypes: true }).every((entry) => {
      if (entry.name === '.DS_Store') return true
      if (!SOL_HOME_DATA_ENTRIES.has(entry.name)) return false
      if (!entry.isDirectory()) return false
      return isEffectivelyEmptyDirectory(path.join(solHome, entry.name))
    })
  } catch {
    return false
  }
}

function replaceBoundedPathOccurrences(
  value: string,
  from: string,
  to: string,
  isBoundaryAfter: (value: string, index: number) => boolean,
): string {
  if (!from) return value

  let changed = false
  let next = ''
  let offset = 0

  while (offset < value.length) {
    const matchIndex = value.indexOf(from, offset)
    if (matchIndex === -1) {
      next += value.slice(offset)
      break
    }

    const afterMatchIndex = matchIndex + from.length
    next += value.slice(offset, matchIndex)

    if (isBoundaryAfter(value, afterMatchIndex)) {
      next += to
      changed = true
    } else {
      next += from
    }

    offset = afterMatchIndex
  }

  return changed ? next : value
}

function isRawPathBoundaryAfter(value: string, index: number): boolean {
  return index >= value.length || value[index] === path.sep
}

function isEncodedPathBoundaryAfter(value: string, index: number): boolean {
  return index >= value.length || value.slice(index, index + 3).toLowerCase() === '%2f'
}

function replaceSolHomeReferences(value: JsonValue, legacyHome: string, solHome: string): {
  changed: boolean
  value: JsonValue
} {
  const encodedLegacyHome = encodeURIComponent(legacyHome)
  const encodedSolHome = encodeURIComponent(solHome)

  if (typeof value === 'string') {
    const next = replaceBoundedPathOccurrences(
      replaceBoundedPathOccurrences(value, legacyHome, solHome, isRawPathBoundaryAfter),
      encodedLegacyHome,
      encodedSolHome,
      isEncodedPathBoundaryAfter,
    )
    return { changed: next !== value, value: next }
  }

  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const replacement = replaceSolHomeReferences(item, legacyHome, solHome)
      changed ||= replacement.changed
      return replacement.value
    })
    return { changed, value: next }
  }

  if (value && typeof value === 'object') {
    let changed = false
    const next: JsonObject = {}
    for (const [key, item] of Object.entries(value)) {
      const replacement = replaceSolHomeReferences(item, legacyHome, solHome)
      changed ||= replacement.changed
      next[key] = replacement.value
    }
    return { changed, value: next }
  }

  return { changed: false, value }
}

function rewriteJsonPathReferences(filePath: string, legacyHome: string, solHome: string): void {
  if (!existsSync(filePath)) return

  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as JsonValue
    const replacement = replaceSolHomeReferences(parsed, legacyHome, solHome)
    if (replacement.changed) {
      writeUtf8Atomic(filePath, `${JSON.stringify(replacement.value, null, 2)}\n`)
    }
  } catch (error) {
    console.warn('[sol-home-migration] failed to rewrite persisted path references', {
      filePath,
      error,
    })
  }
}

function rewriteSolHomeMetadataReferences(solHome: string, legacyHome: string): void {
  for (const dir of [path.join(solHome, 'state'), path.join(solHome, 'worktrees')]) {
    if (!isDirectory(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || (!entry.name.endsWith('.json') && !entry.name.endsWith('.json.bak'))) continue
      rewriteJsonPathReferences(path.join(dir, entry.name), legacyHome, solHome)
    }
  }
}

function readLinkedWorktreeCommonGitDir(worktreePath: string): string | null {
  try {
    const gitFilePath = path.join(worktreePath, '.git')
    if (!statSync(gitFilePath).isFile()) return null

    const gitFile = readFileSync(gitFilePath, 'utf8').trim()
    const gitDirMatch = /^gitdir:\s*(.+)$/i.exec(gitFile)
    if (!gitDirMatch) return null

    const gitDir = path.resolve(worktreePath, gitDirMatch[1].trim())
    const commonDir = readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()
    return path.resolve(gitDir, commonDir)
  } catch {
    return null
  }
}

function collectMovedWorktreePathsFromFile(filePath: string, solHome: string): string[] {
  const paths = new Set<string>()
  if (!existsSync(filePath)) return []

  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Array<{
      rootPath?: unknown
      worktree?: { path?: unknown }
    }>
    if (!Array.isArray(parsed)) return []

    for (const record of parsed) {
      if (typeof record.rootPath === 'string' && record.rootPath.startsWith(solHome)) {
        paths.add(record.rootPath)
      }
      if (typeof record.worktree?.path === 'string' && record.worktree.path.startsWith(solHome)) {
        paths.add(record.worktree.path)
      }
    }
  } catch (error) {
    console.warn('[sol-home-migration] failed to read Sol worktree metadata', {
      filePath,
      error,
    })
  }

  return [...paths]
}

function collectMovedWorktreePaths(solHome: string): string[] {
  const metadataPath = path.join(solHome, 'worktrees', 'worktrees.json')
  const metadataBackupPath = `${metadataPath}.bak`
  const paths = new Set<string>()

  for (const worktreePath of collectMovedWorktreePathsFromFile(metadataPath, solHome)) {
    paths.add(worktreePath)
  }
  for (const worktreePath of collectMovedWorktreePathsFromFile(metadataBackupPath, solHome)) {
    paths.add(worktreePath)
  }

  return [...paths]
}

function repairMovedSolWorktrees(solHome: string): void {
  const worktreesByGitDir = new Map<string, string[]>()

  for (const worktreePath of collectMovedWorktreePaths(solHome)) {
    const commonGitDir = readLinkedWorktreeCommonGitDir(worktreePath)
    if (!commonGitDir) continue
    const paths = worktreesByGitDir.get(commonGitDir) ?? []
    paths.push(worktreePath)
    worktreesByGitDir.set(commonGitDir, paths)
  }

  for (const [commonGitDir, worktreePaths] of worktreesByGitDir) {
    try {
      execFileSync('git', ['--git-dir', commonGitDir, 'worktree', 'repair', ...worktreePaths], {
        stdio: 'ignore',
      })
    } catch (error) {
      console.warn('[sol-home-migration] failed to repair moved Sol worktrees', {
        commonGitDir,
        worktreePaths,
        error,
      })
    }
  }
}

function finishMigratedSolHome(solHome: string, legacyHome: string): string {
  try {
    rewriteSolHomeMetadataReferences(solHome, legacyHome)
  } catch (error) {
    console.warn('[sol-home-migration] migrated Sol home, but failed to rewrite all path references', {
      legacyHome,
      solHome,
      error,
    })
  }

  try {
    repairMovedSolWorktrees(solHome)
  } catch (error) {
    console.warn('[sol-home-migration] migrated Sol home, but failed to repair all worktrees', {
      legacyHome,
      solHome,
      error,
    })
  }

  return solHome
}

function renameLegacyHomeToSolHome(legacyHome: string, solHome: string): string {
  try {
    renameSync(legacyHome, solHome)
  } catch (error) {
    console.warn('[sol-home-migration] failed to rename legacy Sol home; continuing with legacy path', {
      legacyHome,
      solHome,
      error,
    })
    return legacyHome
  }

  return finishMigratedSolHome(solHome, legacyHome)
}

export function migrateDefaultSolHome(userHome = homedir()): string {
  const solHome = path.join(userHome, SOL_HOME_DIR_NAME)
  const legacyHome = path.join(userHome, LEGACY_SOL_BROWSER_HOME_DIR_NAME)

  if (!isDirectory(legacyHome)) return solHome

  if (isDirectory(solHome)) {
    if (solHomeDirectoryHasData(solHome)) return solHome

    if (solHomeDirectoryCanBeReplaced(solHome)) {
      try {
        rmSync(solHome, { recursive: true })
      } catch (error) {
        console.warn('[sol-home-migration] failed to remove empty Sol home; continuing with legacy path', {
          legacyHome,
          solHome,
          error,
        })
        return legacyHome
      }

      return renameLegacyHomeToSolHome(legacyHome, solHome)
    }

    console.warn('[sol-home-migration] found non-Sol ~/.sol contents; continuing with legacy path', {
      legacyHome,
      solHome,
    })
    return legacyHome
  }

  if (existsSync(solHome)) {
    console.warn('[sol-home-migration] found non-directory ~/.sol path; continuing with legacy path', {
      legacyHome,
      solHome,
    })
    return legacyHome
  }

  return renameLegacyHomeToSolHome(legacyHome, solHome)
}

export function _migrateDefaultSolHomeForTests(userHome: string): string {
  return migrateDefaultSolHome(userHome)
}
