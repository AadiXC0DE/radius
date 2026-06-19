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
    'showWarning',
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
  assert.match(mainSource, /registerDownloadsHandlers\(\{\s*resolveScopeForWindow: resolveDownloadScopeForWindow,\s*\}\)/)
})

test('download recencies are scoped to the owning profile partition', () => {
  const mainSource = readSource('src/main/index.ts')
  const serviceSource = readSource('src/main/features/downloads/download-service.ts')
  const handlersSource = readSource('src/main/features/downloads/downloads.ts')
  const sessionSource = readSource('src/main/features/downloads/session.ts')
  const privateBrowsingSource = readSource('src/main/features/private-browsing/private-browsing.ts')
  const nativePopoverSource = readSource('src/main/features/downloads/native-downloads-popover-router.ts')

  assert.match(mainSource, /function resolveDownloadScopeForWindow/)
  assert.match(mainSource, /resolveBrowserShellProfileForWindow\(window\)\?\.partition/)
  assert.match(serviceSource, /private readonly recordScopes = new Map<string, string>\(\)/)
  assert.match(serviceSource, /installSession\(ses: Session, scopeId: string\)/)
  assert.match(serviceSource, /list\(scopeId\?: string \| null\)/)
  assert.match(serviceSource, /clear\(scopeId\?: string \| null\)/)
  assert.match(serviceSource, /this\.resolveWindowScope\(window\) === scopeId/)
  assert.match(handlersSource, /downloadService\.list\(scopeForSender\(event\.sender\)\)/)
  assert.match(handlersSource, /downloadService\.clear\(scopeForSender\(event\.sender\)\)/)
  assert.match(sessionSource, /registerDownloadsForSession\(session\.fromPartition\(profile\.partition\), profile\.partition\)/)
  assert.match(privateBrowsingSource, /registerDownloadsForSession\(privateSession, profile\.partition\)/)
  assert.match(nativePopoverSource, /activeScopeId/)
  assert.match(nativePopoverSource, /downloadService\s*\.\s*list\(this\.activeScopeId\)/)
  assert.match(nativePopoverSource, /downloadService\.clear\(this\.activeScopeId\)/)
})

test('browser downloads leave file destination management to Chromium', () => {
  const source = readSource('src/main/features/downloads/download-service.ts')

  assert.doesNotMatch(source, /function resolveDownloadsDirectory\(\)/)
  assert.doesNotMatch(source, /function resolveUniqueDownloadPath\(/)
  assert.doesNotMatch(source, /BSHELL_DOWNLOADS_DIR/)
  assert.doesNotMatch(source, /setSavePath\(/)
})

test('downloads are not part of the registered Sol internal page catalog', () => {
  const directCatalogPath = resolve(repoRoot, 'src/main/lib/internal-pages/register-internal-pages.ts')
  const buildScriptSource = readSource('scripts/build-internal-pages.cjs')
  const solCoreSurfacesSource = readSource('src/shared/sol-core-surfaces/surfaces.json')

  assert.equal(existsSync(directCatalogPath), false)
  assert.match(buildScriptSource, /sol-core-surfaces/)
  assert.doesNotMatch(buildScriptSource, /DOWNLOADS_PAGE|contracts\/downloads|(?:export\s+)?const\s+INTERNAL_PAGES\s*=/)
  assert.doesNotMatch(solCoreSurfacesSource, /downloads/)
})

test('download records expose authoritative snapshot state', () => {
  const typesSource = readSource('src/shared/downloads/types.ts')
  const serviceSource = readSource('src/main/features/downloads/download-service.ts')
  const hookSource = readSource('src/renderer/features/downloads/hooks/useDownloadsHistory.ts')
  const visibilitySource = readSource('src/shared/downloads/visibility.ts')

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

test('downloads route and view-all action use Chrome downloads instead of a Sol page', () => {
  const urlsSource = readSource('src/shared/internal-pages/urls.ts')
  const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const triggerSource = readSource('src/renderer/features/downloads/components/DownloadsTrigger.tsx')

  assert.match(urlsSource, /CHROME_DOWNLOADS_URL = 'chrome:\/\/downloads'/)
  assert.match(urlsSource, /DOWNLOADS_URL = CHROME_DOWNLOADS_URL/)
  assert.match(runtimeSource, /resolveInternalPageAlias\(target\)/)
  assert.match(runtimeSource, /toUserFacingInternalPageUrl\(observedUrl\)/)
  assert.match(triggerSource, /addTab\(CHROME_DOWNLOADS_URL\)/)
  assert.doesNotMatch(triggerSource, /\bDOWNLOADS_URL\b/)
  assert.doesNotMatch(runtimeSource, /downloads:list-request/)
  assert.doesNotMatch(runtimeSource, /downloads:clear/)
  assert.doesNotMatch(runtimeSource, /downloads:remove/)
  assert.match(urlsSource, /return `\$\{CHROME_DOWNLOADS_URL\}/)
})

test('tab manager answers download warning prompts', () => {
  const source = readSource('src/renderer/features/tabs/runtime/tab-manager.ts')

  assert.match(source, /function downloadWarningKindFromPromptKind/)
  assert.match(source, /kind === 'download-dangerous'/)
  assert.match(source, /kind === 'download-insecure'/)
  assert.match(source, /kind === 'download-mixed-content'/)
  assert.match(source, /window\.browserShell\?\.downloads\?\.showWarning/)
  assert.match(source, /prompt\.respond\?\.\(\{ keep: response\?\.action === 'keep' \}\)/)
  assert.match(source, /respondToDownloadWarningPrompt\(prompt, payload\)/)
})

test('native downloads refresh file icons after downloads finish', () => {
  const source = readSource('src/main/features/downloads/native-downloads-popover-router.ts')
  const nativeSource = readSource('native/macos-downloads/src/macos_downloads_bridge.mm')
  const devPreviewSource = readSource('src/main/features/downloads/dev-native-downloads-preview.ts')

  assert.match(source, /async resolveFileIconDataUrl/)
  assert.match(source, /isActiveDownload\(item\)/)
  assert.match(source, /downloadService\.getFileIconDataUrl\(item\.id\)/)
  assert.match(source, /const downloads = await this\.buildNativeItems\(recent\)/)
  assert.match(nativeSource, /orderedDownloadStatuses/)
  assert.match(nativeSource, /DownloadsHoverIconButtonView/)
  assert.match(nativeSource, /makeFinderIconButton/)
  assert.match(nativeSource, /showDownloadsPreviewWindow/)
  assert.match(nativeSource, /closeDownloadsPreviewWindow/)
  assert.match(nativeSource, /statuses addObject:NativeString\(dl\[@"status"\], @"completed"\)/)
  assert.match(nativeSource, /newStatus = NativeString\(downloads\[i\]\[@"status"\], @"completed"\)/)
  for (const status of ['progressing', 'paused', 'completed', 'cancelled', 'interrupted', 'failed']) {
    assert.match(devPreviewSource, new RegExp(`status: '${status}'`))
  }
})
