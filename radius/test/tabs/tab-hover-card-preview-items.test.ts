import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildRadiusCoreChatPageUrl,
} from '../../src/shared/chat/chat-url.ts'
import {
  buildRadiusCoreProjectGitDiffPageUrl,
  buildRadiusCoreProjectSettingsPageUrl,
} from '../../src/shared/internal-pages/urls.ts'
import {
  buildTabHoverCardPreviewItems,
  getTabHoverCardDisplayHost,
} from '../../src/renderer/features/tabs/lib/tab-hover-card-preview-items.ts'
import {
  buildChatHoverPreviewText,
} from '../../src/renderer/features/tabs/lib/chat-hover-preview-text.ts'
import {
  normalizeTabHoverCardPreviewItemsForNative,
} from '../../src/renderer/features/tabs/hooks/use-tab-hover-card.ts'
import type { AgentRunEntry, ToolItem } from '@inspector/chat-core'
import type { ChatMessage } from '@inspector/contracts'

test('buildTabHoverCardPreviewItems shows only colored diff stats for diff tabs', () => {
  const url = buildRadiusCoreProjectGitDiffPageUrl({
    projectPath: '/Users/alice/work/inspector-monorepo',
    projectLabel: 'Radius',
    mode: 'branch',
    baseBranch: 'main',
    turnFiles: [
      { path: 'src/a.ts', additions: 12, deletions: 2 },
      { path: 'src/b.ts', additions: 3, deletions: 1 },
    ],
  })

  assert.deepEqual(buildTabHoverCardPreviewItems([{ title: 'Diffs', url }]), [{
    title: '',
    url,
    host: '',
    diffStats: {
      additions: 15,
      deletions: 3,
    },
  }])
})

test('buildTabHoverCardPreviewItems prefers live diff stats over URL fallback', () => {
  const url = buildRadiusCoreProjectGitDiffPageUrl({
    projectPath: '/Users/alice/work/inspector-monorepo',
    projectLabel: 'Radius',
    mode: 'branch',
    baseBranch: 'main',
  })

  assert.deepEqual(buildTabHoverCardPreviewItems([{
    title: 'Diffs',
    url,
    diffStats: {
      additions: 42,
      deletions: 7,
    },
  }]), [{
    title: '',
    url,
    host: '',
    diffStats: {
      additions: 42,
      deletions: 7,
    },
  }])
})

test('buildTabHoverCardPreviewItems omits diff tabs without loaded stats', () => {
  const url = buildRadiusCoreProjectGitDiffPageUrl({
    projectPath: '/Users/alice/work/inspector-monorepo',
    projectLabel: 'Radius',
    mode: 'branch',
    baseBranch: 'main',
  })

  assert.equal(buildTabHoverCardPreviewItems([{ title: 'Diffs', url }]), undefined)
})

test('normalizeTabHoverCardPreviewItemsForNative preserves diff stats without title fallback', () => {
  assert.deepEqual(normalizeTabHoverCardPreviewItemsForNative([{
    title: '',
    url: 'radius://project-git/diff',
    host: '',
    diffStats: {
      additions: 8,
      deletions: 5,
    },
  }], {
    title: 'Fallback',
    url: 'https://example.com/',
    host: 'example.com',
  }), [{
    title: '',
    url: 'radius://project-git/diff',
    host: '',
    diffStats: {
      additions: 8,
      deletions: 5,
    },
  }])
})

test('buildTabHoverCardPreviewItems keeps ordinary split tab rows', () => {
  assert.deepEqual(
    buildTabHoverCardPreviewItems([
      { title: 'Example', url: 'https://example.com/' },
      { title: 'Docs', url: 'https://docs.example.com/' },
    ], { includeDefaultRows: true }),
    [
      { title: 'Example', url: 'https://example.com/' },
      { title: 'Docs', url: 'https://docs.example.com/' },
    ],
  )
})

test('buildTabHoverCardPreviewItems uses file paths for file tab metadata', () => {
  const fileTab = {
    displayTitle: 'setiFileIcon.tsx',
    displayTitleSource: 'file' as const,
    hoverPreviewText: 'packages/chat-ui/src/agent-items/setiFileIcon.tsx',
    title: 'files',
    url: 'radius://files/?path=%2FUsers%2Fdev%2Fwork%2Finspector%2Fpackages%2Fchat-ui%2Fsrc%2Fagent-items%2FsetiFileIcon.tsx',
  }

  assert.equal(
    getTabHoverCardDisplayHost(fileTab),
    'packages/chat-ui/src/agent-items/setiFileIcon.tsx',
  )
  assert.deepEqual(
    buildTabHoverCardPreviewItems([fileTab], { includeDefaultRows: true }),
    [{
      title: 'setiFileIcon.tsx',
      url: fileTab.url,
      host: 'packages/chat-ui/src/agent-items/setiFileIcon.tsx',
    }],
  )
})

test('buildTabHoverCardPreviewItems shows latest chat preview text', () => {
  const url = buildRadiusCoreChatPageUrl('chat-123')

  assert.deepEqual(buildTabHoverCardPreviewItems([{
    displayTitle: 'Pull Remote Check Electron Version',
    displayTitleSource: 'chat',
    faviconStatus: 'streaming',
    hoverPreviewText: 'Reading package.json',
    title: 'chat',
    url,
  }]), [{
    title: 'Pull Remote Check Electron Version',
    url,
    host: 'Reading package.json',
  }])
})

test('buildTabHoverCardPreviewItems leaves chat preview blank when no latest text exists', () => {
  const url = buildRadiusCoreChatPageUrl('chat-456')

  assert.deepEqual(buildTabHoverCardPreviewItems([{
    displayTitle: 'Review Diff',
    displayTitleSource: 'chat',
    faviconStatus: 'done',
    title: 'chat',
    url,
  }]), [{
    title: 'Review Diff',
    url,
    host: '',
  }])
})

test('buildTabHoverCardPreviewItems omits ordinary single tabs', () => {
  assert.equal(
    buildTabHoverCardPreviewItems([{ title: 'Example', url: 'https://example.com/' }]),
    undefined,
  )
})

test('buildTabHoverCardPreviewItems describes project settings with the project name', () => {
  const url = buildRadiusCoreProjectSettingsPageUrl({
    projectPath: '/Users/alice/work/inspector-monorepo',
    projectLabel: 'inspector-monorepo',
  })

  assert.deepEqual(buildTabHoverCardPreviewItems([{
    title: 'Project Settings',
    url,
  }]), [{
    title: 'Project Settings',
    url,
    host: 'inspector-monorepo',
  }])
})

test('buildChatHoverPreviewText prefers live tool calls while streaming', () => {
  const messages: ChatMessage[] = [{
    id: 'message-1',
    role: 'user',
    parts: [{ type: 'text', text: 'Check the Electron version' }],
  }]
  const tool: ToolItem = {
    kind: 'tool',
    key: 'tool-1',
    runId: 'run-1',
    callId: 'call-1',
    label: 'Reading',
    toolName: 'Read',
    status: 'started',
    tool: {
      kind: 'read',
      protocol: 'native',
      isExploreLike: true,
    },
    payload: {
      args: {
        path: 'package.json',
      },
    },
  }
  const agentRuns: AgentRunEntry[] = [{
    key: 'run-entry-1',
    turnIndex: 0,
    runId: 'run-1',
    items: [tool],
  }]

  assert.equal(
    buildChatHoverPreviewText({ messages, agentRuns, isStreaming: true }),
    'Reading package.json',
  )
})

test('buildChatHoverPreviewText prefers completed assistant text when idle', () => {
  const messages: ChatMessage[] = [
    {
      id: 'message-1',
      role: 'user',
      parts: [{ type: 'text', text: 'Review the diff' }],
    },
    {
      id: 'message-2',
      role: 'assistant',
      parts: [{ type: 'text', text: 'The diff is based on main and changes two files.' }],
    },
  ]
  const tool: ToolItem = {
    kind: 'tool',
    key: 'tool-1',
    runId: 'run-1',
    callId: 'call-1',
    label: 'Reading',
    toolName: 'Read',
    status: 'completed',
  }
  const agentRuns: AgentRunEntry[] = [{
    key: 'run-entry-1',
    turnIndex: 0,
    runId: 'run-1',
    items: [tool],
  }]

  assert.equal(
    buildChatHoverPreviewText({ messages, agentRuns, isStreaming: false }),
    'The diff is based on main and changes two files.',
  )
})
