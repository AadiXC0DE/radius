import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

// Structural guard: only the observability folders (and the build-time vite
// configs that need `@sentry/vite-plugin`) may import from any `@sentry/*`
// package. Adapters expose typed helpers like `withSentryMain` /
// `withSentryRenderer` so the rest of the codebase never reaches for the SDK
// directly. Catching this in CI prevents a stray `import * as Sentry from
// '@sentry/electron/main'` from re-introducing the boundary leak that this
// refactor closes.

const srcRoot = join(import.meta.dirname, '../../src')
const buildRoot = join(import.meta.dirname, '../../build')

const SENTRY_IMPORT_RE = /from\s+['"](@sentry\/[^'"]+)['"]/g

const ALLOWED_PREFIXES = [
  'src/main/lib/observability/',
  'src/renderer/lib/observability/',
  // Content-fetch owns a Sentry adapter that lives next to its feature
  // contract; this is an explicit boundary crossing.
  'src/main/lib/content-fetch/content-fetch-sentry-adapter.ts',
  // The Electron preload bootstrap pulls in `@sentry/electron/preload` for
  // its side effects; not a code path Sentry usage leaks through.
  'src/preload/index.ts',
]

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
  try {
    entries = await readdir(dir, { withFileTypes: true, encoding: 'utf8' })
  } catch {
    return out
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...await walk(path))
      continue
    }
    if (!entry.isFile()) continue
    if (!/\.(ts|tsx|mts|cts|mjs|cjs|js)$/.test(entry.name)) continue
    out.push(path)
  }
  return out
}

function isAllowed(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/')
  return ALLOWED_PREFIXES.some((prefix) => normalized.startsWith(prefix))
}

test('only observability adapters import from @sentry/*', async () => {
  const files = [...await walk(srcRoot)]

  // The build/ folder is allowed to import @sentry/vite-plugin since the
  // source-map upload only runs at build time. Skip those entirely.
  const buildExists = await stat(buildRoot).then((s) => s.isDirectory()).catch(() => false)
  if (buildExists) {
    // Sanity check: nothing under `build/` should ship to runtime, so we
    // don't enforce the boundary here.
  }

  const violations: Array<{ file: string; module: string }> = []

  for (const file of files) {
    const relPath = relative(join(import.meta.dirname, '../..'), file)
    if (isAllowed(relPath)) continue

    const source = await readFile(file, 'utf8')
    for (const match of source.matchAll(SENTRY_IMPORT_RE)) {
      violations.push({ file: relPath, module: match[1] })
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found ${violations.length} files importing @sentry/* outside the observability boundary:\n` +
      violations.map((v) => `  ${v.file} imports ${v.module}`).join('\n'),
  )
})
