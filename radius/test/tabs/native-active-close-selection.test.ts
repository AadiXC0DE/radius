import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { nativeActiveTabForClose } from '../../src/shared/tabs/native-active-close.ts'

test('main close chooses the singular native focus owner, not the first highlighted split leaf', () => {
  const tabs = [
    { webContentsHandleId: 11, focused: false, active: true, highlighted: true },
    { webContentsHandleId: 22, focused: true, active: true, highlighted: true },
  ]
  assert.equal(nativeActiveTabForClose(tabs), tabs[1])
  assert.equal(nativeActiveTabForClose([...tabs].reverse()), tabs[1])
})

test('main close never guesses when native selection is missing or ambiguous', () => {
  assert.equal(nativeActiveTabForClose([]), null)
  assert.equal(nativeActiveTabForClose([
    { webContentsHandleId: 11, active: true, highlighted: true },
    { webContentsHandleId: 22, active: true, highlighted: true },
  ]), null)
  assert.equal(nativeActiveTabForClose([
    { webContentsHandleId: 11, focused: true },
    { webContentsHandleId: 22, focused: true },
  ]), null)
  for (const webContentsHandleId of [undefined, 0, -1, NaN, Infinity, 1.5]) {
    assert.equal(nativeActiveTabForClose([{ webContentsHandleId, focused: true }]), null)
  }
})

test('main close follows repeated native pane activation in both split orders', () => {
  for (const order of [[11, 22], [22, 11]]) {
    for (let step = 0; step < 32; step += 1) {
      const activeId = order[step % 2]
      const tabs = order.map((webContentsHandleId) => ({
        webContentsHandleId, focused: webContentsHandleId === activeId,
        active: true, highlighted: true,
      }))
      assert.equal(nativeActiveTabForClose(tabs)?.webContentsHandleId, activeId)
    }
  }
})

test('the main Cmd+W fast path consumes the native selection policy before closing', () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('function closeNativeActiveTabForShortcut(')
  const end = source.indexOf('type BrowserTabShortcutFocusBySource', start)
  assert.ok(start >= 0 && end > start)
  const close = source.slice(start, end)
  assert.match(close, /const activeTab = nativeActiveTabForClose\(orderedTabs\)/)
  assert.doesNotMatch(close, /orderedTabs\.find\(\(tab\) => tab\.(?:active|highlighted)/)
  const unavailable = close.slice(close.indexOf('if (!activeTab ||'), close.indexOf('// Pinned tabs'))
  assert.match(unavailable, /return true/)
  assert.doesNotMatch(unavailable, /return fallback/)
  assert.ok(close.indexOf('if (!activeTab ||') < close.indexOf('closeFast.call('))
})

test('main close delegates multi-highlighted split panes to layout-aware successor policy', () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('function closeNativeActiveTabForShortcut(')
  const end = source.indexOf('const activeIndex =', start)
  const policy = source.slice(start, end)
  assert.match(policy, /orderedTabs\.filter\(\(tab\) => tab\.highlighted === true\)\.length > 1/)
  assert.match(policy, /return fallback\('renderer-policy'/)
})
