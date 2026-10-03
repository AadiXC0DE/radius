import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolveElectronSourcePath } from '../helpers/electron-source.ts'

const browserSplitCellSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-cell.tsx', import.meta.url),
  'utf8',
)
const contentViewportSource = readFileSync(
  new URL('../../src/renderer/features/contentview/components/content-viewport.tsx', import.meta.url),
  'utf8',
)
const contentViewHostServiceSource = readFileSync(
  new URL('../../src/renderer/features/contentview/runtime/renderer-contentview-host-service.ts', import.meta.url),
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
const electronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT
const forkContentViewElementPath = electronSourceRoot
  ? resolve(electronSourceRoot, 'electron/lib/renderer/content-view/content-view-element.ts')
  : new URL('../../../electron-dev/src/electron/lib/renderer/content-view/content-view-element.ts', import.meta.url)
const forkContentViewElementSource = readFileSync(forkContentViewElementPath, 'utf8')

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

test('Radius browser contentviews opt into native first-mouse forwarding', () => {
  assert.match(contentViewHostServiceSource, /setFirstMouseBehavior\?\.\('focus-and-forward'\)/)
  assert.match(contentViewportSource, /firstmousebehavior="focus-and-forward"/)
  assert.match(rendererGlobalTypesSource, /type ContentViewFirstMouseBehavior = 'legacy' \| 'focus-and-forward'/)
  assert.match(rendererGlobalTypesSource, /setFirstMouseBehavior\?\(mode: ContentViewFirstMouseBehavior\)/)
  assert.match(forkContentViewElementSource, /type ContentViewFirstMouseBehavior = 'legacy' \| 'focus-and-forward'/)
  assert.match(forkContentViewElementSource, /setFirstMouseBehavior\(mode: ContentViewFirstMouseBehavior\)/)
  assert.match(forkContentViewElementSource, /firstMouseBehavior: true/)
})
