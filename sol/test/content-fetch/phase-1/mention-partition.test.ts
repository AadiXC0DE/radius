import test from 'node:test'
import assert from 'node:assert/strict'

import {
  descriptorToTabAttachment,
  extractMentionContextsFromJSON,
  partitionMentionContexts,
} from '../../../src/renderer/features/chat/input/browser-shell-mention-context.ts'
import {
  BROWSER_SHELL_MENTION_PATHS,
  TAB_ATTACHMENT_MENTION_PATHS,
  mentionKindForPath,
} from '../../../src/renderer/features/chat/input/browser-shell-mention-paths.ts'

test('mention path map covers tab-group + all-tabs in NON_FILESYSTEM and TAB_ATTACHMENT sets', () => {
  for (const path of [
    BROWSER_SHELL_MENTION_PATHS.browserTab,
    BROWSER_SHELL_MENTION_PATHS.tabGroup,
    BROWSER_SHELL_MENTION_PATHS.allTabs,
  ]) {
    assert.ok(TAB_ATTACHMENT_MENTION_PATHS.has(path), `missing tab path ${path}`)
  }
  assert.equal(mentionKindForPath('browser-tab'), 'browser-tab')
  assert.equal(mentionKindForPath('tab-group'), 'tab-group')
  assert.equal(mentionKindForPath('all-tabs'), 'all-tabs')
  assert.equal(mentionKindForPath('skill'), 'skill')
  assert.equal(mentionKindForPath('src/foo.ts'), 'file')
})

test('partitionMentionContexts separates file / tab / skill mentions', () => {
  const descriptors = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'mention',
            attrs: { id: 'tab:9', label: 'TS Docs', path: 'browser-tab', url: 'https://x' },
          },
          {
            type: 'mention',
            attrs: { id: 'all', label: 'All open tabs', path: 'all-tabs' },
          },
          {
            type: 'mention',
            attrs: { id: 'src/index.ts', label: 'index.ts', path: 'src/index.ts' },
          },
          {
            type: 'mention',
            attrs: { id: 'visual-debug', label: '/visual-debug', path: 'skill', commandId: 'visual-debug' },
          },
        ],
      },
    ],
  })

  const { fileMentions, tabMentions, skillMentions } = partitionMentionContexts(descriptors)
  assert.equal(fileMentions.length, 1)
  assert.equal(fileMentions[0]?.path, 'src/index.ts')
  assert.equal(tabMentions.length, 2)
  assert.deepEqual(
    tabMentions.map((m) => m.path).sort(),
    ['all-tabs', 'browser-tab'],
  )
  assert.equal(skillMentions.length, 1)
  assert.equal(skillMentions[0]?.commandId, 'visual-debug')
})

test('descriptorToTabAttachment wraps a single browser-tab mention with its tabId', () => {
  const descriptors = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'mention',
            attrs: {
              id: 'tab:42',
              tabId: 'tab:42',
              kind: 'browser-tab',
              label: 'GitHub Issue',
              path: 'browser-tab',
              url: 'https://github.com/foo/bar/issues/42',
              favicon: 'https://github.com/favicon.ico',
            },
          },
        ],
      },
    ],
  })
  const tabMention = descriptors[0]
  assert.ok(tabMention)
  const attachment = descriptorToTabAttachment(tabMention, {
    activeWindowId: 1,
    activePartition: 'persist:profile-a',
  })
  assert.ok(attachment)
  assert.equal(attachment.kind, 'browser-tab')
  assert.equal(attachment.tabId, 'tab:42')
  assert.deepEqual(attachment.tabIds, ['tab:42'])
  assert.equal(attachment.url, 'https://github.com/foo/bar/issues/42')
  assert.equal(attachment.favicon, 'https://github.com/favicon.ico')
  assert.equal(attachment.windowId, 1)
  assert.equal(attachment.partition, 'persist:profile-a')
})

test('descriptorToTabAttachment accepts explicit tabId metadata for browser-tab mentions', () => {
  const descriptors = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'mention',
            attrs: {
              id: 'tab:legacy',
              tabId: 'tab:77',
              kind: 'browser-tab',
              label: 'Explicit Tab',
              path: 'browser-tab',
              url: 'https://example.com/explicit',
            },
          },
        ],
      },
    ],
  })
  const attachment = descriptorToTabAttachment(descriptors[0])
  assert.ok(attachment)
  assert.equal(attachment.kind, 'browser-tab')
  assert.equal(attachment.tabId, 'tab:77')
  assert.deepEqual(attachment.tabIds, ['tab:77'])
  assert.equal(attachment.url, 'https://example.com/explicit')
})

test('descriptorToTabAttachment expands a tab-group via the caller-supplied callback', () => {
  const descriptors = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'mention',
            attrs: { id: 'group:split-1', label: 'This split', path: 'tab-group' },
          },
        ],
      },
    ],
  })
  const groupMention = descriptors[0]
  assert.ok(groupMention)
  const attachment = descriptorToTabAttachment(groupMention, {
    activeWindowId: 7,
    expandGroup: (descriptor) => {
      assert.equal(descriptor.id, 'group:split-1')
      return ['tab:1', 'tab:2']
    },
  })
  assert.ok(attachment)
  assert.equal(attachment.kind, 'tab-group')
  assert.deepEqual(attachment.tabIds, ['tab:1', 'tab:2'])
  assert.equal(attachment.windowId, 7)
})

test('descriptorToTabAttachment returns null for non-tab descriptors', () => {
  const descriptors = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: 'src/foo.ts', label: 'foo.ts', path: 'src/foo.ts' } },
        ],
      },
    ],
  })
  const fileMention = descriptors[0]
  assert.ok(fileMention)
  assert.equal(descriptorToTabAttachment(fileMention), null)
})
