import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('browser cell top bar forwards all site-menu actions required by the address bar', () => {
  const addressBarSource = source('src/renderer/features/navigation/components/address-bar.tsx')
  const cellActionsSource = source('src/renderer/features/shell/hooks/use-browser-cell-actions.ts')
  const cellTopBarSource = source('src/renderer/features/shell/components/browser-cell-top-bar.tsx')

  assert.match(addressBarSource, /&& getAutoPipEnabled/)
  assert.match(addressBarSource, /&& setAutoPipEnabled/)
  assert.match(cellActionsSource, /getAutoPipEnabled: \(\) => Promise<boolean>/)
  assert.match(cellActionsSource, /setAutoPipEnabled: \(enabled: boolean\) => Promise<void>/)
  assert.match(cellActionsSource, /getAutoPipEnabled: getAutoPipEnabledCell/)
  assert.match(cellActionsSource, /setAutoPipEnabled: setAutoPipEnabledCell/)
  assert.match(cellTopBarSource, /getAutoPipEnabled=\{cell\.actions\.getAutoPipEnabled\}/)
  assert.match(cellTopBarSource, /setAutoPipEnabled=\{cell\.actions\.setAutoPipEnabled\}/)
})

test('application menu exposes the default-browser action', () => {
  const applicationMenuSource = source('src/main/lib/application-menu.ts')
  const mainSource = source('src/main/index.ts')
  const defaultBrowserSource = source('src/main/features/default-browser/default-browser.ts')

  assert.match(applicationMenuSource, /setDefaultBrowser: \(\) => void/)
  assert.match(applicationMenuSource, /isDefaultBrowser: \(\) => boolean/)
  assert.match(applicationMenuSource, /label: 'Set as Default Browser'/)
  assert.match(applicationMenuSource, /enabled: !isDefaultBrowser/)
  assert.match(applicationMenuSource, /click: \(\) => deps\.setDefaultBrowser\(\)/)
  assert.match(
    mainSource,
    /setDefaultBrowser: \(\) => \{\s*setDefaultBrowser\(\)\s*refreshApplicationMenu\(\)\s*\}/,
  )
  assert.match(mainSource, /isDefaultBrowser: \(\) => getDefaultBrowserStatus\(\)\.isDefault/)
  assert.match(defaultBrowserSource, /export function setDefaultBrowser\(\): SetDefaultBrowserResponse/)
  assert.match(defaultBrowserSource, /ipcMain\.handle\(DEFAULT_BROWSER_SET_CHANNEL/)
  assert.match(defaultBrowserSource, /return setDefaultBrowser\(\)/)
})
