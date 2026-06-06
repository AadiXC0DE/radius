import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '../..')

function readSource(relativePath) {
  return readFileSync(join(root, relativePath), 'utf8')
}

test('default-browser URL handoff opens incoming http URLs as Sol tabs', () => {
  const mainSource = readSource('src/main/index.ts')

  assert.match(
    mainSource,
    /app\.on\('open-url',\s*\(event,\s*url\)\s*=>/,
    'macOS default-browser URLs should be handled while Sol is already running',
  )
  assert.match(
    mainSource,
    /extractDefaultBrowserUrlsFromArgv\(process\.argv\)/,
    'startup default-browser URLs should be read from argv',
  )
  assert.match(
    mainSource,
    /openUrlInProfile\(profileId,\s*url\)/,
    'incoming default-browser URLs should route through the tab-opening bridge',
  )

  const restoreIndex = mainSource.indexOf('await restoreInitialBrowserWindows()')
  const readyIndex = mainSource.indexOf('defaultBrowserUrlRoutingReady = true')
  const flushIndex = mainSource.indexOf('flushPendingDefaultBrowserUrls()', readyIndex)
  assert.ok(restoreIndex >= 0, 'initial window restore should still exist')
  assert.ok(readyIndex > restoreIndex, 'default-browser URLs should wait until initial windows are restored')
  assert.ok(flushIndex > readyIndex, 'queued default-browser URLs should flush only after routing is ready')
})
