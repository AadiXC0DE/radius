import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  SOL_CORE_EXTENSION_KIND,
  SOL_CORE_EXTENSION_ID,
  SOL_CORE_EXTENSION_NAME,
  SOL_CORE_EXTENSION_PUBLIC_KEY,
  SOL_CORE_SURFACES,
  SOL_CORE_SURFACE_PATHS,
  buildSolCoreExtensionSurfaceUrl,
  buildSolCoreSurfaceUrl,
  buildSolExtensionSurfaceUrl,
  createSolCoreSurfaceInstanceFromUrl,
  createSolCoreSurfaceManifest,
  isSolCoreSurfaceName,
  metadataWithSolCoreSurfaceInstance,
  parseSolCoreExtensionSurfaceUrl,
  parseSolCoreSurfaceUrl,
  parseSolExtensionSurfaceManifest,
  readSolCoreSurfaceInstanceFromMetadata,
} from '../../src/shared/sol-core-surfaces'
import {
  installSolCoreSurfaceHostApiBridge,
  setSolCoreSurfaceChatConversationScope,
} from '../../src/renderer/features/sol-core-surfaces/host-api-bridge'
import {
  isSolCoreHostApiPathAllowedForSurface,
} from '../../src/renderer/features/sol-core-surfaces/host-api-capabilities'
import {
  invokeSolCoreBrowserShellPath,
} from '../../src/renderer/features/sol-core-surfaces/host-api-dispatch'
import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_READY_CHANNEL,
  SOL_CORE_API_READY_REQUEST_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
} from '../../src/shared/sol-core-surfaces/api-bridge'
import {
  buildProjectGitDiffPageUrl,
  buildSolCoreFileViewerPageUrl,
  buildSolCoreProjectGitDiffPageUrl,
  buildSolCoreProjectSettingsPageUrl,
  buildSolCoreTerminalPopoutPageUrl,
  parseFileViewerPageUrl,
  parseLocalFileReferenceUrl,
  parseProjectGitDiffPageUrl,
  parseProjectSettingsPageUrl,
  parseTerminalPopoutPageUrl,
} from '../../src/shared/internal-pages/urls'
import { buildSolCoreChatPageUrl, parseChatPageUrl } from '../../src/shared/chat/chat-url'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const buildScriptSource = readFileSync(
  resolve(repoRoot, 'scripts/build-sol-core-extension.cjs'),
  'utf8',
)
const webUiResourceBuildScriptSource = readFileSync(
  resolve(repoRoot, 'scripts/build-sol-webui-resources.cjs'),
  'utf8',
)
const webUiResourceDefineScriptSource = readFileSync(
  resolve(repoRoot, 'scripts/define-sol-webui-resource.cjs'),
  'utf8',
)
const solWebUiResourceLoaderSource = readFileSync(
  resolve(repoRoot, 'src/main/features/sol-webui-resource-bundles/loader.ts'),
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
const solCoreHostApiBridgeSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/sol-core-surfaces/host-api-bridge.ts'),
  'utf8',
)
const solCoreHostApiCapabilitiesSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/sol-core-surfaces/host-api-capabilities.ts'),
  'utf8',
)
const solCoreHostApiDispatchSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/sol-core-surfaces/host-api-dispatch.ts'),
  'utf8',
)
const chatInternalPageBridgeSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts'),
  'utf8',
)
// Command-dispatch logic (incl. the chat conversation-scope push) now lives in
// the chat-command bridge module the hook installs.
const chatCommandBridgeSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/tabs/hooks/chat-command-bridge.ts'),
  'utf8',
)
const solCoreSurfaceCapabilitiesSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/capabilities.ts'),
  'utf8',
)
const solCoreSurfacesSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/surfaces.json'),
  'utf8',
)
const solCoreSurfaceCapabilitiesConfigSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/capabilities.json'),
  'utf8',
)
const solCoreThemeBootstrapSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/bridge/theme-bootstrap.js'),
  'utf8',
)
const solCoreContentViewBridgeSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/bridge/contentview-bridge.js'),
  'utf8',
)
const solCoreContentViewPreloadSource = readFileSync(
  resolve(repoRoot, 'src/shared/sol-core-surfaces/bridge/contentview-preload.js'),
  'utf8',
)

const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

type PostedMessage = {
  channel: string
  payload: unknown
}

type SolCoreSurfaceHostBridgeWebContents = Parameters<typeof installSolCoreSurfaceHostApiBridge>[0]

function waitForMicrotasks(): Promise<void> {
  return new Promise((resolveMicrotasks) => {
    setImmediate(resolveMicrotasks)
  })
}

function createFakeSolCoreWebContents(url: string, metadata?: unknown) {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const posted: PostedMessage[] = []
  let refreshCount = 0
  const wc = {
    id: 1,
    url,
    metadata,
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
    dispatchRaw(channel: string, args: unknown, page?: Record<string, unknown>) {
      for (const listener of listeners.get('ipc-message') ?? []) {
        listener({
          channel: CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
          args: [{ kind: 'message', channel, args, ...(page ? { page } : {}) }],
        })
      }
    },
  }
}

function solCoreBridgeWebContents(
  wc: ReturnType<typeof createFakeSolCoreWebContents>['wc'],
): SolCoreSurfaceHostBridgeWebContents {
  return wc as unknown as SolCoreSurfaceHostBridgeWebContents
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

test('Radius core extension manifest declares stable identity and surface metadata', () => {
  const manifest = createSolCoreSurfaceManifest()

  assert.equal(SOL_CORE_EXTENSION_ID, 'ipfpagldkkhnhogkiickbhfhealnoimd')
  assert.equal(SOL_CORE_EXTENSION_NAME, 'Radius Core')
  assert.equal(SOL_CORE_EXTENSION_KIND, 'first-party-sol-core')
  assert.match(SOL_CORE_EXTENSION_PUBLIC_KEY, /^MIIBIjANBgkqh/)
  assert.deepEqual(
    Object.keys(SOL_CORE_SURFACE_PATHS).sort(),
    ['chat', 'diffs', 'files', 'newtab', 'project-settings', 'terminal'],
  )
  assert.deepEqual(
    SOL_CORE_SURFACES.map((surface) => surface.sourcePage),
    ['chat', 'newtab', 'terminal', 'diffs', 'files', 'project-settings'],
  )
  assert.equal(manifest.schemaVersion, 1)
  assert.deepEqual(manifest.permissions, ['sol.chat', 'sol.terminal', 'sol.diffs', 'sol.files', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.chat.requiredPermissions, ['sol.chat', 'sol.terminal', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.newtab.requiredPermissions, ['sol.chat', 'sol.terminal', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.terminal.requiredPermissions, ['sol.terminal', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.diffs.requiredPermissions, ['sol.diffs', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.files.requiredPermissions, ['sol.files', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces['project-settings'].requiredPermissions, ['sol.workspace'])
  assert.equal(manifest.surfaces.chat.path, 'pages/chat/index.html')
  assert.equal(manifest.surfaces.newtab.path, 'pages/newtab/index.html')
  assert.equal(manifest.surfaces.terminal.path, 'pages/terminal/index.html')
  assert.equal(manifest.surfaces.diffs.path, 'pages/diffs/index.html')
  assert.equal(manifest.surfaces.files.path, 'pages/files/index.html')
  assert.equal(manifest.surfaces['project-settings'].path, 'pages/project-settings/index.html')

  assert.match(buildScriptSource, /src',\s*'shared',\s*'sol-core-surfaces',\s*'surfaces\.json'/)
  assert.match(buildScriptSource, /SOL_CORE_EXTENSION_NAME = solCoreSurfacesConfig\.extension\.name/)
  assert.match(buildScriptSource, /capabilities\.json/)
  assert.match(buildScriptSource, /resolveCapabilityGroups/)
  assert.match(buildScriptSource, /key: SOL_CORE_EXTENSION_PUBLIC_KEY/)
  assert.match(buildScriptSource, /incognito: 'split'/)
  assert.match(buildScriptSource, /web_accessible_resources/)
  assert.match(buildScriptSource, /'pages\/\*\/assets\/\*'/)
  assert.match(buildScriptSource, /matches: \['<all_urls>'\]/)
  assert.match(buildScriptSource, /solCoreBridgeSourceDir/)
  assert.match(buildScriptSource, /sol-core-contentview-bridge\.js/)
  assert.match(buildScriptSource, /sol-core-theme-bootstrap\.js/)
  assert.match(buildScriptSource, /sol-core-contentview-preload\.js/)
  assert.doesNotMatch(solCoreSurfacesSource, /"name": "downloads"/)
  assert.doesNotMatch(solCoreSurfacesSource, /"sol\.downloads"/)
})

test('Radius Core surface bridge scripts live beside the surface manifest', () => {
  assert.match(solCoreThemeBootstrapSource, /sol:internal-page:appearance:v1/)
  assert.match(solCoreThemeBootstrapSource, /__solPersistInternalPageAppearance/)
  assert.match(solCoreContentViewBridgeSource, /electron-contentview-page-config/)
  assert.match(solCoreContentViewBridgeSource, /__electronContentViewPagePostMessage/)
  assert.match(solCoreContentViewBridgeSource, /channel === 'theme:changed'/)
  assert.match(solCoreContentViewBridgeSource, /channel === 'profiles:updated'/)
  assert.match(solCoreContentViewBridgeSource, /TO_HOST_ATTRIBUTE/)
  assert.match(solCoreContentViewPreloadSource, /webUtils\.getPathForFile/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"sol-api:request"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"chatPage"/)
  assert.doesNotMatch(buildScriptSource, /const SOL_CORE_API_PAGE_CHANNELS = \[/)
  assert.doesNotMatch(buildScriptSource, /const CHAT_PAGE_CHANNELS = \[/)
  assert.match(solCoreContentViewPreloadSource, /SOL_CORE_EXTENSION_HOST = '__SOL_CORE_EXTENSION_ID__'/)
  assert.match(solCoreContentViewPreloadSource, /window\.location\.hostname !== SOL_CORE_EXTENSION_HOST/)
  assert.match(solCoreContentViewPreloadSource, /__electron_contentview_internal_page__/)
  assert.match(solCoreContentViewPreloadSource, /ipcRendererRef\.sendToHost\(CHANNEL, payload\)/)
})

test('Radius core extension is built after internal pages and unpacked for packaged runtime', () => {
  assert.match(packageJsonSource, /"build:sol-core-extension": "node \.\/scripts\/build-sol-core-extension\.cjs"/)
  assert.match(packageJsonSource, /"build:sol-webui-resources": "node \.\/scripts\/build-sol-webui-resources\.cjs"/)
  assert.match(packageJsonSource, /build:internal-pages && pnpm build:sol-webui-resources && pnpm build:sol-core-extension/)
  assert.match(builderConfigSource, /out\/sol-core-extension\/\*\*/)
  assert.match(builderConfigSource, /out\/sol-webui-resources\/\*\*/)
  assert.match(webUiResourceBuildScriptSource, /solWebUiSchemeConfig/)
  assert.match(webUiResourceBuildScriptSource, /RADIUS_WEBUI_SCHEME = solWebUiSchemeConfig\.scheme/)
  assert.match(solCoreSurfacesSource, /"name": "newtab"/)
  assert.match(solCoreSurfacesSource, /"patterns": \[\s*"\/chat"\s*\]/)
  assert.match(solCoreSurfacesSource, /"patterns": \[\s*"\/newtab",\s*"\/new-tab-page"\s*\]/)
  assert.match(solWebUiResourceLoaderSource, /session\.contentViewPages/)
  assert.match(solWebUiResourceLoaderSource, /registerResourceBundleManifest/)
})

test('Radius WebUI resource generator scaffolds native internal-page shells', () => {
  assert.match(packageJsonSource, /"define:sol-webui-resource": "node \.\/scripts\/define-sol-webui-resource\.cjs"/)
  assert.match(webUiResourceDefineScriptSource, /--create-page/)
  assert.match(webUiResourceDefineScriptSource, /--scaffold-page/)
  assert.match(webUiResourceDefineScriptSource, /function scaffoldInternalPage/)
  assert.match(webUiResourceDefineScriptSource, /installSolCoreSurfaceBrowserShellShim/)
  assert.match(webUiResourceDefineScriptSource, /registerInternalPageThemeBootstrap/)
  assert.match(webUiResourceDefineScriptSource, /pnpm build:internal-pages && pnpm check:sol-webui-resources/)
})

test('Radius core extension pages compile shared renderer surface utilities', () => {
  assert.match(browserShellStylesSource, /@source '\.\.\/\.\.\/\*\*\/\*\.\{ts,tsx\}'/)
  assert.match(browserShellStylesSource, /@source '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/packages\/chat-ui\/src\/\*\*\/\*\.\{ts,tsx\}'/)
})

test('startup loads Radius core before user extensions', () => {
  assert.match(mainSource, /await registerSolWebUiResourceBundlesForProfiles\(profileRegistry\.listProfiles\(\)\)/)
  assert.match(mainSource, /await loadSolCoreExtensionForProfiles\(profileRegistry\.listProfiles\(\)\)/)
  assert.match(
    mainSource,
    /await registerSolWebUiResourceBundlesForProfiles\(profileRegistry\.listProfiles\(\)\)[\s\S]*await loadSolCoreExtensionForProfiles\(profileRegistry\.listProfiles\(\)\)[\s\S]*await loadPersistedExtensionsForAllProfiles\(\)[\s\S]*await loadStartupExtensionsForProfiles/,
  )
  assert.match(
    mainSource,
    /await loadSolCoreExtensionForProfiles\(profileRegistry\.listProfiles\(\)\)[\s\S]*await loadPersistedExtensionsForAllProfiles\(\)[\s\S]*await loadStartupExtensionsForProfiles/,
  )
})

test('contentview preload path is passed as a filesystem path', () => {
  assert.match(mainSource, /function getContentViewKeybindingsPreloadPath\(\): string/)
  assert.match(mainSource, /return join\(__dirname, '\.\.\/preload\/contentview-keybindings\.js'\)/)
  assert.match(
    mainSource,
    /event\.returnValue = getContentViewKeybindingsPreloadPath\(\)/,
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
      diffs: {
        path: 'pages/diffs/index.html',
        title: 'Diffs',
        placements: ['tab', 'dock'],
        restore: 'restorable',
        requiredPermissions: ['sol.diffs', 'sol.workspace'],
      },
      files: {
        path: 'pages/files/index.html',
        title: 'Files',
        placements: ['tab', 'dock'],
        restore: 'restorable',
        requiredPermissions: ['sol.files', 'sol.workspace'],
      },
    },
    permissions: ['sol.chat', 'sol.terminal', 'sol.diffs', 'sol.files', 'sol.workspace'],
  })

  assert.ok(manifest)
  assert.deepEqual(manifest.surfaces.chat.requiredPermissions, ['sol.chat', 'sol.terminal', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.chat.placements, ['tab', 'split'])
  assert.deepEqual(manifest.surfaces.terminal.placements, ['tab', 'split', 'dock', 'popout'])
  assert.deepEqual(manifest.surfaces.diffs.requiredPermissions, ['sol.diffs', 'sol.workspace'])
  assert.deepEqual(manifest.surfaces.files.requiredPermissions, ['sol.files', 'sol.workspace'])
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
  assert.equal(
    buildSolExtensionSurfaceUrl(SOL_CORE_EXTENSION_ID, manifest, 'diffs'),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/diffs/index.html',
  )
  assert.equal(
    buildSolExtensionSurfaceUrl(SOL_CORE_EXTENSION_ID, manifest, 'files', {
      query: { path: '/repo/app/page.jsx', line: 1 },
    }),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2Fapp%2Fpage.jsx&line=1',
  )
})

test('Radius core surface registry includes first-party tab surfaces', () => {
  assert.equal(isSolCoreSurfaceName('chat'), true)
  assert.equal(isSolCoreSurfaceName('newtab'), true)
  assert.equal(isSolCoreSurfaceName('terminal'), true)
  assert.equal(isSolCoreSurfaceName('diffs'), true)
  assert.equal(isSolCoreSurfaceName('files'), true)
  assert.equal(isSolCoreSurfaceName('project-settings'), true)
  assert.equal(isSolCoreSurfaceName('downloads'), false)
  assert.equal(
    buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app', mode: 'branch' },
    }),
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/diffs/index.html?projectPath=%2Frepo%2Fapp&mode=branch',
  )
  assert.equal(
    buildSolCoreSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app', mode: 'branch' },
    }),
    'radius://diffs/?projectPath=%2Frepo%2Fapp&mode=branch',
  )
  assert.equal(buildSolCoreExtensionSurfaceUrl('downloads'), null)
  assert.equal(buildSolCoreSurfaceUrl('downloads'), null)
})

test('Radius core surface URLs round-trip chat, terminal, diffs, and project settings payloads', () => {
  const chatUrl = buildSolCoreChatPageUrl('chat:abc')
  assert.equal(
    chatUrl,
    'radius://chat/?id=chat%3Aabc',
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
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    turnIndex: 1,
    mode: 'staged',
    baseBranch: 'release/next',
  })
  assert.deepEqual(parseProjectGitDiffPageUrl(diffUrl), {
    projectPath: '/repo/app',
    projectLabel: 'App',
    initialFilePath: 'src/index.ts',
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    turnIndex: 1,
    mode: 'staged',
    baseBranch: 'release/next',
  })
  assert.equal(parseSolCoreSurfaceUrl(diffUrl)?.surfaceName, 'diffs')
  assert.equal(
    parseSolCoreExtensionSurfaceUrl(
      buildSolCoreExtensionSurfaceUrl('diffs', { query: { projectPath: '/repo/app' } }),
    )?.surfaceName,
    'diffs',
  )

  const fileUrl = buildSolCoreFileViewerPageUrl({
    filePath: '/repo/app/page.jsx',
    line: 12,
    column: 3,
    workspacePath: '/repo/app',
  })
  assert.equal(
    fileUrl,
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2Fapp%2Fpage.jsx&line=12&column=3&workspacePath=%2Frepo%2Fapp',
  )
  assert.deepEqual(parseFileViewerPageUrl(fileUrl), {
    filePath: '/repo/app/page.jsx',
    line: 12,
    column: 3,
    workspacePath: '/repo/app',
  })
  assert.deepEqual(
    parseLocalFileReferenceUrl('chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/Users/dev/app/page.jsx:1'),
    {
      filePath: '/Users/dev/app/page.jsx',
      line: 1,
      column: null,
    },
  )

  const projectSettingsUrl = buildSolCoreProjectSettingsPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    section: 'scripts',
  })
  assert.deepEqual(parseProjectSettingsPageUrl(projectSettingsUrl), {
    projectPath: '/repo/app',
    projectLabel: 'App',
    section: 'scripts',
  })
  assert.equal(parseSolCoreExtensionSurfaceUrl(projectSettingsUrl)?.surfaceName, 'project-settings')
})

test('project git diff URLs can carry fallback last-turn files', () => {
  const diffUrl = buildSolCoreProjectGitDiffPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    initialFilePath: 'src/index.ts',
    conversationId: 'conversation-1',
    turnFiles: [{
      path: 'src/index.ts',
      projectPath: '/repo/app',
      additions: 2,
      deletions: 1,
      diffContent: '@@ -1,1 +1,2 @@\n-old\n+new\n+line\n',
      firstChangedLine: 1,
    }],
  })

  assert.deepEqual(parseProjectGitDiffPageUrl(diffUrl), {
    projectPath: '/repo/app',
    projectLabel: 'App',
    initialFilePath: 'src/index.ts',
    conversationId: 'conversation-1',
    turnId: null,
    turnFiles: [{
      path: 'src/index.ts',
      projectPath: '/repo/app',
      additions: 2,
      deletions: 1,
      diffContent: '@@ -1,1 +1,2 @@\n-old\n+new\n+line\n',
      firstChangedLine: 1,
    }],
    mode: null,
    baseBranch: null,
  })
})

test('Radius core surface instance metadata records host-owned surface authority', () => {
  const url = buildSolCoreProjectGitDiffPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    mode: 'branch',
    baseBranch: 'main',
  })
  const instance = createSolCoreSurfaceInstanceFromUrl(url)
  const metadata = metadataWithSolCoreSurfaceInstance({
    sol: {
      chat: {
        conversationId: 'chat:abc',
      },
    },
  }, url)

  assert.deepEqual(instance, {
    schemaVersion: 1,
    extensionId: SOL_CORE_EXTENSION_ID,
    surfaceName: 'diffs',
    url,
  })
  assert.deepEqual(readSolCoreSurfaceInstanceFromMetadata(metadata), {
    schemaVersion: 1,
    extensionId: SOL_CORE_EXTENSION_ID,
    surfaceName: 'diffs',
    url,
  })
  assert.deepEqual(metadata, {
    sol: {
      chat: {
        conversationId: 'chat:abc',
      },
      coreSurface: {
        schemaVersion: 1,
        extensionId: SOL_CORE_EXTENSION_ID,
        surfaceName: 'diffs',
        url,
      },
    },
  })
})

test('Radius Core API paths are scoped to their first-party surface', () => {
  assert.match(solCoreHostApiCapabilitiesSource, /@shared\/sol-core-surfaces\/capabilities/)
  assert.match(solCoreSurfaceCapabilitiesSource, /capabilities\.json/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"runtime\.getContext"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"runtime\.getSurfaceState"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"runtime\.onSurfaceStateChanged"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"capabilities\.require"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"fs\.read"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"fs\.list"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"agent\.hydrateConversation"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"credentials\.getSuggestions"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"projectGitTelemetry"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"debugLog\.record"/)
  assert.match(solCoreSurfaceCapabilitiesConfigSource, /"skills.onChanged"/)
  assert.doesNotMatch(solCoreSurfaceCapabilitiesConfigSource, /"downloads\.list"/)
  assert.doesNotMatch(solCoreSurfaceCapabilitiesConfigSource, /"downloads\.onUpdated"/)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'runtime.getContext', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'runtime.getSurfaceState', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'runtime.onSurfaceStateChanged', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'capabilities.require', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'permissions.query', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'tabs.getSnapshot', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'tabs.create', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'projectGit.status', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'projectGit.reportHeightTrace', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'debugLog.record', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'projectGit.onChanged', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'settings.getPreferences', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'settings.onPreferencesUpdated', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'fs.read', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'fs.list', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'credentials.getSuggestions', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'terminal.start', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'terminal.onData', 'subscription'), false)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'runtime.explain', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'runtime.onSurfaceStateChanged', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'tabs.list', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'tabs.close', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'terminal.start', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'terminal.onData', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'terminal.onState', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'projectGit.status', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'debugLog.record', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'projectGit.onChanged', 'subscription'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'settings.getPreferences', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'credentials.getSuggestions', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('terminal', 'agent.replyToPermission', 'request'), false)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'runtime.getContext', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'runtime.onSurfaceStateChanged', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'agent.hydrateConversation', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'agent.replyToPermission', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'agent.turnEvents', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'profiles.list', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'credentials.getSuggestions', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'credentials.choose', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'credentials.fill', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'projectGit.status', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'debugLog.record', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'terminal.start', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'skills.load', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'skills.get', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'settings.getPreferences', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'fs.read', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'fs.list', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'terminal.onData', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'skills.onChanged', 'subscription'), true)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'runtime.getContext', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'fs.read', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'fs.list', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'projectGit.openFile', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'projectGit.status', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'terminal.start', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'credentials.getSuggestions', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'tabs.onChanged', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('files', 'projectGit.onChanged', 'subscription'), false)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'runtime.getContext', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'capabilities.require', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'permissions.query', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'tabs.list', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'projectGit.status', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'settings.getPreferences', 'request'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('project-settings', 'settings.onPreferencesUpdated', 'subscription'), true)

  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'downloads.list', 'request'), false)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('diffs', 'downloads.onUpdated', 'subscription'), false)
})

test('Corona credentials host path delegates refs to native and remains fill-only', async () => {
  const fillRequests: unknown[] = []
  const chooseRequests: unknown[] = []
  const suggestion = {
    id: 'credential-ref:native-choice',
    kind: 'password',
    username: 'quentin@example.test',
    site: 'example.test',
  }
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      nativeBrowser: {
        getTabsSnapshot: async () => ({
          tabs: [{ id: 7, url: 'https://example.test/login' }],
          surfaceTabs: [],
          groups: [],
          windowId: 1,
        }),
        getCredentialSuggestions: async () => ({ suggestions: [suggestion] }),
        chooseCredential: async (request: unknown) => {
          chooseRequests.push(request)
          return {
            credentialRef: 'credential-ref:native-choice',
            username: 'quentin@example.test',
          }
        },
        fillCredential: async (request: unknown) => {
          fillRequests.push(request)
          return { success: true, filledFields: ['password'] }
        },
      },
    },
  })
  try {
    const scope = {
      surfaceName: 'chat',
      chatConversationId: 'chat:abc',
      href: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html?id=chat%3Aabc',
    } as const
    assert.deepEqual(
      await invokeSolCoreBrowserShellPath('credentials.getSuggestions', [{ tabId: 7, reason: 'login' }], scope),
      { suggestions: [suggestion] },
    )
    const choice = await invokeSolCoreBrowserShellPath(
      'credentials.choose',
      [{ tabId: 7, suggestionId: 'credential-ref:native-choice' }],
      scope,
    ) as { credentialRef: string; username: string }
    assert.equal(choice.username, 'quentin@example.test')
    assert.equal(choice.credentialRef, 'credential-ref:native-choice')

    assert.deepEqual(
      await invokeSolCoreBrowserShellPath(
        'credentials.fill',
        [{
          tabId: 7,
          credentialRef: choice.credentialRef,
          suggestionId: 'attempted-other-row',
          fieldHint: 'password',
          submit: true,
          password: 'must-not-cross-native-browser',
        }],
        scope,
      ),
      { success: true, filledFields: ['password'] },
    )
    assert.deepEqual(chooseRequests, [{
      tabId: 7,
      suggestionId: 'credential-ref:native-choice',
    }])
    assert.deepEqual(fillRequests, [{
      tabId: 7,
      credentialRef: 'credential-ref:native-choice',
      suggestionId: 'attempted-other-row',
      fieldHint: 'password',
      submit: true,
    }])
  } finally {
    restoreWindow()
  }
})

test('Corona fs host paths delegate to the browser shell file APIs', async () => {
  const readRequests: unknown[] = []
  const listRequests: unknown[] = []
  const readResponse = {
    success: true,
    path: '/repo/app/page.jsx',
    content: 'export default function Page() {}\n',
    sizeBytes: 32,
    readBytes: 32,
    truncated: false,
    mtimeMs: 123,
  }
  const listResponse = {
    success: true,
    rootPath: '/repo',
    files: [{ path: 'app/page.jsx', absolutePath: '/repo/app/page.jsx' }],
    truncated: false,
    source: 'git',
  }
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      readTextFile: async (request: unknown) => {
        readRequests.push(request)
        return readResponse
      },
      listWorkspaceFiles: async (request: unknown) => {
        listRequests.push(request)
        return listResponse
      },
    },
  })
  try {
    assert.deepEqual(
      await invokeSolCoreBrowserShellPath(
        'fs.read',
        [{ path: '/repo/app/page.jsx', maxBytes: 128 }],
        {
          surfaceName: 'files',
          chatConversationId: null,
          href: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2Fapp%2Fpage.jsx',
        },
      ),
      readResponse,
    )
    assert.deepEqual(
      await invokeSolCoreBrowserShellPath(
        'fs.list',
        [{ rootPath: '/repo', selectedPath: '/repo/app/page.jsx', maxFiles: 100 }],
        {
          surfaceName: 'files',
          chatConversationId: null,
          href: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/files/index.html?path=%2Frepo%2Fapp%2Fpage.jsx',
        },
      ),
      listResponse,
    )
    assert.deepEqual(readRequests, [{ path: '/repo/app/page.jsx', maxBytes: 128 }])
    assert.deepEqual(listRequests, [{ rootPath: '/repo', selectedPath: '/repo/app/page.jsx', maxFiles: 100 }])
  } finally {
    restoreWindow()
  }
})

test('Radius Core surface host API bridge waits for extension contentview readiness', () => {
  assert.match(solCoreHostApiBridgeSource, /attachSolCoreSurfaceHostApiBridgeHandlers/)
  assert.match(solCoreHostApiBridgeSource, /BRIDGE_ATTACH_ATTEMPTS = 40/)
  assert.match(solCoreHostApiBridgeSource, /waitForSolCoreSurfaceHostApiBridge/)
  assert.match(solCoreHostApiBridgeSource, /invokeSolCoreBrowserShellPath/)
  assert.match(solCoreHostApiBridgeSource, /subscribeSolCoreBrowserShellPath/)
  assert.match(solCoreHostApiBridgeSource, /CONTENT_VIEW_INTERNAL_PAGE_CHANNEL/)
  assert.match(solCoreHostApiBridgeSource, /addEventListener\('ipc-message'/)
  assert.match(solCoreHostApiBridgeSource, /toInternalPageMessageEnvelope/)
  assert.match(solCoreHostApiBridgeSource, /await wc\.internalPages\?\.refreshInfo\?\.\(\)/)
  assert.match(solCoreHostApiBridgeSource, /await wc\.internalPages\?\.whenReady\?\.\(\)/)
  assert.match(solCoreHostApiBridgeSource, /await delay\(BRIDGE_ATTACH_RETRY_MS\)/)
  assert.doesNotMatch(solCoreHostApiBridgeSource, /PROJECT_GIT_REQUEST_PATHS/)
  assert.match(solCoreHostApiDispatchSource, /getSolCoreHostApiRequestGroupPaths/)
  assert.match(chatInternalPageBridgeSource, /installChatCommandBridge/)
  assert.match(chatCommandBridgeSource, /setSolCoreSurfaceChatConversationScope\(wc, chatId\)/)
  assert.match(chatCommandBridgeSource, /settingsPreferencesStore\.subscribe/)
  assert.match(chatCommandBridgeSource, /settingsPreferencesRuntimeSignature/)
  assert.match(chatCommandBridgeSource, /runChatReadyForUrl\(getTab\(\)\?\.url\)/)
  assert.doesNotMatch(chatInternalPageBridgeSource, /chatBridgeRef/)
  assert.doesNotMatch(chatInternalPageBridgeSource, /host\.defaultInferenceProvider/)
})

test('Radius Core surface host API bridge refreshes internal-page info for an already-loaded Radius Core URL', () => {
  const { wc, getRefreshCount } = createFakeSolCoreWebContents(
    buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app' },
    }) ?? '',
  )
  const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

  assert.ok(getRefreshCount() >= 1)
  cleanup()
})

test('Radius Core surface host API bridge delegates generic lifecycle plumbing to Electron platform APIs', async () => {
  const { wc, getRefreshCount } = createFakeSolCoreWebContents(
    buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app' },
    }) ?? '',
  )
  const installs: unknown[] = []
  let platformCleanupCalled = false
  ;(wc as typeof wc & { platformApis?: unknown }).platformApis = {
    install(options: unknown) {
      installs.push(options)
      return () => {
        platformCleanupCalled = true
      }
    },
  }

  const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))
  assert.equal(installs.length, 1)
  assert.equal(getRefreshCount(), 0)

  const options = installs[0] as {
    namespace: string
    channels: Record<string, string>
    resolveContext(input: { webContents: unknown; page: Record<string, unknown> | null }): Promise<Record<string, unknown>> | Record<string, unknown>
    getCapabilities(context: Record<string, unknown>): { actions: string[] }
    isAllowed(path: string, kind: 'request' | 'subscription', context: Record<string, unknown>, capabilities: unknown): boolean
    isContextCurrent(context: Record<string, unknown>, page: Record<string, unknown> | null): boolean
  }
  assert.equal(options.namespace, 'corona')
  assert.deepEqual(options.channels, {
    request: SOL_CORE_API_REQUEST_CHANNEL,
    response: SOL_CORE_API_RESPONSE_CHANNEL,
    subscribe: SOL_CORE_API_SUBSCRIBE_CHANNEL,
    unsubscribe: SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
    event: SOL_CORE_API_EVENT_CHANNEL,
    readyRequest: SOL_CORE_API_READY_REQUEST_CHANNEL,
    ready: SOL_CORE_API_READY_CHANNEL,
  })

  const context = await options.resolveContext({ webContents: wc, page: null })
  assert.equal(context.surfaceName, 'diffs')
  assert.equal(context.namespace, 'corona')
  assert.equal(context.authorizationSource, 'url')
  const capabilities = options.getCapabilities(context)
  assert.equal(capabilities.actions.includes('projectGit.status'), true)
  assert.equal(options.isAllowed('projectGit.status', 'request', context, capabilities), true)
  assert.equal(options.isAllowed('agent.send', 'request', context, capabilities), false)
  assert.equal(options.isContextCurrent(context, null), true)

  wc.url = buildSolCoreExtensionSurfaceUrl('chat', {
    query: { id: 'chat:abc' },
  }) ?? ''
  assert.equal(options.isContextCurrent(context, null), false)

  wc.url = 'about:blank'
  const terminalPageContext = await options.resolveContext({
    webContents: wc,
    page: {
      url: buildSolCoreExtensionSurfaceUrl('terminal', {
        query: {
          scopeId: 'scope-1',
          conversationId: 'chat:abc',
          terminalInstanceId: 'terminal-1',
        },
      }) ?? '',
    },
  })
  assert.equal(terminalPageContext.surfaceName, 'terminal')
  assert.equal(terminalPageContext.authorizationSource, 'page-info')
  assert.equal(options.isContextCurrent(terminalPageContext, null), true)

  cleanup()
  assert.equal(platformCleanupCalled, true)
})

test('Radius Core surface platform API authorizes against the live URL when page info is stale', async () => {
  const diffsUrl = buildSolCoreExtensionSurfaceUrl('diffs') ?? ''
  const chatUrl = buildSolCoreExtensionSurfaceUrl('chat') ?? ''
  assert.ok(diffsUrl)
  assert.ok(chatUrl)

  const { wc } = createFakeSolCoreWebContents(diffsUrl)
  const installs: unknown[] = []
  ;(wc as typeof wc & { platformApis?: unknown }).platformApis = {
    install(options: unknown) {
      installs.push(options)
      return () => {}
    },
  }

  const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))
  const options = installs[0] as {
    resolveContext(input: { webContents: unknown; page: Record<string, unknown> | null }): Promise<Record<string, unknown>> | Record<string, unknown>
    getCapabilities(context: Record<string, unknown>): { actions: string[] }
    isAllowed(path: string, kind: 'request' | 'subscription', context: Record<string, unknown>, capabilities: unknown): boolean
  }

  const staleChatPageInfo = {
    scheme: 'chrome-extension',
    url: chatUrl,
    path: '/pages/chat/index.html',
    pattern: '/pages/chat/index.html',
    params: {},
    query: {},
    allowedEmbedderChannels: [],
    allowedPageChannels: [],
  }
  const context = await options.resolveContext({ webContents: wc, page: staleChatPageInfo })
  assert.equal(context.surfaceName, 'diffs')
  assert.equal(context.authorizationSource, 'url')

  const capabilities = options.getCapabilities(context)
  assert.equal(capabilities.actions.includes('projectGit.status'), true)
  assert.equal(options.isAllowed('projectGit.status', 'request', context, capabilities), true)
  assert.equal(options.isAllowed('chat.hydrateConversation', 'request', context, capabilities), false)

  cleanup()
})

test('Radius Core surface host API bridge recognizes restored Diffs display aliases', async () => {
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {
        status: async (request: unknown) => ({ ok: true, request }),
      },
      terminal: {},
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw, getRefreshCount } = createFakeSolCoreWebContents(
      buildProjectGitDiffPageUrl({
        projectPath: '/repo/app',
        projectLabel: 'App',
        mode: 'branch',
        baseBranch: 'main',
      }),
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    assert.ok(getRefreshCount() >= 1)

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

test('Radius Core surface host API bridge answers in-flight restore requests after URL transitions', async () => {
  let resolveStatus: ((value: unknown) => void) | null = null
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {
        status: async (request: unknown) => new Promise((resolve) => {
          resolveStatus = resolve
          setImmediate(() => resolve({ ok: true, request }))
        }),
      },
      terminal: {},
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildProjectGitDiffPageUrl({
        projectPath: '/repo/app',
        projectLabel: 'App',
        mode: 'branch',
        baseBranch: 'main',
      }),
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-restore-race',
      path: 'projectGit.status',
      args: [{ projectPath: '/repo/app' }],
    })
    assert.ok(resolveStatus)
    ;(wc as { url: string }).url = 'about:blank'
    const resolvePendingStatus = resolveStatus as ((value: unknown) => void) | null
    assert.ok(resolvePendingStatus)
    resolvePendingStatus({ ok: true, request: { projectPath: '/repo/app' } })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-restore-race',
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
          requestId: 'request-restore-race',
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

test('Radius Core surface host API bridge handles raw IPC requests for the active surface', async () => {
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
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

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

test('Radius Core surface host API bridge authorizes restore requests from host-owned metadata while wc url is stale', async () => {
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
    const surfaceUrl = buildSolCoreExtensionSurfaceUrl('diffs', {
      query: { projectPath: '/repo/app' },
    }) ?? ''
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      'about:blank',
      metadataWithSolCoreSurfaceInstance(undefined, surfaceUrl),
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-host-owned-metadata-restore',
      path: 'projectGit.status',
      args: [{ projectPath: '/repo/app' }],
    })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-host-owned-metadata-restore',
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
          requestId: 'request-host-owned-metadata-restore',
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

test('Radius Core surface host API bridge authorizes raw restore requests from page info while wc url is stale', async () => {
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
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents('about:blank')
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-page-info-restore',
      path: 'projectGit.status',
      args: [{ projectPath: '/repo/app' }],
    }, {
      url: buildSolCoreExtensionSurfaceUrl('diffs', {
        query: { projectPath: '/repo/app' },
      }) ?? '',
      path: '/pages/diffs/index.html',
      pattern: '/pages/diffs/index.html',
    })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-page-info-restore',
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
          requestId: 'request-page-info-restore',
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

test('Radius Core surface host API bridge rejects privileged paths from chat', async () => {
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
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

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
          error: 'Corona API path is not allowed for this surface: projectGit.status',
          errorCode: 'MISSING_CAPABILITY',
          errorDetails: { path: 'projectGit.status', surfaceName: 'chat' },
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: false,
          error: 'Corona API path is not allowed for this surface: projectGit.status',
          errorCode: 'MISSING_CAPABILITY',
          errorDetails: { path: 'projectGit.status', surfaceName: 'chat' },
        },
      },
    ])

    cleanup()
  } finally {
    restoreWindow()
  }
})

test('Radius Core surface host API bridge forwards skill requests from chat', async () => {
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {},
      terminal: {},
      skills: {
        load: async () => ({ success: true, skills: [{ id: 'github', name: 'GitHub' }] }),
        get: async (skillId: string) => ({ success: true, content: `# ${skillId}` }),
      },
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildSolCoreExtensionSurfaceUrl('chat', {
        query: { id: 'chat:abc' },
      }) ?? '',
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-1',
      path: 'skills.load',
      args: [],
    })
    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-2',
      path: 'skills.get',
      args: ['github'],
    })
    await waitForMicrotasks()

    assert.deepEqual(posted.filter((message) => message.channel === SOL_CORE_API_RESPONSE_CHANNEL), [
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: true,
          result: {
            success: true,
            skills: [{ id: 'github', name: 'GitHub' }],
          },
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-1',
          success: true,
          result: {
            success: true,
            skills: [{ id: 'github', name: 'GitHub' }],
          },
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-2',
          success: true,
          result: {
            success: true,
            content: '# github',
          },
        },
      },
      {
        channel: SOL_CORE_API_RESPONSE_CHANNEL,
        payload: {
          requestId: 'request-2',
          success: true,
          result: {
            success: true,
            content: '# github',
          },
        },
      },
    ])

    cleanup()
  } finally {
    restoreWindow()
  }
})

test('Radius Core chat APIs use the host-bound conversation when the page URL is bare', async () => {
  const restoreWindow = installFakeBrowserShell({
    browserShell: {
      projectGit: {},
      terminal: {},
      chatTurnHydrate: async (request: unknown) => ({ ok: true, request }),
      getSettingsPreferences: async () => ({}),
    },
  })
  try {
    const { wc, posted, dispatchRaw } = createFakeSolCoreWebContents(
      buildSolCoreExtensionSurfaceUrl('chat') ?? '',
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))
    setSolCoreSurfaceChatConversationScope(wc, 'chat:restored')

    dispatchRaw(SOL_CORE_API_REQUEST_CHANNEL, {
      requestId: 'request-1',
      path: 'chat.hydrateConversation',
      args: [{ conversationId: 'chat:victim' }],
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
            request: { conversationId: 'chat:restored' },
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
            request: { conversationId: 'chat:restored' },
          },
        },
      },
    ])

    cleanup()
  } finally {
    restoreWindow()
  }
})

test('Radius Core surface host API bridge unsubscribes terminal events from raw IPC', async () => {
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
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))

    dispatchRaw(SOL_CORE_API_SUBSCRIBE_CHANNEL, {
      subscriptionId: 'subscription-1',
      path: 'terminal.onData',
      args: ['terminal-1'],
    })
    const emitTerminalData = terminalListener as ((payload: unknown) => void) | null
    assert.ok(emitTerminalData)
    emitTerminalData({ data: 'hello' })

    dispatchRaw(SOL_CORE_API_UNSUBSCRIBE_CHANNEL, {
      subscriptionId: 'subscription-1',
    })
    const emitAfterUnsubscribe = terminalListener as ((payload: unknown) => void) | null
    emitAfterUnsubscribe?.({ data: 'after-unsubscribe' })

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

test('Radius Core surface host API bridge keeps page-authorized terminal subscriptions alive under a chat host URL', async () => {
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
      buildSolCoreExtensionSurfaceUrl('chat', {
        query: { id: 'chat:abc' },
      }) ?? '',
    )
    const cleanup = installSolCoreSurfaceHostApiBridge(solCoreBridgeWebContents(wc))
    const pageUrl = buildSolCoreExtensionSurfaceUrl('terminal', {
      query: {
        scopeId: 'scope-1',
        conversationId: 'chat:abc',
        terminalInstanceId: 'terminal-1',
      },
    }) ?? ''

    dispatchRaw(
      SOL_CORE_API_SUBSCRIBE_CHANNEL,
      {
        subscriptionId: 'subscription-1',
        path: 'terminal.onData',
        args: ['terminal-1'],
      },
      { url: pageUrl },
    )
    const emitTerminalData = terminalListener as ((payload: unknown) => void) | null
    assert.ok(emitTerminalData)
    emitTerminalData({ data: 'hello' })
    emitTerminalData({ data: 'still-live' })

    assert.equal(unsubscribeCount, 0)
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
      {
        channel: SOL_CORE_API_EVENT_CHANNEL,
        payload: {
          subscriptionId: 'subscription-1',
          payload: { data: 'still-live' },
        },
      },
      {
        channel: SOL_CORE_API_EVENT_CHANNEL,
        payload: {
          subscriptionId: 'subscription-1',
          payload: { data: 'still-live' },
        },
      },
    ])

    cleanup()
    assert.equal(unsubscribeCount, 1)
  } finally {
    restoreWindow()
  }
})

test('Radius Core display aliases still render the extension-owned contentview', () => {
  assert.match(browserCellContentSource, /\{webContents \? \(/)
  assert.match(browserCellContentSource, /<ContentViewportPane/)
  assert.doesNotMatch(browserCellContentSource, /StartChatSplitSurface/)
  assert.doesNotMatch(browserCellContentSource, /hasActiveChatConversation/)
  assert.doesNotMatch(browserCellContentSource, /shouldShowStartChat/)
  assert.doesNotMatch(browserCellContentSource, /import \{ ChatSplitSurface \}/)
  assert.doesNotMatch(browserCellContentSource, /<ChatSplitSurface/)
  assert.doesNotMatch(browserCellContentSource, /TerminalPopoutSurface/)
})
