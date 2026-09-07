import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { PageFocusController } from '@renderer/internal-pages/shared/page-focus'
import type { BrowserFocusIntent, BrowserFocusTarget } from '@shared/tabs/browser-focus-intent'

function intent(requestId: number, target: BrowserFocusTarget): BrowserFocusIntent {
  return { requestId, target, targetTabId: 42 }
}

test('mounting or hydrating a composer does not create a focus request', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  controller.flush()
  assert.equal(focused, 0)
})

test('a composer request waits for both editor readiness and native document focus', () => {
  let documentFocused = false
  let focused = 0
  const controller = new PageFocusController(() => documentFocused)
  controller.update(intent(1, 'chat-composer'))
  controller.bind(() => { focused += 1; return true })
  assert.equal(focused, 0)
  documentFocused = true
  controller.flush()
  controller.flush()
  controller.update(intent(1, 'chat-composer'))
  assert.equal(focused, 1)
})

test('initial composer focus waits for native document focus without hydration', () => {
  let documentFocused = false
  let focused = 0
  const controller = new PageFocusController(() => documentFocused)
  controller.requestInitialComposerFocus()
  controller.bind(() => { focused += 1; return true })
  assert.equal(focused, 0)
  documentFocused = true
  controller.flush()
  assert.equal(focused, 1)
})

test('a newer browser focus owner cancels initial composer focus', () => {
  let documentFocused = false
  let focused = 0
  const controller = new PageFocusController(() => documentFocused)
  controller.requestInitialComposerFocus()
  controller.update(intent(1, 'address-bar'))
  controller.bind(() => { focused += 1; return true })
  documentFocused = true
  controller.flush()
  assert.equal(focused, 0)
})

test('Cmd+L cancels pending Cmd+E and dismissal never resurrects it', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.update(intent(1, 'chat-composer'))
  controller.update(intent(2, 'address-bar'))
  controller.bind(() => { focused += 1; return true })
  controller.update(intent(3, 'page'))
  controller.flush()
  assert.equal(focused, 0)
  controller.update(intent(4, 'chat-composer'))
  assert.equal(focused, 1)
})

test('browser chrome cancels pending composer focus until another explicit Cmd+E', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.update(intent(1, 'chat-composer'))
  const revision = controller.capture()
  controller.update({ requestId: 2, target: 'browser-chrome', targetTabId: 42 })
  controller.bind(() => { focused += 1; return true })
  controller.flush()
  assert.equal(focused, 0)
  assert.equal(controller.canFocus(), false)
  assert.equal(controller.canFocus(revision), false)
  assert.equal(controller.requestComposerFocus(), true)
  assert.equal(focused, 1)
})

test('delayed and duplicate composer requests cannot overtake a newer search', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  for (let requestId = 1; requestId <= 40; requestId += 1) {
    controller.update(intent(requestId, requestId % 2 ? 'chat-composer' : 'address-bar'))
  }
  assert.equal(focused, 20)
  controller.update(intent(39, 'chat-composer'))
  controller.update(intent(40, 'chat-composer'))
  controller.flush()
  assert.equal(focused, 20)
  assert.equal(controller.canFocus(), false)
})

test('local pointer or terminal focus cancels a request waiting for hydration', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.update(intent(1, 'chat-composer'))
  const revision = controller.capture()
  controller.cancelPending()
  controller.bind(() => { focused += 1; return true })
  assert.equal(focused, 0)
  assert.equal(controller.canFocus(revision), false)
  controller.update(intent(1, 'chat-composer'))
  assert.equal(focused, 0)
})

test('a local deferred focus remains stale after search opens and closes', () => {
  const controller = new PageFocusController(() => true)
  const revision = controller.capture()
  controller.update(intent(1, 'address-bar'))
  controller.update(intent(2, 'page'))
  assert.equal(controller.canFocus(), true)
  assert.equal(controller.canFocus(revision), false)
})

test('reentrant focus changes cannot requeue the superseded composer request', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.bind(() => {
    focused += 1
    controller.update(intent(2, 'address-bar'))
    return false
  })
  controller.update(intent(1, 'chat-composer'))
  controller.update(intent(3, 'page'))
  controller.flush()
  assert.equal(focused, 1)
})

test('invalid payloads cannot acquire page focus', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  for (const value of [null, {}, { requestId: NaN }, intent(-1, 'chat-composer'), { ...intent(1, 'chat-composer'), targetTabId: -1 }]) {
    controller.update(value)
  }
  assert.equal(focused, 0)
})

test('explicit in-page Cmd+E overrides stale search ownership on every press', () => {
  const controller = new PageFocusController(() => true)
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  controller.update(intent(1, 'address-bar'))
  assert.equal(controller.requestComposerFocus(), true)
  assert.equal(focused, 1)
  assert.equal(controller.requestComposerFocus(), true)
  assert.equal(focused, 2)
  controller.update(intent(2, 'address-bar'))
  controller.flush()
  assert.equal(focused, 2)
  assert.equal(controller.canFocus(), false)
})

test('an unfocused page cannot manufacture an explicit composer request', () => {
  let documentFocused = false
  const controller = new PageFocusController(() => documentFocused)
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  controller.update(intent(1, 'address-bar'))
  assert.equal(controller.requestComposerFocus(), false)
  documentFocused = true
  controller.flush()
  assert.equal(focused, 0)
})

test('newer search cancels in-page Cmd+E waiting for the editor', () => {
  const controller = new PageFocusController(() => true)
  controller.update(intent(1, 'address-bar'))
  controller.requestComposerFocus()
  controller.update(intent(2, 'address-bar'))
  let focused = 0
  controller.bind(() => { focused += 1; return true })
  assert.equal(focused, 0)
})

test('omnibar cleanup and HTML fallback respect the latest focus owner', () => {
  const root = resolve(import.meta.dirname, '../..')
  const addressBar = readFileSync(resolve(root, 'src/renderer/features/navigation/components/address-bar.tsx'), 'utf8')
  const nativeOverlay = readFileSync(resolve(root, 'native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm'), 'utf8')
  const mainOverlay = readFileSync(resolve(root, 'src/main/features/navigation/omnibar-overlay.ts'), 'utf8')
  assert.match(addressBar, /!isCurrentBrowserFocusIntent\(restoration\)/)
  assert.match(addressBar, /if \(!isCurrentBrowserFocusIntent\(focusIntent\)\) return false/)
  assert.match(addressBar, /responseAction === 'fallback'[\s\S]*?restorePageOnClose = false/)
  assert.match(mainOverlay, /close: \(\) => \{\s*restorePageFocus = false/)
  assert.match(mainOverlay, /return restorePageFocus \? response : \{ \.\.\.response, restorePageFocus: false \}/)
  assert.match(addressBar, /restorePageOnClose = response\.restorePageFocus !== false/)
  assert.doesNotMatch(addressBar, /newtab:focus-input|notifyPageOfNativeOmnibarFocus/)
  assert.doesNotMatch(nativeOverlay, /self\.finished \|\| self\.hasUserEditedInput/)
  assert.match(nativeOverlay, /if \(self\.hasUserEditedInput\) \{[\s\S]*?return;\s*\}[\s\S]*?selectInitialEditorText/)
})
