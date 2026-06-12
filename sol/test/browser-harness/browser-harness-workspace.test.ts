import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'

import {
  buildBrowserHarnessSkillHint,
  getBrowserHarnessWorkspaceKey,
  saveBrowserHarnessArtifact,
} from '../../src/main/features/browser-harness/workspace/workspace.ts'
import {
  normalizeBrowserRunInspectRoutesOptions,
  resolveBrowserRunInspectRouteUrls,
} from '../../src/main/features/browser-harness/user-runtime/inspection.ts'
import {
  normalizeBrowserHarnessTab,
} from '../../src/main/features/browser-harness/operations/browser-harness-observation.ts'
import {
  assertBrowserHarnessTargetAllowed,
  findBrowserHarnessTargetCandidateByTabId,
  findBrowserHarnessTargetCandidate,
  isBrowserHarnessDisallowedTargetUrl,
} from '../../src/main/features/browser-harness/targets/target-resolver.ts'
import type { SolAgentHostBrowserHarnessContext } from '../../src/shared/agent-runtime/agent-host-contracts.ts'

const repoRoot = join(import.meta.dirname, '../../..')
const runtimeExtensionDir = join(repoRoot, 'sol/src/main/lib/pi/runtime-extension')

async function walkRuntimeExtensionFiles(dir: string): Promise<string[]> {
  const collected: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collected.push(...(await walkRuntimeExtensionFiles(full)))
    else if (entry.isFile() && entry.name.endsWith('.ts')) collected.push(full)
  }
  return collected
}

async function readRuntimeExtensionAggregate(): Promise<string> {
  const files = await walkRuntimeExtensionFiles(runtimeExtensionDir)
  const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  return sources.join('\n')
}

async function readBrowserPageSessionAggregate(): Promise<string> {
  const root = join(repoRoot, 'sol/src/main/features/browser-harness/page-session')
  const files = await readdir(root, { withFileTypes: true })
  const sources = await Promise.all(
    files
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => readFile(join(root, entry.name), 'utf8')),
  )
  return sources.join('\n')
}

async function readUserRuntimeAggregate(): Promise<string> {
  const root = join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime')
  const walk = async (dir: string): Promise<string[]> => {
    const out: string[] = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...(await walk(full)))
      else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full)
    }
    return out
  }
  const files = await walk(root)
  const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  return sources.join('\n')
}

async function readOperationsAggregate(): Promise<string> {
  const root = join(repoRoot, 'sol/src/main/features/browser-harness/operations')
  const files = await readdir(root, { withFileTypes: true })
  const sources = await Promise.all(
    files
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => readFile(join(root, entry.name), 'utf8')),
  )
  return sources.join('\n')
}

async function withTempWorkspace(fn: (workspaceRoot: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'sol-browser-harness-'))
  try {
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function makeContext(url = 'https://docs.example.com/guide/start'): SolAgentHostBrowserHarnessContext {
  return {
    identity: {
      browserTabId: 9999,
      conversationId: 'conversation-1',
      sessionId: 'session-1',
      scopeId: 'scope-1',
      profileId: 'profile-1',
      projectPath: '/Users/test/project',
      persistenceRootPath: '/Users/test/Library/Application Support/Sol',
    },
    currentBrowserTab: {
      tabId: 'renderer-tab-9999',
      title: 'Docs',
      url,
    },
    openBrowserTabs: [],
    browserUrl: url,
  }
}

test('browser harness built-in extension declares Pi and browser permissions', async () => {
  const extensionSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/workspace/browser-harness-extension.ts'),
    'utf8',
  )
  const chatCoreSource = await readFile(
    join(repoRoot, 'packages/chat-core/src/agent/sol-extension.ts'),
    'utf8',
  )

  assert.match(extensionSource, /id: BROWSER_HARNESS_EXTENSION_ID/)
  assert.match(extensionSource, /trustLevel: 'builtin'/)
  assert.match(extensionSource, /agent:\s*\{[\s\S]*pi:\s*\{[\s\S]*entry:/)
  for (const permission of [
    'agent.pi-extension',
    'agent.tools',
    'browser.tabs.read',
    'browser.page.read',
    'browser.page.inject',
    'browser.navigation',
    'filesystem.read',
    'filesystem.write',
  ]) {
    assert.match(extensionSource, new RegExp(permission.replace('.', '\\.')))
  }
  assert.match(chatCoreSource, /permissions\.add\('agent\.pi-extension'\)/)
  assert.match(chatCoreSource, /manifest\.agent\.pi\.permissions/)
})

test('browser harness workspace keys are stable per profile/project identity', () => {
  const context = makeContext()
  assert.equal(getBrowserHarnessWorkspaceKey(context), getBrowserHarnessWorkspaceKey(context))
  assert.notEqual(
    getBrowserHarnessWorkspaceKey(context),
    getBrowserHarnessWorkspaceKey({
      ...context,
      identity: { ...context.identity, projectPath: '/Users/test/other-project' },
    }),
  )
})

test('browser harness writes stay constrained to helper and skill directories', async () => {
  await withTempWorkspace(async (workspaceRoot) => {
    const context = makeContext()

    const helper = await saveBrowserHarnessArtifact(workspaceRoot, {
      kind: 'helper',
      name: 'read-title',
      content: 'export const readTitle = () => document.title\n',
    }, context)
    assert.equal(relative(workspaceRoot, helper.path), 'helpers/read-title.mjs')
    assert.equal(await readFile(helper.path, 'utf8'), 'export const readTitle = () => document.title\n')

    const interaction = await saveBrowserHarnessArtifact(workspaceRoot, {
      kind: 'interaction',
      name: 'login-flow',
      content: 'Prefer locators discovered from visible form labels.',
    }, context)
    assert.equal(relative(workspaceRoot, interaction.path), 'interaction-skills/login-flow.md')

    const workflow = await saveBrowserHarnessArtifact(workspaceRoot, {
      kind: 'workflow',
      name: 'route-crawl',
      content: '# Route Crawl\n\nInspect links, visit safe same-origin pages, summarize titles/headings/forms/buttons, then ask `is this done?`.',
    }, context)
    assert.equal(relative(workspaceRoot, workflow.path), 'workflow-skills/route-crawl/SKILL.md')
    assert.equal(relative(workspaceRoot, workflow.attemptsPath ?? ''), 'workflow-skills/route-crawl/ATTEMPTS.md')
    assert.match(await readFile(workflow.attemptsPath ?? '', 'utf8'), /# Attempts/)

    const domain = await saveBrowserHarnessArtifact(workspaceRoot, {
      kind: 'domain',
      content: 'Docs pages use a nav tree with aria-current.',
    }, context)
    assert.equal(relative(workspaceRoot, domain.path), 'domain-skills/docs.example.com/SKILL.md')
  })
})

test('browser harness rejects path traversal in writable artifact names', async () => {
  await withTempWorkspace(async (workspaceRoot) => {
    const context = makeContext()
    await assert.rejects(
      () => saveBrowserHarnessArtifact(workspaceRoot, {
        kind: 'helper',
        name: '../escape',
        content: 'export default {}',
      }, context),
      /path traversal/,
    )
    await assert.rejects(
      () => saveBrowserHarnessArtifact(workspaceRoot, {
        kind: 'domain',
        domain: '../example.com',
        content: 'bad',
      }, context),
      /path traversal/,
    )
    await assert.rejects(
      () => saveBrowserHarnessArtifact(workspaceRoot, {
        kind: 'workflow',
        name: '../route-crawl',
        content: 'bad',
      }, context),
      /path traversal/,
    )
  })
})

test('browser harness skill hint loads only the matching domain and small workflow/interaction sets', async () => {
  await withTempWorkspace(async (workspaceRoot) => {
    await mkdir(join(workspaceRoot, 'domain-skills', 'docs.example.com'), { recursive: true })
    await mkdir(join(workspaceRoot, 'domain-skills', 'other.example.com'), { recursive: true })
    await mkdir(join(workspaceRoot, 'interaction-skills'), { recursive: true })
    await mkdir(join(workspaceRoot, 'workflow-skills', 'crawl'), { recursive: true })
    await mkdir(join(workspaceRoot, 'workflow-skills', 'forms'), { recursive: true })
    await mkdir(join(workspaceRoot, 'workflow-skills', 'unused'), { recursive: true })
    await writeFile(join(workspaceRoot, 'domain-skills', 'docs.example.com', 'SKILL.md'), 'matching domain skill', 'utf8')
    await writeFile(join(workspaceRoot, 'domain-skills', 'other.example.com', 'SKILL.md'), 'wrong domain skill', 'utf8')
    await writeFile(join(workspaceRoot, 'interaction-skills', 'a.md'), 'first interaction', 'utf8')
    await writeFile(join(workspaceRoot, 'interaction-skills', 'b.md'), 'second interaction', 'utf8')
    await writeFile(join(workspaceRoot, 'interaction-skills', 'c.md'), 'third interaction', 'utf8')
    await writeFile(join(workspaceRoot, 'workflow-skills', 'crawl', 'SKILL.md'), 'crawl workflow', 'utf8')
    await writeFile(join(workspaceRoot, 'workflow-skills', 'forms', 'SKILL.md'), 'forms workflow', 'utf8')
    await writeFile(join(workspaceRoot, 'workflow-skills', 'unused', 'SKILL.md'), 'unused workflow', 'utf8')

    const hint = await buildBrowserHarnessSkillHint(workspaceRoot, makeContext())

    assert.match(hint, /matching domain skill/)
    assert.doesNotMatch(hint, /wrong domain skill/)
    assert.match(hint, /first interaction/)
    assert.match(hint, /second interaction/)
    assert.doesNotMatch(hint, /third interaction/)
    assert.match(hint, /crawl workflow/)
    assert.match(hint, /forms workflow/)
    assert.doesNotMatch(hint, /unused workflow/)
    assert.match(hint, /persistent JavaScript workbench/)
    assert.match(hint, /tab\.playwright\.evaluate/)
    assert.match(hint, /do not call browser_tabs or browser_claim_tab just to confirm/)
    assert.match(hint, /try Playwright-shaped role\/text locators/)
  })
})

test('browser run route inspection helpers keep crawls bounded and same-origin by default', () => {
  const options = normalizeBrowserRunInspectRoutesOptions({
    urls: ['/a', 'https://docs.example.com/b', 'https://elsewhere.example.com/c'],
    limit: 2,
  })

  assert.equal(options.sameOrigin, true)
  assert.equal(options.restoreStartUrl, true)
  assert.equal(options.waitUntil, 'domcontentloaded')
  assert.equal(options.limit, 2)

  assert.deepEqual(
    resolveBrowserRunInspectRouteUrls(
      options.urls,
      'https://docs.example.com/start',
      options.sameOrigin,
      options.limit,
    ),
    [
      'https://docs.example.com/a',
      'https://docs.example.com/b',
    ],
  )
})

test('browser harness resolves targets by current tab URL rather than renderer tab id', () => {
  const context = makeContext('https://app.example.com/path?x=1#section')
  const candidates = [
    { id: 9999, url: 'https://wrong.example.com/', destroyed: false },
    { id: 42, url: 'https://app.example.com/path?x=1', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  const resolved = findBrowserHarnessTargetCandidate(context, candidates)

  assert.equal(resolved?.id, 42)
})

test('browser harness does not trust a numeric renderer tab id when the current tab URL disagrees', () => {
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext('https://www.tumblr.com/'),
    identity: {
      ...makeContext().identity,
      browserTabId: 2,
    },
    currentBrowserTab: {
      tabId: '2',
      title: 'Trending topics on Tumblr',
      url: 'https://www.tumblr.com/',
    },
    openBrowserTabs: [
      { tabId: '1', title: 'New Tab', url: 'browser-shell://newtab/' },
      { tabId: '2', title: 'Trending topics on Tumblr', url: 'https://www.tumblr.com/' },
    ],
  }
  const candidates = [
    { id: 2, url: 'browser-shell://newtab/', destroyed: false },
    { id: 3, url: 'https://www.tumblr.com/', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  assert.equal(findBrowserHarnessTargetCandidateByTabId(context, candidates), null)
  assert.equal(findBrowserHarnessTargetCandidate(context, candidates)?.id, 3)
})

test('browser harness prefers the explicit current tab WebContents id over same-URL hidden targets', () => {
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext('https://sso.gatech.edu/cas/login?service=https%3A%2F%2Fdegreeaudit.gatech.edu%2Flogin%2Fcas'),
    identity: {
      ...makeContext().identity,
      browserTabId: 5,
    },
    currentBrowserTab: {
      tabId: '5',
      title: 'GT | GT Login',
      url: 'https://sso.gatech.edu/cas/login?service=https%3A%2F%2Fdegreeaudit.gatech.edu%2Flogin%2Fcas',
    },
  }
  const candidates = [
    { id: 17, url: context.currentBrowserTab?.url ?? '', destroyed: false },
    { id: 5, url: context.currentBrowserTab?.url ?? '', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  assert.equal(findBrowserHarnessTargetCandidateByTabId(context, candidates)?.id, 5)
  assert.equal(findBrowserHarnessTargetCandidate(context, candidates)?.id, 5)
})

test('browser harness claim resolution does not trust stale tab ids over the requested URL', () => {
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext('https://gatech.instructure.com/courses/553000/modules'),
    identity: {
      ...makeContext().identity,
      browserTabId: 3,
    },
    currentBrowserTab: {
      tabId: '2',
      title: 'Course Modules',
      url: 'https://gatech.instructure.com/courses/553000/modules',
    },
  }
  const candidates = [
    { id: 2, url: 'browser-shell://newtab/', destroyed: false },
    { id: 3, url: 'browser-shell://newtab/', destroyed: false },
    { id: 7, url: 'https://gatech.instructure.com/courses/553000/modules', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  assert.equal(
    findBrowserHarnessTargetCandidate(context, candidates, { requireCurrentTabUrlMatch: true })?.id,
    7,
  )
})

test('browser harness claim resolution fails closed when stale tab metadata has no live URL match', () => {
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext('https://gatech.instructure.com/courses/553000/modules'),
    identity: {
      ...makeContext().identity,
      browserTabId: 3,
    },
    currentBrowserTab: {
      tabId: '2',
      title: 'Course Modules',
      url: 'https://gatech.instructure.com/courses/553000/modules',
    },
  }
  const candidates = [
    { id: 2, url: 'browser-shell://newtab/', destroyed: false },
    { id: 3, url: 'browser-shell://newtab/', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  assert.equal(
    findBrowserHarnessTargetCandidate(context, candidates, { requireCurrentTabUrlMatch: true }),
    null,
  )
})

test('browser harness tab identity does not alias hidden same-URL targets to the visible tab id', () => {
  const url = 'https://sso.gatech.edu/cas/login?service=https%3A%2F%2Fdegreeaudit.gatech.edu%2Flogin%2Fcas'
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext(url),
    identity: {
      ...makeContext().identity,
      browserTabId: 5,
    },
    currentBrowserTab: {
      tabId: '5',
      title: 'GT | GT Login',
      url,
    },
    openBrowserTabs: [{ tabId: '5', title: 'GT | GT Login', url }],
  }
  const hiddenTarget = {
    id: 17,
    getURL: () => url,
    getTitle: () => 'GT | GT Login',
  }
  const visibleTarget = {
    id: 5,
    getURL: () => 'https://api-4b6bfd4c.duosecurity.com/frame/v4/preauth/healthcheck',
    getTitle: () => 'Duo Security',
  }

  assert.equal(normalizeBrowserHarnessTab(context, hiddenTarget as never).browserTabId, null)
  assert.equal(normalizeBrowserHarnessTab(context, visibleTarget as never).browserTabId, '5')
})

test('browser harness refuses chat pages but allows newtab as a transient target', () => {
  const chatContext = makeContext('browser-shell://chat/?id=chat%3Aabc')
  const chatCandidates = [
    {
      id: 42,
      getURL: () => 'browser-shell://chat/?id=chat%3Aabc',
      isDestroyed: () => false,
    },
  ]

  assert.equal(isBrowserHarnessDisallowedTargetUrl('browser-shell://chat/?id=chat%3Aabc'), true)
  assert.equal(isBrowserHarnessDisallowedTargetUrl('browser-shell://newtab/'), false)
  assert.equal(isBrowserHarnessDisallowedTargetUrl('https://example.com/'), false)

  assert.throws(
    () => assertBrowserHarnessTargetAllowed(chatContext),
    /Browser harness cannot target the chat page/,
  )
  assert.throws(
    () => findBrowserHarnessTargetCandidate(chatContext, chatCandidates),
    /Browser harness cannot target the chat page/,
  )
  assert.equal(
    findBrowserHarnessTargetCandidate(chatContext, chatCandidates, { allowDisallowedInitialTarget: true })?.id,
    42,
  )
  assert.doesNotThrow(() => assertBrowserHarnessTargetAllowed(makeContext('browser-shell://newtab/')))
})

test('browser harness refuses fullscreen chat context instead of aliasing to a stale browser tab id', () => {
  const context: SolAgentHostBrowserHarnessContext = {
    ...makeContext('browser-shell://chat/?id=chat%3Afullscreen'),
    identity: {
      ...makeContext().identity,
      browserTabId: 2,
    },
    currentBrowserTab: {
      tabId: '2',
      title: 'Chat',
      url: 'browser-shell://chat/?id=chat%3Afullscreen',
    },
    openBrowserTabs: [
      { tabId: '1', title: 'New Tab', url: 'browser-shell://newtab/' },
      { tabId: '2', title: 'Trending topics on Tumblr', url: 'https://www.tumblr.com/' },
    ],
  }
  const candidates = [
    { id: 2, url: 'browser-shell://newtab/', destroyed: false },
    { id: 3, url: 'https://www.tumblr.com/', destroyed: false },
  ].map((candidate) => ({
    id: candidate.id,
    getURL: () => candidate.url,
    isDestroyed: () => candidate.destroyed,
  }))

  assert.throws(
    () => findBrowserHarnessTargetCandidate(context, candidates),
    /Browser harness cannot target the chat page/,
  )
  assert.equal(
    findBrowserHarnessTargetCandidate(context, candidates, { allowDisallowedInitialTarget: true }),
    null,
  )
})

test('browser harness service keeps resolved tab identity across navigation', async () => {
  const targetSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/targets/browser-harness-targets.ts'),
    'utf8',
  )

  assert.match(targetSource, /resolvedTargetByContext/)
  assert.match(targetSource, /agentSelectedTargetByContext/)
  assert.match(targetSource, /getTargetCacheKey/)
  assert.match(targetSource, /context\?\.controlLease\?\.turnId/)
  assert.match(targetSource, /getCachedTarget/)
  assert.match(targetSource, /rememberAgentSelectedTargetWebContents/)
  assert.match(targetSource, /rememberClaimedTargetWebContents/)
  assert.match(targetSource, /findBrowserHarnessTargetCandidateByTabId/)
  assert.match(targetSource, /getCachedTarget\(candidates, cacheKey, agentSelectedTargetByContext\)/)
  assert.match(targetSource, /resolvedTargetByContext\.set\(cacheKey, tabScoped\.id\)/)
  assert.match(targetSource, /resolvedTargetByContext\.set\(cacheKey, resolved\.id\)/)
})

test('browser harness keeps fullscreen chat fullscreen when browser tools start browsing', async () => {
  const serviceSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/rpc/browser-harness-service.ts'),
    'utf8',
  )
  const nativeSource = await readOperationsAggregate()
  const runSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/operations/run.ts'),
    'utf8',
  )
  const sharedSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/operations/shared.ts'),
    'utf8',
  )
  const targetSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/targets/browser-harness-targets.ts'),
    'utf8',
  )
  const runtimeExtensionAggregate = await readRuntimeExtensionAggregate()

  assert.match(serviceSource, /case 'browser_navigate':/)
  assert.match(nativeSource, /parseBrowserNavigateInput/)
  assert.match(nativeSource, /resolveTargetWebContents\(context\)/)
  assert.match(nativeSource, /navigateInBackgroundAgentTab/)
  assert.match(sharedSource, /openBackgroundAgentTabTarget/)
  // navigate opens the Agent Tab directly at the target URL (avoiding the
  // newtab -> target re-navigation that triggers a spurious ERR_ABORTED);
  // browser_run still opens it blank.
  assert.match(sharedSource, /url \? \{ background: true, url \} : \{ background: true \}/)
  assert.match(sharedSource, /rememberClaimedTargetWebContents\(context, wc\.id\)/)
  assert.match(runSource, /isBrowserHarnessDisallowedTargetUrl\(browserHarnessTargetUrl\(context\)\)/)
  assert.match(runSource, /openBackgroundAgentTabTarget\(context, 'browser_run'\)/)
  assert.match(runSource, /normalizedOpenedAgentTab\(target\.tab, target\.wc\)/)
  assert.match(runSource, /background: true/)
  assert.doesNotMatch(nativeSource, /allowDisallowedInitialTarget: true/)
  assert.match(nativeSource, /wc\.loadURL\(url\)/)
  assert.match(targetSource, /isBrowserHarnessDisallowedTargetUrl\(cached\.getURL\(\)\)/)
  const loadUrlInTargetSource = sharedSource.match(/export async function loadUrlInTarget[\s\S]*?\n}\n/)?.[0] ?? ''
  // navigate tolerates the superseded-load ERR_ABORTED and waits for the real
  // target load to settle instead of failing the call with a (-3).
  assert.match(sharedSource, /from '\.\.\/session\/agent-page\.ts'/)
  assert.match(loadUrlInTargetSource, /isSupersededNavigationAbort/)
  assert.match(loadUrlInTargetSource, /export async function loadUrlInTarget/)
  assert.match(nativeSource, /loadUrlInTarget\(wc, url, timeoutMs, 'browser_navigate'\)/)
  assert.match(loadUrlInTargetSource, /waitForLoadState\('load', timeoutMs\)/)
  assert.doesNotMatch(loadUrlInTargetSource, /\.catch\(/)
  // The agent target persists conversation-scoped so a follow-up turn in
  // full-screen chat reuses it instead of stranding on the chat page.
  assert.match(targetSource, /agentTargetByConversation/)
  assert.match(targetSource, /getConversationTargetCacheKey/)
  assert.match(targetSource, /:conversation:/)
  assert.match(targetSource, /isBrowserHarnessDisallowedTargetUrl\(browserHarnessTargetUrl\(context\)\)/)
  // The conversation-durable fallback MUST resolve before
  // findBrowserHarnessTargetCandidateByTabId, which asserts the target is
  // allowed and throws on the chat page — running after it makes the fallback
  // dead code in exactly the full-screen case it exists for.
  const resolveBody = targetSource.slice(targetSource.indexOf('export function resolveTargetWebContents'))
  assert.ok(
    resolveBody.indexOf('agentTargetByConversation,') <
      resolveBody.indexOf('const tabScoped = findBrowserHarnessTargetCandidateByTabId'),
    'conversation-durable fallback must precede the throwing tab-scoped resolution',
  )
  assert.match(runtimeExtensionAggregate, /export const BrowserNavigateParams: JsonSchema = \{/)
  assert.match(runtimeExtensionAggregate, /name: 'browser_navigate'/)
  assert.match(runtimeExtensionAggregate, /executeBrowserHarnessRpcTool\('browser_navigate'/)
  assert.match(runtimeExtensionAggregate, /keeps? the chat full-screen/)
  assert.doesNotMatch(runtimeExtensionAggregate, /side-chat transition|cue.*side chat|moves? .*side chat/)
})

test('browser harness exposes the active native surface and keeps legacy RPC renderable', async () => {
  const serviceSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/rpc/browser-harness-service.ts'),
    'utf8',
  )
  const observationSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/operations/browser-harness-observation.ts'),
    'utf8',
  )
  const nativeSource = await readOperationsAggregate()
  const browserPageSessionSource = await readBrowserPageSessionAggregate()
  const observeOpsSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/operations/browser-harness-observe-ops.ts'),
    'utf8',
  )
  const inputSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/operations/browser-harness-inputs.ts'),
    'utf8',
  )
  const workspaceSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/workspace/workspace.ts'),
    'utf8',
  )
  const browserHarnessPrompt = await readFile(
    join(repoRoot, 'sol/assets/prompts/browser-harness-agent-prompt.md'),
    'utf8',
  )
  const agentSystemPrompt = await readFile(
    join(runtimeExtensionDir, 'agent-system-prompt.md'),
    'utf8',
  )
  const runtimeExtensionAggregate = await readRuntimeExtensionAggregate()
  const toolNamesSource = await readFile(
    join(runtimeExtensionDir, 'tools/tool-names.ts'),
    'utf8',
  )

  const activeToolSource = toolNamesSource.slice(
    toolNamesSource.indexOf('export const BROWSER_HARNESS_TOOL_NAMES = ['),
    toolNamesSource.indexOf('] as const'),
  )
  assert.deepEqual(
    Array.from(activeToolSource.matchAll(/'([^']+)'/g), (match) => match[1]),
    [
      'browser_observe',
      'browser_navigate',
      'browser_tabs',
      'browser_claim_tab',
      'browser_run',
      'browser_save_skill',
      'figma_run',
      'done',
    ],
  )

  for (const method of [
    'browser_observe',
    'browser_navigate',
    'browser_tabs',
    'browser_claim_tab',
    'browser_run',
    'browser_save_skill',
    'figma_run',
    'done',
  ]) {
    assert.match(runtimeExtensionAggregate, new RegExp(`name: '${method}'`))
  }

  for (const method of [
    'browser_state',
    'browser_screenshot',
    'browser_visible_dom',
    'browser_click',
    'browser_double_click',
    'browser_copy',
    'browser_paste',
    'browser_move',
    'browser_drag',
    'browser_type',
    'browser_keypress',
    'browser_scroll',
    'browser_clipboard_read_text',
    'browser_clipboard_write_text',
    'browser_clipboard_read',
    'browser_clipboard_write',
    'browser_dom_click',
    'browser_dom_double_click',
    'browser_dom_scroll',
    'browser_dom_keypress',
    'browser_dom_type',
    'browser_wait',
  ]) {
    assert.match(serviceSource, new RegExp(`case '${method}':`))
    assert.doesNotMatch(activeToolSource, new RegExp(method))
  }

  assert.match(workspaceSource, /browser-harness-agent-prompt\.md/)
  assert.match(workspaceSource, /loadBrowserHarnessAgentPrompt/)
  assert.match(browserHarnessPrompt, /Browser tools: browser_observe, browser_navigate, browser_tabs, browser_claim_tab, browser_run, browser_save_skill, done/)
  assert.match(browserHarnessPrompt, /tab\.query\.searchPage/)
  assert.match(browserHarnessPrompt, /tab\.query\.findText/)
  assert.match(browserHarnessPrompt, /tab\.query\.findElements/)
  assert.match(serviceSource, /case 'browser_observe':/)
  assert.match(nativeSource, /parseBrowserObserveInput/)
  assert.match(nativeSource, /resolveBrowserRunActionTraceMode/)
  assert.match(nativeSource, /INSPECTOR_AGENT_HARNESS === '1' \? 'evidence' : 'off'/)
  assert.match(observeOpsSource, /getBrowserPageSession\(wc\)\.captureScreenshot/)
  assert.match(observeOpsSource, /wc\.capturePage\(crop\)/)
  assert.match(observeOpsSource, /deviceScaleFactor/)
  assert.match(observeOpsSource, /buffer\.toString\('base64'\)/)
  assert.match(observeOpsSource, /buildBrowserHarnessObservation/)
  assert.match(observationSource, /getBrowserPageSession\(wc\)\.observe/)
  assert.match(nativeSource, /summarizeBrowserHarnessActionDelta/)
  assert.match(nativeSource, /targetDelta/)
  assert.match(nativeSource, /captureTargetDeltaAround/)
  assert.match(nativeSource, /targetId/)
  assert.match(observeOpsSource, /getVisibleDom/)
  assert.match(observationSource, /BrowserHarnessObservation/)
  assert.match(observationSource, /BrowserHarnessControl/)
  assert.match(observationSource, /BrowserHarnessActionDelta/)
  assert.doesNotMatch(observationSource, /executeJavaScript|buildObservationExpression/)
  assert.match(browserPageSessionSource, /getBoundingClientRect/)
  assert.match(browserPageSessionSource, /valueSummary/)
  assert.match(browserPageSessionSource, /sensitivePattern/)
  assert.match(browserPageSessionSource, /aria-expanded/)
  assert.match(browserPageSessionSource, /aria-selected/)
  assert.match(browserPageSessionSource, /aria-checked/)
  assert.match(browserPageSessionSource, /role="combobox"/)
  assert.match(browserPageSessionSource, /role="listbox"/)
  assert.match(browserPageSessionSource, /role="menu"/)
  assert.match(browserPageSessionSource, /role="dialog"/)
  assert.match(browserPageSessionSource, /role="status"/)
  assert.match(browserPageSessionSource, /node_id: nodeIdFor\(node\)/)
  assert.match(browserPageSessionSource, /redacted: true/)
  assert.match(browserPageSessionSource, /Input\.dispatchMouseEvent/)
  assert.match(browserPageSessionSource, /DOM\.getBoxModel/)
  assert.match(serviceSource, /case 'browser_drag':/)
  assert.match(serviceSource, /case 'browser_tabs':/)
  assert.match(serviceSource, /case 'browser_claim_tab':/)
  assert.match(nativeSource, /wc\.copy\(\)/)
  assert.match(nativeSource, /wc\.paste\(\)/)
  assert.match(nativeSource, /clipboard\.readText\(\)/)
  assert.match(nativeSource, /clipboard\.writeText\(text\)/)
  assert.match(nativeSource, /clipboard\.write\(data\)/)
  assert.match(nativeSource, /nativeImage\.createFromBuffer/)
  assert.match(nativeSource, /browser_dom_click/)
  assert.match(nativeSource, /getBrowserPageSession\(wc\)\.insertText\(text\)/)
  assert.doesNotMatch(nativeSource, /domNodeRectExpression|domNodeScrollExpression/)
  assert.doesNotMatch(nativeSource, /wc\.sendInputEvent|wc\.executeJavaScript|wc\.insertText/)
  assert.match(inputSource, /ControlOrMeta/i)
  assert.match(nativeSource, /document\.readyState/)
  assert.doesNotMatch(nativeSource, /allowDisallowedInitialTarget: true \}\)\n\s*const viewport/)
  assert.match(runtimeExtensionAggregate, /redactedBrowserHarnessValue/)
  assert.match(runtimeExtensionAggregate, /\[image data omitted\]/)
  assert.match(agentSystemPrompt, /Use existing browser authentication when available/)
})

test('browser harness run VM exposes persistent Playwright-shaped workbench primitives', async () => {
  const nativeSource = await readOperationsAggregate()
  const runtimeSource = await readUserRuntimeAggregate()
  const browserPageSessionSource = await readBrowserPageSessionAggregate()
  const runtimeSessionSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/sandbox/session.ts'),
    'utf8',
  )
  const runtimeWebPrimitivesSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/sandbox/web-primitives.ts'),
    'utf8',
  )
  const runtimeInputSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/inputs.ts'),
    'utf8',
  )
  const runtimeNativeInputSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/native-input.ts'),
    'utf8',
  )
  const runtimeCapabilitiesSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/capabilities.ts'),
    'utf8',
  )
  const runtimeClipboardSource = await readFile(
    join(repoRoot, 'sol/src/main/features/browser-harness/user-runtime/facades/clipboard.ts'),
    'utf8',
  )
  const agentSystemPrompt = await readFile(
    join(runtimeExtensionDir, 'agent-system-prompt.md'),
    'utf8',
  )
  const runtimeExtensionAggregate = await readRuntimeExtensionAggregate()

  assert.match(nativeSource, /runBrowserHarnessCode/)
  assert.match(runtimeSessionSource, /createContext/)
  assert.match(runtimeSessionSource, /browserRunSessions/)
  assert.match(runtimeSource, /runInContext\(session\.vmContext/)
  assert.match(runtimeSessionSource, /globalThis/)
  assert.match(runtimeSource, /createPlaywrightFacade/)
  assert.match(runtimeSource, /inspectBrowserRunPage/)
  assert.match(runtimeSource, /inspectRoutes/)
  assert.match(runtimeSource, /url: \(\) => wc\.getURL\(\)/)
  assert.match(runtimeSource, /getURL: \(\) => wc\.getURL\(\)/)
  assert.match(runtimeSource, /tab\.playwright\.waitForLoadState/)
  assert.match(runtimeSource, /tab\.query/)
  assert.match(runtimeSource, /createBrowserRunQueryFacade/)
  assert.match(runtimeSource, /createSolwrightFacade/)
  assert.match(runtimeSource, /tab\.solwright/)
  assert.match(runtimeSource, /selectModernControlOption/)
  assert.match(runtimeSource, /expectPopup/)
  assert.match(runtimeSource, /dragAndDrop/)
  assert.match(runtimeSource, /agent/)
  assert.match(runtimeSource, /browsers/)
  assert.match(runtimeSource, /capabilities: tabCapabilities/)
  assert.match(runtimeSource, /BROWSER_RUN_TAB_CAPABILITIES/)
  assert.match(runtimeCapabilitiesSource, /guardrails/)
  assert.match(runtimeNativeInputSource, /sendDragToWebContents/)
  assert.match(runtimeClipboardSource, /createBrowserRunClipboardFacade/)
  assert.match(runtimeSource, /options\.getObservation/)
  assert.match(runtimeSource, /options\.captureTargetDelta/)
  assert.match(runtimeSource, /targetId: `wc:\$\{wc\.id\}`/)
  assert.match(runtimeSource, /isRegExpLike/)
  assert.match(runtimeSource, /namePattern/)
  assert.match(agentSystemPrompt, /do not call browser_tabs or browser_claim_tab just to confirm/)
  assert.match(agentSystemPrompt, /try tab\.solwright\.selectOption or tab\.solwright role\/text locators/)
  assert.match(agentSystemPrompt, /avoid spending a turn narrating DOM-topology guesses/)
  assert.match(runtimeSource, /parseBrowserRunLocatorSelector/)
  assert.match(runtimeSource, /function locatorActionSucceeded/)
  assert.match(runtimeSource, /\(result as Record<string, unknown>\)\.ok === false/)
  assert.match(runtimeSource, /:has-text/)
  assert.match(runtimeSource, /startsWith\('text='\)/)
  assert.match(runtimeSource, /createBrowserRunLocator/)
  assert.match(runtimeSource, /createBrowserRunFrameLocator/)
  assert.match(runtimeSource, /frameLocator/)
  assert.match(browserPageSessionSource, /queryAllDeep/)
  assert.match(browserPageSessionSource, /shadowRoot/)
  assert.match(browserPageSessionSource, /observe/)
  assert.match(browserPageSessionSource, /valuePattern/)
  assert.match(browserPageSessionSource, /frameElement/)
  assert.match(browserPageSessionSource, /strict mode violation: locator matched/)
  assert.match(browserPageSessionSource, /element is not visible/)
  assert.match(browserPageSessionSource, /element is not enabled/)
  assert.match(browserPageSessionSource, /element does not have a clickable bounding box/)
  assert.match(browserPageSessionSource, /element does not receive pointer events at the click point/)
  assert.match(runtimeSource, /scrollIntoViewIfNeeded/)
  assert.match(browserPageSessionSource, /scrollNodeIntoViewIfNeeded/)
  assert.match(browserPageSessionSource, /Page\.addScriptToEvaluateOnNewDocument/)
  assert.match(browserPageSessionSource, /Page\.createIsolatedWorld/)
  assert.match(browserPageSessionSource, /Page\.captureScreenshot/)
  assert.match(browserPageSessionSource, /Page\.setLifecycleEventsEnabled/)
  assert.match(browserPageSessionSource, /Target\.attachedToTarget/)
  assert.match(runtimeSource, /getByRole/)
  assert.match(runtimeSource, /getByText/)
  assert.match(runtimeSource, /dom_cua/)
  assert.match(runtimeInputSource, /parseBrowserRunClickInput/)
  assert.match(runtimeSessionSource, /createBrowserRunTimers/)
  assert.match(runtimeSessionSource, /setTimeout: safeSetTimeout/)
  assert.match(runtimeSessionSource, /createBrowserRunWebPrimitives/)
  assert.match(runtimeWebPrimitivesSource, /AbortController: globalThis\.AbortController/)
  assert.doesNotMatch(runtimeWebPrimitivesSource, /globalThis\.fetch/)
  assert.match(runtimeSource, /createBrowserRunPageFetch/)
  assert.match(runtimeSource, /fetch: browserFetch/)
  assert.match(runtimeSource, /actionTraceMode = options\.actionTraceMode \?\? 'off'/)
  assert.match(runtimeSource, /shouldRecordActionTrace = actionTraceMode !== 'off'/)
  assert.match(runtimeSource, /shouldCaptureActionEvidence = actionTraceMode === 'evidence'/)
  assert.match(runtimeSource, /\.\.\.\(shouldRecordActionTrace \? \{ actionTrace \} : \{\}\)/)
  assert.match(runtimeSource, /safeDomSummary: \(\) => options\.getDomSummary\(\)/)
  assert.match(runtimeSource, /sleep: sleepFn/)
  // tab.url()/tab.title() are async so `.then`/`.catch` chaining works like the rest of tab.*
  assert.match(runtimeSource, /url: async \(\) => wc\.getURL\(\)/)
  assert.match(runtimeSource, /title: async \(\) => wc\.getTitle\(\)/)
  // tab.playwright.evaluate waits for a parsed document so agent `document.body.*` reads don't hit a transient null
  assert.match(runtimeSource, /waitForEvaluableDocument\(wc\)/)
  assert.match(runtimeSource, /document\.readyState !== "loading" && !!document\.body/)
  // keypress accepts the bare-string form, consistent with scroll's positional form
  assert.match(runtimeInputSource, /if \(typeof input === 'string'\) \{/)
  assert.match(agentSystemPrompt, /persistent JavaScript workbench/)
  assert.match(agentSystemPrompt, /tab\.solwright\.selectOption/)
  assert.match(agentSystemPrompt, /tab\.solwright\.expectPopup/)
  assert.match(agentSystemPrompt, /tab\.playwright/)
  assert.match(agentSystemPrompt, /frameLocator/)
  assert.match(agentSystemPrompt, /auto-scroll/)
  assert.match(agentSystemPrompt, /globalThis\.\*/)
  assert.match(agentSystemPrompt, /fetch/)
  assert.match(runtimeExtensionAggregate, /AbortController/)
  assert.match(agentSystemPrompt, /sleep/)
  assert.match(agentSystemPrompt, /Never read, request, type, return, or expose hidden input values/)
})
