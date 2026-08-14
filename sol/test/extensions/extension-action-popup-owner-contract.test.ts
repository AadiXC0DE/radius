import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '..', '..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('extension popup surface normalization preserves browser-surface owner ids', () => {
  const normalizationSource = source('src/main/features/browser-extensions/lib/action-normalization.ts')

  assert.match(normalizationSource, /integerFromUnknown\(record\.ownerTabId\)/)
  assert.match(normalizationSource, /\{ ownerTabId: integerFromUnknown\(record\.ownerTabId\) \}/)
  assert.match(normalizationSource, /integerFromUnknown\(record\.ownerWindowId\)/)
  assert.match(normalizationSource, /\{ ownerWindowId: integerFromUnknown\(record\.ownerWindowId\) \}/)
  assert.match(normalizationSource, /const popupSurface = normalizePopupSurface\(raw\.popupSurface, popupUrl\)/)
  assert.match(normalizationSource, /\.\.\.\(popupSurface \? \{ popupSurface \} : \{\}\)/)
})

test('renderer sends extension action popupSurface metadata to main', () => {
  const toolbarSource = source('src/renderer/features/browser-extensions/components/extension-action-toolbar.tsx')

  assert.match(toolbarSource, /tabId: response\.result\.tabId/)
  assert.match(toolbarSource, /windowId: response\.result\.windowId/)
  assert.match(toolbarSource, /popupSurface: response\.result\.popupSurface/)
  assert.match(toolbarSource, /window\.browserShell\.extensionActions\.showPopup\(/)
})

test('main passes extension popup owner metadata to the native popup host', () => {
  const actionsSource = source('src/main/features/browser-extensions/extension-actions.ts')

  assert.match(actionsSource, /registerAuxiliaryWindow: registerBrowserShellAuxiliaryWindow/)
  assert.match(actionsSource, /function extensionActionPopupBrowserSurface\(/)
  assert.match(actionsSource, /ownerTabId: fallback\.tabId/)
  assert.match(actionsSource, /ownerWindowId: fallback\.windowId/)
  assert.match(actionsSource, /autoSize: request\.autoSize !== false/)
  assert.match(actionsSource, /browserSurface: extensionActionPopupBrowserSurface\(popupSurface,\s*\{\s*popupUrl: result\.popupUrl,\s*tabId: result\.tabId,\s*windowId: result\.windowId,\s*\}\)/s)
  assert.match(actionsSource, /browserSurface: extensionActionPopupBrowserSurface\(popupSurface,\s*\{\s*popupUrl: request\.popupUrl,\s*tabId: request\.tabId,\s*windowId: request\.windowId,\s*\}\)/s)
})

test('popup host applies the Chromium browser-surface owner before loading extension UI', () => {
  const popupHostSource = source('src/main/features/browser-surfaces/browser-surface-popup.ts')

  assert.match(popupHostSource, /browserSurface\?: BrowserShellBrowserSurface \| null/)
  assert.match(popupHostSource, /setBrowserSurfaceOwnerWindowId\?: \(ownerWindowId: number\) => boolean/)
  assert.match(popupHostSource, /browserSurfaceOwnerWindowId\(options\.browserSurface\)/)
  assert.match(popupHostSource, /popupWindowWithOwner\.setBrowserSurfaceOwnerWindowId\?\.\(ownerWindowId\) === true/)

  const ownerCallIndex = popupHostSource.indexOf('setBrowserSurfaceOwnerWindowId?.(ownerWindowId)')
  const loadUrlIndex = popupHostSource.indexOf('await popupWindow.loadURL(options.url)')
  assert.ok(ownerCallIndex > 0, 'owner bridge call should be present')
  assert.ok(loadUrlIndex > 0, 'popup load should be present')
  assert.ok(ownerCallIndex < loadUrlIndex, 'owner bridge must run before the popup extension page loads')
})

test('extension command shortcuts stay routed while an owned popup has focus', () => {
  const windowSource = source('src/main/lib/browser-shell-windows.ts')
  const shortcutsSource = source('src/main/lib/browser-shortcuts.ts')
  const actionsSource = source('src/main/features/browser-extensions/extension-actions.ts')

  assert.match(windowSource, /browserShellAuxiliaryWindowOwners/)
  assert.match(windowSource, /export function registerBrowserShellAuxiliaryWindow/)
  assert.match(windowSource, /export function getFocusedBrowserShellWindow/)
  assert.match(windowSource, /ownerWindowForAuxiliaryWindow\(focused\)|browserShellWindowForWindow\(BrowserWindow\.getFocusedWindow\(\)\)/)

  assert.match(shortcutsSource, /function getBrowserShortcutKeyboardScopeWindow\(\): BrowserWindow \| null \{\s*return getFocusedBrowserShellWindow\(\) \?\?\s*\(isNativeBrowserSurfaceKeyboardScopeActive\(\)\s*\?\s*getActiveNativeBrowserSurfaceOwnerWindow\(\)\s*:\s*null\)\s*\}/s)
  assert.match(shortcutsSource, /function isFocusedBrowserShellWindow\(\): boolean \{\s*return Boolean\(getBrowserShortcutKeyboardScopeWindow\(\)\)\s*\}/s)
  assert.match(actionsSource, /const ownerWindow = getFocusedBrowserShellWindow\(\)/)
  assert.match(actionsSource, /const ownerWindow = focused\?\.ownerWindow \?\? findHostBrowserShellWindow\(\)/)
})

test('malformed extension accelerators cannot escape the registration guard', () => {
  const shortcutsSource = source('src/main/lib/browser-shortcuts.ts')
  assert.match(
    shortcutsSource,
    /function safeIsRegistered\(accelerator: string\): boolean \{\s*try \{\s*return globalShortcut\.isRegistered\(accelerator\)[\s\S]*?\} catch \(error\) \{[\s\S]*?return false\s*\}/,
  )
  const extensionLoop = shortcutsSource.slice(
    shortcutsSource.indexOf('for (const shortcut of extensionCommandShortcutProvider.list())'),
    shortcutsSource.indexOf('\n  }\n}', shortcutsSource.indexOf('for (const shortcut of extensionCommandShortcutProvider.list())')),
  )

  const lookupIndex = extensionLoop.indexOf('safeIsRegistered(shortcut.accelerator)')
  const tryIndex = extensionLoop.indexOf('try {')
  const registerIndex = extensionLoop.indexOf('globalShortcut.register(shortcut.accelerator')
  const catchIndex = extensionLoop.indexOf('} catch (error) {')

  assert.ok(lookupIndex >= 0, 'extension accelerator availability should use the guarded lookup')
  assert.ok(tryIndex > lookupIndex, 'registration should follow the guarded availability check')
  assert.ok(registerIndex > tryIndex, 'native registration should remain inside its own guard')
  assert.ok(catchIndex > registerIndex, 'native registration should have its own catch')
})
