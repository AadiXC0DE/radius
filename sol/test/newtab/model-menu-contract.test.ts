import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const newtabPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/NewTab.tsx',
)
const modelMenuPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/components/newtab-model-menu.tsx',
)
const cssPath = join(
  import.meta.dirname,
  '../../src/renderer/shared/styles/browser-shell.css',
)
const snapshotHookPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/use-newtab-snapshot.ts',
)
const snapshotBridgePath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-newtab-snapshot-bridge.ts',
)
const chatContractPath = join(
  import.meta.dirname,
  '../../src/shared/internal-pages/contracts/chat.ts',
)
const tabsContextPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/context/tabs-context.tsx',
)

function cssBlocks(source: string, selector: string): string[] {
  return Array.from(
    source.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 'gs')),
    (match) => match[0],
  )
}

function assertAnyCssBlockMatches(source: string, selector: string, pattern: RegExp): void {
  const blocks = cssBlocks(source, selector)
  assert.ok(
    blocks.some((block) => pattern.test(block)),
    `${selector} should match ${pattern}`,
  )
}

test('newtab model selector uses the Codex-style tiered runtime menu', async () => {
  const [newtabSource, menuSource, cssSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(modelMenuPath, 'utf8'),
    readFile(cssPath, 'utf8'),
  ])

  assert.match(newtabSource, /<NewtabModelMenu/)
  assert.doesNotMatch(newtabSource, /options=\{modelOptions\}/)
  assert.match(newtabSource, /intelligenceLevel=\{intelligenceLevel\}/)
  assert.match(newtabSource, /speed=\{speed\}/)
  assert.match(newtabSource, /intelligenceLevel,/)
  assert.match(newtabSource, /speed,/)

  assert.match(menuSource, /Intelligence/)
  assert.match(menuSource, /PRIMARY_MODEL_OPTIONS/)
  assert.match(menuSource, /OTHER_MODEL_OPTIONS/)
  assert.match(menuSource, /Other models/)
  assert.match(menuSource, /Speed/)
  assert.match(menuSource, /SPEED_SUBMENU_WIDTH = 248/)

  assert.match(cssSource, /\.newtab-tiered-menu\b/)
  assert.match(cssSource, /\.newtab-tiered-submenu\b/)
  assert.match(cssSource, /\.newtab-tiered-nested-submenu\b/)
  assert.match(cssSource, /border-radius:\s*18px;/)
})

test('newtab first paint keeps the bundled agent identity internal', async () => {
  const [newtabSource, hookSource, bridgeSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(snapshotHookPath, 'utf8'),
    readFile(snapshotBridgePath, 'utf8'),
  ])

  assert.match(newtabSource, /Ask anything/)
  assert.doesNotMatch(newtabSource, /Ask Pi anything/)
  assert.doesNotMatch(newtabSource, /Ask Codex anything/)
  assert.match(hookSource, /defaultChatAgent: 'Pi'/)
  assert.match(bridgeSource, /DEFAULT_AGENT_FALLBACK: DefaultChatAgent = 'Pi'/)
})

test('newtab hero uses the profile-tinted Sol logo instead of prompt copy', async () => {
  const [newtabSource, cssSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(cssPath, 'utf8'),
  ])

  assert.match(newtabSource, /favicon\.svg/)
  assert.doesNotMatch(newtabSource, /favicon\.svg\?inline/)
  assert.match(newtabSource, /aria-label="Sol"/)
  assert.doesNotMatch(newtabSource, /useNewtabLogoReplayKey/)
  assert.doesNotMatch(newtabSource, /key=\{logoReplayKey\}/)
  assert.doesNotMatch(newtabSource, /What should we work on\?/)
  assertAnyCssBlockMatches(cssSource, '.newtab-title-logo', /background:\s*var\(--newtab-accent\);/)
  assertAnyCssBlockMatches(cssSource, '.newtab-title--logo', /animation:\s*newtabLogoRise/)
  assert.match(cssSource, /@keyframes\s+newtabLogoRise/)
  assert.match(cssSource, /prefers-reduced-motion:\s*reduce/)
})

test('newtab can toggle a home-directory terminal dock', async () => {
  const [newtabSource, cssSource, contractSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(cssPath, 'utf8'),
    readFile(chatContractPath, 'utf8'),
  ])

  assert.match(newtabSource, /SquareTerminal/)
  assert.match(newtabSource, /aria-label="Toggle terminal"/)
  assert.match(newtabSource, /'newtab:toggle-terminal': \(\) => \{[\s\S]*toggleTerminal\(\)/)
  assert.match(newtabSource, /<ProjectTerminalDock[\s\S]*allowHomeDirectory/)
  assert.match(newtabSource, /const terminalProjectPath = projectAttachment\.projectPath \?\? null/)
  assert.match(newtabSource, /projectLabel=\{terminalProjectLabel\}/)
  assert.match(newtabSource, /projectPath=\{terminalProjectPath\}/)
  assert.match(newtabSource, /conversationId=\{newtabTerminalId\}/)
  assert.match(newtabSource, /const closeTerminalAndFocusInput = React\.useCallback/)
  assert.match(newtabSource, /onClose=\{closeTerminalAndFocusInput\}/)
  assert.match(contractSource, /'newtab:toggle-terminal': channel<Record<string, never>>\(\)/)
  assertAnyCssBlockMatches(cssSource, '.newtab-root--terminal-open', /--newtab-terminal-height/)
})

test('newtab command-o opens the project folder picker', async () => {
  const [newtabSource, tabsContextSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(tabsContextPath, 'utf8'),
  ])

  assert.match(tabsContextSource, /useBrowserShortcut\('chat\.attach-project'/)
  assert.match(tabsContextSource, /isNewtabUrl\(activeTab\.url\)/)
  assert.match(tabsContextSource, /dispatchNewtabAttachProject\(\{ browserTabId: activeTab\.tabId \}\)/)
  assert.match(newtabSource, /sendNewtabAttachProject\(post\)/)
})

test('newtab dropdown popups use one compact typography scale', async () => {
  const cssSource = await readFile(cssPath, 'utf8')
  const primaryTextSelectors = [
    '.newtab-dropdown-menu-item',
    '.newtab-tiered-menu-item',
    '.newtab-branch-search input',
    '.newtab-branch-section-label',
    '.newtab-branch-item-name',
    '.newtab-branch-create',
    '.newtab-project-dropdown-search input',
    '.newtab-project-dropdown-item',
  ]

  for (const selector of primaryTextSelectors) {
    assertAnyCssBlockMatches(cssSource, selector, /font-size:\s*13px;/)
    assertAnyCssBlockMatches(cssSource, selector, /line-height:\s*18px;/)
  }

  assertAnyCssBlockMatches(cssSource, '.newtab-tiered-menu-description', /font-size:\s*12px;/)
  assertAnyCssBlockMatches(cssSource, '.newtab-branch-item-meta', /font-size:\s*12px;/)
})
