import { app, screen } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { syncSettingsRows, syncSettingsState } from '../../src/main/features/sync/sync-settings'
import { SETTINGS_NATIVE_TOOLBAR_ITEMS } from '../../src/shared/settings/registry'

const output = process.env.RADIUS_SYNC_PREVIEW_DIR
if (!output) throw new Error('Preview requires an isolated output directory')
mkdirSync(join(output, 'profile'), { recursive: true })
app.setPath('userData', join(output, 'profile'))
app.dock?.hide()
void app.whenReady().then(async () => {
  const display = screen.getAllDisplays().find(display => String(display.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID)
  if (!display) throw new Error('The leased virtual display is unavailable')
  const { x, y, width, height } = display.bounds
  if (width < 700 || height < 700) throw new Error('Display is too small for the settings preview')
  process.env.BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION = '1'
  process.env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = `${x},${y},${width},${height}`
  const addon = createRequire(__filename)(process.env.RADIUS_SYNC_SETTINGS_ADDON!)
  const snapshot = { selectedPaneId: 'sync', selectedToolbarItemId: 'sync', toolbarItems: SETTINGS_NATIVE_TOOLBAR_ITEMS,
    appearance: 'light', resolvedAppearance: 'light', metadata: {}, panes: {
      sync: { id: 'sync', label: 'Sync', title: 'Encrypted Sync', toolbarLabel: 'Sync', toolbarIcon: 'arrow.triangle.2.circlepath', kind: 'sync', sync: syncSettingsState(), rows: syncSettingsRows() },
    } }
  assertShown(addon.showSettingsWindow(JSON.stringify(snapshot), { onAction: (action: string) => writeFileSync(join(output, 'action.json'), action) }))
  await new Promise(resolve => setTimeout(resolve, 750))
  const capture = spawnSync('/usr/sbin/screencapture', ['-x', '-R', `${x},${y},${width},${height}`, join(output, 'sync-settings.png')], { encoding: 'utf8' })
  if (capture.status !== 0) throw new Error(capture.stderr)
  writeFileSync(join(output, 'snapshot.json'), JSON.stringify(snapshot, null, 2))
  addon.closeSettingsWindow()
  console.log('SYNC_SETTINGS_PREVIEW_PASSED')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
function assertShown(value: boolean) { if (!value) throw new Error('Native settings did not open') }
