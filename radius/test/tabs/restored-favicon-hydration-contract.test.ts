import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

test('restored tab sessions seed and warm favicon state before page load', () => {
  const helpers = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/runtime/tab-session-restore-helpers.ts'),
    'utf8',
  )
  const service = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/runtime/renderer-tab-session-restore-service.ts'),
    'utf8',
  )

  assert.match(helpers, /function warmRestoredTabFavicons/)
  assert.match(helpers, /const preferredPixelSize = getPreferredFaviconPixelSize\(\)/)
  assert.match(helpers, /registerFaviconSourceForWebContents\(favicon, handle\)/)
  assert.match(helpers, /ensureSavedPageFaviconDataUri\([\s\S]*preferredPixelSize,[\s\S]*favicons/)
  assert.match(helpers, /if \(dataUri\) return[\s\S]*ensureFaviconDataUri\(favicon, preferredPixelSize\)/)

  const startupRestoreStart = service.indexOf('readonly adoptPrecreated =')
  const startupRestoreEnd = service.indexOf('readonly bootstrapEmptyWindow =', startupRestoreStart)
  assert.notEqual(startupRestoreStart, -1)
  assert.notEqual(startupRestoreEnd, -1)
  const startupRestoreSource = service.slice(startupRestoreStart, startupRestoreEnd)
  assert.match(
    startupRestoreSource,
    /tabManager\.foldNativeSnapshotOrder\([\s\S]*binding\.warmFavicons\([\s\S]*faviconTabsFromNativeSnapshot\(nativeSnapshot\.handles, nativeSnapshot\.states\)/,
  )

  assert.match(service, /binding\.warmFavicons\(snapshot\.tabs, restored\.handles\)/)
  assert.match(service, /initialObservedState: tab[\s\S]*restoredObservedStateForTab/)
  assert.match(service, /finalNativeStateById\.get\(handle\.id\)/)
  assert.match(service, /restoredNativeTabGroupsFromSession\([\s\S]*restored\.snapshot\.states/)
  assert.match(helpers, /groupIdByTabId\.get\(handle\.id\)/)
})
