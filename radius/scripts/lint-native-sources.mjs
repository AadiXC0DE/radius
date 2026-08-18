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

function changedFilesAgainstGitState() {
  const files = new Set()

  const baseRef =
    process.env.NATIVE_LINT_BASE_REF ||
    ['origin/main', 'main', 'master'].find((ref) => git(['rev-parse', '--verify', '--quiet', ref]))

  if (baseRef) {
    const mergeBase = git(['merge-base', 'HEAD', baseRef])
    if (mergeBase) {
      for (const file of parseLines(git(['diff', '--name-only', '--diff-filter=ACMR', mergeBase, 'HEAD', '--', 'native']))) {
        files.add(file)
      }
    }
  }

  for (const file of parseLines(git(['diff', '--name-only', '--diff-filter=ACMR', '--', 'native']))) files.add(file)
  for (const file of parseLines(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', 'native']))) files.add(file)
  for (const file of parseLines(git(['ls-files', '--others', '--exclude-standard', '--', 'native']))) files.add(file)

  return existingNativeSources([...files])
}

function resolveClangFormat() {
  const explicit = process.env.CLANG_FORMAT
  if (explicit) return { command: explicit, args: [] }
  const xcrunTool = xcrunFind('clang-format')
  if (xcrunTool) return { command: 'xcrun', args: ['clang-format'] }
  return null
}

const files = all ? walkNativeSources() : changed ? changedFilesAgainstGitState() : []
if (files.length === 0) {
  console.log('[native lint] no native Objective-C/C++ sources to check')
  process.exit(0)
}

const clangFormat = resolveClangFormat()
if (!clangFormat) {
  console.error('[native lint] clang-format not found. Install Xcode command line tools or set CLANG_FORMAT=/path/to/clang-format.')
  process.exit(1)
}

const formatterArgs = [
  ...clangFormat.args,
  '--style=file',
  ...(fix ? ['-i'] : ['--dry-run', '--Werror']),
  ...files,
]

console.log(`[native lint] ${fix ? 'formatting' : 'checking'} ${files.length} native source file${files.length === 1 ? '' : 's'}`)

const result = run(clangFormat.command, formatterArgs, { stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
