import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { electronSourceTest, resolveElectronSourcePath } from '../helpers/electron-source.ts'

import {
  normalizePageThemeColor,
  resolvePageTopBarTint,
} from '../../src/renderer/features/shell/lib/page-topbar-tint.ts'
import {
  clearPageTopBarTintColorCacheForTest,
  getCachedPageTopBarTintColor,
  rememberPageTopBarTintColor,
} from '../../src/renderer/features/shell/lib/page-topbar-tint-cache.ts'

const repoRoot = join(import.meta.dirname, '..', '..')

function source(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('Radius browser chrome consumes native top-edge color state', () => {
  assert.equal(normalizePageThemeColor('#36d'), '#3366dd')
  assert.equal(resolvePageTopBarTint('#000000', 'https://example.test')?.foregroundColor, 'rgba(255, 255, 255, 0.94)')
  assert.equal(resolvePageTopBarTint('#ffffff', 'https://example.test')?.foregroundColor, 'rgba(0, 0, 0, 0.84)')
  assert.equal(resolvePageTopBarTint('#3367d6', 'radius://newtab'), null)

  const topBar = source('src/renderer/features/shell/components/browser-top-bar.tsx')
  const cellTopBar = source('src/renderer/features/shell/components/browser-cell-top-bar.tsx')
  const app = source('src/renderer/app/App.tsx')
  const tintCache = source('src/renderer/features/shell/lib/page-topbar-tint-cache.ts')
  const styles = source('src/renderer/shared/styles/browser-shell.css')
  const runtime = source('src/renderer/features/tabs/runtime/tab-manager.ts')

  assert.match(runtime, /readonly topEdgeColor\?: string \| null/)
  assert.match(runtime, /state\.topEdgeColor/)
  assert.match(cellTopBar, /webContentsTopEdgeColor/)
  assert.match(cellTopBar, /const cell = useBrowserCell\(\)/)
  assert.match(cellTopBar, /const frame = useBrowserShellFrame\(\)/)
  assert.match(cellTopBar, /useBookmarksBarItems\(shouldShowBookmarkBar \? cell\.webContents : null\)/)
  assert.match(cellTopBar, /isChatPageUrl\(cell\.cellUrl\)/)
  assert.match(cellTopBar, /function BrowserCellTopBarWithChat/)
  assert.match(cellTopBar, /useChatHostState\(\)/)
  assert.doesNotMatch(cellTopBar, /useBrowserShellChatHost/)
  assert.match(cellTopBar, /typeof tab\?\.topEdgeColor === 'string' \? tab\.topEdgeColor : webContentsTopEdgeColor/)
  assert.match(cellTopBar, /pageThemeColor=\{pageThemeColor\}/)
  assert.match(cellTopBar, /getCachedPageTopBarTintColor\(cell\.cellUrl\)/)
  assert.match(cellTopBar, /rememberPageTopBarTintColor\(cell\.cellUrl, sampledPageThemeColor\)/)
  assert.match(app, /ActivePageTintFrameSync/)
  assert.match(app, /React\.useLayoutEffect\(\(\) => \{\s*const frame = document\.querySelector<HTMLElement>\('\.window-frame'\)/s)
  assert.match(app, /--window-c-tab-active-bg/)
  assert.match(app, /getCachedPageTopBarTintColor\(activePageTintUrl\)/)
  assert.match(app, /rememberPageTopBarTintColor\(activePageTintUrl, sampledActivePageTintColor\)/)
  assert.match(tintCache, /const MAX_CACHE_ENTRIES = 256/)
  assert.match(tintCache, /url\.hash = ''/)
  assert.match(tintCache, /url\.protocol === 'http:' \|\| url\.protocol === 'https:'/)
  assert.match(styles, /data-page-topbar-tint='true'.*\.tab\[data-active='true'\]/s)
  assert.match(styles, /data-page-topbar-tint='true'.*\.tab\[data-in-group='true'\]\[data-active='true'\][\s\S]*?background:\s*var\(--window-c-tab-active-bg\);[\s\S]*?color:\s*var\(--window-c-tab-active-text\);/s)
  assert.match(styles, /data-page-topbar-tint='true'.*\.tab-flare svg/s)
  assert.match(styles, /data-page-topbar-tint='true'.*\.tab-active-bg/s)
  const chromeTopBarTransition = styles.match(
    /\.browser-top-bar,\s*\.browser-top-bar \*\s*\{[\s\S]*?transition-property:\s*([^;]+);/,
  )
  assert.ok(chromeTopBarTransition)
  assert.doesNotMatch(chromeTopBarTransition[1], /(^|,\s*)color(\s|,|$)/)
  const tabTransition = styles.match(/\.tab\s*\{[\s\S]*?transition:\s*([\s\S]*?);[\s\S]*?\}/)
  assert.ok(tabTransition)
  assert.doesNotMatch(tabTransition[1], /(^|,)\s*color\b/)
  const activeTabTransition = styles.match(/\.tab\[data-active='true'\]\s*\{[\s\S]*?transition:\s*([\s\S]*?);[\s\S]*?\}/)
  assert.ok(activeTabTransition)
  assert.doesNotMatch(activeTabTransition[1], /(^|,)\s*color\b/)
  assert.match(styles, /\.browser-split-cell\s*\{[^}]*border: 0;/s)
  assert.match(styles, /\.browser-split-cell\[data-split='true'\]\s*\{[^}]*border: 1px solid/s)
  assert.match(topBar, /background:\s*'var\(--theme-surface-chrome\)'/)
  assert.match(topBar, /borderColor:\s*'var\(--theme-border-subtle\)'/)
  assert.match(topBar, /showBookmarksBar \? '' : 'border-b'/)
  assert.doesNotMatch(topBar, /resolvePageTopBarTint\(pageThemeColor, url\)/)
  assert.doesNotMatch(topBar, /pageTint\?\.background/)
  assert.doesNotMatch(topBar, /--browser-bookmarks-bar-bg/)
  assert.match(topBar, /--browser-chrome-icon/)
  assert.doesNotMatch(topBar, /samplePageTopStripColor/)
})

test('page top-bar tint color cache reuses exact and same-origin samples', () => {
  clearPageTopBarTintColorCacheForTest()

  rememberPageTopBarTintColor('https://example.test/docs?a=1#first', '#36d')
  assert.equal(getCachedPageTopBarTintColor('https://example.test/docs?a=1#second'), '#3366dd')
  assert.equal(getCachedPageTopBarTintColor('https://example.test/other'), '#3366dd')

  rememberPageTopBarTintColor('file:///Users/dev/example.html#one', '#123456')
  assert.equal(getCachedPageTopBarTintColor('file:///Users/dev/example.html#two'), '#123456')
  assert.equal(getCachedPageTopBarTintColor('file:///Users/dev/other.html'), null)

  rememberPageTopBarTintColor('radius://newtab', '#000000')
  assert.equal(getCachedPageTopBarTintColor('radius://newtab'), null)
})

electronSourceTest('Electron fork exposes top-edge color sampling for browser chrome', () => {
  const webContentsTs = readFileSync(resolveElectronSourcePath('electron/lib/renderer/web-contents/web-contents.ts'), 'utf8')
  const webContentsHolderCc = readFileSync(resolveElectronSourcePath('electron/shell/browser/api/electron_api_web_contents_holder.cc'), 'utf8')

  assert.match(webContentsTs, /\| 'top-edge-color-changed'/)
  assert.match(webContentsTs, /get topEdgeColor \(\): string \| null/)
  assert.match(webContentsHolderCc, /kTopEdgeColorSampleMinInterval/)
  assert.match(webContentsHolderCc, /kTopEdgeColorSampleVisibleActivationDelay/)
  assert.match(webContentsHolderCc, /ScheduleTopEdgeColorSample\(\s*true,\s*kTopEdgeColorSampleVisibleActivationDelay/s)
  assert.match(webContentsHolderCc, /CopyFromSurface/)
  assert.match(webContentsHolderCc, /IsTopEdgeColorScrollInput/)
  assert.match(webContentsHolderCc, /OnInputEventAck/)
  assert.match(webContentsHolderCc, /OnTopEdgeColorChanged/)
})
