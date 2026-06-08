import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const UPDATE_BUTTON_SOURCE = readFileSync(
  join(root, 'src/renderer/features/updates/components/BrowserUpdateButton.tsx'),
  'utf8',
)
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

test('browser update button only renders actionable available-update states', () => {
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /'update-available'/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /'forced-update-required'/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /state\.channel === state\.requestedChannel/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /state\.canDownload \|\|/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /state\.canInstall \|\|/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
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

test('browser update progress renders in a popped-out status window', () => {
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /browser-update-button-popover/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /<output className="browser-update-button-popover">/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /aria-live=\{showProgressPopover \? 'polite' : undefined\}/,
  )
  assert.match(
    UPDATE_BUTTON_SOURCE,
    /Math\.round\(state\.progress\)/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button-popover \{[\s\S]*position: absolute;[\s\S]*width: 172px;/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button-shell--pill \.browser-update-button-popover \{[\s\S]*top: calc\(100% \+ 8px\);/,
  )
  assert.match(
    BROWSER_SHELL_CSS,
    /\.browser-update-button-shell--icon \.browser-update-button-popover \{[\s\S]*left: calc\(100% \+ 8px\);/,
  )
})
