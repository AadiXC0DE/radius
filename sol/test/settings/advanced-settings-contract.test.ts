import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function readSourceTree(directory: string): string {
  const chunks: string[] = []

  function collectSources(currentDirectory: string): void {
    for (const entry of readdirSync(currentDirectory).sort()) {
      const fullPath = join(currentDirectory, entry)
      if (statSync(fullPath).isDirectory()) {
        collectSources(fullPath)
      } else if (entry.endsWith('.mm')) {
        chunks.push(readFileSync(fullPath, 'utf8'))
      }
    }
  }

  collectSources(directory)
  return chunks.join('\n')
}

const SETTINGS_SNAPSHOT_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-snapshot-builder.ts'),
  'utf8',
)
const SETTINGS_ROUTER_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-router.ts'),
  'utf8',
)
const MAIN_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/index.ts'),
  'utf8',
)
const UPDATE_CONTROLLER_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/lib/updates/update-controller.ts'),
  'utf8',
)
const SETTINGS_TYPES_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/settings/types.ts'),
  'utf8',
)
const NATIVE_SETTINGS_SOURCE = readSourceTree(join(process.cwd(), 'native/macos-settings/src'))
test('advanced settings omit removed rows', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('preferred-editor', 'Default IDE'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('clone-directory', 'Default Clone Directory'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /sectionHeader\('preferences-header', 'Preferences'\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('next-overlay', 'Suppress Next\.js Error Overlay'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('devtools-mode', 'Popout DevTools Window'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /sectionHeader\('beta-header', 'Beta Features'\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('arrow-keys-move', 'Arrow Keys Move Selected Element'/,
  )
})

test('info settings expose app version and update channel dropdown', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const NATIVE_TOOLBAR_SECTION_ORDER[\s\S]*'about'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('app-version', 'Version'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('update-channel', 'Channel'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const effectiveUpdateChannel = getBrowserShellUpdateState\(\)\.requestedChannel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /menuOptions: buildUpdateChannelMenuOptions\(effectiveUpdateChannel\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /buildUpdateChannelMenuOptions\(preferences\.updateChannel\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getBrowserShellUpdateChannelOptions/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /releaseKitUpdates\.getChannelOptions\(\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'beta', label: 'Beta'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'internal', label: 'Internal'/,
  )
})

test('info settings suppress update failure alerts', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /checkForBrowserShellUpdatesManually\(\{ showNativePrompt: false \}\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /setBrowserShellUpdateChannel\(action\.channel, \{ showNativePrompt: false \}\)/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /showNativePrompt\?: boolean/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /updateError/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /setNativeSettingsUpdateError|formatInlineUpdateError/,
  )
})

test('renderer settings route update channel changes through the updater controller', () => {
  assert.match(
    MAIN_SOURCE,
    /'browser-shell:settings:update-preferences', async/,
  )
  assert.match(
    MAIN_SOURCE,
    /applySettingsPreferenceUpdates\(updates\)/,
  )
  assert.match(
    MAIN_SOURCE,
    /setBrowserShellUpdateChannel\(updateChannel, \{ showNativePrompt: false \}\)/,
  )
  assert.doesNotMatch(
    MAIN_SOURCE,
    /updateNativeSettingsPreferences\(updates\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /\| \{ type: 'set-update-channel'; channel: DesktopUpdateChannel \}/,
  )
  assert.doesNotMatch(
    SETTINGS_TYPES_SOURCE,
    /\| 'updateChannel'/,
  )
})

test('info settings show stable update check feedback without layout shift', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: 'Check for Updates'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /statusAccessory: updateStatusAccessory/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /reserveStatusAccessory: true/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_MIN_LOADING_MS = \d+/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_CHECKMARK_MS = \d+/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /shouldReserveStatusAccessory = reserveStatusAccessory \|\| hasStatusAccessory/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /checkmark\.circle\.fill/,
  )
})
