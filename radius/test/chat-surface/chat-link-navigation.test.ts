import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { buildCodexSubagentPageUrl } from '../../src/shared/chat/chat-url.ts'
import {
  resolveChatLinkNavigationTarget,
  type ChatLinkNavigationTarget,
} from '../../src/shared/chat/link-navigation.ts'
import {
  buildRadiusCoreFileViewerPageUrl,
  parseFileViewerPageUrl,
  resolveInternalPageAlias,
} from '../../src/shared/internal-pages/urls.ts'
import {
  createChatLinkNavigationState,
  openChatLinkInTabs,
  type ChatLinkNavigationState,
  type OpenChatLinkInTabsDeps,
} from '../../src/renderer/features/tabs/lib/chat-link-navigation.ts'

test('chat link routing keeps web URLs as grouped tabs', () => {
  assert.deepEqual(resolveChatLinkNavigationTarget('https://example.com/docs?q=radius#links'), {
    kind: 'external-tab',
    url: 'https://example.com/docs?q=radius#links',
  })
  assert.deepEqual(resolveChatLinkNavigationTarget('http://localhost:3000/path'), {
    kind: 'external-tab',
    url: 'http://localhost:3000/path',
  })
})

test('chat link routing converts local file references into internal file viewers', () => {
  const target = resolveChatLinkNavigationTarget('/repo/app/page.tsx:12:4', {
    workspacePath: '/repo',
  })

  assert.equal(target?.kind, 'internal-split')
  assert.deepEqual(parseFileViewerPageUrl(target?.url), {
    filePath: '/repo/app/page.tsx',
    line: 12,
    column: 4,
    workspacePath: '/repo',
  })
})

test('workspace-relative file links never resolve against the chat page origin', () => {
  const workspacePath = '/repo/worktree'
  for (const [href, filePath, line, column] of [
    ['radius/build/radius-vite-aliases.ts:52', '/repo/worktree/radius/build/radius-vite-aliases.ts', 52, null],
    ['./src/main.ts:12:4', '/repo/worktree/src/main.ts', 12, 4],
    ['../shared/types.ts', '/repo/shared/types.ts', null, null],
    ['package.json:7', '/repo/worktree/package.json', 7, null],
    ['README.md#L8', '/repo/worktree/README.md', 8, null],
    ['src/main.ts#L12C4', '/repo/worktree/src/main.ts', 12, 4],
    ['.env', '/repo/worktree/.env', null, null],
    ['Makefile', '/repo/worktree/Makefile', null, null],
    ['./Makefile:7', '/repo/worktree/Makefile', 7, null],
    ['src/my%20file.ts:3', '/repo/worktree/src/my file.ts', 3, null],
    ['src/file%3A123.ts', '/repo/worktree/src/file:123.ts', null, null],
  ] as const) {
    const target = resolveChatLinkNavigationTarget(href, { workspacePath })
    assert.equal(target?.kind, 'internal-split', href)
    assert.ok(target)
    const browserUrl = new URL(target.url, 'radius://chat/?id=conversation').href
    assert.deepEqual(parseFileViewerPageUrl(browserUrl), { filePath, line, column, workspacePath }, href)
    assert.notEqual(new URL(browserUrl).hostname, 'chat')
  }
})

test('relative file resolution preserves literal characters in the workspace path', () => {
  const workspacePath = '/repo/project %20 #1'
  const target = resolveChatLinkNavigationTarget('src/main.ts:9', { workspacePath })
  assert.deepEqual(parseFileViewerPageUrl(target?.url), {
    filePath: `${workspacePath}/src/main.ts`, line: 9, column: null, workspacePath,
  })
})

test('relative file links require an absolute workspace and do not hijack explicit URLs', () => {
  assert.equal(resolveChatLinkNavigationTarget('src/main.ts', { workspacePath: 'relative/root' }), null)
  assert.equal(resolveChatLinkNavigationTarget('src/main.ts'), null)
  for (const href of ['#message-4', '?query=test', 'mailto:hello@example.com', 'javascript:void(0)', 'javascript:123', 'custom:123']) {
    assert.equal(resolveChatLinkNavigationTarget(href, { workspacePath: '/repo' }), null, href)
  }
  assert.deepEqual(resolveChatLinkNavigationTarget('https://example.com/src/main.ts:9', { workspacePath: '/repo' }), {
    kind: 'external-tab', url: 'https://example.com/src/main.ts:9',
  })
})

test('chat link routing classifies Radius and Chromium destinations as internal splits', () => {
  const fileViewerUrl = buildRadiusCoreFileViewerPageUrl({
    filePath: '/repo/app/page.tsx',
    workspacePath: '/repo',
  })
  const internalUrls = [
    'radius://diffs/?projectPath=%2Frepo',
    'radius://settings/security',
    'chrome://downloads',
    'about:blank',
    fileViewerUrl,
  ]

  for (const url of internalUrls) {
    assert.deepEqual(resolveChatLinkNavigationTarget(url), {
      kind: 'internal-split',
      url: resolveInternalPageAlias(url),
    })
  }
})

test('chat link routing leaves fragments and unsupported schemes to their existing handlers', () => {
  for (const href of ['', '#message-4', 'mailto:hello@example.com', 'javascript:void(0)', 'relative/path']) {
    assert.equal(resolveChatLinkNavigationTarget(href), null)
  }
})

interface FakeHandle {
  id: number
  url: string
  loadURL: (url: string) => void
}

function createTabRoutingHarness(options: {
  grouped?: boolean
  companion?: boolean
  companionUrl?: string
  ownedCompanion?: boolean
  splitResult?: number | null
} = {}) {
  const loadedUrls: Array<{ tabId: number; url: string }> = []
  const handles = new Map<number, FakeHandle>()
  const addHandle = (tabId: number, initialUrl = 'about:blank') => {
    const handle: FakeHandle = {
      id: tabId,
      url: initialUrl,
      loadURL: (url) => {
        handle.url = url
        loadedUrls.push({ tabId, url })
      },
    }
    handles.set(tabId, handle)
    return handle
  }
  addHandle(101)
  if (options.companion) addHandle(202, options.companionUrl ?? 'radius://diffs/')

  const calls = {
    group: [] as Array<{ groupId: string; url: string }>,
    createAfter: [] as Array<{ url: string; sourceTabId: number }>,
    switchTab: [] as Array<{ tabId: number; focusedCellId: string }>,
    splitExisting: [] as Array<{ tabId: number; anchorTabId: number }>,
    split: [] as Array<{ url: string; direction: 'right'; anchorTabId: number }>,
  }
  const state = createChatLinkNavigationState()
  if (options.ownedCompanion) {
    state.ownedCompanionBySourceTabId.set(101, {
      tabId: 202,
      lastRoutedUrl: handles.get(202)?.url ?? 'radius://diffs/',
    })
  }
  const sourceLeaf = { kind: 'leaf' as const, id: 'source-cell', tabId: 101 }
  const root = options.companion
    ? {
        kind: 'split' as const,
        id: 'chat-split',
        axis: 'horizontal' as const,
        children: [
          sourceLeaf,
          { kind: 'leaf' as const, id: 'companion-cell', tabId: 202 },
        ],
      }
    : sourceLeaf
  const splitSlots = [{ root }]

  const deps: OpenChatLinkInTabsDeps<FakeHandle> = {
    tabs: [{ tabId: 101 }, ...(options.companion ? [{ tabId: 202 }] : [])],
    tabGroups: options.grouped ? [{ id: 'project-group', tabIds: [101] }] : [],
    splitSlots,
    getWebContentsById: (tabId) => handles.get(tabId) ?? null,
    addTabToGroupRight: async (groupId, url) => {
      calls.group.push({ groupId, url })
      return 301
    },
    createTabAfter: async (url, sourceHandle) => {
      calls.createAfter.push({ url, sourceTabId: sourceHandle.id })
      return 302
    },
    switchTab: async (tabId, { focusedCellId }) => {
      calls.switchTab.push({ tabId, focusedCellId })
    },
    splitTabWithTab: async (tabId, _direction, { anchorTabId }) => { calls.splitExisting.push({ tabId, anchorTabId }) },
    splitTabWithUrl: async (url, direction, { anchorTabId }) => {
      calls.split.push({ url, direction, anchorTabId })
      return options.splitResult === undefined ? 303 : options.splitResult
    },
  }

  return { calls, deps, handles, loadedUrls, splitSlots, state }
}

async function openTarget(
  target: ChatLinkNavigationTarget,
  deps: OpenChatLinkInTabsDeps<FakeHandle>,
  state: ChatLinkNavigationState,
) {
  return openChatLinkInTabs({ sourceTabId: 101, target }, deps, state)
}

test('subagent tabs never replace a file companion and each child opens independently', async () => {
  const { calls, deps, state, loadedUrls } = createTabRoutingHarness({ companion: true, ownedCompanion: true })
  await openTarget({ kind: 'internal-split', url: buildCodexSubagentPageUrl('parent', 'one') }, deps, state)
  await openTarget({ kind: 'internal-split', url: buildCodexSubagentPageUrl('parent', 'two') }, deps, state)
  assert.equal(calls.split.length, 2)
  assert.deepEqual(loadedUrls, [])
  assert.equal(state.ownedCompanionBySourceTabId.get(101)?.tabId, 202)
})

test('a restored subagent tab is focused without reloading its live transcript', async () => {
  const url = buildCodexSubagentPageUrl('parent', 'one', 'Child one')
  const { calls, deps, state, loadedUrls } = createTabRoutingHarness({ companion: true, companionUrl: url })
  await Promise.all([1, 2].map(() => openTarget({ kind: 'internal-split', url }, deps, state)))
  assert.deepEqual(calls.split, [])
  assert.equal(calls.switchTab.length, 2)
  assert.deepEqual(loadedUrls, [])
})

test('an existing child outside the source split is joined through the native split operation', async () => {
  const url = buildCodexSubagentPageUrl('parent', 'one')
  const { calls, deps, state } = createTabRoutingHarness({ companion: true, companionUrl: url })
  deps.splitSlots = [{ root: { kind: 'leaf', id: 'source-cell', tabId: 101 } }]
  await openTarget({ kind: 'internal-split', url }, deps, state)
  assert.deepEqual(calls.splitExisting, [{ tabId: 202, anchorTabId: 101 }])
  assert.deepEqual(calls.split, [])
})

test('external chat links open to the right inside the source group', async () => {
  const { calls, deps, state } = createTabRoutingHarness({ grouped: true })

  const tabId = await openTarget({ kind: 'external-tab', url: 'https://example.com' }, deps, state)

  assert.equal(tabId, 301)
  assert.deepEqual(calls.group, [{ groupId: 'project-group', url: 'https://example.com' }])
  assert.deepEqual(calls.createAfter, [])
  assert.deepEqual(calls.split, [])
})

test('external chat links without a group still open directly after the source chat tab', async () => {
  const { calls, deps, state } = createTabRoutingHarness()

  const tabId = await openTarget({ kind: 'external-tab', url: 'https://example.com' }, deps, state)

  assert.equal(tabId, 302)
  assert.deepEqual(calls.createAfter, [{ url: 'https://example.com', sourceTabId: 101 }])
  assert.deepEqual(calls.group, [])
})

test('internal chat links create a split anchored to the source chat tab', async () => {
  const { calls, deps, state } = createTabRoutingHarness({ grouped: true })

  const tabId = await openTarget({ kind: 'internal-split', url: 'radius://diffs/' }, deps, state)

  assert.equal(tabId, 303)
  assert.deepEqual(calls.split, [{
    url: 'radius://diffs/',
    direction: 'right',
    anchorTabId: 101,
  }])
  assert.deepEqual(calls.group, [])
  assert.deepEqual(state.ownedCompanionBySourceTabId.get(101), {
    tabId: 303,
    lastRoutedUrl: 'radius://diffs/',
  })
})

test('internal chat links do not navigate an unrelated existing split pane', async () => {
  const { calls, deps, loadedUrls, state } = createTabRoutingHarness({
    companion: true,
    splitResult: null,
  })

  const tabId = await openTarget(
    { kind: 'internal-split', url: 'radius://files/?path=%2Frepo%2Fapp.ts' },
    deps,
    state,
  )

  assert.equal(tabId, null)
  assert.deepEqual(calls.switchTab, [])
  assert.deepEqual(loadedUrls, [])
  assert.deepEqual(calls.split, [{
    url: 'radius://files/?path=%2Frepo%2Fapp.ts',
    direction: 'right',
    anchorTabId: 101,
  }])
})

test('internal chat links reuse only a chat-owned companion split pane', async () => {
  const { calls, deps, loadedUrls, state } = createTabRoutingHarness({
    companion: true,
    ownedCompanion: true,
  })

  const tabId = await openTarget(
    { kind: 'internal-split', url: 'radius://files/?path=%2Frepo%2Fapp.ts' },
    deps,
    state,
  )

  assert.equal(tabId, 202)
  assert.deepEqual(calls.switchTab, [{ tabId: 202, focusedCellId: 'companion-cell' }])
  assert.deepEqual(loadedUrls, [{ tabId: 202, url: 'radius://files/?path=%2Frepo%2Fapp.ts' }])
  assert.deepEqual(calls.split, [])
})

test('internal chat links stop owning a companion after the user repurposes it', async () => {
  const { calls, deps, handles, loadedUrls, state } = createTabRoutingHarness({
    companion: true,
    ownedCompanion: true,
    splitResult: null,
  })
  const companionHandle = handles.get(202)
  assert.ok(companionHandle)
  companionHandle.url = 'https://example.com/repurposed'

  const tabId = await openTarget(
    { kind: 'internal-split', url: 'radius://files/?path=%2Frepo%2Fapp.ts' },
    deps,
    state,
  )

  assert.equal(tabId, null)
  assert.deepEqual(calls.switchTab, [])
  assert.deepEqual(loadedUrls, [])
  assert.equal(state.ownedCompanionBySourceTabId.has(101), false)
  assert.equal(calls.split.length, 1)
})

test('concurrent internal chat links serialize split creation per source tab', async () => {
  const { calls, deps, handles, loadedUrls, splitSlots, state } = createTabRoutingHarness()
  let resolveSplit: ((tabId: number | null) => void) | null = null
  let markSplitStarted: (() => void) | null = null
  const splitStarted = new Promise<void>((resolve) => {
    markSplitStarted = resolve
  })
  deps.splitTabWithUrl = async (url, direction, { anchorTabId }) => {
    calls.split.push({ url, direction, anchorTabId })
    markSplitStarted?.()
    return new Promise<number | null>((resolve) => {
      resolveSplit = resolve
    })
  }

  const firstOpen = openTarget({ kind: 'internal-split', url: 'radius://diffs/' }, deps, state)
  await splitStarted
  const secondOpen = openTarget(
    { kind: 'internal-split', url: 'radius://files/?path=%2Frepo%2Fapp.ts' },
    deps,
    state,
  )
  await Promise.resolve()
  assert.equal(calls.split.length, 1)

  const companionHandle: FakeHandle = {
    id: 202,
    url: 'radius://diffs/',
    loadURL: (url) => {
      companionHandle.url = url
      loadedUrls.push({ tabId: 202, url })
    },
  }
  handles.set(202, companionHandle)
  splitSlots[0] = {
    root: {
      kind: 'split',
      id: 'chat-split',
      axis: 'horizontal',
      children: [
        { kind: 'leaf', id: 'source-cell', tabId: 101 },
        { kind: 'leaf', id: 'companion-cell', tabId: 202 },
      ],
    },
  }
  assert.ok(resolveSplit)
  resolveSplit(202)

  assert.deepEqual(await Promise.all([firstOpen, secondOpen]), [202, 202])
  assert.equal(calls.split.length, 1)
  assert.deepEqual(calls.switchTab, [{ tabId: 202, focusedCellId: 'companion-cell' }])
  assert.deepEqual(loadedUrls, [{ tabId: 202, url: 'radius://files/?path=%2Frepo%2Fapp.ts' }])
})

test('chat link routing is wired through chat surfaces, internal chat pages, and the host bridge', () => {
  const readSource = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
  const chatSurface = readSource('src/renderer/features/chat/components/chat-surface.tsx')
  const toolHost = readSource('src/renderer/features/chat/components/browser-shell-tool-host-provider.tsx')
  const internalChat = readSource('src/renderer/internal-pages/chat/main.tsx')
  const bridge = readSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const tabsContext = readSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const routingService = readSource('src/renderer/features/tabs/runtime/renderer-chat-link-navigation-service.ts')

  assert.match(chatSurface, /<ChatLinkNavigationBoundary>/)
  assert.match(chatSurface, /onOpenLink: handleOpenLink/)
  assert.match(toolHost, /resolveChatLinkNavigationTarget\(href, \{ workspacePath \}\)/)
  assert.match(toolHost, /const normalizeMarkdownHref[\s\S]*?resolveChatFileReference\(href, \{ workspacePath \}\)/)
  assert.match(toolHost, /const fileLinkFromMarkdownHref[\s\S]*?resolveChatFileReference\(href, \{ workspacePath \}\)/)
  assert.match(toolHost, /buildRadiusCoreFileViewerPageUrl\(\{[\s\S]*?filePath,[\s\S]*?workspacePath:/)
  assert.match(internalChat, /type: 'open-link'/)
  assert.match(bridge, /const sourceTabId = getTab\(\)\?\.tabId \?\? null/)
  assert.match(bridge, /resolveChatLinkNavigationTarget\(url\)/)
  assert.match(tabsContext, /rendererChatLinkNavigationService\.openChatLink/)
  assert.match(routingService, /openChatLinkInTabs\(request/)
  assert.match(routingService, /binding\.source\.getSnapshot\(\)\.splitLayout\.slots/)
})
