import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  buildStartChatCommandUrl,
  parseNewtabStartChatHtmlContentFromHashUrl,
  parseNewtabStartChatHashCommandUrl,
  parseNewtabStartChatCommandUrl,
  parseNewtabStartChatRuntimeFromHashUrl,
  sendNewtabDefaultBrowserStatusRequest,
  sendNewtabSetDefaultBrowser,
  sendNewtabStartChat,
} from '../../src/shared/internal-pages/newtab-commands.ts'

const commandHandlersPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/internal-pages/newtab-command-handlers.ts',
)
const tabsContextPath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/context/tabs-context.tsx',
)
const contentViewRuntimePath = join(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)
const newtabPagePath = join(
  import.meta.dirname,
  '../../src/renderer/internal-pages/newtab/NewTab.tsx',
)
const browserShellStylesPath = join(
  import.meta.dirname,
  '../../src/renderer/shared/styles/browser-shell.css',
)

test('newtab start-chat parser extracts the prompt from a chat-command URL', () => {
  const routedUrl = 'browser-shell://chat/?startChat=1&prompt=hello%20browser%20shell'
  const legacyUrl = 'browser-shell://newtab/start-chat?prompt=hello%20browser%20shell'
  assert.equal(parseNewtabStartChatCommandUrl(routedUrl), 'hello browser shell')
  assert.equal(parseNewtabStartChatCommandUrl(legacyUrl), 'hello browser shell')
})

test('newtab start-chat command URL builder escapes the prompt', () => {
  assert.equal(
    buildStartChatCommandUrl('hello browser shell'),
    'browser-shell://chat/?startChat=1&prompt=hello+browser+shell',
  )
})

test('newtab start-chat parser ignores unrelated URLs', () => {
  assert.equal(parseNewtabStartChatCommandUrl('browser-shell://chat/other?prompt=x'), null)
  assert.equal(parseNewtabStartChatCommandUrl('browser-shell://newtab/other?prompt=x'), null)
  assert.equal(parseNewtabStartChatCommandUrl('https://example.com'), null)
})

test('newtab start-chat hash parser extracts the prompt from same-page fallback URLs', () => {
  const url = 'browser-shell://chat/#start-chat-123?prompt=hello%20fallback&htmlContent=%3Cp%3Ehello%20fallback%3C%2Fp%3E'
  assert.equal(parseNewtabStartChatHashCommandUrl(url), 'hello fallback')
  assert.equal(parseNewtabStartChatHtmlContentFromHashUrl(url), '<p>hello fallback</p>')
  assert.equal(parseNewtabStartChatHashCommandUrl('browser-shell://newtab/#start-chat-123?prompt=legacy'), 'legacy')
  assert.equal(parseNewtabStartChatHashCommandUrl('browser-shell://newtab/#attach-project-123'), null)
  assert.equal(parseNewtabStartChatHashCommandUrl('https://example.com/#start-chat-123?prompt=x'), null)
})

test('newtab start-chat hash parser carries runtime settings', () => {
  const url = [
    'browser-shell://chat/#start-chat-123?prompt=hello',
    'provider=pi',
    'model=openai-codex%2Fgpt-5.5',
    'intelligenceLevel=xhigh',
    'speed=fast',
    'permissionMode=ask',
    'chatMode=plan',
  ].join('&')
  assert.deepEqual(parseNewtabStartChatRuntimeFromHashUrl(url), {
    provider: 'pi',
    model: 'openai-codex/gpt-5.5',
    intelligenceLevel: 'xhigh',
    speed: 'fast',
    permissionMode: 'ask',
    chatMode: 'plan',
  })
})

test('newtab start-chat posts through the typed bridge with hash fallback', () => {
  const posted: Array<{ channel: string; payload: unknown }> = []
  const previousWindow = (globalThis as typeof globalThis & { window?: unknown }).window
  let hash = ''
  let replaced = false

  ;(globalThis as typeof globalThis & { window?: unknown }).window = {
    location: {
      set hash(next: string) {
        hash = next
      },
      get hash() {
        return hash
      },
      replace: () => {
        replaced = true
      },
    },
  }

  try {
    sendNewtabStartChat((channel, payload) => posted.push({ channel, payload }), 'hello', {
      provider: 'pi',
      model: 'openai-codex/gpt-5.5',
      intelligenceLevel: 'xhigh',
      speed: 'fast',
      permissionMode: 'ask',
      chatMode: 'plan',
    })
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as typeof globalThis & { window?: unknown }).window
    } else {
      ;(globalThis as typeof globalThis & { window?: unknown }).window = previousWindow
    }
  }

  assert.deepEqual(posted, [
    {
      channel: 'newtab:start-chat',
      payload: {
        prompt: 'hello',
        runtime: {
          provider: 'pi',
          model: 'openai-codex/gpt-5.5',
          intelligenceLevel: 'xhigh',
          speed: 'fast',
          permissionMode: 'ask',
          chatMode: 'plan',
        },
      },
    },
  ])
  assert.match(
    hash,
    /^start-chat-\d+\?prompt=hello&provider=pi&model=openai-codex%2Fgpt-5\.5&intelligenceLevel=xhigh&speed=fast&permissionMode=ask&chatMode=plan$/,
  )
  assert.equal(replaced, false)
})

test('newtab start-chat can carry selected skill mention contexts', () => {
  const posted: Array<{ channel: string; payload: unknown }> = []
  const previousWindow = (globalThis as typeof globalThis & { window?: unknown }).window
  ;(globalThis as typeof globalThis & { window?: unknown }).window = {
    location: { hash: '', assign: () => {}, replace: () => {} },
  }

  try {
    sendNewtabStartChat(
      (channel, payload) => posted.push({ channel, payload }),
      'fix this layout',
      undefined,
      [{ path: 'skill', id: 'visual-debug', label: 'visual-debug', commandId: 'visual-debug', kind: 'skill' }],
      '<p>fix this <span data-type="mention" data-path="skill">visual-debug</span> layout</p>',
    )
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as typeof globalThis & { window?: unknown }).window
    } else {
      ;(globalThis as typeof globalThis & { window?: unknown }).window = previousWindow
    }
  }

  assert.deepEqual(posted, [
    {
      channel: 'newtab:start-chat',
      payload: {
        prompt: 'fix this layout',
        mentionContexts: [
          { path: 'skill', id: 'visual-debug', label: 'visual-debug', commandId: 'visual-debug', kind: 'skill' },
        ],
        htmlContent: '<p>fix this <span data-type="mention" data-path="skill">visual-debug</span> layout</p>',
      },
    },
  ])
})

test('newtab default-browser prompt uses typed bridge commands', async () => {
  const posted: Array<{ channel: string; payload: unknown }> = []
  const pageSource = await readFile(newtabPagePath, 'utf8')
  const commandHandlerSource = await readFile(commandHandlersPath, 'utf8')
  const runtimeSource = await readFile(contentViewRuntimePath, 'utf8')

  sendNewtabDefaultBrowserStatusRequest((channel, payload) => posted.push({ channel, payload }))
  sendNewtabSetDefaultBrowser((channel, payload) => posted.push({ channel, payload }))

  assert.deepEqual(posted, [
    { channel: 'newtab:default-browser-status-request', payload: {} },
    { channel: 'newtab:set-default-browser', payload: {} },
  ])
  assert.match(pageSource, /newtab-default-browser-prompt/, 'newtab should render the bottom default-browser prompt')
  assert.match(pageSource, /Make Sol your default browser/, 'prompt should clearly describe the default-browser action')
  assert.match(
    pageSource,
    /useState<DefaultBrowserPromptState>\('visible'\)/,
    'prompt should render by default instead of waiting forever on a bridge response',
  )
  assert.match(pageSource, /sendNewtabSetDefaultBrowser\(post\)/, 'prompt action should request the host action')
  assert.match(
    commandHandlerSource,
    /fanOutInternalPageMessage\(typed, 'newtab:default-browser-status'/,
    'host should report default-browser status back to the page',
  )
  assert.match(
    runtimeSource,
    /onSetDefaultBrowser: \(\) => window\.browserShell\.setDefaultBrowser\(\)/,
    'newtab command handler should call the main-process default-browser API',
  )
})

test('newtab skill mentions use the shared TipTap inline mention model', async () => {
  const source = await readFile(newtabPagePath, 'utf8')

  assert.match(source, /<TipTapEditor/, 'newtab composer should use the shared TipTap editor')
  assert.match(
    source,
    /createSkillSlashCommandSuggestion/,
    'newtab slash skills should be inserted through the shared skill suggestion command',
  )
  assert.match(
    source,
    /extractMentionContextsFromJSON/,
    'newtab submit should extract mention contexts from the TipTap document',
  )
  assert.match(
    source,
    /editor\?\.getHTML\(\)/,
    'newtab submit should preserve TipTap HTML so seeded user bubbles render mention chips',
  )
  assert.doesNotMatch(
    source,
    /newtab-skill-chip|selectedSkills|activeSkillQueryFor/,
    'newtab skills should not be managed as separate flex chips outside the editable document',
  )
})

test('newtab composer has the same file drop affordance as chat inputs', async () => {
  const source = await readFile(newtabPagePath, 'utf8')
  const styles = await readFile(browserShellStylesPath, 'utf8')

  assert.match(source, /dragEventContainsFiles/, 'newtab drag state should accept OS file drags')
  assert.match(source, /data-newtab-file-drop-active/, 'newtab should mark the active file drop target')
  assert.match(source, /data-newtab-file-drop-indicator/, 'newtab should render a dedicated drop indicator')
  assert.match(source, /newtab-card--file-drag-over/, 'newtab should style only the input card while dragging')
  assert.match(source, /newtab-composer-shell--drag-over/, 'newtab should replace the composer shell while dragging')
  assert.match(source, /Drop files here to attach/, 'newtab drop copy should match the chat composer')
  assert.match(source, /ImagePreviewCard/, 'dropped screenshots should render the same image cards as chat input')
  assert.match(source, /PageReferenceCard/, 'dialog-selected files without previews should still render as cards')
  assert.match(source, /data-newtab-attachment-cards/, 'newtab should render attached files in a card strip')
  assert.match(source, /createAttachedFilesFromDrop/, 'dropped screenshot files should attach to composer state')
  assert.match(source, /removeAttachedFile/, 'newtab attachment cards should be removable')
  assert.doesNotMatch(source, /file\{attachedFiles\.length === 1/, 'newtab should not collapse attachments into a count pill')

  const dropMarkerIndex = source.indexOf('data-newtab-file-drop-active')
  const bottomStripIndex = source.indexOf('<div className="newtab-controls">')
  assert.ok(dropMarkerIndex > -1 && bottomStripIndex > -1 && dropMarkerIndex < bottomStripIndex)

  assert.match(styles, /\.newtab-composer-shell\s*\{[^}]*display: flex/)
  assert.match(styles, /\.newtab-composer-shell\s*\{[^}]*background: var\(--newtab-card-bg\)/)
  assert.match(styles, /\.newtab-composer-shell\s*\{[^}]*min-height: 106px/)
  assert.match(styles, /\.newtab-card--has-attachments \.newtab-composer-shell\s*\{[^}]*min-height: 178px/)
  assert.match(styles, /\.newtab-composer-shell--drag-over\s*\{[^}]*border: 2px dashed/)
  assert.match(styles, /\.newtab-tiptap-editor\s*\{[^}]*overflow-wrap: anywhere/)
  assert.doesNotMatch(styles, /\.newtab-card::before\s*\{[^}]*height: 106px/)
  assert.match(styles, /\.newtab-composer-shell--drag-over/)
  assert.match(styles, /\.newtab-attachment-strip/)
  assert.match(styles, /\.newtab-drop-target/)
})

test('legacy start-chat command URLs are consumed as replace navigations', async () => {
  const source = await readFile(commandHandlersPath, 'utf8')

  assert.match(
    source,
    /navigationMode: options\?\.source === 'navigation' \? 'push' : 'replace'/,
  )
  assert.match(
    source,
    /if \(prompt && rawUrl\) \{\s*return true\s*\}/,
    'already-handled start-chat command URLs should stay consumed',
  )
  assert.match(
    source,
    /shouldSkipDuplicateMessage\('newtab:start-chat', payload\)/,
    'replace-command fallback should not double-open if typed bridge delivery starts working',
  )
})

test('start-chat command navigations are intercepted before chrome-error commits', async () => {
  const commandHandlerSource = await readFile(commandHandlersPath, 'utf8')
  const runtimeSource = await readFile(contentViewRuntimePath, 'utf8')

  assert.match(
    runtimeSource,
    /addEventListener\('will-navigate', handleWillNavigate\)/,
    'contentview command navigations should be observed before failed navigation commits',
  )
  assert.match(
    runtimeSource,
    /observeStateUrl\(rawUrl, \{ source: 'navigation' \}\)/,
    'will-navigate should mark command URLs as navigation-sourced',
  )
  assert.match(
    runtimeSource,
    /typedEvent\.preventDefault\?\.\(\)/,
    'handled command URLs should cancel the native navigation',
  )
  assert.match(
    commandHandlerSource,
    /navigationMode: options\?\.source === 'navigation' \? 'push' : 'replace'/,
    'intercepted newtab clicks should push the chat tab so Back returns to newtab',
  )
})

test('newtab page messages are consumed from the bound contentview element', async () => {
  const commandHandlerSource = await readFile(commandHandlersPath, 'utf8')
  const runtimeSource = await readFile(contentViewRuntimePath, 'utf8')

  assert.match(
    commandHandlerSource,
    /handlePageMessage\(channel: string, payload: unknown\): boolean/,
    'newtab command handlers should expose a direct page-message consumer',
  )
  assert.match(
    runtimeSource,
    /addEventListener\('internal-page-message', handleInternalPageMessage\)/,
    'the active contentview should listen for page bridge events directly',
  )
  assert.match(
    runtimeSource,
    /handlePageMessage\(channel, payload\)/,
    'contentview page messages should flow through the same deduped command handlers',
  )
})

test('start-chat submissions replace the empty start page with the conversation URL', async () => {
  const source = await readFile(commandHandlersPath, 'utf8')

  assert.match(
    source,
    /handleStartChat[\s\S]*navigationMode: 'replace'/,
    'typed Enter submit should replace the empty chat start URL',
  )
  assert.match(
    source,
    /parseNewtabStartChatHashCommandUrl\(rawUrl\)[\s\S]*navigationMode: 'replace'/,
    'same-page hash fallback should match typed Enter submit semantics',
  )
})

test('start-chat hash fallback is consumed with duplicate suppression', async () => {
  const source = await readFile(commandHandlersPath, 'utf8')

  assert.match(
    source,
    /parseNewtabStartChatHashCommandUrl\(rawUrl\)/,
    'host should observe same-page start-chat hash fallback URLs',
  )
  assert.match(
    source,
    /shouldSkipDuplicateMessage\('newtab:start-chat', payload\)/,
    'hash fallback should not double-open if typed bridge delivery starts working',
  )
  assert.match(
    source,
    /htmlContent: hashHtmlContent/,
    'hash fallback should forward TipTap HTML when it is available',
  )
})

test('newtab start-chat opens the current tab chat route', async () => {
  const source = await readFile(tabsContextPath, 'utf8')

  assert.match(
    source,
    /useNewtabStartChatSubscription\(openChatInCurrentTab\)/,
    'newtab suggestions should route to the current-tab full chat surface',
  )
})
