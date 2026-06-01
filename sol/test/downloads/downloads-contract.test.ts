import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('preload exposes the complete downloads API', () => {
  const source = readSource('src/preload/lib/browser-shell.ts')

  for (const method of [
    'list',
    'cancel',
    'pause',
    'resume',
    'showInFolder',
    'open',
    'remove',
    'clear',
    'getFileIcon',
    'showNativePopover',
    'closeNativePopover',
    'isNativeAvailable',
    'getTestActionLog',
    'clearTestActionLog',
    'onDownloadUpdated',
    'onNativeCleared',
    'onNativeViewAll',
    'onNativePopoverClosed',
  ]) {
    assert.match(source, new RegExp(`${method}:`))
  }
})

test('downloads handlers are registered at startup', () => {
  const mainSource = readSource('src/main/index.ts')
  assert.match(mainSource, /registerDownloadsForAllProfiles\(profileRegistry\)/)
  assert.match(mainSource, /registerDownloadsHandlers\(\)/)
})

test('browser downloads default to the user Downloads folder', () => {
  const source = readSource('src/main/features/downloads/download-service.ts')

  assert.match(source, /function resolveDownloadsDirectory\(\)/)
  assert.match(source, /process\.env\.BSHELL_DOWNLOADS_DIR/)
  assert.match(source, /app\.getPath\('home'\), 'Downloads'/)
  assert.match(source, /fs\.mkdirSync\(homeDownloads, \{ recursive: true \}\)/)
  assert.doesNotMatch(source, /const downloadsDirectory = process\.env\.BSHELL_DOWNLOADS_DIR \|\| app\.getPath\('downloads'\)/)
})

test('downloads internal page is part of the registered page catalog', () => {
  const source = readSource('src/main/lib/internal-pages/register-internal-pages.ts')
  assert.match(source, /DOWNLOADS_PAGE/)
  assert.match(source, /INTERNAL_PAGES[\s\S]*DOWNLOADS_PAGE/)
})

test('chrome downloads route is user-facing and no longer rewritten in browser-shell', () => {
  const urlsSource = readSource('src/shared/internal-pages/urls.ts')
  const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const triggerSource = readSource('src/renderer/features/downloads/components/DownloadsTrigger.tsx')

  assert.match(urlsSource, /CHROME_DOWNLOADS_URL = 'chrome:\/\/downloads'/)
  assert.match(urlsSource, /DOWNLOADS_URL = 'browser-shell:\/\/downloads'/)
  assert.match(runtimeSource, /resolveInternalPageAlias\(target\)/)
  assert.match(runtimeSource, /toUserFacingInternalPageUrl\(webContents\.url/)
  assert.match(triggerSource, /addTab\(CHROME_DOWNLOADS_URL\)/)
  assert.doesNotMatch(urlsSource, /return `\$\{DOWNLOADS_URL\}/)
})

test('native downloads refresh file icons after downloads finish', () => {
  const source = readSource('src/main/features/downloads/native-downloads-popover-router.ts')

  assert.match(source, /async resolveFileIconDataUrl/)
  assert.match(source, /isDownloadActive\(item\)/)
  assert.match(source, /downloadService\.getFileIconDataUrl\(item\.id\)/)
  assert.match(source, /const downloads = await this\.buildNativeItems\(recent\)/)
})
