import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const newtabPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/NewTab.tsx',
)
const radiusLogoMarkPath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/shared/RadiusLogoMark.tsx',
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
  '../../src/renderer/features/tabs/runtime/renderer-newtab-snapshot-service.ts',
)
const newtabHostBridgePath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/internal-pages/newtab-host-bridge.ts',
)
const chatContractPath = join(
  import.meta.dirname,
  '../../src/shared/internal-pages/contracts/chat.ts',
)
const buildInternalPagesScriptPath = join(
  import.meta.dirname,
  '../../scripts/build-internal-pages.cjs',
)
const tabsContextPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/context/tabs-context.tsx',
)
const browserCellContentPath = join(
  import.meta.dirname,
  '../../src/renderer/features/shell/components/browser-cell-content.tsx',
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
  assert.match(newtabSource, /import \{ RadiusLogoMark \} from '\.\/components\/RadiusLogoMark'/)
  assert.match(newtabSource, /<RadiusLogoMark className="newtab-title-logo" \/>/)
  assert.doesNotMatch(newtabSource, /radiusLogoMask/)
  assert.doesNotMatch(newtabSource, /options=\{modelOptions\}/)
  assert.match(newtabSource, /primaryModelOptions=\{primaryModelOptions\}/)
  assert.match(newtabSource, /otherModelOptions=\{otherModelOptions\}/)
  assert.match(newtabSource, /fastModelOptions=\{fastModelOptions\}/)
  assert.match(newtabSource, /selectedModelSupportsFastMode \? \(/)
  // The newtab derives the provider from the selected/seed model so a declared
  // non-Claude default (~/.radius/settings.toml) is honored, then threads it into
  // the catalog-validated model id resolution.
  assert.match(
    newtabSource,
    /newtabProviderForSelection\(selectedRuntimeModelId, defaultRuntimeSelection\.model\)/,
  )
  assert.match(
    newtabSource,
    /newtabRuntimeModelId\(newtabProvider, selectedRuntimeModelId, defaultRuntimeSelection\.model\)/,
  )
  assert.match(newtabSource, /intelligenceLevel=\{effectiveIntelligenceLevel\}/)
  assert.match(newtabSource, /showIntelligenceTriggerLabel = showIntelligence && effectiveIntelligenceLevel !== 'off'/)
  assert.match(newtabSource, /speed=\{effectiveSpeed\}/)
  assert.match(newtabSource, /intelligenceLevel,/)
  assert.match(newtabSource, /speed,/)

  assert.match(menuSource, /Intelligence/)
  assert.match(menuSource, /primaryModelOptions/)
  assert.match(menuSource, /otherModelOptions/)
  assert.match(menuSource, /fastModelOptions/)
  assert.match(menuSource, /modelSupportsFastMode\(option\)/)
  assert.match(menuSource, /fastSpeedEnabled && supportsFastMode/)
  assert.match(menuSource, /Other models/)
  assert.match(menuSource, /Speed/)
  assert.match(newtabSource, /Cpu/)
  assert.match(menuSource, /Cpu/)
  assert.match(newtabSource, /Zap/)
  assert.match(menuSource, /Zap/)
  assert.match(menuSource, /SPEED_SUBMENU_WIDTH = 248/)
  assert.match(menuSource, /OTHER_MODELS_SUBMENU_MAX_HEIGHT = 320/)
  assert.match(menuSource, /fixedPanelStyle\([\s\S]*OTHER_MODELS_SUBMENU_MAX_HEIGHT/)

  assert.match(cssSource, /\.newtab-tiered-menu\b/)
  assert.match(cssSource, /\.newtab-tiered-submenu\b/)
  assert.match(cssSource, /\.newtab-tiered-nested-submenu\b/)
  assert.match(cssSource, /border-radius:\s*18px;/)
  assertAnyCssBlockMatches(cssSource, '.newtab-title-logo', /color: var\(--newtab-accent\)/)
  assert.doesNotMatch(cssSource, /\.newtab-title-logo\s*\{[^}]*mask/s)
  assert.match(
    cssSource,
    /--newtab-default-browser-accent: var\(--newtab-submit-bg-active, var\(--newtab-accent\)\);/,
  )
})

test('newtab primary model menu honors developer order and caps the first layer at three', async () => {
  const controlSource = await readFile(
    join(
      import.meta.dirname,
      '../../src/renderer/internal-pages/newtab/helpers/control-options.ts',
    ),
    'utf8',
  )

  assert.match(controlSource, /modelsForProvider\(provider\)/)
  assert.match(controlSource, /resolveModelPicker\(/)
  assert.match(controlSource, /presentationPolicy: runtimeCatalogForProvider\(provider\)\?\.presentationPolicy/)
})

test('newtab first paint keeps the bundled agent identity internal', async () => {
  const [newtabSource, hookSource, snapshotBridgeSource, hostBridgeSource, contractSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(snapshotHookPath, 'utf8'),
    readFile(snapshotBridgePath, 'utf8'),
    readFile(newtabHostBridgePath, 'utf8'),
    readFile(chatContractPath, 'utf8'),
  ])

  assert.match(newtabSource, /Ask anything/)
  assert.doesNotMatch(newtabSource, /Ask Pi anything/)
  assert.doesNotMatch(newtabSource, /Ask Codex anything/)
  assert.match(hookSource, /useSettingsPreferencesSnapshot/)
  assert.match(hookSource, /runtimeGlobalSnapshotFromSettings/)
  assert.match(hookSource, /defaultRuntimeSelection: resolveInitialRuntimeSelection\(newChatRuntimeDefaultsFromSettings\(settingsPreferences\)/)
  assert.match(hookSource, /\.\.\.settingsRuntimeSnapshot/)
  assert.doesNotMatch(hookSource, /defaultChatAgent/)
  assert.doesNotMatch(hookSource, /defaultInferenceProvider/)
  assert.match(snapshotBridgeSource, /buildNewtabGlobalSnapshot/)
  assert.match(snapshotBridgeSource, /defaultRuntimeSelection: dependencies\.resolveInitialRuntimeSelection\([\s\S]*?newChatRuntimeDefaultsFromSettings\(settings\),[\s\S]*?agentAuthStatuses: input\.agentAuthStatuses/)
  assert.doesNotMatch(snapshotBridgeSource, /defaultChatAgent/)
  assert.doesNotMatch(snapshotBridgeSource, /defaultInferenceProvider/)
  assert.doesNotMatch(snapshotBridgeSource, /DEFAULT_AGENT_FALLBACK/)
  assert.doesNotMatch(snapshotBridgeSource, /useDefaultInferenceProvider/)
  assert.match(hostBridgeSource, /fanOutInternalPageMessage\(wc, NEWTAB_GLOBAL_SNAPSHOT_CHANNEL, payload\)/)
  assert.match(newtabSource, /\[NEWTAB_GLOBAL_SNAPSHOT_CHANNEL\]: \(payload\) =>/)
  assert.match(newtabSource, /applyGlobalSnapshot\(payload\)/)
  assert.match(hookSource, /applyGlobalSnapshot/)
  assert.match(contractSource, /\[NEWTAB_GLOBAL_SNAPSHOT_CHANNEL\]: channel<NewtabGlobalSnapshot>\(\)/)
  assert.match(contractSource, /\[NEWTAB_TAB_SNAPSHOT_CHANNEL\]: channel<NewtabTabSnapshot>\(\)/)
})

test('newtab hero uses the profile-tinted Radius logo instead of prompt copy', async () => {
  const [newtabSource, radiusLogoSource, cssSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(radiusLogoMarkPath, 'utf8'),
    readFile(cssPath, 'utf8'),
  ])

  assert.match(radiusLogoSource, /function RadiusLogoMark/)
  assert.match(newtabSource, /import \{ RadiusLogoMark \} from '\.\/components\/RadiusLogoMark'/)
  assert.doesNotMatch(newtabSource, /favicon\.svg/)
  assert.match(newtabSource, /aria-label="Radius"/)
  assert.doesNotMatch(newtabSource, /useNewtabLogoReplayKey/)
  assert.doesNotMatch(newtabSource, /key=\{logoReplayKey\}/)
  assert.doesNotMatch(newtabSource, /What should we work on\?/)
  assertAnyCssBlockMatches(cssSource, '.newtab-title-logo', /color:\s*var\(--newtab-accent\);/)
  assert.doesNotMatch(cssSource, /\.newtab-title-logo\s*\{[^}]*mask/s)
  assertAnyCssBlockMatches(cssSource, '.newtab-title--logo', /animation:\s*newtabLogoRise/)
  assert.match(cssSource, /\.newtab-title-logo-ghost--running/)
  assert.match(cssSource, /@keyframes\s+newtabLogoRise/)
  assert.match(cssSource, /@keyframes\s+newtabLogoExit/)
  assert.match(cssSource, /prefers-reduced-motion:\s*reduce/)
})

test('newtab dark mode keeps the page background black without ambient halo wash', async () => {
  const cssSource = await readFile(cssPath, 'utf8')

  assert.match(
    cssSource,
    /:root\[data-page='newtab'\]\.dark,[\s\S]*?--newtab-bg:\s*#000000;/,
  )
  assert.match(
    cssSource,
    /:root\[data-page='newtab'\]\.dark \.newtab-root::before,[\s\S]*?:root\[data-page='newtab'\]\[data-theme='dark'\] \.newtab-root::after\s*\{\s*opacity:\s*0;/,
  )
  assert.match(
    cssSource,
    /:root\[data-page='newtab'\]\.dark,[\s\S]*?--newtab-bg:\s*#000000;/,
  )
  assert.doesNotMatch(cssSource, /--newtab-bg:\s*#0f0f14;/)
})

test('browser cells never embed the host start chat surface', async () => {
  const cellContentSource = await readFile(browserCellContentPath, 'utf8')

  assert.match(cellContentSource, /\{webContents \? \(/)
  assert.match(cellContentSource, /<ContentViewportPane/)
  assert.doesNotMatch(cellContentSource, /StartChatSplitSurface/)
  assert.doesNotMatch(cellContentSource, /browser-chat-split-surface-layer/)
  assert.doesNotMatch(cellContentSource, /data-surface="start-chat"/)
})

test('newtab can toggle a home-directory terminal dock', async () => {
  const [newtabSource, cssSource, contractSource] = await Promise.all([
    readFile(newtabPath, 'utf8'),
    readFile(cssPath, 'utf8'),
    readFile(chatContractPath, 'utf8'),
  ])

  assert.doesNotMatch(newtabSource, /SquareTerminal/)
  assert.doesNotMatch(newtabSource, /aria-label="Toggle terminal"/)
  assert.match(newtabSource, /'newtab:toggle-terminal': \(payload\) => \{[\s\S]*toggleTerminal\(\{ focusIfOpen: payload\.focusIfOpen === true \}\)/)
  assert.match(newtabSource, /<ProjectTerminalDock[\s\S]*allowHomeDirectory/)
  assert.match(newtabSource, /automationGroupId=\{tab\.automationGroupId\}/)
  assert.match(newtabSource, /const terminalProjectPath = isWorktreeUnavailable \? null : projectAttachment\.projectPath \?\? null/)
  assert.match(newtabSource, /projectLabel=\{terminalProjectLabel\}/)
  assert.match(newtabSource, /projectPath=\{terminalProjectPath\}/)
  assert.match(newtabSource, /conversationId=\{newtabTerminalId\}/)
  assert.match(newtabSource, /const closeTerminalAndFocusInput = React\.useCallback/)
  assert.match(newtabSource, /onClose=\{closeTerminalAndFocusInput\}/)
  assert.match(contractSource, /'newtab:toggle-terminal': channel<TerminalTogglePayload>\(\)/)
  assertAnyCssBlockMatches(cssSource, '.newtab-root--terminal-open', /--newtab-terminal-height/)
  assert.doesNotMatch(
    cssBlocks(cssSource, '.newtab-root--terminal-open').join('\n'),
    /padding-top/,
    'opening the terminal should reserve bottom space without pinning the newtab composer to the top',
  )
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

test('internal-page cache tracks Radius Core source pages and sibling newtab source imported by chat', async () => {
  const buildScriptSource = await readFile(buildInternalPagesScriptPath, 'utf8')

  assert.match(buildScriptSource, /STAMP_VERSION = 4/)
  assert.match(buildScriptSource, /radius-core-surfaces/)
  assert.match(buildScriptSource, /path\.join\(appRoot, 'src', 'renderer', 'internal-pages'\)/)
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

test('newtab floating menus keep a solid background when page tokens are unavailable', async () => {
  const cssSource = await readFile(cssPath, 'utf8')
  const standaloneMenuSurfaceSelectors = [
    '.newtab-dropdown-menu',
    '.newtab-project-dropdown',
  ]

  for (const selector of standaloneMenuSurfaceSelectors) {
    assertAnyCssBlockMatches(
      cssSource,
      selector,
      selector === '.newtab-dropdown-menu'
        ? /background-color:\s*var\(--newtab-dropdown-bg,\s*#ffffff\);/
        : /background:\s*var\(--newtab-popover-bg,\s*var\(--chat-input-bg,\s*#ffffff\)\);/,
    )
    assertAnyCssBlockMatches(cssSource, selector, /background-clip:\s*padding-box;/)
  }

  assert.match(cssSource, /--newtab-dropdown-bg:\s*#ffffff;/)
  assert.match(cssSource, /--newtab-dropdown-bg:\s*#19191d;/)

  assert.match(
    cssSource,
    /\.newtab-tiered-menu,\s*\.newtab-tiered-submenu,\s*\.newtab-tiered-nested-submenu\s*\{[\s\S]*?background:\s*var\(--newtab-popover-bg,\s*var\(--chat-input-bg,\s*#ffffff\)\);[\s\S]*?background-clip:\s*padding-box;/,
  )
})
