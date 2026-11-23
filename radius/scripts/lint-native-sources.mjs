#!/usr/bin/env node

import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'

const appRoot = resolve(import.meta.dirname, '..')
const nativeRoot = join(appRoot, 'native')
const sourceExtensions = new Set(['.h', '.hh', '.hpp', '.m', '.mm', '.cc', '.cpp'])
const ignoredPathSegments = new Set(['build', 'chromium', 'node_modules', 'vendor'])

const args = new Set(process.argv.slice(2))
const fix = args.has('--fix')
const all = args.has('--all')
const changed = args.has('--changed') || !all

if (process.platform !== 'darwin' && process.env.RADIUS_NATIVE_LINT_FORCE !== '1') {
  console.log('[native lint] skipping Radius native lint on non-macOS host')
  process.exit(0)
}

function run(command, commandArgs, options = {}) {
  return spawnSync(command, commandArgs, {
    cwd: options.cwd ?? appRoot,
    encoding: 'utf8',
    stdio: options.stdio ?? 'pipe',
  })
}

function git(commandArgs) {
  const result = run('git', commandArgs)
  if (result.status !== 0) return ''
  return result.stdout.trim()
}

function xcrunFind(toolName) {
  const result = run('xcrun', ['--find', toolName])
  if (result.status !== 0) return null
  return result.stdout.trim() || null
}

function isNativeSource(relativePath) {
  if (!relativePath.startsWith(`native${sep}`) && !relativePath.startsWith('native/')) return false
  const normalized = relativePath.split(/[\\/]+/)
  if (normalized.some((part) => ignoredPathSegments.has(part))) return false
  return sourceExtensions.has(extname(relativePath))
}

function walkNativeSources(directory = nativeRoot) {
  if (!existsSync(directory)) return []

  const out = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!ignoredPathSegments.has(entry.name)) out.push(...walkNativeSources(fullPath))
    } else if (entry.isFile()) {
      const relativePath = relative(appRoot, fullPath)
      if (isNativeSource(relativePath)) out.push(relativePath)
    }
  }
  return out.sort()
}

function existingNativeSources(paths) {
  return [...new Set(paths)]
    .filter((file) => isNativeSource(file))
    .filter((file) => {
      const fullPath = join(appRoot, file)
      return existsSync(fullPath) && statSync(fullPath).isFile()
    })
    .sort()
}

function parseLines(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function changedLineRanges(diffArgs) {
  // file -> [[start, end], ...] of added/changed lines; an empty list means
  // the file is new and is checked whole.
  const ranges = new Map()
  let current = null
  for (const line of git(['diff', '--relative', '--unified=0', '--no-color', '--diff-filter=ACMR', ...diffArgs, '--', 'native']).split('\n')) {
    if (line.startsWith('+++ ')) {
      current = line === '+++ /dev/null' ? null : line.slice(6)
      if (current && !ranges.has(current)) ranges.set(current, [])
    } else if (line.startsWith('--- /dev/null') && current === null) {
      // the following +++ line names a new file
    } else if (current && line.startsWith('@@ ')) {
      const match = /\+(\d+)(?:,(\d+))?/.exec(line)
      const start = Number(match[1])
      const count = match[2] === undefined ? 1 : Number(match[2])
      if (count > 0) ranges.get(current).push([start, start + count - 1])
    }
  }
  return ranges
}

/**
 * Native sources this change touches, each with the line ranges it changed.
 * The tree predates the formatter, so only changed lines are held to it;
 * a new file (no prior version) is checked whole.
 */
function changedFilesAgainstGitState() {
  // git prints repository-root paths unless asked for --relative; the checks
  // below expect paths relative to radius/.
  const files = new Map()
  const add = (file, lineRanges, whole) => {
    const entry = files.get(file) ?? { whole: false, ranges: [] }
    entry.whole ||= whole
    entry.ranges.push(...lineRanges)
    files.set(file, entry)
  }

  const baseRef =
    process.env.NATIVE_LINT_BASE_REF ||
    ['origin/main', 'main', 'master'].find((ref) => git(['rev-parse', '--verify', '--quiet', ref]))
  const added = new Set()
  const collect = (diffArgs) => {
    for (const file of parseLines(git(['diff', '--relative', '--name-only', '--diff-filter=A', ...diffArgs, '--', 'native']))) added.add(file)
    for (const [file, lineRanges] of changedLineRanges(diffArgs)) add(file, lineRanges, false)
  }

  if (baseRef) {
    const mergeBase = git(['merge-base', 'HEAD', baseRef])
    if (mergeBase) collect([mergeBase, 'HEAD'])
  }
  collect([])
  collect(['--cached'])
  for (const file of parseLines(git(['ls-files', '--others', '--exclude-standard', '--', 'native']))) add(file, [], true)
  for (const file of added) add(file, [], true)

  const existing = new Set(existingNativeSources([...files.keys()]))
  return [...files].filter(([file, entry]) => existing.has(file) && (entry.whole || entry.ranges.length > 0))
    .map(([file, entry]) => ({ file, ranges: entry.whole ? null : entry.ranges }))
}

function resolveClangFormat() {
  const explicit = process.env.CLANG_FORMAT
  if (explicit) return { command: explicit, args: [] }
  const xcrunTool = xcrunFind('clang-format')
  if (xcrunTool) return { command: 'xcrun', args: ['clang-format'] }
  return null
}

const targets = all
  ? walkNativeSources().map((file) => ({ file, ranges: null }))
  : changed ? changedFilesAgainstGitState() : []
if (targets.length === 0) {
  console.log('[native lint] no native Objective-C/C++ sources to check')
  process.exit(0)
}

const clangFormat = resolveClangFormat()
if (!clangFormat) {
  console.error('[native lint] clang-format not found. Install Xcode command line tools or set CLANG_FORMAT=/path/to/clang-format.')
  process.exit(1)
}

const scope = all ? '' : ' (changed lines only)'
console.log(`[native lint] ${fix ? 'formatting' : 'checking'} ${targets.length} native source file${targets.length === 1 ? '' : 's'}${scope}`)

// clang-format accepts --lines for a single input file, so each file runs on its own.
let failed = false
for (const { file, ranges } of targets) {
  const result = run(clangFormat.command, [
    ...clangFormat.args,
    '--style=file',
    ...(fix ? ['-i'] : ['--dry-run', '--Werror']),
    ...(ranges ?? []).map(([start, end]) => `--lines=${start}:${end}`),
    file,
  ], { stdio: 'inherit' })
  if (result.status !== 0) failed = true
}
if (failed) process.exit(1)
