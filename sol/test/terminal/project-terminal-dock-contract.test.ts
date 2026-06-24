import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const dockPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/project-terminal-dock.tsx',
)
const xtermViewsPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-xterm-views.ts',
)
const terminalConstantsPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-constants.ts',
)
const tabsHeaderPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-tabs-header.tsx',
)
const viewportPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-viewport.tsx',
)
const terminalExtensionPagePath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/terminal/main.tsx',
)
const reorderHookPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-tab-reorder.ts',
)
const resizeHookPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/use-terminal-resize-height.ts',
)
const terminalCssPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/project-terminal-dock.css',
)
const terminalDockStorePath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-dock-store.ts',
)
const terminalSessionKeysPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-session-keys.ts',
)
const browserShellCssPath = join(
  import.meta.dirname,
  '../../src/renderer/shared/styles/browser-shell.css',
)
const chatSurfacePath = join(
  import.meta.dirname,
  '../../src/renderer/features/chat/components/chat-surface.tsx',
)
const chatProjectTerminalDockPath = join(
  import.meta.dirname,
  '../../src/renderer/features/chat/hooks/use-chat-project-terminal-dock.ts',
)
const browserCellContentPath = join(
  import.meta.dirname,
  '../../src/renderer/features/shell/components/browser-cell-content.tsx',
)
const contentViewportPath = join(
  import.meta.dirname,
  '../../src/renderer/features/contentview/components/content-viewport.tsx',
)
const contentViewRuntimePath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)
const terminalContentViewFocusPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/lib/terminal-contentview-focus.ts',
)
const capabilitiesPath = join(
  import.meta.dirname,
  '../../src/shared/sol-core-surfaces/capabilities.json',
)
const viewRetentionPath = join(
  import.meta.dirname,
  '../../src/renderer/features/terminal/terminal-view-retention.ts',
)

test('project terminal dock remains a fullscreen chat bottom dock', async () => {
  const source = await readFile(dockPath, 'utf8')

  assert.match(
    source,
    /absolute inset-x-0 bottom-0/,
    'terminal dock should span the chat page width instead of using a capped floating card',
  )
  assert.doesNotMatch(
    source,
    /mx-auto w-full max-w-|w-full max-w-/,
    'terminal dock should not cap itself narrower than the fullscreen chat page',
  )
  assert.doesNotMatch(
    source,
    /shadow-\[/,
    'terminal dock should not cast a dark gutter under the terminal surface',
  )
  assert.match(
    source,
    /isOpen \? 'pointer-events-auto' : 'pointer-events-none'/,
    'closed terminal dock should not block the chat input or composer controls',
  )
  assert.match(
    source,
    /if \(!isOpen\) return null/,
    'closed terminal dock should unmount so it cannot intercept composer hit testing',
  )
})

test('project terminal renders xterm and pipes raw PTY data through it', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const xtermSource = await readFile(xtermViewsPath, 'utf8')
  const retentionSource = await readFile(viewRetentionPath, 'utf8')
  const viewportSource = await readFile(viewportPath, 'utf8')
  const constantsSource = await readFile(terminalConstantsPath, 'utf8')

  assert.match(dockSource, /@xterm\/xterm\/css\/xterm\.css/)
  assert.match(retentionSource, /from '@xterm\/xterm'/)
  assert.match(retentionSource, /from '@xterm\/addon-fit'/)
  assert.match(retentionSource, /terminal\.onData/)
  assert.match(retentionSource, /terminal\.attachCustomKeyEventHandler/)
  assert.match(
    retentionSource,
    /event\.metaKey[\s\S]*event\.key !== 'Backspace'[\s\S]*writeToRetainedTerminalSession\(view, '\\u0015'\)/,
    'terminal should preserve the native command-delete clear-line shortcut',
  )
  assert.match(xtermSource, /window\.browserShell\.terminal\.onData\(response\.snapshot\.id/)
  assert.match(
    xtermSource,
    /currentView\.terminal\.reset\(\)[\s\S]*response\.replayData[\s\S]*currentView\.terminal\.write\(response\.replayData\)/,
    'starting a fresh session should clear the xterm and replay the PTY buffer',
  )
  assert.doesNotMatch(
    `${dockSource}\n${viewportSource}`,
    /<input[\s>]/,
    'terminal should not use a separate React input under the output',
  )
  assert.doesNotMatch(
    `${dockSource}\n${xtermSource}\n${retentionSource}\n${viewportSource}`,
    /cleanTerminalText|ANSI_PATTERN|outputEntries/,
    'terminal should not strip or re-render ANSI output as React text',
  )
  assert.match(constantsSource, /TERMINAL_BOTTOM_GUTTER_ROWS = 1/)
  assert.match(
    xtermSource,
    /fitAddon\.proposeDimensions\(\)[\s\S]*proposedSize\.rows - TERMINAL_BOTTOM_GUTTER_ROWS/,
    'terminal fit should reserve a bottom row so the active prompt is never clipped',
  )
  assert.doesNotMatch(
    `${xtermSource}\n${retentionSource}`,
    /fitAddon\.fit\(\)/,
    'terminal should not fit to every possible row because that can clip the prompt at the dock edge',
  )
})

test('project terminal follows the resolved dark appearance', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const headerSource = await readFile(tabsHeaderPath, 'utf8')
  const extensionPageSource = await readFile(terminalExtensionPagePath, 'utf8')
  const viewportSource = await readFile(viewportPath, 'utf8')
  const xtermSource = await readFile(xtermViewsPath, 'utf8')
  const retentionSource = await readFile(viewRetentionPath, 'utf8')

  assert.match(
    retentionSource,
    /const XTERM_DARK_THEME: ITheme = \{[\s\S]*background: '#0a0a0a'[\s\S]*foreground: '#e5e7eb'/,
    'xterm should define a real dark palette instead of always rendering on white',
  )
  assert.match(
    xtermSource,
    /React\.useSyncExternalStore\([\s\S]*subscribeDocumentTerminalTheme[\s\S]*getDocumentTerminalTheme/,
    'xterm should subscribe to the root resolved appearance so live theme toggles repaint terminals',
  )
  assert.match(
    xtermSource,
    /new MutationObserver\(notify\)[\s\S]*attributeFilter: \['class', 'data-theme'\]/,
    'xterm should observe the root class/data-theme values written by the appearance bridge',
  )
  assert.match(
    retentionSource,
    /view\.terminal\.options\.theme = theme/,
    'existing xterm instances should be updated when the app theme changes',
  )
  assert.match(
    `${xtermSource}\n${retentionSource}`,
    /acquireRetainedTerminalView\(retainKey, documentTheme\)[\s\S]*createXterm\(documentTheme\)/,
    'new xterm instances should start with the current app theme',
  )
  assert.match(dockSource, /dark:border-neutral-800 dark:bg-neutral-950/)
  assert.match(headerSource, /dark:bg-neutral-950/)
  assert.match(headerSource, /dark:bg-neutral-800 dark:text-neutral-100/)
  assert.match(extensionPageSource, /dark:bg-neutral-950/)
  assert.match(
    extensionPageSource,
    /<TerminalTabsHeader[\s\S]*onNewTerminal=\{handleNewTerminal\}/,
    'fullscreen terminal page should keep terminal tabs and the new-terminal button',
  )
  assert.match(extensionPageSource, /showFullscreenButton=\{false\}/)
  assert.match(extensionPageSource, /showSplitButton=\{false\}/)
  assert.match(extensionPageSource, /<TerminalViewport[\s\S]*tabs=\{tabs\}/)
  assert.match(
    extensionPageSource,
    /useContentViewPage\(CHAT_PAGE,[\s\S]*'terminal:new-tab': \(\) => \{[\s\S]*handleNewTerminal\(\)[\s\S]*'terminal:close-tab': \(\) => \{[\s\S]*closeActiveTerminalTab\(\)/,
    'fullscreen terminal page should handle terminal shortcut messages sent by the browser shell',
  )
  assert.match(
    extensionPageSource,
    /onClose: \(\) => closeBrowserTabRef\.current\(\)[\s\S]*post\('terminal:close-browser-tab', \{\}\)/,
    'closing the last fullscreen terminal tab should ask the browser shell to close the owning tab',
  )
  assert.doesNotMatch(
    extensionPageSource,
    /postMessage\('newtab:open-url'|postMessage\('newtab:open-url-in-split'|Tooltip title="Fullscreen"|Tooltip title="Open in split tab"|SplitTabIcon|Maximize2/,
    'fullscreen terminal page should not offer fullscreen or split actions inside itself',
  )
  assert.match(extensionPageSource, /postMessage\('terminal:focus-changed', \{ focused \}\)/)
  assert.match(viewportSource, /dark:bg-neutral-950/)
  assert.match(viewportSource, /dark:\[&_\.xterm-screen\]:!bg-neutral-950/)
  assert.match(viewportSource, /dark:\[&_\.xterm-viewport\]:!bg-neutral-950/)
})

test('fullscreen terminal shortcuts route through the active terminal tab', async () => {
  const runtimeSource = await readFile(contentViewRuntimePath, 'utf8')
  const terminalPageSource = await readFile(terminalExtensionPagePath, 'utf8')
  const browserCellContentSource = await readFile(browserCellContentPath, 'utf8')
  const contentViewportSource = await readFile(contentViewportPath, 'utf8')
  const terminalFocusSource = await readFile(terminalContentViewFocusPath, 'utf8')
  const capabilitiesSource = await readFile(capabilitiesPath, 'utf8')
  const commandHandlersSource = await readFile(
    join(import.meta.dirname, '../../src/renderer/features/tabs/internal-pages/newtab-command-handlers.ts'),
    'utf8',
  )
  const contractSource = await readFile(
    join(import.meta.dirname, '../../src/shared/internal-pages/contracts/chat.ts'),
    'utf8',
  )

  assert.match(
    contractSource,
    /'terminal:close-browser-tab': channel<Record<string, never>>\(\)/,
    'terminal pages need an allowlisted page-to-host close request channel',
  )
  assert.match(
    contractSource,
    /'terminal:focus': channel<Record<string, never>>\(\)/,
    'terminal pages need an allowlisted host-to-page focus channel',
  )
  assert.match(
    capabilitiesSource,
    /"terminalHost": \[[\s\S]*"terminal:focus"[\s\S]*"terminal:new-tab"[\s\S]*"terminal:close-tab"/,
    'sol-core terminal surfaces should allow the host focus channel alongside terminal tab shortcuts',
  )
  assert.match(
    terminalPageSource,
    /'terminal:focus': \(\) => \{[\s\S]*handleFocusTerminal\(\)/,
    'fullscreen terminal pages should focus xterm when the host focuses the contentview',
  )
  assert.match(
    commandHandlersSource,
    /'terminal:close-browser-tab'[\s\S]*handleCloseBrowserTab[\s\S]*onCloseBrowserTab\(\{ browserTabId: activeWebContents\.id \}\)/,
    'internal-page command handlers should route terminal close-browser-tab requests to the active contentview id',
  )
  assert.match(
    runtimeSource,
    /closeBrowserTabFromInternalPageRef[\s\S]*onCloseBrowserTab: \(\{ browserTabId \}\) => \{[\s\S]*closeBrowserTabFromInternalPageRef\.current\?\.\(browserTabId\)[\s\S]*closeBrowserTabFromInternalPageRef\.current = \(tabId\) => \{[\s\S]*void closeTab\(tabId\)/,
    'runtime should close the owning browser tab from the terminal page request without capturing a stale closeTab callback',
  )
  assert.match(
    runtimeSource,
    /const activeIsTerminalPage = parseTerminalPopoutPageUrl\(wc\.url\) !== null[\s\S]*terminalShortcutFocusTabIdRef\.current !== wc\.id && !activeIsTerminalPage/,
    'terminal tab shortcuts should route for an active fullscreen terminal URL even if the xterm focus bridge has not reported focus yet',
  )
  assert.match(
    terminalFocusSource,
    /focusNativeContentView[\s\S]*target\.focus\(\)[\s\S]*target\.focusGuest\(\)/,
    'terminal focus should use the fork native contentview focus API with the old focusGuest surface only as compatibility fallback',
  )
  assert.match(
    terminalFocusSource,
    /focusTerminalContentViewWhenReady[\s\S]*await target\.whenReady\?\.\(\)[\s\S]*focusTerminalContentView\(target, targetUrl, options\)/,
    'terminal focus should wait for the fork contentview readiness primitive instead of using timers',
  )
  assert.match(
    terminalFocusSource,
    /sendToInternalPage\('terminal:focus'[\s\S]*internalPages\.postMessage\('terminal:focus'[\s\S]*internalPages\.send\('terminal:focus'/,
    'terminal focus should still notify the internal terminal page after native focus is handed off',
  )
  assert.match(
    browserCellContentSource,
    /onBoundReady=\{\(element\) => \{[\s\S]*focusBoundTerminalContentView\(element\)/,
    'terminal contentviews should focus from the deterministic post-bind readiness callback',
  )
  assert.match(
    contentViewportSource,
    /onBoundReady\?: \(element: BoundContentViewElement, webContents: WebContentsLike\) => void[\s\S]*const notifyBoundReady[\s\S]*onBoundReadyRef\.current\?\.\(view, webContents\)[\s\S]*bindWebContents\.diagnosticAck[\s\S]*notifyBoundReady\(view\)/,
    'ContentViewport should expose a post-bind callback after native bind acknowledgement',
  )
  assert.doesNotMatch(
    browserCellContentSource,
    /TERMINAL_CONTENTVIEW_FOCUS_RETRY_DELAYS_MS|scheduleTerminalContentViewFocus|window\.addEventListener\('focus', handleWindowFocus\)|document\.addEventListener\('visibilitychange', handleVisibilityChange\)/,
    'terminal contentview focus should not depend on a timer or window-focus retry ladder',
  )
  assert.doesNotMatch(
    browserCellContentSource,
    /bindRef\.current\(null\)/,
    'URL updates should not clear the active contentview registry binding before the contentview rebinds',
  )
  assert.match(
    runtimeSource,
    /focusTerminalContentView\([\s\S]*focusedContentView \?\? targetHandle[\s\S]*targetHandle\?\.url \?\? null[\s\S]*expectedWebContentsId: targetTabId[\s\S]*\) \|\| focusContentViewGuest\(focusedContentView\)[\s\S]*focusSplitCell\.focusGuest/,
    'split terminal cells should receive the same host-to-page focus handoff',
  )
})

test('project terminal restarts attached-project sessions without a component reset race', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const xtermSource = await readFile(xtermViewsPath, 'utf8')

  assert.doesNotMatch(
    dockSource,
    /resetTerminalViews|resetTerminalTabs/,
    'terminal views should not be reset by a later ProjectTerminalDock effect after the xterm hook starts a new PTY',
  )
  assert.match(
    dockSource,
    /buildTerminalDockTabsKey\(\{ scopeId, conversationId, projectPath \}\)/,
    'project or conversation changes should re-key the persisted tab list instead of resetting component state',
  )
  assert.match(
    xtermSource,
    /view\.offData\?\.\(\)[\s\S]*view\.offState\?\.\(\)[\s\S]*view\.startedSessionKey = null[\s\S]*applyRetainedViewSnapshot\(view, null\)[\s\S]*view\.terminal\.reset\(\)[\s\S]*window\.browserShell\.terminal\s*\.\s*start/,
    'the xterm hook should clear stale terminal state before starting the replacement project session',
  )
})

test('project terminal tabs own isolated xterm views', async () => {
  const xtermSource = await readFile(xtermViewsPath, 'utf8')
  const retentionSource = await readFile(viewRetentionPath, 'utf8')
  const viewportSource = await readFile(viewportPath, 'utf8')

  assert.match(
    retentionSource,
    /interface RetainedTerminalView[\s\S]*terminal: Terminal[\s\S]*fitAddon: FitAddon/,
    'each terminal tab should own its xterm and fit addon',
  )
  assert.match(
    retentionSource,
    /retainedViews = new Map<string, RetainedTerminalView>/,
    'terminal views should be retained per session and surface, outside the React tree',
  )
  assert.match(
    viewportSource,
    /key=\{tab\.instanceId\}[\s\S]*ref=\{getTerminalContainerRef\(tab\.instanceId\)\}/,
    'each rendered terminal tab should bind its own xterm container',
  )
  assert.match(
    viewportSource,
    /tab\.instanceId === activeInstanceId[\s\S]*pointer-events-auto visible[\s\S]*pointer-events-none invisible/,
    'switching tabs should swap visible xterm surfaces instead of reusing one surface',
  )
  assert.doesNotMatch(
    xtermSource,
    /const terminalRef = React\.useRef<Terminal/,
    'terminal tabs should not share one renderer xterm instance',
  )
})

test('project terminal split transfers the whole dock into the split tab', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const dockStoreSource = await readFile(terminalDockStorePath, 'utf8')
  const terminalPageSource = await readFile(terminalExtensionPagePath, 'utf8')
  const terminalSessionKeysSource = await readFile(terminalSessionKeysPath, 'utf8')
  const runtimeSource = await readFile(contentViewRuntimePath, 'utf8')

  assert.match(
    runtimeSource,
    /if \(!terminalPayload \|\| terminalPayload\.transferTerminalTabs\) return rawValue[\s\S]*terminalInstanceId: createTerminalInstanceId\(\)/,
    'terminal handoff split URLs should preserve their instance id while ordinary terminal splits still get a fresh PTY',
  )
  assert.match(
    runtimeSource,
    /const splitUrl = buildSplitTabUrl\(rawValue\)[\s\S]*createInactiveTabForSplit\(splitUrl\)/,
    'all split-url entry points should pass through the fresh-terminal URL normalizer',
  )
  assert.match(
    dockSource,
    /onOpenTerminalInSplit\(terminalInstanceId, \{[\s\S]*terminalTabs: \{[\s\S]*tabs: tabs\.map[\s\S]*activeInstanceId: terminalInstanceId[\s\S]*nextOrdinal[\s\S]*transferTerminalTabs: true/,
    'the dock split button should serialize the whole terminal tab list into the split URL payload',
  )
  assert.match(
    dockSource,
    /resetTerminalDockTabs\(tabsKey, createTerminalInstanceId\(\)\)[\s\S]*onClose\(\)/,
    'after posting the split handoff, the source dock should reset to a fresh terminal identity and close without stopping the moved terminal sessions',
  )
  assert.match(
    dockStoreSource,
    /export function resetTerminalDockTabs[\s\S]*updateTerminalDockTabs\([\s\S]*cloneTabsEntry\(defaultTabsEntry\(replacementInstanceId\)\)/,
    'terminal tab handoff should reset the source dock key without stopping the transferred sessions',
  )
  assert.match(
    terminalSessionKeysSource,
    /export function buildTerminalPageTabsKey[\s\S]*'terminal-page'[\s\S]*buildTerminalDockTabsKey\(input\)[\s\S]*input\.terminalInstanceId/,
    'the dock and terminal page should share one helper for the split terminal tabs key shape',
  )
  assert.match(
    terminalPageSource,
    /initialTabsEntry: payload\?\.terminalTabs[\s\S]*browserTabId: payload\?\.ownerBrowserTabId \?\? undefined/,
    'the terminal page should hydrate the transferred tab list and register the new split tab as the session owner',
  )
  assert.match(
    runtimeSource,
    /terminalTransferUrlWithOwner\(splitUrl, tabId\)[\s\S]*wc\.loadURL\(resolveInternalPageAlias\(transferUrl\)\)/,
    'the tab runtime should add the created split tab id to terminal handoff URLs before the terminal page claims ownership',
  )
  assert.doesNotMatch(
    runtimeSource,
    /onInternalPageMessage\('(?:chat|newtab):open-url-in-split'/,
    'split-url internal-page messages should be consumed by the central deduped command handler only',
  )
})

test('project terminal tabs keep compact chrome and drag behavior', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const headerSource = await readFile(tabsHeaderPath, 'utf8')
  const reorderSource = await readFile(reorderHookPath, 'utf8')
  const xtermSource = await readFile(xtermViewsPath, 'utf8')

  assert.match(headerSource, /role="tab"/)
  assert.match(headerSource, /role="tablist"/)
  assert.match(headerSource, /rounded-lg[\s\S]*bg-neutral-100/)
  assert.doesNotMatch(
    headerSource,
    /className=\{`group flex h-7[^`]*rounded-full/,
    'terminal tab surfaces should be rounded rectangles, not pills',
  )
  assert.match(headerSource, /cursor-default select-none/)
  assert.match(headerSource, /SquareTerminal className="[^"]*text-current[\s\S]*text-\[12px\][^"]*text-current/)
  assert.doesNotMatch(headerSource, /rounded-full border border-neutral-200/)
  assert.match(headerSource, /<header className="[^"]*bg-white/)
  assert.doesNotMatch(headerSource, /<header className="[^"]*border-b/)
  assert.doesNotMatch(headerSource, /border-r border-neutral-200/)
  assert.doesNotMatch(headerSource, /snapshot\?\.state|Starting|Idle|text-\[10px\]/)
  assert.match(headerSource, /aria-label="Close terminal tab"/)
  assert.match(headerSource, /group-hover:flex/)
  assert.match(headerSource, /group-hover:hidden/)
  assert.doesNotMatch(headerSource, /transition-opacity|group-hover:opacity-100|group-hover:opacity-0/)
  assert.match(headerSource, /aria-label="New terminal"[\s\S]*onNewTerminal/)
  assert.match(headerSource, /Tooltip title="New terminal"/)
  assert.match(headerSource, /Maximize2/)
  assert.match(headerSource, /Tooltip title="Fullscreen"[\s\S]*aria-label="Fullscreen"[\s\S]*onPopOutTerminal\(activeInstanceId\)/)
  assert.match(headerSource, /Tooltip title="Open in split tab"[\s\S]*aria-label="Open in split tab"[\s\S]*SplitTabIcon/)
  assert.match(headerSource, /aria-label="Minimize terminal"[\s\S]*onClick=\{onMinimizeTerminal\}/)
  assert.match(headerSource, /Tooltip title="Minimize terminal"/)
  assert.match(headerSource, /rounded-lg[\s\S]*aria-label="Minimize terminal"/)
  assert.match(dockSource, /onPopOutTerminal=\{onPopOutTerminal \?\? \(\(\) => \{\}\)\}/)
  assert.match(xtermSource, /terminalInstanceId: instanceId/)
  assert.match(reorderSource, /TAB_REORDER_OVERLAP_THRESHOLD/)
  assert.match(reorderSource, /TAB_REORDER_DIRECTION_DEAD_ZONE_PX/)
  assert.match(reorderSource, /setPointerCapture\(event\.pointerId\)/)
  assert.match(reorderSource, /layout=\{isDraggedTab \? false : 'position'\}|tabOrderKey/)
  assert.doesNotMatch(headerSource, /aria-label="Clear terminal"|aria-label="Stop terminal"|Trash2/)
})

test('project terminal top edge uses the side-chat resize affordance behavior', async () => {
  const dockSource = await readFile(dockPath, 'utf8')
  const resizeHookSource = await readFile(resizeHookPath, 'utf8')
  const terminalCss = await readFile(terminalCssPath, 'utf8')
  const browserShellCss = await readFile(browserShellCssPath, 'utf8')

  assert.match(dockSource, /aria-label="Resize terminal"/)
  assert.match(dockSource, /cursor-row-resize/)
  assert.match(
    resizeHookSource,
    /useDragHandle\(\{[\s\S]*axis: 'y'[\s\S]*direction: 'inverted'/,
    'dragging the terminal top edge upward should grow the terminal',
  )
  assert.match(
    resizeHookSource,
    /useDragHandle\(\{(?![\s\S]*sensitivity:)[\s\S]*getCurrentValue: \(\) => height/,
    'terminal resize should track the raw pointer delta so the edge stays under the mouse',
  )
  assert.match(
    resizeHookSource,
    /flushSync\(\(\) => onHeightChange\(nextHeight\)\)/,
    'terminal resize should flush height changes synchronously so tabs follow the divider',
  )
  assert.match(
    dockSource,
    /event\.preventDefault\(\)[\s\S]*onResizePointerDown\(event\)/,
    'terminal resize drag should prevent text selection before starting drag',
  )
  assert.match(
    dockSource,
    /document\.body\.style\.userSelect = 'none'[\s\S]*document\.body\.style\.webkitUserSelect = 'none'/,
    'terminal resize drag should suppress browser text selection while dragging',
  )
  assert.match(
    terminalCss,
    /\.project-terminal-resize-affordance[\s\S]*width: 100%;[\s\S]*background-color: rgba\(115, 115, 115, 0\.42\);[\s\S]*opacity: 0;[\s\S]*transition: background-color 120ms ease, transform 120ms ease, opacity 120ms ease;/,
    'terminal resize affordance should reuse the side-chat resize hover color and transition',
  )
  assert.match(
    terminalCss,
    /\.project-terminal-resize-handle:hover \.project-terminal-resize-affordance,[\s\S]*data-dragging='true'[\s\S]*opacity: 1;/,
    'terminal resize affordance should appear on hover and while dragging',
  )
  assert.doesNotMatch(
    browserShellCss,
    /project-terminal-resize/,
    'terminal-specific resize CSS should stay colocated with the terminal feature',
  )
})

test('chat surface reserves the dragged terminal height', async () => {
  const source = await readFile(chatSurfacePath, 'utf8')
  const chatProjectTerminalDockSource = await readFile(chatProjectTerminalDockPath, 'utf8')

  assert.match(
    chatProjectTerminalDockSource,
    /heightPx: terminalHeightPx \} = useTerminalDockUi\(/,
    'chat terminal dock height should come from the persistent dock store so layout responds to resize drags and survives tab switches',
  )
  assert.match(
    source,
    /bottomDockHeight(?:=\{|:\s*)isTerminalOpen \? terminalHeightPx : 0/,
    'chat surface layout should reserve the actual dragged terminal height',
  )
  assert.match(
    source,
    /height=\{terminalHeightPx\}[\s\S]*onHeightChange=\{setTerminalHeightPx\}/,
    'terminal dock should report height changes back to the chat layout',
  )
  assert.doesNotMatch(
    source,
    /bottomDockHeight=\{isTerminalOpen \? 240 : 0\}/,
    'chat surface should not reserve a hard-coded terminal height',
  )
})
