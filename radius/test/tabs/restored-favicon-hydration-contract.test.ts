import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

test('restored tab sessions seed and warm favicon state before page load', () => {
  const source = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    'utf8',
  )

  assert.match(source, /function warmRestoredTabFavicons/)
  assert.match(source, /const preferredPixelSize = getPreferredFaviconPixelSize\(\)/)
  assert.match(source, /registerFaviconSourceForWebContents\(favicon, handle\)/)
  assert.match(source, /ensureSavedPageFaviconDataUri\([\s\S]*preferredPixelSize,[\s\S]*favicons/)
  assert.match(source, /if \(dataUri\) return[\s\S]*ensureFaviconDataUri\(favicon, preferredPixelSize\)/)

  const startupRestoreStart = source.indexOf('if (nativeWindowHandles && nativeWindowHandles.length > 0)')
  const startupRestoreEnd = source.indexOf('if (!offTheRecord && explicitSnapshot?.tabs.length)', startupRestoreStart)
  assert.notEqual(startupRestoreStart, -1)
  assert.notEqual(startupRestoreEnd, -1)
  const startupRestoreSource = source.slice(startupRestoreStart, startupRestoreEnd)
  assert.match(
    startupRestoreSource,
    /manager\.foldNativeSnapshotOrder\([\s\S]*warmRestoredTabFavicons\(explicitSnapshot\.tabs, nativeWindowHandles\)/,
  )

  assert.match(source, /warmRestoredTabFavicons\(snapshot\.tabs, restored\.handles\)/)
  assert.match(source, /initialObservedState: tab[\s\S]*restoredObservedStateForTab/)
  assert.doesNotMatch(source, /browserTabId:\s*webContentsId/)
  assert.match(source, /nativeStateById\.get\(handle\.id\)/)
  assert.match(source, /restored\.snapshot\.states\.find\(\(state\) => state\.id === handle\.id\)/)
})
