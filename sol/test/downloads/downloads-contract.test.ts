import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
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
    'onDownloadRemoved',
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

test('download records expose authoritative snapshot state', () => {
  const typesSource = readSource('src/shared/downloads/types.ts')
  const serviceSource = readSource('src/main/features/downloads/download-service.ts')
  const hookSource = readSource('src/renderer/features/downloads/hooks/useDownloadsHistory.ts')
  const visibilitySource = readSource('src/shared/downloads/visibility.ts')
  const downloadsPageSource = readSource('src/renderer/internal-pages/downloads/main.tsx')

  assert.match(typesSource, /DownloadSnapshotState = 'active' \| 'paused' \| 'completed' \| 'cancelled' \| 'interrupted' \| 'failed'/)
  assert.match(typesSource, /progress: DownloadProgress/)
  assert.match(typesSource, /capabilities: DownloadCapabilities/)
  assert.match(typesSource, /completedAt\?: number/)
  assert.match(typesSource, /importedAt\?: number/)
  assert.match(serviceSource, /getDownloadSnapshots/)
  assert.match(serviceSource, /download-snapshot-updated/)
  assert.match(serviceSource, /importedDownloadHistoryAtMs/)
  assert.match(serviceSource, /normalizeSnapshot/)
  assert.match(serviceSource, /statusFromSnapshotState/)
  assert.match(serviceSource, /session\.openDownload\(id\)/)
  assert.match(visibilitySource, /item\.state === 'active' \|\| item\.state === 'paused'/)
  assert.match(visibilitySource, /DOWNLOADS_TRAY_RECENCY_MS = 24 \* 60 \* 60 \* 1000/)
  assert.match(visibilitySource, /DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS = 60 \* 60 \* 1000/)
  assert.match(hookSource, /activeDownload\.progress\.fraction/)
  assert.doesNotMatch(hookSource, /receivedBytes\s*<\s*item\.totalBytes/)
  assert.match(downloadsPageSource, /switch \(item\.state\)/)
})

test('electron download snapshot observers unregister before self-removal', (t) => {
  const sessionCcPath = resolve(repoRoot, '../electron-dev/src/electron/shell/browser/api/electron_api_session.cc')
  if (!existsSync(sessionCcPath)) {
    t.skip('Electron fork source checkout is not present.')
    return
  }

  const sessionSource = readFileSync(sessionCcPath, 'utf8')
  assert.match(
    sessionSource,
    /void OnDownloadRemoved\(download::DownloadItem\* item\) override \{[\s\S]*?item->RemoveObserver\(this\);[\s\S]*?session_->OnDownloadSnapshotRemoved\(id\);/,
  )
  assert.match(
    sessionSource,
    /void OnDownloadDestroyed\(download::DownloadItem\* item\) override \{[\s\S]*?item->RemoveObserver\(this\);[\s\S]*?session_->OnDownloadSnapshotDestroyed\(id\);/,
  )
})

test('chrome downloads route is user-facing and no longer rewritten in browser-shell', () => {
  const urlsSource = readSource('src/shared/internal-pages/urls.ts')
  const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const triggerSource = readSource('src/renderer/features/downloads/components/DownloadsTrigger.tsx')

  assert.match(urlsSource, /CHROME_DOWNLOADS_URL = 'chrome:\/\/downloads'/)
  assert.match(urlsSource, /DOWNLOADS_URL = 'browser-shell:\/\/downloads'/)
  assert.match(runtimeSource, /resolveInternalPageAlias\(target\)/)
  assert.match(runtimeSource, /toUserFacingInternalPageUrl\(observedUrl\)/)
  assert.match(triggerSource, /addTab\(CHROME_DOWNLOADS_URL\)/)
  assert.doesNotMatch(urlsSource, /return `\$\{DOWNLOADS_URL\}/)
})

test('native downloads refresh file icons after downloads finish', () => {
  const source = readSource('src/main/features/downloads/native-downloads-popover-router.ts')
  const nativeSource = readSource('native/macos-downloads/src/macos_downloads_bridge.mm')

  assert.match(source, /async resolveFileIconDataUrl/)
  assert.match(source, /isActiveDownload\(item\)/)
  assert.match(source, /downloadService\.getFileIconDataUrl\(item\.id\)/)
  assert.match(source, /const downloads = await this\.buildNativeItems\(recent\)/)
  assert.match(nativeSource, /orderedDownloadStatuses/)
  assert.match(nativeSource, /DownloadsHoverIconButtonView/)
  assert.match(nativeSource, /makeFinderIconButton/)
  assert.match(nativeSource, /statuses addObject:NativeString\(dl\[@"status"\], @"completed"\)/)
  assert.match(nativeSource, /newStatus = NativeString\(downloads\[i\]\[@"status"\], @"completed"\)/)
})
