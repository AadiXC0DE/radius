import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

const rendererRoot = join(import.meta.dirname, '../../src/renderer')

async function findMainEntrypoints(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await findMainEntrypoints(path))
      continue
    }
    if (entry.isFile() && entry.name === 'main.tsx') {
      files.push(path)
    }
  }

  return files.sort()
}

test('every Sol-owned renderer entrypoint initializes Sentry before rendering React', async () => {
  const entrypoints = await findMainEntrypoints(rendererRoot)
  assert.deepEqual(
    entrypoints.map((path) => relative(rendererRoot, path).replaceAll('\\', '/')),
    [
      'internal-pages/chat/main.tsx',
      'internal-pages/diffs/main.tsx',
      'internal-pages/editing-events/main.tsx',
      'internal-pages/tab-tearout-debug/main.tsx',
      'internal-pages/terminal/main.tsx',
      'main.tsx',
    ],
  )

  for (const entrypoint of entrypoints) {
    const source = await readFile(entrypoint, 'utf8')
    const firstImport = source.match(/^import .+$/m)?.[0] ?? ''
    assert.equal(
      firstImport,
      "import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'",
      `${relative(rendererRoot, entrypoint)} must import Sentry first`,
    )
    assert.ok(
      source.indexOf('initSentryRenderer()') < source.indexOf('createRoot('),
      `${relative(rendererRoot, entrypoint)} must initialize Sentry before createRoot`,
    )
    assert.match(
      source,
      /<SentryErrorBoundary boundaryName=/,
      `${relative(rendererRoot, entrypoint)} must wrap its React root in the Sol Sentry boundary`,
    )
  }
})
