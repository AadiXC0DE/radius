import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  SOL_CORE_EXTENSION_ID,
  SOL_CORE_SURFACE_PATHS,
  buildSolCoreExtensionSurfaceUrl,
  buildSolExtensionSurfaceUrl,
  isSolCoreSurfaceName,
  parseSolCoreExtensionSurfaceUrl,
  parseSolExtensionSurfaceManifest,
} from '../../src/shared/extensions/sol-core-surface-registry'
import {
  isSolCoreApiPathAllowedForSurface,
  installSolCoreExtensionApiBridge,
} from '../../src/renderer/features/tabs/internal-pages/sol-core-extension-api-bridge'
import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
} from '../../src/shared/extensions/sol-core-api-bridge'
import {
  buildSolCoreProjectGitDiffPageUrl,
  buildSolCoreTerminalPopoutPageUrl,
  parseProjectGitDiffPageUrl,
  parseTerminalPopoutPageUrl,
} from '../../src/shared/internal-pages/urls'
import { buildSolCoreChatPageUrl, parseChatPageUrl } from '../../src/shared/chat/chat-url'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const buildScriptSource = readFileSync(
  resolve(repoRoot, 'scripts/build-sol-core-extension.cjs'),
  'utf8',
)
const mainSource = readFileSync(resolve(repoRoot, 'src/main/index.ts'), 'utf8')
const packageJsonSource = readFileSync(resolve(repoRoot, 'package.json'), 'utf8')
const builderConfigSource = readFileSync(resolve(repoRoot, 'electron-builder.yml'), 'utf8')
const browserCellContentSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/shell/components/browser-cell-content.tsx'),
  'utf8',
)
const browserShellStylesSource = readFileSync(
  resolve(repoRoot, 'src/renderer/shared/styles/browser-shell.css'),
  'utf8',
)
const solCoreApiBridgeSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/tabs/internal-pages/sol-core-extension-api-bridge.ts'),
  'utf8',
)

const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

type PostedMessage = {
  channel: string
  payload: unknown
}

type SolCoreBridgeWebContents = Parameters<typeof installSolCoreExtensionApiBridge>[0]

function waitForMicrotasks(): Promise<void> {
  return new Promise((resolveMicrotasks) => {
    setImmediate(resolveMicrotasks)
  })
}

function createFakeSolCoreWebContents(url: string) {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const posted: PostedMessage[] = []
  let refreshCount = 0
  const wc = {
    id: 1,
    url,
    internalPages: {
      postMessage(channel: string, payload: unknown) {
        posted.push({ channel, payload })
      },
      refreshInfo: async () => {
        refreshCount += 1
      },
      whenReady: async () => undefined,
    },
    sendToInternalPage(channel: string, payload: unknown) {
      posted.push({ channel, payload })
    },
    addEventListener(type: string, listener: (event: unknown) => void) {
      const bucket = listeners.get(type) ?? new Set<(event: unknown) => void>()
      bucket.add(listener)
      listeners.set(type, bucket)
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener)
    },
    observeState() {
      return () => {}
    },
  }

  return {
    wc,
    posted,
    getRefreshCount: () => refreshCount,
    dispatchRaw(channel: string, args: unknown) {
      for (const listener of listeners.get('ipc-message') ?? []) {
        listener({
          channel: CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
          args: [{ kind: 'message', channel, args }],
        })
      }
    },
  }
}

function installFakeBrowserShell(value: unknown): () => void {
  const previousWindow = (globalThis as typeof globalThis & { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value,
  })
  return () => {
    if (previousWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: previousWindow,
      })
    }
  }
}

test('Sol core extension manifest declares stable identity and surface metadata', () => {
  assert.match(buildScriptSource, /name: 'Sol Core'/)
  assert.match(buildScriptSource, /key: SOL_CORE_EXTENSION_PUBLIC_KEY/)
  assert.match(buildScriptSource, /schemaVersion: 1/)
  assert.match(buildScriptSource, /kind: 'first-party-sol-core'/)
  assert.match(buildScriptSource, /name: 'chat'[\s\S]*requiredPermissions: \['sol\.chat', 'sol\.terminal', 'sol\.workspace'\]/)
  assert.match(buildScriptSource, /name: 'terminal'[\s\S]*requiredPermissions: \['sol\.terminal', 'sol\.workspace'\]/)
  assert.match(buildScriptSource, /name: 'diffs'[\s\S]*requiredPermissions: \['sol\.diffs', 'sol\.workspace'\]/)
  assert.match(buildScriptSource, /sourcePage: 'terminal'/)
  assert.match(buildScriptSource, /sourcePage: 'diffs'/)
  assert.match(buildScriptSource, /sol-core-contentview-bridge\.js/)
  assert.match(buildScriptSource, /sol-core-theme-bootstrap\.js/)
  assert.match(buildScriptSource, /sol:internal-page:appearance:v1/)
  assert.match(buildScriptSource, /__solPersistInternalPageAppearance/)
  assert.match(buildScriptSource, /firstPaintBoundary = html\.search/)
  assert.match(buildScriptSource, /channel === 'theme:changed'/)
  assert.match(buildScriptSource, /channel === 'profiles:updated'/)
  assert.match(buildScriptSource, /electron-contentview-page-config/)
  assert.match(buildScriptSource, /__electronContentViewPagePostMessage/)
  assert.match(buildScriptSource, /sol-api:request/)
  assert.match(buildScriptSource, /'chat:open-url-in-split'/)
  assert.match(buildScriptSource, /'newtab:open-url-in-split'/)
  assert.match(buildScriptSource, /'terminal:focus-changed'/)
  assert.match(buildScriptSource, /'chat:toggle-terminal'/)
  assert.match(buildScriptSource, /'terminal:new-tab'/)
  assert.match(buildScriptSource, /'terminal:close-tab'/)
  assert.match(buildScriptSource, /const TERMINAL_PAGE_CHANNELS = \[/)
  assert.doesNotMatch(buildScriptSource, /name: 'downloads'/)
  assert.doesNotMatch(buildScriptSource, /sol\.downloads/)
  assert.equal(SOL_CORE_EXTENSION_ID, 'ipfpagldkkhnhogkiickbhfhealnoimd')
  assert.deepEqual(Object.keys(SOL_CORE_SURFACE_PATHS).sort(), ['chat', 'diffs', 'terminal'])
})

test('Sol core extension is built after internal pages and unpacked for packaged runtime', () => {
  assert.match(packageJsonSource, /"build:sol-core-extension": "node \.\/scripts\/build-sol-core-extension\.cjs"/)
  assert.match(packageJsonSource, /build:internal-pages && pnpm build:sol-core-extension/)
  assert.match(builderConfigSource, /out\/sol-core-extension\/\*\*/)
})

test('Sol core extension pages compile shared renderer surface utilities', () => {
  assert.match(browserShellStylesSource, /@source '\.\.\/\.\.\/\*\*\/\*\.\{ts,tsx\}'/)
  assert.match(browserShellStylesSource, /@source '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/packages\/chat-ui\/src\/\*\*\/\*\.\{ts,tsx\}'/)
})

test('startup loads Sol core before user extensions', () => {
  assert.match(mainSource, /await loadSolCoreExtensionForProfiles\(profileRegistry\.listProfiles\(\)\)/)
  assert.match(
    mainSource,
    /await loadSolCoreExtensionForProfiles\(profileRegistry\.listProfiles\(\)\)[\s\S]*await loadPersistedExtensionsForAllProfiles\(\)[\s\S]*await loadStartupExtensionsForProfiles/,
  )
})

test('contentview preload path is passed as a filesystem path', () => {
  assert.match(
    mainSource,
    /event\.returnValue = join\(__dirname, '\.\.\/preload\/contentview-keybindings\.js'\)/,
  )
  assert.doesNotMatch(mainSource, /pathToFileURL\(join\(__dirname, '\.\.\/preload\/contentview-keybindings\.js'\)\)/)
})

test('sol.json parser builds extension surface URLs with query and hash', () => {
  const manifest = parseSolExtensionSurfaceManifest({
    schemaVersion: 1,
    extension: { kind: 'first-party-sol-core' },
    surfaces: {
      chat: {
        path: '/pages/chat/index.html',
        title: 'Chat',
        placements: ['tab', 'split'],
        restore: 'restorable',
        requiredPermissions: ['sol.chat', 'sol.terminal', 'sol.workspace'],
      },
      terminal: {
        path: 'pages/terminal/index.html',
        title: 'Terminal',
        placements: ['tab', 'split', 'dock', 'popout'],
        restore: 'restorable',
        requiredPermissions: ['sol.terminal', 'sol.workspace'],
      },
    },
    permissions: ['sol.chat', 'sol.terminal', 'sol.workspace'],
  })

  assert.ok(manifest)
  assert.deepEqual(manifest.surfaces.chat.requiredPermissions, ['sol.chat', 'sol.terminal', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.chat.placements, ['tab', 'split'])
  assert.deepEqual(manifest.surfaces.terminal.placements, ['tab', 'split', 'dock', 'popout'])
  assert.equal(
    buildSolExtensionSurfaceUrl(SOL_CORE_EXTENSION_ID, manifest, 'chat', {
      query: { id: 'chat:abc 123', ignored: null },
      hash: 'ready',
    }),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html?id=chat%3Aabc+123#ready',
  )
  assert.equal(
    buildSolExtensionSurfaceUrl(SOL_CORE_EXTENSION_ID, manifest, 'terminal', {
      query: { scopeId: 'scope-1' },
    }),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/terminal/index.html?scopeId=scope-1',
  )
  assert.equal(buildSolExtensionSurfaceUrl(SOL_CORE_EXTENSION_ID, manifest, 'downloads'), null)
})

test('Sol core surface registry is focused on chat, terminal, and diffs', () => {
  assert.equal(isSolCoreSurfaceName('chat'), true)
  assert.equal(isSolCoreSurfaceName('terminal'), true)
  assert.equal(isSolCoreSurfaceName('diffs'), true)
  assert.equal(isSolCoreSurfaceName('downloads'), false)
  assert.equal(isSolCoreSurfaceName('newtab'), false)
  assert.equal(
    buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app', mode: 'branch' },
    }),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/diffs/index.html?projectPath=%2Frepo%2Fapp&mode=branch',
  )
})

test('Sol core surface URLs round-trip chat, terminal, and diffs payloads', () => {
  const chatUrl = buildSolCoreChatPageUrl('chat:abc')
  assert.equal(
    chatUrl,
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html?id=chat%3Aabc',
  )
  assert.equal(parseChatPageUrl(chatUrl), 'chat:abc')

  const terminalUrl = buildSolCoreTerminalPopoutPageUrl({
    scopeId: 'scope-1',
    conversationId: 'chat:abc',
    terminalInstanceId: 'term-1',
    projectPath: '/repo/app',
    projectLabel: 'App',
    allowHomeDirectory: true,
  })
  assert.deepEqual(parseTerminalPopoutPageUrl(terminalUrl), {
    scopeId: 'scope-1',
    conversationId: 'chat:abc',
    terminalInstanceId: 'term-1',
    projectPath: '/repo/app',
    projectLabel: 'App',
    allowHomeDirectory: true,
  })

  const diffUrl = buildSolCoreProjectGitDiffPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    initialFilePath: 'src/index.ts',
    turnId: 'turn-1',
  })
  assert.deepEqual(parseProjectGitDiffPageUrl(diffUrl), {
    projectPath: '/repo/app',
    projectLabel: 'App',
    initialFilePath: 'src/index.ts',
    turnId: 'turn-1',
  })
  assert.equal(parseSolCoreExtensionSurfaceUrl(diffUrl)?.surfaceName, 'diffs')
})

test('Sol Core API paths are scoped to their first-party surface', () => {
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'projectGit.status', 'request'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'projectGit.reportHeightTrace', 'request'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'projectGit.onChanged', 'subscription'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'settings.getPreferences', 'request'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'settings.onPreferencesUpdated', 'subscription'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'terminal.start', 'request'), false)
  assert.equal(isSolCoreApiPathAllowedForSurface('diffs', 'terminal.onData', 'subscription'), false)

  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'terminal.start', 'request'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'terminal.onData', 'subscription'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'terminal.onState', 'subscription'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'projectGit.status', 'request'), false)
  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'projectGit.onChanged', 'subscription'), false)
  assert.equal(isSolCoreApiPathAllowedForSurface('terminal', 'settings.getPreferences', 'request'), false)

  assert.equal(isSolCoreApiPathAllowedForSurface('chat', 'projectGit.status', 'request'), false)
  assert.equal(isSolCoreApiPathAllowedForSurface('chat', 'terminal.start', 'request'), true)
  assert.equal(isSolCoreApiPathAllowedForSurface('chat', 'settings.getPreferences', 'request'), false)
  assert.equal(isSolCoreApiPathAllowedForSurface('chat', 'terminal.onData', 'subscription'), true)
})

test('Sol Core API bridge waits for extension contentview readiness', () => {
  assert.match(solCoreApiBridgeSource, /attachSolCoreExtensionApiBridgeHandlers/)
  assert.match(solCoreApiBridgeSource, /BRIDGE_ATTACH_ATTEMPTS = 40/)
  assert.match(solCoreApiBridgeSource, /waitForSolCoreExtensionApiBridge/)
  assert.match(solCoreApiBridgeSource, /CONTENT_VIEW_INTERNAL_PAGE_CHANNEL/)
  assert.match(solCoreApiBridgeSource, /addEventListener\('ipc-message'/)
  assert.match(solCoreApiBridgeSource, /toInternalPageMessageEnvelope/)
  assert.match(solCoreApiBridgeSource, /await wc\.internalPages\?\.refreshInfo\?\.\(\)/)
  assert.match(solCoreApiBridgeSource, /await wc\.internalPages\?\.whenReady\?\.\(\)/)
  assert.match(solCoreApiBridgeSource, /await delay\(BRIDGE_ATTACH_RETRY_MS\)/)
})

test('Sol Core API bridge refreshes internal-page info for an already-loaded Sol Core URL', () => {
  const { wc, getRefreshCount } = createFakeSolCoreWebContents(
    buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app' },
    }) ?? '',
  )
  const cleanup = installSolCoreExtensionApiBridge(wc as SolCoreBridgeWebContents)

  assert.equal(getRefreshCount(), 1)
  cleanup()
})

test('Sol Core API bridge handles raw IPC requests for the active surface', async () => {
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {
        status: async (request: unknown) => ({ ok: true, request }),
      },
      terminal: {},
      getSettingsPreferences: async () => ({ themePreference: 'system' }),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildSolCoreExtensionSurfaceUrl('diffs', {
        query: { projectPath: '/repo/app' },
      }) ?? '',
    )
    const cleanup = installSolCoreExtensionApiBridge(wc as SolCoreBridgeWebContents)

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-1',
      path: 'projectGit.status',
      args: [{ projectPath: '/repo/app' }],
    })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: true,
          result: {
            ok: true,
            request: { projectPath: '/repo/app' },
          },
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: true,
          result: {
            ok: true,
            request: { projectPath: '/repo/app' },
          },
        },
      },
    ])

    cleanup()
  } finally {
    restoreWindow()
  }
})

test('Sol Core API bridge rejects privileged paths from chat', async () => {
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {
        status: async () => ({ ok: true }),
      },
      terminal: {},
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildSolCoreExtensionSurfaceUrl('chat', {
        query: { id: 'chat:abc' },
      }) ?? '',
    )
    const cleanup = installSolCoreExtensionApiBridge(wc as SolCoreBridgeWebContents)

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-1',
      path: 'projectGit.status',
      args: [],
    })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: false,
          error: 'Sol Core API path is not allowed for this surface: projectGit.status',
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: false,
          error: 'Sol Core API path is not allowed for this surface: projectGit.status',
        },
      },
    ])

    cleanup()
  } finally {
    restoreWindow()
  }
})

test('Sol Core API bridge unsubscribes terminal events from raw IPC', async () => {
  let terminalListener: ((payload: unknown) => void) | null = null
  let unsubscribeCount = 0
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {},
      terminal: {
        onData: (terminalId: string, listener: (payload: unknown) => void) => {
          assert.equal(terminalId, 'terminal-1')
          terminalListener = listener
          return () => {
            unsubscribeCount += 1
            terminalListener = null
          }
        },
      },
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildSolCoreExtensionSurfaceUrl('terminal', {
        query: {
          scopeId: 'scope-1',
          conversationId: 'chat:abc',
          terminalInstanceId: 'terminal-1',
        },
      }) ?? '',
    )
    const cleanup = installSolCoreExtensionApiBridge(wc as SolCoreBridgeWebContents)

    dispatchRaw(SOL_CORE_API_SUBSCRIBE_CHANNEL, {
      subscriptionId: 'subscription-1',
      path: 'terminal.onData',
      args: ['terminal-1'],
    })
    terminalListener?.({ data: 'hello' })

    dispatchRaw(SOL_CORE_API_UNSUBSCRIBE_CHANNEL, {
      subscriptionId: 'subscription-1',
    })
    terminalListener?.({ data: 'after-unsubscribe' })

    assert.equal(unsubscribeCount, 1)
    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_EVENT_CHANNEL), [
      {
        channel: SOL_CORE_API_EVENT_CHANNEL,
        payload: {
          subscriptionId: 'subscription-1',
          payload: { data: 'hello' },
        },
      },
      {
        channel: SOL_CORE_API_EVENT_CHANNEL,
        payload: {
          subscriptionId: 'subscription-1',
          payload: { data: 'hello' },
        },
      },
    ])

    cleanup()
    assert.equal(unsubscribeCount, 1)
  } finally {
    restoreWindow()
  }
})

test('Sol Core display aliases still render the extension-owned contentview', () => {
  assert.match(browserCellContentSource, /\{webContents \? \(/)
  assert.match(browserCellContentSource, /<ContentViewportPane/)
  assert.doesNotMatch(browserCellContentSource, /StartChatSplitSurface/)
  assert.doesNotMatch(browserCellContentSource, /hasActiveChatConversation/)
  assert.doesNotMatch(browserCellContentSource, /shouldShowStartChat/)
  assert.doesNotMatch(browserCellContentSource, /import \{ ChatSplitSurface \}/)
  assert.doesNotMatch(browserCellContentSource, /<ChatSplitSurface/)
  assert.doesNotMatch(browserCellContentSource, /TerminalPopoutSurface/)
})
