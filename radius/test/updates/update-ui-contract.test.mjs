import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const UPDATE_BUTTON_SOURCE = readFileSync(
  join(root, 'src/renderer/features/updates/components/BrowserUpdateButton.tsx'),
  'utf8',
)
const UPDATE_PRESENTATION_SOURCE = readFileSync(join(root, 'src/shared/updates/presentation.ts'), 'utf8')
const SIDEBAR_CHROME_SOURCE = readFileSync(
  join(root, 'src/renderer/features/tabs/components/tabs-sidebar-chrome.tsx'),
  'utf8',
)
const HORIZONTAL_TABS_SOURCE = readFileSync(
  join(root, 'src/renderer/features/tabs/components/tabs-bar.tsx'),
  'utf8',
)
const BROWSER_SHELL_CSS = readFileSync(
  join(root, 'src/renderer/shared/styles/browser-shell.css'),
  'utf8',
)
const UPDATE_CONTROLLER_SOURCE = readFileSync(
  join(root, 'src/main/lib/updates/update-controller.ts'),
  'utf8',
)
const UPDATE_PROGRESS_WINDOW_SOURCE = readFileSync(
  join(root, 'src/main/lib/updates/update-progress-window.ts'),
  'utf8',
)

test('browser update button only renders actionable available-update states', () => {
  assert.match(UPDATE_BUTTON_SOURCE, /from '@shared\/updates\/presentation'/)
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /'update-available'/,
  )
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /'forced-update-required'/,
  )
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /state\.channel === state\.requestedChannel/,
  )
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /state\.canDownload \|\|/,
  )
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /state\.canInstall/,
  )
  assert.match(
    UPDATE_PRESENTATION_SOURCE,
    /forceUpdateButtonVisible/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /isDevUpdateButtonPreview/,
  )
})

test('browser update button is present in vertical and horizontal tab chrome', () => {
  assert.match(
    SIDEBAR_CHROME_SOURCE,
    /<BrowserUpdateButton variant=\{updateButtonVariant\} \/>/,
  )
  assert.match(
    HORIZONTAL_TABS_SOURCE,
    /<BrowserUpdateButton variant="pill" \/>/,
  )
})

test('browser update button uses macOS blue pill and compact icon styles', () => {
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /import \{ Download, Loader2 \} from 'lucide-react'/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button \{[\s\S]*background: #0a84ff;/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button--icon \{[\s\S]*width: 22px;[\s\S]*place-items: center;/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /margin-inline-end: calc\(/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button--icon \.browser-update-button__icon:not\(\.browser-update-button__spinner\) \{[\s\S]*transform: translate\(0\.5px, -0\.5px\);/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /-webkit-app-region: no-drag;/,
  )
})

test('only explicitly presented update progress renders in a parented status window', () => {
  assert.doesNotMatch(
    UPDATE_BUTTON_SOURCE,
    /browser-update-button-popover/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /syncUpdateProgressPresentation\(state\)/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /new BrowserWindow\(\{/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /findHostBrowserShellWindow/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /createProgressWindow\(parent: BrowserWindow\)/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /parent,\s*modal: false,/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /if \(!parent\) \{[\s\S]*closeProgressWindow\(\{ preservePendingState: true \}\)[\s\S]*return[\s\S]*\}/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /setParentWindow\(parent\)/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /focusable: true/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /progressWindow\.setBounds/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /Only choose a computed position when creating the window/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /alwaysOnTop/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /setAlwaysOnTop/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /frame: true/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /transparent: true/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /vibrancy: 'popover'/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /title: 'Radius Updater'/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /backgroundColor: nativeTheme\.shouldUseDarkColors/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /getRadiusAppIconDataUrl/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /icons\/radius-prod\.png/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /resources\/build\/icons\/radius-prod\.png/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /nativeImage\.createFromPath/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /<img class="app-icon"/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /class="mark"/,
  )
  assert.doesNotMatch(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /class="titlebar"/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /status === 'downloading' \|\| state\.status === 'installing'/,
  )
  assert.match(UPDATE_PROGRESS_WINDOW_SOURCE, /showProgress: false/)
  assert.match(UPDATE_PROGRESS_WINDOW_SOURCE, /const shouldShow = options\.showProgress &&/)
  assert.match(UPDATE_CONTROLLER_SOURCE, /installAfterDownload: false, intent: 'background'/)
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /Math\.round\(progress\)/,
  )
  assert.match(
    UPDATE_PROGRESS_WINDOW_SOURCE,
    /Radius Updater/,
  )
  assert.doesNotMatch(
    BROWSER_SHELL_CSS,
    /browser-update-button-popover/,
  )
})

test('update state broadcasts skip dead renderers', () => {
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /webContents\.isDestroyed\(\) \|\| webContents\.isCrashed\(\)/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /try \{[\s\S]*webContents\.send\(UPDATE_STATE_EVENT, next\)[\s\S]*\} catch \(error\) \{/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /\[updates\] Failed to broadcast update state:/,
  )
})
