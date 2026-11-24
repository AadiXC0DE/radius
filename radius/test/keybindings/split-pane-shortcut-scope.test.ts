import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hasSplitPaneShortcutScope,
  onSplitPaneShortcutScopeChanged,
  updateSplitPaneShortcutScope,
} from '../../src/main/lib/keybindings/split-pane-shortcut-scope.ts'
import type { NativeBrowserShellState } from '../../src/shared/native-shell/contracts.ts'

test('split shortcut scope follows visible active layouts, isolates Spaces and clears on teardown', () => {
  const leaf = (tabId: number) => ({ kind: 'leaf' as const, id: `cell-${tabId}`, tabId })
  const state = {
    splitLayout: { activeSlotId: 'split', focusedCellId: 'cell-1', slots: [
      { id: 'single', root: leaf(9) },
      { id: 'split', root: { kind: 'split', id: 'root', axis: 'horizontal', children: [leaf(1), leaf(2)] } },
    ] },
    browserContentHidden: false, contentFullscreen: false, singlePaneLayout: { enabled: false },
  } as NativeBrowserShellState
  let updates = 0
  const unsubscribe = onSplitPaneShortcutScopeChanged(() => { updates++ })
  try {
    assert.equal(hasSplitPaneShortcutScope(101), false)
    updateSplitPaneShortcutScope(101, state)
    assert.equal(hasSplitPaneShortcutScope(101), true)
    assert.equal(hasSplitPaneShortcutScope(102), false)
    updateSplitPaneShortcutScope(101, { ...state })
    assert.equal(updates, 1, 'Ordinary presentation updates do not re-register shortcuts')
    for (const unavailable of [
      { ...state, splitLayout: { ...state.splitLayout, activeSlotId: 'single' } },
      { ...state, splitLayout: { ...state.splitLayout, activeSlotId: null } },
      { ...state, browserContentHidden: true },
      { ...state, contentFullscreen: true },
      { ...state, singlePaneLayout: { ...state.singlePaneLayout, enabled: true } },
      null,
    ]) {
      updateSplitPaneShortcutScope(101, unavailable)
      assert.equal(hasSplitPaneShortcutScope(101), false)
      updateSplitPaneShortcutScope(101, state)
      assert.equal(hasSplitPaneShortcutScope(101), true)
    }
    updateSplitPaneShortcutScope(102, state)
    updateSplitPaneShortcutScope(101, null)
    assert.equal(hasSplitPaneShortcutScope(102), true, 'Closing one Space does not disable another')
  } finally {
    unsubscribe()
    updateSplitPaneShortcutScope(101, null)
    updateSplitPaneShortcutScope(102, null)
  }
})
