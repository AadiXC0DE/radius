/**
 * Pure helpers for merging the chat-input attachment feature consumed by
 * `BrowserShellChatComposer`. The composer overlays an auto-attached
 * "current tab" page card and per-mention page cards on top of the base
 * image-attachment feature, with `onRemove` dispatching to the right sink
 * based on the attachment id prefix.
 *
 * Kept here so the merge order and routing behaviour are unit-testable
 * without rendering the composer.
 */

export interface AttachmentItemLike {
  id: string
}

export interface AttachmentFeatureLike<TItem extends AttachmentItemLike> {
  items: TItem[]
  onRemove?: (id: string) => void
}

/**
 * `baseFeature` accepts `false`/undefined too so callers passing the raw
 * `buildChatInputAttachmentFeature` return value (which uses `false` as the
 * "image attachments disabled" sentinel) don't have to pre-coerce.
 */
type BaseFeatureInput<TItem extends AttachmentItemLike> =
  | AttachmentFeatureLike<TItem>
  | false
  | undefined

interface MergeAttachmentItemsArgs<TItem extends AttachmentItemLike> {
  baseFeature: BaseFeatureInput<TItem>
  currentTabPageItem: TItem | null
  currentTabPageItems?: readonly TItem[]
  mentionedTabPageItems: readonly TItem[]
  isCurrentTabAttachmentId: (id: string) => boolean
  isMentionedTabAttachmentId: (id: string) => boolean
  onRemoveCurrentTab: (id: string) => void
  onRemoveMentionedTab: (id: string) => void
}

interface MergedAttachmentResult<TItem extends AttachmentItemLike> {
  items: TItem[]
  onRemove: (id: string) => void
}

/**
 * Merge the auto-attached page items in front of the base image-attachment
 * items and return a new feature with a routing `onRemove`. When there is no
 * base feature AND no page items to overlay, returns the input `baseFeature`
 * unchanged — preserves the `false`/undefined sentinel the consumer uses to
 * disable the attachments slot in `ChatInput`.
 */
export function mergeAttachmentItems<TItem extends AttachmentItemLike>(
  args: MergeAttachmentItemsArgs<TItem>,
):
  | AttachmentFeatureLike<TItem>
  | MergedAttachmentResult<TItem>
  | false
  | undefined {
  const {
    baseFeature,
    currentTabPageItem,
    currentTabPageItems,
    mentionedTabPageItems,
    isCurrentTabAttachmentId,
    isMentionedTabAttachmentId,
    onRemoveCurrentTab,
    onRemoveMentionedTab,
  } = args

  const currentPageItems = currentTabPageItems ?? (currentTabPageItem ? [currentTabPageItem] : [])
  if (!baseFeature && currentPageItems.length === 0 && mentionedTabPageItems.length === 0) {
    return baseFeature
  }

  const baseItems = baseFeature ? baseFeature.items : []
  const pageItems = [...currentPageItems, ...mentionedTabPageItems]
  const items: TItem[] = [...pageItems, ...baseItems]

  const baseOnRemove = baseFeature ? baseFeature.onRemove : undefined
  const onRemove = (id: string): void => {
    if (isCurrentTabAttachmentId(id)) {
      onRemoveCurrentTab(id)
      return
    }
    if (isMentionedTabAttachmentId(id)) {
      onRemoveMentionedTab(id)
      return
    }
    baseOnRemove?.(id)
  }

  if (baseFeature) {
    return { ...baseFeature, items, onRemove }
  }
  return { items, onRemove }
}
