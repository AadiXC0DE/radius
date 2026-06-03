import * as React from 'react'
import {
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  MousePointer2,
  Pencil,
  SquareTerminal,
} from 'lucide-react'

import { Button, cn } from '@inspector/ui'

import { ImagePreviewCard } from '../components/ImagePreviewCard'
import { ModelSelector } from '../composer/ModelSelector'
import { PageReferenceCard } from '../components/PageReferenceCard'
import { ProviderSelector } from '../composer/ProviderSelector'
import { TipTapEditor } from '../composer/TipTapEditor'

import { ConfirmResubmitDialog } from './ConfirmResubmitDialog'
import type { ExistingAttachmentEntry, UserMessageProps } from './UserMessage.types'
import { useUserMessageState } from './useUserMessageState'

const READ_ONLY_SENT_MESSAGE_LINE_HEIGHT_PX = 24
const COLLAPSED_SENT_MESSAGE_LINE_COUNT = 20
const SENT_MESSAGE_OVERFLOW_TOLERANCE_PX = 1
const COLLAPSED_SENT_MESSAGE_MAX_HEIGHT_PX =
  READ_ONLY_SENT_MESSAGE_LINE_HEIGHT_PX * COLLAPSED_SENT_MESSAGE_LINE_COUNT

const defaultResolveAttachmentUrl = (attachment: ExistingAttachmentEntry): string =>
  attachment.absolutePath ?? ''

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

async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fall through to the textarea fallback below.
    }
  }

  if (typeof document === 'undefined') return
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.cssText = 'position: fixed; left: -9999px; top: 0;'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

function isSentMessageOverflowing(editorEl: HTMLElement): boolean {
  return editorEl.scrollHeight > COLLAPSED_SENT_MESSAGE_MAX_HEIGHT_PX + SENT_MESSAGE_OVERFLOW_TOLERANCE_PX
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
    sentAt,
    copyText,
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
          'relative w-full rounded-2xl text-(--chat-inline-bubble-text)',
          isEditing
            ? 'border border-[var(--chat-inline-bubble-border)] bg-[var(--chat-inline-bubble-bg)] px-4 py-2 shadow-[var(--chat-inline-bubble-shadow)]'
            : 'ml-auto w-fit max-w-[min(100%,36rem)] border border-[var(--chat-inline-bubble-read-border)] bg-[var(--chat-inline-bubble-read-bg)] px-4 py-2.5 text-left shadow-none',
        )
      : 'relative w-full self-start rounded-2xl border border-(--chat-message-border) bg-(--chat-message-bg) px-2 py-1.5 text-(--chat-message-text) shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]',
    isDragOver && 'border-[var(--chat-browser-accent-border)] bg-[var(--chat-browser-accent-soft)]',
  )
  const toolbarButtonClassName =
    'size-8 text-(--chat-toolbar-icon) hover:bg-transparent hover:text-(--chat-toolbar-icon-hover) transition-none'
  const sendButtonClassName =
    'size-8 rounded-full bg-(--chat-input-send-bg) text-(--chat-input-send-fg) hover:bg-(--chat-input-send-bg-hover) transition-none'
  const inlineActionButtonClassName =
    'inline-flex size-6 items-center justify-center rounded-[9px] text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200'
  const inlineActionIconClassName = 'size-3.5 translate-y-[0.5px]'
  const shouldRenderRuntimeSelectors = shouldShowToolbar && !isEditing
  const sentMessageReadOnlyMaxHeight = isInlineReadOnly
    ? isSentMessageExpanded
      ? null
      : COLLAPSED_SENT_MESSAGE_MAX_HEIGHT_PX
    : undefined

  const updateSentMessageOverflow = React.useCallback(() => {
    if (!isInlineReadOnly) {
      setCanExpandSentMessage(false)
      return
    }

    const editorEl = containerRef.current?.querySelector('.ProseMirror') as HTMLElement | null
    if (!editorEl) return

    setCanExpandSentMessage(isSentMessageOverflowing(editorEl))
  }, [containerRef, isInlineReadOnly])

  React.useLayoutEffect(() => {
    setIsSentMessageExpanded(false)
  }, [contentAsHTML, text])

  React.useEffect(() => {
    if (!isInlineReadOnly) {
      setCanExpandSentMessage(false)
      return
    }

    const editorEl = containerRef.current?.querySelector('.ProseMirror') as HTMLElement | null
    if (!editorEl) return

    updateSentMessageOverflow()
    const animationFrameId = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(updateSentMessageOverflow)
      : null
    const timeoutId = window.setTimeout(updateSentMessageOverflow, 0)
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updateSentMessageOverflow)
      : null
    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(updateSentMessageOverflow)
      : null

    resizeObserver?.observe(editorEl)
    mutationObserver?.observe(editorEl, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    window.addEventListener('resize', updateSentMessageOverflow)

    return () => {
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId)
      }
      window.clearTimeout(timeoutId)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      window.removeEventListener('resize', updateSentMessageOverflow)
    }
  }, [
    contentAsHTML,
    containerRef,
    isInlineReadOnly,
    isSentMessageExpanded,
    text,
    updateSentMessageOverflow,
  ])

  const handleCopyMessage = React.useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const nextCopyText = copyText?.trim() || editorRef.current?.getText().trim() || (contentAsHTML ? htmlToPlainText(text) : text)
      if (!nextCopyText) return
      await copyTextToClipboard(nextCopyText)
      setHasCopied(true)
      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current)
      }
      copyFeedbackTimeoutRef.current = setTimeout(() => {
        setHasCopied(false)
        copyFeedbackTimeoutRef.current = null
      }, 1500)
    },
    [contentAsHTML, copyText, editorRef, text],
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
            {pageReferences.length > 0 ? (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible px-1 pt-1 scrollbar-hide">
                {pageReferences.map((reference) => (
                  <PageReferenceCard
                    key={reference.id}
                    title={reference.label}
                    subtitle={reference.url}
                  />
                ))}
              </div>
            ) : null}

            {hasAnyAttachments && (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible px-1 pt-1 scrollbar-hide">
                {activeExistingAttachments.map((attachment) => (
                  <ImagePreviewCard
                    key={attachment.id}
                    src={resolveAttachmentUrl(attachment)}
                    alt={attachment.originalName}
                    onRemove={
                      isEditing ? () => handleRemoveExistingAttachment(attachment.id) : undefined
                    }
                  />
                ))}
                {newAttachments.map((attachment) => (
                  <ImagePreviewCard
                    key={attachment.id}
                    src={attachment.previewUrl}
                    onRemove={isEditing ? () => handleRemoveAttachment(attachment.id) : undefined}
                  />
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
              extensions={editorExtensions as unknown[] | undefined}
              immediatelyRender={isInlineReadOnly}
              readOnlyMaxHeight={sentMessageReadOnlyMaxHeight}
              className={cn(
                'chat-input-scroll w-full bg-transparent py-0 text-sm focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed resize-none overflow-y-auto',
                visualStyle === 'inline-start'
                  ? 'px-0 text-[15px] leading-6 text-(--chat-inline-bubble-text)'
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
