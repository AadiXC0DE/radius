import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('contentview HTML fullscreen is bridged to native window fullscreen', () => {
  const tabManagerSource = source('src/renderer/features/tabs/runtime/tab-manager.ts')
  const preloadSource = source('src/preload/lib/browser-shell.ts')
  const mainSource = source('src/main/index.ts')

  assert.match(tabManagerSource, /wc\.addEventListener\('enter-html-full-screen', onEnterHtmlFullScreen\)/)
  assert.match(tabManagerSource, /wc\.addEventListener\('leave-html-full-screen', onLeaveHtmlFullScreen\)/)
  assert.match(tabManagerSource, /setContentViewHtmlFullscreen\(\{ webContentsId: wc\.id, fullscreen \}\)/)
  assert.match(tabManagerSource, /const onDestroyed = \(\) => \{\s*requestContentViewHtmlFullscreen\(false\)/s)

  assert.match(preloadSource, /WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL/)
  assert.match(preloadSource, /setContentViewHtmlFullscreen: \(request: BrowserShellContentViewHtmlFullscreenRequest\)/)

  assert.match(mainSource, /WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL/)
  assert.match(mainSource, /return setContentViewHtmlFullscreen\(window, request\)/)
})
