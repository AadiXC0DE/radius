import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('contentview HTML fullscreen is reflected from holder events only', () => {
  const tabManagerSource = source('src/renderer/features/tabs/runtime/tab-manager.ts')
  const fullscreenEventsSource = source('src/renderer/features/contentview/lib/html-fullscreen-events.ts')
  const preloadSource = source('src/preload/lib/browser-shell.ts')
  const mainSource = source('src/main/index.ts')

  assert.match(tabManagerSource, /wc\.addEventListener\('enter-html-full-screen', onEnterHtmlFullScreen\)/)
  assert.match(tabManagerSource, /wc\.addEventListener\('leave-html-full-screen', onLeaveHtmlFullScreen\)/)
  assert.match(tabManagerSource, /requestContentViewHtmlFullscreenSync\(\{\s*webContentsId: wc\.id,/s)
  const destroyedStart = tabManagerSource.indexOf('const onDestroyed = () => {')
  const nextHandler = tabManagerSource.indexOf('\n    const on', destroyedStart + 10)
  assert.ok(destroyedStart >= 0 && nextHandler > destroyedStart)
  const destroyedHandler = tabManagerSource.slice(destroyedStart, nextHandler)
  assert.match(destroyedHandler, /requestContentViewHtmlFullscreen\(false\)/)
  assert.match(destroyedHandler, /replacement && replacement !== wc && !replacement\.isDestroyed/)
  assert.match(fullscreenEventsSource, /dispatchContentViewHtmlFullscreenChange\(detail\)/)

  assert.doesNotMatch(preloadSource, /WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL/)
  assert.doesNotMatch(preloadSource, /setContentViewHtmlFullscreen/)

  assert.doesNotMatch(mainSource, /WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL/)
  assert.doesNotMatch(mainSource, /setContentViewHtmlFullscreen/)
})

test('contentview HTML fullscreen clears when the owner leaves the visible tab set', () => {
  const sessionSource = source('src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts')

  assert.match(sessionSource, /visibleTabIds\.some\(\(tabId\) => \{/)
  assert.match(sessionSource, /webContents\?\.id === htmlFullscreenWebContentsId/)
  assert.match(sessionSource, /setHtmlFullscreenWebContentsId\(null\)/)
  assert.match(sessionSource, /clear stale html fullscreen owner/)
})

test('nested split fullscreen collapses every non-owner branch', () => {
  const styles = source('src/renderer/shared/styles/browser-shell.css')

  assert.match(
    styles,
    /browser-split-child:not\(:has\(\.browser-split-cell\[data-html-fullscreen='true'\]\)\)[\s\S]*display:\s*none\s*!important/,
  )
  assert.match(
    styles,
    /browser-split-child:has\(\.browser-split-cell\[data-html-fullscreen='true'\]\)[\s\S]*flex:\s*1 1 100%\s*!important/,
  )
})

test('fullscreen chat synchronizes native contentview visibility after layout commit', () => {
  const layout = source('src/renderer/features/shell/components/two-pane-layout.tsx')

  assert.match(
    layout,
    /React\.useLayoutEffect\(\(\) => \{[\s\S]*querySelectorAll<ContentViewElement>\('contentview'\)[\s\S]*syncViewportRect\?\.\(\)/,
  )
  assert.match(layout, /\}, \[isFullscreen\]\)/)
})
