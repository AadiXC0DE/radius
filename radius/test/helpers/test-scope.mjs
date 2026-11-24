// Splits Radius's test files between CI's Linux and macOS jobs.
//
// Loaded through NODE_OPTIONS=--import by scripts/run-test-suites.mjs when
// RADIUS_TEST_SCOPE is set. Node's test runner starts every test file in its
// own process, so this runs once per file, before the file:
//   RADIUS_TEST_SCOPE=portable  skip the files listed in test/macos-only.json
//   RADIUS_TEST_SCOPE=macos     run only those files
// An out-of-scope file reports one skipped test (named after the file, with
// the reason) and its own tests never load.

import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const radiusRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function macosOnlyFiles() {
  return new Set(JSON.parse(readFileSync(join(radiusRoot, 'test', 'macos-only.json'), 'utf8')).files)
}

/** True when this test file belongs to the given scope. */
export function inScope(scope, file, macosOnly = macosOnlyFiles()) {
  const needsMacos = macosOnly.has(file)
  if (scope === 'portable') return !needsMacos
  if (scope === 'macos') return needsMacos
  return true
}

function testFileOfThisProcess() {
  // Only a test file's own process: not the runner, not Electron or other
  // processes a test starts (they inherit NODE_OPTIONS and NODE_TEST_CONTEXT).
  if (!process.env.NODE_TEST_CONTEXT || process.versions.electron) return null
  const entry = process.argv[1]
  if (!entry || !/\.test\.(?:[cm]?jsx?|[cm]?tsx?)$/.test(entry)) return null
  const file = relative(radiusRoot, entry).split(sep).join('/')
  return file.startsWith('..') ? null : file
}

const scope = process.env.RADIUS_TEST_SCOPE
if (scope === 'portable' || scope === 'macos') {
  const file = testFileOfThisProcess()
  if (file && !inScope(scope, file)) {
    test(file, { skip: scope === 'portable' ? 'needs macOS: runs in the macOS job' : 'portable: runs in the Linux job' }, () => {})
    // Load the file as an empty module, so none of its own tests are defined.
    const entry = pathToFileURL(process.argv[1]).href
    registerHooks({
      load(url, context, nextLoad) {
        const loaded = nextLoad(url, context)
        return url === entry ? { ...loaded, source: '', shortCircuit: true } : loaded
      },
    })
  }
}
