import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSolCoreFileViewerPageUrl,
  buildSolCoreProjectGitDiffPageUrl,
  buildSolCoreProjectSettingsPageUrl,
  buildSolCoreTerminalPopoutPageUrl,
  CHROME_DOWNLOADS_URL,
  DOWNLOADS_URL,
  metadataWithSolCoreSurfaceInstanceForInternalPageUrl,
  NEWTAB_URL,
  parseFileViewerPageUrl,
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '../../src/shared/internal-pages/urls.ts'
import { buildSolCoreChatPageUrl } from '../../src/shared/chat/chat-url.ts'
import {
  buildSolCoreSurfaceUrl,
  readSolCoreSurfaceInstanceFromMetadata,
} from '../../src/shared/sol-core-surfaces'

test('default browser tab URL opens the Radius chat start page', () => {
  assert.equal(NEWTAB_URL, 'sol://chat/')
})

test('newtab aliases execute as the Radius Core chat start surface', () => {
  const solCoreChatUrl = buildSolCoreSurfaceUrl('chat')
  assert.equal(resolveInternalPageAlias('chrome://newtab'), solCoreChatUrl)
  assert.equal(resolveInternalPageAlias('chrome://new-tab-page/'), solCoreChatUrl)
  assert.equal(
    resolveInternalPageAlias('sol://newtab/?projectAttached=1#ready'),
    buildSolCoreSurfaceUrl('chat', {
      query: { projectAttached: '1' },
      hash: 'ready',
    }),
  )
  assert.equal(
    resolveInternalPageAlias('browser-shell://newtab/?projectAttached=1#ready'),
    buildSolCoreSurfaceUrl('chat', {
      query: { projectAttached: '1' },
      hash: 'ready',
    }),
  )
  assert.equal(toUserFacingInternalPageUrl(solCoreChatUrl), 'sol://chat/')
  assert.equal(toUserFacingInternalPageUrl(buildSolCoreSurfaceUrl('newtab')), 'sol://newtab/')
})

test('newtab command URLs execute on the Radius Core surface that owns their route', () => {
  assert.equal(
    resolveInternalPageAlias('sol://newtab/?startChat=1&prompt=hello'),
    buildSolCoreSurfaceUrl('chat', {
      query: { startChat: '1', prompt: 'hello' },
    }),
  )
  assert.equal(
    resolveInternalPageAlias('sol://chat/?startChat=1&prompt=hello'),
    buildSolCoreSurfaceUrl('chat', {
      query: { startChat: '1', prompt: 'hello' },
    }),
  )
  assert.equal(
    resolveInternalPageAlias('sol://chat/#start-chat-123?prompt=hello'),
    buildSolCoreSurfaceUrl('chat', {
      hash: 'start-chat-123?prompt=hello',
    }),
  )
})

test('chrome webui routes display as sol aliases while loading chrome internals', () => {
  assert.equal(resolveInternalPageAlias('sol://settings'), 'chrome://settings')
  assert.equal(resolveInternalPageAlias('sol://settings/security'), 'chrome://settings/security')
  assert.equal(resolveInternalPageAlias('sol://password-manager'), 'chrome://password-manager')
  assert.equal(resolveInternalPageAlias('sol://password-manager/'), 'chrome://password-manager/')
  assert.equal(resolveInternalPageAlias('sol://password-manager/passwords'), 'chrome://password-manager/passwords')
  assert.equal(resolveInternalPageAlias('sol://discards'), 'chrome://discards')
  assert.equal(resolveInternalPageAlias('sol://extensions/?id=abc'), 'chrome://extensions/?id=abc')
  assert.equal(toUserFacingInternalPageUrl('chrome://settings/security'), 'sol://settings/security')
  assert.equal(toUserFacingInternalPageUrl('chrome://password-manager'), 'sol://password-manager')
  assert.equal(toUserFacingInternalPageUrl('chrome://password-manager/passwords'), 'sol://password-manager/passwords')
  assert.equal(toUserFacingInternalPageUrl('chrome://discards'), 'sol://discards')
  assert.equal(toUserFacingInternalPageUrl('chrome://extensions/?id=abc'), 'sol://extensions/?id=abc')
  assert.equal(toUserFacingInternalPageUrl('chrome://history/'), 'sol://history/')
})

test('removed direct Radius pages fall back to Chrome-owned routes', () => {
  assert.equal(resolveInternalPageAlias('sol://editing-events'), 'chrome://editing-events')
  assert.equal(resolveInternalPageAlias('browser-shell://editing-events'), 'chrome://editing-events')
  assert.equal(resolveInternalPageAlias('sol://tab-tearout-debug'), 'chrome://tab-tearout-debug')
  assert.equal(resolveInternalPageAlias('browser-shell://tab-tearout-debug'), 'chrome://tab-tearout-debug')
  assert.equal(toUserFacingInternalPageUrl('browser-shell://chat/?id=abc'), 'sol://chat/?id=abc')
})

test('Radius Core surface aliases execute as WebUI resource pages and display as sol routes', () => {
  const chatUrl = buildSolCoreChatPageUrl('chat:abc')
  const terminalUrl = buildSolCoreTerminalPopoutPageUrl({
    scopeId: 'scope-1',
    conversationId: 'chat:abc',
    terminalInstanceId: 'terminal-1',
  })
  const diffsUrl = buildSolCoreProjectGitDiffPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    mode: 'branch',
    baseBranch: 'release/next',
  })
  const filesUrl = buildSolCoreFileViewerPageUrl({
    filePath: '/repo/app/page.jsx',
    line: 7,
  })
  const projectSettingsUrl = buildSolCoreProjectSettingsPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
  })

  assert.equal(resolveInternalPageAlias('sol://chat/?id=chat%3Aabc'), chatUrl)
  assert.equal(resolveInternalPageAlias('browser-shell://chat/?id=chat%3Aabc'), chatUrl)
  assert.equal(toUserFacingInternalPageUrl(chatUrl), 'sol://chat/?id=chat%3Aabc')

  assert.equal(
    resolveInternalPageAlias('sol://terminal/?scopeId=scope-1&conversationId=chat%3Aabc&terminalInstanceId=terminal-1'),
    terminalUrl,
  )
  assert.equal(
    toUserFacingInternalPageUrl(terminalUrl),
    'sol://terminal/?scopeId=scope-1&conversationId=chat%3Aabc&terminalInstanceId=terminal-1',
  )

  assert.equal(
    resolveInternalPageAlias('sol://diffs/?projectPath=%2Frepo%2Fapp&projectLabel=App'),
    'sol://diffs/?projectPath=%2Frepo%2Fapp&projectLabel=App',
  )
  assert.equal(
    toUserFacingInternalPageUrl(diffsUrl),
    'sol://diffs/?projectPath=%2Frepo%2Fapp&projectLabel=App&mode=branch&baseBranch=release%2Fnext',
  )
  assert.equal(
    resolveInternalPageAlias('sol://files/?path=%2Frepo%2Fapp%2Fpage.jsx&line=7'),
    filesUrl,
  )
  assert.equal(
    resolveInternalPageAlias('chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/repo/app/page.jsx:7'),
    filesUrl,
  )
  assert.equal(
    toUserFacingInternalPageUrl(filesUrl),
    'sol://files/?path=%2Frepo%2Fapp%2Fpage.jsx&line=7',
  )
  assert.equal(
    resolveInternalPageAlias('sol://project-settings/?projectPath=%2Frepo%2Fapp&projectLabel=App'),
    projectSettingsUrl,
  )
  assert.equal(
    toUserFacingInternalPageUrl(projectSettingsUrl),
    'sol://project-settings/?projectPath=%2Frepo%2Fapp&projectLabel=App',
  )
})

test('encoded absolute file paths decode once before file viewer routing', () => {
  const filesUrl = resolveInternalPageAlias(
    '/Users/dev/Desktop/Radius%20File%20Viewer%20Test%20Files/02-sample-image.png',
  )

  assert.doesNotMatch(filesUrl, /%2520/u)
  assert.deepEqual(parseFileViewerPageUrl(filesUrl), {
    filePath: '/Users/dev/Desktop/Radius File Viewer Test Files/02-sample-image.png',
    line: null,
    column: null,
    workspacePath: null,
  })

  const encodedColonUrl = resolveInternalPageAlias('/Users/dev/Desktop/recording%3A123')
  assert.deepEqual(parseFileViewerPageUrl(encodedColonUrl), {
    filePath: '/Users/dev/Desktop/recording:123',
    line: null,
    column: null,
    workspacePath: null,
  })

  const encodedColonWithLineUrl = resolveInternalPageAlias('/Users/dev/Desktop/recording%3A123:7')
  assert.deepEqual(parseFileViewerPageUrl(encodedColonWithLineUrl), {
    filePath: '/Users/dev/Desktop/recording:123',
    line: 7,
    column: null,
    workspacePath: null,
  })
})

test('Radius Core internal page metadata is stamped from user-facing aliases', () => {
  const metadata = metadataWithSolCoreSurfaceInstanceForInternalPageUrl(
    undefined,
    'sol://diffs/?projectPath=%2Frepo%2Fapp&projectLabel=App&mode=branch',
  )
  const instance = readSolCoreSurfaceInstanceFromMetadata(metadata)

  assert.equal(instance?.surfaceName, 'diffs')
  assert.equal(instance?.url, buildSolCoreProjectGitDiffPageUrl({
    projectPath: '/repo/app',
    projectLabel: 'App',
    mode: 'branch',
  }))
})

test('downloads stay on the Chrome-owned WebUI route', () => {
  assert.equal(CHROME_DOWNLOADS_URL, 'chrome://downloads')
  assert.equal(DOWNLOADS_URL, CHROME_DOWNLOADS_URL)
  assert.equal(resolveInternalPageAlias('chrome://downloads'), 'chrome://downloads')
  assert.equal(resolveInternalPageAlias('browser-shell://downloads/index.html'), 'chrome://downloads')
  assert.equal(resolveInternalPageAlias('sol://downloads'), 'chrome://downloads')
  assert.equal(toUserFacingInternalPageUrl('chrome://downloads'), 'chrome://downloads')
  assert.equal(toUserFacingInternalPageUrl('browser-shell://downloads/index.html'), 'chrome://downloads')
})
