import test from 'node:test'
import assert from 'node:assert/strict'

import {
  mergeAttachmentItems,
  type AttachmentFeatureLike,
  type AttachmentItemLike,
} from '../../src/renderer/features/chat/input/merge-attachment-items.ts'

interface Item extends AttachmentItemLike {
  label: string
}

const isCurrentTabAttachmentId = (id: string): boolean => id.startsWith('current-tab:')
const isMentionedTabAttachmentId = (id: string): boolean => id.startsWith('mentioned-tab:')

const IMAGE_ITEM: Item = { id: 'image:1', label: 'image' }
const PAGE_ITEM: Item = { id: 'current-tab:abc', label: 'page' }
const SECOND_PAGE_ITEM: Item = { id: 'current-tab:def', label: 'second-page' }
const MENTION_ITEM: Item = { id: 'mentioned-tab:tab:5', label: 'mention' }

function makeBase(
  items: Item[],
  onRemove: (id: string) => void = () => {},
): AttachmentFeatureLike<Item> {
  return { items, onRemove }
}

test('rebuilds the feature with a routing onRemove even when no page items overlay', () => {
  // Mirrors the pre-refactor behaviour: every render produces a fresh
  // feature object so the dispatched onRemove can route ids it does not
  // own back to the base sink.
  const base = makeBase([IMAGE_ITEM])
  const result = mergeAttachmentItems({
    baseFeature: base,
    currentTabPageItem: null,
    mentionedTabPageItems: [],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert.notEqual(result, base)
  assert(result && 'items' in result && result.items.length === 1)
})

test('returns false baseFeature unchanged when there are no page items overlay', () => {
  const result = mergeAttachmentItems({
    baseFeature: false,
    currentTabPageItem: null,
    mentionedTabPageItems: [],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert.equal(result, false)
})

test('returns undefined baseFeature unchanged when there are no page items overlay', () => {
  const result = mergeAttachmentItems({
    baseFeature: undefined,
    currentTabPageItem: null,
    mentionedTabPageItems: [],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert.equal(result, undefined)
})

test('merges current-tab item ahead of mentioned items, ahead of base items', () => {
  const result = mergeAttachmentItems({
    baseFeature: makeBase([IMAGE_ITEM]),
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert(result, 'merge returned a feature')
  assert.deepEqual(
    result!.items.map((item) => item.id),
    ['current-tab:abc', 'mentioned-tab:tab:5', 'image:1'],
  )
})

test('merges multiple current-tab items ahead of mentioned items, ahead of base items', () => {
  const result = mergeAttachmentItems({
    baseFeature: makeBase([IMAGE_ITEM]),
    currentTabPageItem: PAGE_ITEM,
    currentTabPageItems: [PAGE_ITEM, SECOND_PAGE_ITEM],
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert(result, 'merge returned a feature')
  assert.deepEqual(
    result!.items.map((item) => item.id),
    ['current-tab:abc', 'current-tab:def', 'mentioned-tab:tab:5', 'image:1'],
  )
})

test('produces a synthetic feature when there is no base but page items exist', () => {
  const result = mergeAttachmentItems({
    baseFeature: false,
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert(result && 'items' in result, 'expected synthetic feature')
  assert.deepEqual(
    result.items.map((item) => item.id),
    ['current-tab:abc', 'mentioned-tab:tab:5'],
  )
})

test('omits the current-tab slot when only mentioned items exist', () => {
  const result = mergeAttachmentItems({
    baseFeature: false,
    currentTabPageItem: null,
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert(result && 'items' in result, 'expected synthetic feature for mention-only case')
  assert.deepEqual(
    result.items.map((item) => item.id),
    ['mentioned-tab:tab:5'],
  )
})

test('onRemove dispatches current-tab ids to the page-card sink', () => {
  const calls: string[] = []
  const result = mergeAttachmentItems({
    baseFeature: makeBase([IMAGE_ITEM], (id) => calls.push(`base:${id}`)),
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => calls.push('current-tab'),
    onRemoveMentionedTab: (id) => calls.push(`mention:${id}`),
  })
  assert(result && 'onRemove' in result && result.onRemove)
  result.onRemove!('current-tab:abc')
  assert.deepEqual(calls, ['current-tab'])
})

test('onRemove dispatches mentioned-tab ids to the editor delete sink', () => {
  const calls: string[] = []
  const result = mergeAttachmentItems({
    baseFeature: makeBase([IMAGE_ITEM], (id) => calls.push(`base:${id}`)),
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [MENTION_ITEM],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => calls.push('current-tab'),
    onRemoveMentionedTab: (id) => calls.push(`mention:${id}`),
  })
  assert(result && 'onRemove' in result && result.onRemove)
  result.onRemove!('mentioned-tab:tab:5')
  assert.deepEqual(calls, ['mention:mentioned-tab:tab:5'])
})

test('onRemove falls through to baseFeature.onRemove for image ids', () => {
  const calls: string[] = []
  const result = mergeAttachmentItems({
    baseFeature: makeBase([IMAGE_ITEM], (id) => calls.push(`base:${id}`)),
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => calls.push('current-tab'),
    onRemoveMentionedTab: () => calls.push('mention'),
  })
  assert(result && 'onRemove' in result && result.onRemove)
  result.onRemove!('image:1')
  assert.deepEqual(calls, ['base:image:1'])
})

test('onRemove ignores unknown image ids when baseFeature has no onRemove', () => {
  const result = mergeAttachmentItems({
    baseFeature: { items: [IMAGE_ITEM] },
    currentTabPageItem: PAGE_ITEM,
    mentionedTabPageItems: [],
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab: () => {},
    onRemoveMentionedTab: () => {},
  })
  assert(result && 'onRemove' in result && result.onRemove)
  // Should not throw.
  result.onRemove!('image:1')
})
