import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '../..')

function readSource(relativePath) {
  return readFileSync(join(root, relativePath), 'utf8')
}

test('content tabs enable the Chromium PDF viewer plugin', () => {
  const tabManagerSource = readSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const windowOptionsSource = readSource('src/main/windows/browser-window-options.ts')

  assert.match(
    tabManagerSource,
    /RADIUS_CONTENT_WEB_PREFERENCES\s*=\s*['"][^'"]*plugins=yes/,
    'Radius content tabs should enable plugins so PDF navigations render inline instead of downloading',
  )
  assert.match(
    windowOptionsSource,
    /browserTabSessionOptions[\s\S]*webPreferences:\s*['"][^'"]*plugins=yes/,
    'restored Radius browser tabs should enable plugins so PDF navigations render inline instead of downloading',
  )
})

test('content tabs expose the Chromium Prompt API', () => {
  const tabManagerSource = readSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const windowOptionsSource = readSource('src/main/windows/browser-window-options.ts')

  assert.match(
    tabManagerSource,
    /RADIUS_CONTENT_WEB_PREFERENCES\s*=\s*['"][^'"]*enableBlinkFeatures=[^'"]*AIPromptAPI/,
    'Radius content tabs should enable the Prompt API Blink runtime feature',
  )
  assert.match(
    windowOptionsSource,
    /browserTabSessionOptions[\s\S]*webPreferences:\s*['"][^'"]*enableBlinkFeatures=[^'"]*AIPromptAPI/,
    'restored Radius browser tabs should enable the Prompt API Blink runtime feature',
  )
})

test('restored content tabs retain the Radius shortcut preload', () => {
  const windowOptionsSource = readSource('src/main/windows/browser-window-options.ts')
  const createWindowSource = readSource('src/main/windows/create-browser-window.ts')

  assert.match(
    windowOptionsSource,
    /browserTabSessionOptions[\s\S]*preloadPath:\s*contentPreloadPath/,
    'restored Radius browser tabs should use the dedicated content preload',
  )
  assert.match(
    createWindowSource,
    /buildBrowserWindowOptions\([\s\S]*contentview-keybindings\.js/,
    'window creation should pass the shortcut preload into native tab restore',
  )
})
