import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const browserSplitCellSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-cell.tsx', import.meta.url),
  'utf8',
)
const contentViewportSource = readFileSync(
  new URL('../../src/renderer/features/contentview/components/content-viewport.tsx', import.meta.url),
  'utf8',
)
const browserCellContentSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-cell-content.tsx', import.meta.url),
  'utf8',
)
const rendererGlobalTypesSource = readFileSync(
  new URL('../../src/renderer/global.d.ts', import.meta.url),
  'utf8',
)
const configuredElectronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT?.trim()
const forkContentViewElementPath = configuredElectronSourceRoot
  ? resolve(configuredElectronSourceRoot, 'lib/renderer/content-view/content-view-element.ts')
  : fileURLToPath(
      new URL('../../../electron-dev/src/electron/lib/renderer/content-view/content-view-element.ts', import.meta.url),
    )
const forkContentViewElementSource = existsSync(forkContentViewElementPath)
  ? readFileSync(forkContentViewElementPath, 'utf8')
  : null

test('split cell leaves inactive-pane first click delivery to native contentview', () => {
  assert.match(browserSplitCellSource, /const handlePointerDownCapture = React\.useCallback/)
  assert.match(browserSplitCellSource, /getContentViewEventTarget\(event\.target\)/)
  assert.match(browserSplitCellSource, /const shouldPromoteCell = !cellAlreadyFocused/)
  assert.match(browserSplitCellSource, /nativeFirstMouseBehavior/)
  assert.match(browserSplitCellSource, /focusLatestCell\('contentview-pointer-down-capture'\)/)
  assert.match(browserSplitCellSource, /onPointerDownCapture=\{handlePointerDownCapture\}/)
  assert.match(browserSplitCellSource, /onFocusCapture=\{handleFocusCapture\}/)
  assert.match(browserSplitCellSource, /guest-focus-request/)

  assert.doesNotMatch(browserSplitCellSource, /handlePointerUpCapture/)
  assert.doesNotMatch(browserSplitCellSource, /resolveSplitContentViewPointerReplay/)
  assert.doesNotMatch(browserSplitCellSource, /dispatchSplitContentViewClickThrough/)
  assert.doesNotMatch(browserSplitCellSource, /buildGuestClickReplayScript/)
  assert.doesNotMatch(browserSplitCellSource, /setPointerCapture/)
})

test('split cell contentview focus capture does not steal guest focus routing', () => {
  assert.match(browserSplitCellSource, /const handleFocusCapture = React\.useCallback/)
  assert.match(browserSplitCellSource, /\[CV\]\[H5\]\[H7\] browserSplitCell\.focusCapture/)
  assert.match(browserSplitCellSource, /getContentViewEventTarget\(event\.target\)/)
  assert.match(browserSplitCellSource, /if \(contentViewTarget\) return/)
  assert.match(browserSplitCellSource, /focusLatestCell\('focus-capture'\)/)
})

test('native guest focus is observed without issuing another guest focus command', () => {
  assert.match(
    browserSplitCellSource,
    /focusLatestCell\('guest-focus-request', \{ nativeGuestAlreadyFocused: true \}\)/,
  )
  assert.match(browserCellContentSource, /onGuestFocus=\{requestFocus\}/)
  assert.doesNotMatch(browserCellContentSource, /webContents\.addEventListener\('focus'/)
})

test('Radius browser contentviews opt into native first-mouse forwarding', {
  skip: forkContentViewElementSource === null
    ? 'Full Electron fork checkout is not available in this worktree.'
    : false,
}, () => {
  assert.ok(forkContentViewElementSource)
  assert.match(contentViewportSource, /setFirstMouseBehavior\?\.\('focus-and-forward'\)/)
  assert.match(contentViewportSource, /firstmousebehavior="focus-and-forward"/)
  assert.match(rendererGlobalTypesSource, /type ContentViewFirstMouseBehavior = 'legacy' \| 'focus-and-forward'/)
  assert.match(rendererGlobalTypesSource, /setFirstMouseBehavior\?\(mode: ContentViewFirstMouseBehavior\)/)
  assert.match(forkContentViewElementSource, /type ContentViewFirstMouseBehavior = 'legacy' \| 'focus-and-forward'/)
  assert.match(forkContentViewElementSource, /setFirstMouseBehavior\(mode: ContentViewFirstMouseBehavior\)/)
  assert.match(forkContentViewElementSource, /firstMouseBehavior: true/)
})
