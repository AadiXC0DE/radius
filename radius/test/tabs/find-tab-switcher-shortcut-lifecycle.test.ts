import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('native Find in Page preserves repeated Ctrl+Tab shortcut ownership', () => {
  const coordinator = readSource(
    'src/main/features/browser-surfaces/native-surface-coordinator.ts',
  )
  const findHandlers = readSource('src/main/features/find-in-page/find-in-page.ts')
  const nativeFind = readSource(
    'native/macos-find-in-page/src/find_in_page_bridge.mm',
  )
  const tabSwitcher = readSource('src/main/features/tabs/tab-switcher.ts')

  assert.match(coordinator, /'find-in-page' \| 'omnibar' \| 'tab-switcher'/)
  assert.match(
    findHandlers,
    /enterNativeBrowserSurface\(sourceWindowId, \{[\s\S]*kind: 'find-in-page',[\s\S]*bridge\.hideFindInPage/,
  )
  assert.match(
    findHandlers,
    /leaveNativeBrowserSurface\([\s\S]*'find-in-page',[\s\S]*'explicit-hide'/,
  )
  assert.match(
    nativeFind,
    /session\.panel\.isKeyWindow[\s\S]*\[session\.sourceWindow makeKeyWindow\]/,
  )
  assert.match(tabSwitcher, /ownerCoversNativeKeyWindowGap/)
  assert.match(
    tabSwitcher,
    /commitCtrlSwitcherIfControlAlreadyReleased[\s\S]*switcherBridge\.isControlModifierPressed\(\)/,
  )
})
