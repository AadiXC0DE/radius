import * as React from 'react'
import {
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Globe2,
  LetterText as TextInitial,
  Maximize2,
  MousePointer2,
  Pencil,
  SquareTerminal,
} from 'lucide-react'

import { Button, cn } from '@inspector/ui'

import { ImagePreviewCard } from '../components/ImagePreviewCard'
import { ImagePreviewModal } from '../components/ImagePreviewModal'
import { FileAttachmentCard } from '../components/FileAttachmentCard'
import { ModelSelector } from '../composer/ModelSelector'
import { PageReferenceCard } from '../components/PageReferenceCard'
import { middleTruncateText, QuoteReferenceCard } from '../components/QuoteReferenceCard'
import { ProviderSelector } from '../composer/ProviderSelector'
import { TipTapEditor } from '../composer/TipTapEditor'
import { copyTextToClipboard } from '../helpers/copyTextToClipboard'

import { ConfirmResubmitDialog } from './ConfirmResubmitDialog'
import type { ExistingAttachmentEntry, UserMessageProps } from './UserMessage.types'
import { useUserMessageState } from './useUserMessageState'

const READ_ONLY_SENT_MESSAGE_LINE_HEIGHT_PX = 24
const COLLAPSED_SENT_MESSAGE_LINE_COUNT = 20
const COLLAPSED_SENT_MESSAGE_MAX_HEIGHT_PX =
  READ_ONLY_SENT_MESSAGE_LINE_HEIGHT_PX * COLLAPSED_SENT_MESSAGE_LINE_COUNT

const defaultResolveAttachmentUrl = (attachment: ExistingAttachmentEntry): string =>
  attachment.dataUrl ?? attachment.absolutePath ?? ''
const EMPTY_QUOTE_ATTACHMENTS: NonNullable<UserMessageProps['quoteAttachments']> = []

type SentAttachmentPreviewItem = {
  kind: 'image' | 'file' | 'page' | 'quote'
  id: string
  src?: string
  title: string
  subtitle: string
}

const SENT_ATTACHMENT_STACK_LAYOUTS = [
  { right: 0, top: 38, rotate: 0, scale: 1, opacity: 1 },
  { right: -8, top: 19, rotate: 3, scale: 0.92, opacity: 1 },
  { right: -14, top: 0, rotate: 8, scale: 0.84, opacity: 1 },
]

function renderPageReferenceIcon(reference: { favicon?: string; label: string }): React.ReactNode {
  if (reference.favicon) {
    return (
      <img
        src={reference.favicon}
        alt=""
        className="h-6 w-6 rounded-md"
        draggable={false}
      />
    )
  }
  return <Globe2 className="h-5 w-5 text-blue-500" />
}

function getSentAttachmentTitle(title: string | undefined): string {
  const trimmed = title?.trim()
  return trimmed || 'Attachment'
}

function isImageAttachmentLike(attachment: { attachmentKind?: string; mimeType?: string }): boolean {
  if (attachment.attachmentKind === 'file') return false
  if (attachment.attachmentKind === 'image') return true
  if (attachment.mimeType) return attachment.mimeType.startsWith('image/')
  return !attachment.attachmentKind
}

function SentAttachmentCard({
  item,
  className,
}: {
  item: SentAttachmentPreviewItem
  className?: string
}) {
  const [isModalOpen, setIsModalOpen] = React.useState(false)
  const isImage = item.kind === 'image'
  const thumbnail = isImage && item.src
    ? (
      <span
        className="h-full w-full bg-cover bg-center"
        aria-hidden="true"
        style={{ backgroundImage: `url("${item.src}")` }}
      />
    )
    : item.src
      ? (
        <span
          className="h-5 w-5 rounded-[4px] bg-cover bg-center"
          aria-hidden="true"
          style={{ backgroundImage: `url("${item.src}")` }}
        />
      )
      : <Globe2 className="h-5 w-5 text-blue-500" aria-hidden="true" />
  const content = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[7px] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.10)] dark:bg-neutral-900">
        {thumbnail}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[13px] font-medium leading-4 text-neutral-900 dark:text-neutral-100"
          title={item.title}
        >
          {item.title}
        </span>
        <span
          className="block truncate text-[13px] leading-4 text-neutral-500 dark:text-neutral-400"
          title={item.subtitle}
        >
          {item.subtitle}
        </span>
      </span>
    </>
  )

  if (item.kind === 'file' || item.kind === 'quote') {
    return (
      <FileAttachmentCard
        title={item.title}
        subtitle={item.subtitle}
        icon={item.kind === 'quote'
          ? <TextInitial className="h-4 w-4" strokeWidth={1.6} />
          : <FileText className="h-5 w-5" strokeWidth={1.8} />}
        elevation="sent"
        className={className}
      />
    )
  }

  return (
    <>
      {isImage ? (
        <button
          type="button"
          className={cn(
            'flex h-[54px] min-w-0 items-center gap-2 overflow-hidden rounded-[9px] bg-neutral-100/95 px-2 py-1.5 text-left shadow-[0_2px_8px_rgba(15,23,42,0.13)] ring-1 ring-black/[0.03] backdrop-blur-sm transition-colors hover:bg-neutral-200/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-neutral-800/95 dark:ring-white/[0.05] dark:hover:bg-neutral-700/95',
            className,
          )}
          data-prevent-edit="true"
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            setIsModalOpen(true)
          }}
          aria-label={`Preview ${item.title}`}
        >
          {content}
        </button>
      ) : (
        <div
          className={cn(
            'flex h-[54px] min-w-0 items-center gap-2 overflow-hidden rounded-[9px] bg-neutral-100/95 px-2 py-1.5 text-left shadow-[0_2px_8px_rgba(15,23,42,0.13)] ring-1 ring-black/[0.03] backdrop-blur-sm dark:bg-neutral-800/95 dark:ring-white/[0.05]',
            className,
          )}
          data-prevent-edit="true"
          aria-label={`Attached page ${item.title}`}
        >
          {content}
        </div>
      )}

      {isImage && item.src ? (
        <ImagePreviewModal
          open={isModalOpen}
          src={item.src}
          alt={item.title}
          onClose={() => setIsModalOpen(false)}
        />
      ) : null}
    </>
  )
}

function SentAttachmentPreview({
  items,
}: {
  items: SentAttachmentPreviewItem[]
}) {
  const [expanded, setExpanded] = React.useState(false)
  const [hoveredStackItemId, setHoveredStackItemId] = React.useState<string | null>(null)

  if (items.length === 0) return null

  if (items.length === 1) {
    return (
      <div className="mb-2 mr-0.5 flex w-[184px] max-w-full justify-end">
        <SentAttachmentCard item={items[0]} className="w-full" />
      </div>
    )
  }

  if (expanded) {
    return (
      <div className="mb-2 grid w-[min(100%,384px)] grid-cols-2 gap-2 self-end">
        {items.map((item, index) => {
          const shouldRightStackOddItem = items.length % 2 === 1 && index === items.length - 1
          return (
            <SentAttachmentCard
              key={item.id}
              item={item}
              className={cn('w-full', shouldRightStackOddItem && 'col-start-2')}
            />
          )
        })}
      </div>
    )
  }

  const visibleItems = items.slice(0, 3)
  const seeAllTop = visibleItems.length === 2 ? 6 : 0

  return (
    <div
      data-sent-attachment-stack="true"
      className="relative mb-2.5 h-[116px] w-[232px] max-w-full"
    >
      <button
        type="button"
        className="absolute right-2 inline-flex h-5 items-center gap-1 rounded-[7px] px-1 text-[10px] font-medium uppercase leading-none text-neutral-400 transition-colors hover:text-neutral-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300 dark:text-neutral-500 dark:hover:text-neutral-300 dark:focus-visible:ring-neutral-700"
        style={{ top: seeAllTop }}
        data-prevent-edit="true"
        aria-expanded={false}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setExpanded(true)
        }}
      >
        <span>See all</span>
        <Maximize2 className="size-2.5" aria-hidden="true" />
      </button>
      <div className="absolute right-0 top-6 h-[84px] w-full">
        {visibleItems.map((item, index) => {
          const layout = SENT_ATTACHMENT_STACK_LAYOUTS[index]
          const zIndex = visibleItems.length - index
          const isHoveredBehindCard = index > 0 && hoveredStackItemId === item.id
          const rotate = isHoveredBehindCard ? layout.rotate + 3 : layout.rotate
          const translateY = isHoveredBehindCard ? -3 : 0
          return (
            <div
              key={item.id}
              data-sent-attachment-item={item.kind}
              className="absolute w-[184px] transition-transform duration-150 ease-out"
              onMouseEnter={() => setHoveredStackItemId(item.id)}
              onMouseLeave={() => setHoveredStackItemId(null)}
              style={{
                right: layout.right,
                top: layout.top,
                zIndex,
                opacity: layout.opacity,
                transform: `translateY(${translateY}px) rotate(${rotate}deg) scale(${layout.scale})`,
                transformOrigin: 'center',
              }}
            >
              <SentAttachmentCard item={item} className="w-full" />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function formatSentTime(sentAt: Date | number | string | undefined): string | null {
  if (sentAt == null) return null
  const date = sentAt instanceof Date ? sentAt : new Date(sentAt)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function htmlToPlainText(html: string): string {
  if (typeof document === 'undefined') {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  const container = document.createElement('div')
  container.innerHTML = html
  return (container.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export const UserMessage: React.FC<UserMessageProps> = (props) => {
  const {
    text,
    className,
    visualStyle = 'default',
    enableEditing = true,
    contentAsHTML = false,
    workspacePath,
    onRequestElementSelector,
    isElementSelectorActive,
    onRequestScreenshotSelector,
    isScreenshotSelectorActive,
    consoleLogs,
    pageReferences = [],
    quoteAttachments = EMPTY_QUOTE_ATTACHMENTS,
    sentAt,
    copyText,
    getCopyText,
    messageKey,
    resolveAttachmentUrl = defaultResolveAttachmentUrl,
    endAdornment,
    renderProviderSelector,
    renderModelSelector,
    editorExtensions,
  } = props

  const {
    containerRef,
    editorRef,
    providerOptions,
    providerConnectionStatus,
    refreshConnectionStatus,
    modelOptions,
    provider,
    setProvider,
    model,
    setModel,
    isEditing,
    handleStartEditing,
    draftText,
    setDraftText,
    draftHTML,
    setDraftHTML,
    activeExistingAttachments,
    handleRemoveExistingAttachment,
    newAttachments,
    handleRemoveAttachment,
    hasAnyAttachments,
    isDragOver,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    sendDisabled,
    handleSubmitAttempt,
    showResubmitDialog,
    handleResubmitDialogAction,
    resubmitSkipConfirmation,
    handleResubmitSkipChange,
    handleRequestConsoleLogs,
    handleEditorKeyDown,
    shouldShowToolbar,
    shortProviderText,
  } = useUserMessageState(props)

  const hasEndAdornment = Boolean(endAdornment)
  const isInlineStart = visualStyle === 'inline-start'
  const isInlineReadOnly = isInlineStart && !isEditing
  const isReadOnlyClickable = enableEditing && !isEditing && !isInlineReadOnly
  const sentTimeLabel = React.useMemo(() => formatSentTime(sentAt), [sentAt])
  const [hasCopied, setHasCopied] = React.useState(false)
  const [isSentMessageExpanded, setIsSentMessageExpanded] = React.useState(false)
  const [canExpandSentMessage, setCanExpandSentMessage] = React.useState(false)
  const copyFeedbackTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    return () => {
      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current)
      }
    }
  }, [])

  const containerClasses = cn(
    isInlineStart
      ? cn(
          'relative w-full rounded-2xl',
          isEditing
            ? 'border border-[var(--chat-inline-bubble-border)] bg-[var(--chat-inline-bubble-bg)] px-4 py-2 text-(--chat-inline-bubble-text) shadow-[var(--chat-inline-bubble-shadow)]'
            : 'ml-auto w-fit max-w-[min(100%,36rem)] bg-[var(--chat-inline-bubble-read-bg)] px-4 py-2.5 text-left text-(--chat-inline-bubble-read-text) shadow-none',
        )
      : 'relative w-full self-start rounded-2xl border border-(--chat-message-border) bg-(--chat-message-bg) px-2 py-1.5 text-(--chat-message-text) shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]',
    isDragOver && 'border-[rgb(96_165_250)]',
  )
  const toolbarButtonClassName =
    'size-8 text-(--chat-toolbar-icon) hover:bg-transparent hover:text-(--chat-toolbar-icon-hover) transition-none'
  const sendButtonClassName =
    'size-8 rounded-full bg-(--chat-input-send-bg) text-(--chat-input-send-fg) hover:bg-(--chat-input-send-bg-hover) transition-none'
  const inlineActionButtonClassName =
    'inline-flex size-6 items-center justify-center rounded-[9px] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200'
  const inlineActionIconClassName = 'size-3.5 translate-y-[0.5px]'
  const shouldRenderRuntimeSelectors = shouldShowToolbar && !isEditing
  const hasPageReferences = pageReferences.length > 0
  const shouldRenderReadOnlyAttachmentPreview = isInlineReadOnly
    && (hasAnyAttachments || hasPageReferences || quoteAttachments.length > 0)
  const sentAttachmentPreviewItems = React.useMemo<SentAttachmentPreviewItem[]>(
    () => [
      ...quoteAttachments.map((attachment) => ({
        id: attachment.id,
        kind: 'quote' as const,
        title: middleTruncateText(attachment.text),
        subtitle: 'Selected Text',
      })),
      ...pageReferences.map((reference) => ({
        id: reference.id,
        kind: 'page' as const,
        src: reference.favicon,
        title: getSentAttachmentTitle(reference.label),
        subtitle: reference.url ?? reference.path,
      })),
      ...activeExistingAttachments.map((attachment) => {
        const isImage = isImageAttachmentLike(attachment)
        return {
          kind: isImage ? 'image' as const : 'file' as const,
          id: attachment.id,
          src: resolveAttachmentUrl(attachment),
          title: getSentAttachmentTitle(attachment.originalName),
          subtitle: isImage ? 'Image attachment' : 'File attachment',
        }
      }),
      ...newAttachments.map((attachment) => {
        const isImage = isImageAttachmentLike(attachment)
        return {
          kind: isImage ? 'image' as const : 'file' as const,
          id: attachment.id,
          src: attachment.previewUrl ?? '',
          title: getSentAttachmentTitle(attachment.originalName),
          subtitle: isImage ? 'Image attachment' : 'File attachment',
        }
      }),
    ],
    [activeExistingAttachments, newAttachments, pageReferences, quoteAttachments, resolveAttachmentUrl],
  )
  const sentAttachmentPreviewKey =
    `${messageKey ?? ''}:${sentAttachmentPreviewItems.map((item) => item.id).join(',')}`

  // Collapse long sent messages; the editor owns measurement (it owns the DOM) and
  // reports overflow back here so we only keep the show-more affordance as policy.
  React.useLayoutEffect(() => {
    setIsSentMessageExpanded(false)
  }, [contentAsHTML, text])

  const handleSentMessageOverflowChange = React.useCallback((overflowing: boolean) => {
    setCanExpandSentMessage(overflowing)
  }, [])

  const handleCopyMessage = React.useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const providedCopyText = copyText ?? getCopyText?.()
      const nextCopyText = providedCopyText?.trim() || editorRef.current?.getText().trim() || (contentAsHTML ? htmlToPlainText(text) : text)
      if (!nextCopyText) return
      if (!await copyTextToClipboard(nextCopyText)) return
      setHasCopied(true)
      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current)
      }
      copyFeedbackTimeoutRef.current = setTimeout(() => {
        setHasCopied(false)
        copyFeedbackTimeoutRef.current = null
      }, 1500)
    },
    [contentAsHTML, copyText, editorRef, getCopyText, text],
  )

  let providerSelectorNode: React.ReactNode = null
  if (shouldRenderRuntimeSelectors) {
    providerSelectorNode = renderProviderSelector
      ? renderProviderSelector({
          value: provider,
          onChange: setProvider,
          disabled: !isEditing,
          options: providerOptions,
          connectionStatus: providerConnectionStatus,
          onBeforeOpen: refreshConnectionStatus,
          shortText: shortProviderText,
        })
      : (
        <ProviderSelector
          value={provider}
          options={providerOptions}
          connectionStatus={providerConnectionStatus}
          onBeforeOpen={refreshConnectionStatus}
          disabled={!isEditing}
          openDirection="down"
          shortText={shortProviderText}
          onChange={setProvider}
        />
      )
  }

  let modelSelectorNode: React.ReactNode = null
  if (shouldRenderRuntimeSelectors) {
    modelSelectorNode = renderModelSelector
      ? renderModelSelector({
          value: model,
          onChange: setModel,
          disabled: !isEditing,
          options: modelOptions,
        })
      : (
        <ModelSelector
          value={model}
          options={modelOptions}
          disabled={!isEditing}
          openDirection="down"
          onChange={setModel}
        />
      )
  }

  return (
    <>
      <div
        className={cn(
          className,
          'group/user-message',
          isInlineReadOnly && 'flex flex-col items-end',
          isReadOnlyClickable && 'cursor-pointer',
        )}
        onClick={
          isReadOnlyClickable
            ? (event) => handleStartEditing(event as React.MouseEvent<HTMLDivElement>)
            : undefined
        }
        onKeyDown={
          isReadOnlyClickable
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  handleStartEditing(event as unknown as React.MouseEvent<HTMLDivElement>)
                }
              }
            : undefined
        }
        role={isReadOnlyClickable ? 'button' : undefined}
        tabIndex={isReadOnlyClickable ? 0 : undefined}
      >
        {shouldRenderReadOnlyAttachmentPreview ? (
          <SentAttachmentPreview
            key={sentAttachmentPreviewKey}
            items={sentAttachmentPreviewItems}
          />
        ) : null}

        <div
          ref={containerRef}
          className={containerClasses}
          data-chat-user-message-bubble={isInlineStart ? 'true' : undefined}
          onDragEnter={isEditing ? handleDragEnter : undefined}
          onDragOver={isEditing ? handleDragOver : undefined}
          onDragLeave={isEditing ? handleDragLeave : undefined}
          onDrop={isEditing ? handleDrop : undefined}
        >
          {/* endAdornment is rendered raw so the host owns positioning.
              The container is `relative`, so absolute positioning targets it. */}
          {endAdornment}

          <div
            className={cn(
              'user-message-editor flex flex-col gap-1',
              !isEditing && visualStyle !== 'inline-start' && 'pr-2',
              hasEndAdornment && 'pr-8',
            )}
          >
            {!isInlineReadOnly && quoteAttachments.length > 0 ? (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible px-1 pt-1 scrollbar-hide">
                {quoteAttachments.map((attachment) => (
                  <QuoteReferenceCard key={attachment.id} text={attachment.text} />
                ))}
              </div>
            ) : null}

            {hasPageReferences && !shouldRenderReadOnlyAttachmentPreview ? (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible px-1 pt-1 scrollbar-hide">
                {pageReferences.map((reference) => (
                  <PageReferenceCard
                    key={reference.id}
                    title={reference.label}
                    subtitle={reference.url}
                    icon={renderPageReferenceIcon(reference)}
                  />
                ))}
              </div>
            ) : null}

            {hasAnyAttachments && !shouldRenderReadOnlyAttachmentPreview && (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible px-1 pt-1 scrollbar-hide">
                {activeExistingAttachments.map((attachment) => (
                  isImageAttachmentLike(attachment) ? (
                    <ImagePreviewCard
                      key={attachment.id}
                      src={resolveAttachmentUrl(attachment)}
                      alt={attachment.originalName}
                      onRemove={
                        isEditing ? () => handleRemoveExistingAttachment(attachment.id) : undefined
                      }
                    />
                  ) : (
                    <FileAttachmentCard
                      key={attachment.id}
                      title={attachment.originalName}
                      subtitle="File attachment"
                      onRemove={
                        isEditing ? () => handleRemoveExistingAttachment(attachment.id) : undefined
                      }
                    />
                  )
                ))}
                {newAttachments.map((attachment) => (
                  isImageAttachmentLike(attachment) ? (
                    <ImagePreviewCard
                      key={attachment.id}
                      src={attachment.previewUrl ?? ''}
                      alt={attachment.originalName}
                      onRemove={isEditing ? () => handleRemoveAttachment(attachment.id) : undefined}
                    />
                  ) : (
                    <FileAttachmentCard
                      key={attachment.id}
                      title={attachment.originalName}
                      subtitle="File attachment"
                      onRemove={isEditing ? () => handleRemoveAttachment(attachment.id) : undefined}
                    />
                  )
                ))}
              </div>
            )}

            <TipTapEditor
              value={isEditing ? draftText : contentAsHTML ? '' : text}
              htmlValue={isEditing ? draftHTML : contentAsHTML ? text : undefined}
              onChange={(value) => {
                if (isEditing) {
                  setDraftText(value)
                  if (editorRef.current) {
                    setDraftHTML(editorRef.current.getHTML())
                  }
                }
              }}
              placeholder=""
              disabled={!isEditing}
              editorRef={editorRef}
              workspacePath={workspacePath}
              onKeyDown={handleEditorKeyDown}
              extensions={editorExtensions}
              immediatelyRender={isInlineReadOnly}
              readOnlyCollapsedMaxHeight={
                isInlineReadOnly ? COLLAPSED_SENT_MESSAGE_MAX_HEIGHT_PX : undefined
              }
              readOnlyExpanded={isSentMessageExpanded}
              onReadOnlyOverflowChange={
                isInlineReadOnly ? handleSentMessageOverflowChange : undefined
              }
              className={cn(
                'chat-input-scroll w-full bg-transparent py-0 text-sm focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed resize-none overflow-y-auto',
                visualStyle === 'inline-start'
                  ? cn(
                      'px-0 text-[15px] leading-6',
                      isInlineReadOnly
                        ? 'text-(--chat-inline-bubble-read-text)'
                        : 'text-(--chat-inline-bubble-text)',
                    )
                  : 'px-1 text-(--chat-message-text) placeholder:text-(--theme-fg-disabled)',
              )}
            />

            {isInlineReadOnly && canExpandSentMessage ? (
              <button
                type="button"
                className="flex h-6 w-fit items-center gap-1 px-0 text-[15px] leading-6 text-neutral-500 transition-colors hover:text-neutral-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300 dark:text-neutral-400 dark:hover:text-neutral-200 dark:focus-visible:ring-neutral-700"
                data-prevent-edit="true"
                aria-expanded={isSentMessageExpanded}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  setIsSentMessageExpanded((expanded) => !expanded)
                }}
              >
                <span>{isSentMessageExpanded ? 'Show less' : 'Show more'}</span>
                {isSentMessageExpanded ? (
                  <ChevronUp className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                )}
              </button>
            ) : null}

            {shouldShowToolbar && (
              <div className="flex items-center justify-between gap-2 px-1" data-prevent-edit="true">
                {shouldRenderRuntimeSelectors ? (
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="shrink-0 min-w-[105px]">{providerSelectorNode}</div>
                    <div className="transition-none min-w-0">{modelSelectorNode}</div>
                  </div>
                ) : (
                  <div className="min-w-0" />
                )}

                <div className="flex shrink-0 items-center justify-end gap-1">
                  {onRequestElementSelector ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={cn(
                        toolbarButtonClassName,
                        isElementSelectorActive &&
                          'bg-(--chat-toolbar-icon-active-bg) text-(--chat-toolbar-icon-active-fg)',
                      )}
                      disabled={!isEditing}
                      onClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        onRequestElementSelector()
                      }}
                    >
                      <MousePointer2 className="size-4" />
                    </Button>
                  ) : null}
                  {consoleLogs != null && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={toolbarButtonClassName}
                      disabled={!isEditing || !consoleLogs}
                      onClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        handleRequestConsoleLogs()
                      }}
                    >
                      <SquareTerminal className="size-4" />
                    </Button>
                  )}
                  {onRequestScreenshotSelector ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={cn(
                        toolbarButtonClassName,
                        isScreenshotSelectorActive &&
                          'bg-(--chat-toolbar-icon-active-bg) text-(--chat-toolbar-icon-active-fg)',
                      )}
                      disabled={!isEditing}
                      onClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        onRequestScreenshotSelector()
                      }}
                    >
                      <Camera className="size-4" />
                    </Button>
                  ) : null}
                  <Button
                    size="icon"
                    className={sendButtonClassName}
                    disabled={sendDisabled}
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      handleSubmitAttempt()
                    }}
                    data-prevent-edit="true"
                  >
                    <ArrowUp className="size-5 stroke-[2.5]" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
        {isInlineReadOnly ? (
          <div
            className="pointer-events-none flex h-6 w-fit max-w-[min(100%,36rem)] items-center justify-end gap-1 px-2 pt-1 text-xs text-neutral-400 opacity-0 transition-opacity duration-150 group-hover/user-message:pointer-events-auto group-hover/user-message:opacity-100 group-focus-within/user-message:pointer-events-auto group-focus-within/user-message:opacity-100 dark:text-neutral-500"
            data-prevent-edit="true"
          >
            {sentTimeLabel ? (
              <span className="mr-1">
                {sentTimeLabel}
              </span>
            ) : null}
            <button
              type="button"
              onClick={handleCopyMessage}
              className={inlineActionButtonClassName}
              aria-label={hasCopied ? 'Copied message' : 'Copy message'}
              title={hasCopied ? 'Copied' : 'Copy message'}
            >
              {hasCopied ? (
                <Check className="size-4 translate-y-[0.5px]" />
              ) : (
                <Copy className={inlineActionIconClassName} />
              )}
            </button>
            {enableEditing ? (
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  handleStartEditing()
                }}
                className={inlineActionButtonClassName}
                aria-label="Edit message"
                title="Edit message"
              >
                <Pencil className={inlineActionIconClassName} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <ConfirmResubmitDialog
        open={showResubmitDialog}
        onAction={handleResubmitDialogAction}
        skipConfirmation={resubmitSkipConfirmation}
        onSkipChange={handleResubmitSkipChange}
      />
    </>
  )
}
