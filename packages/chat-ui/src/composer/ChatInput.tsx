'use client'

import * as React from 'react'
import {
  ArrowUp,
  CornerDownRight,
  CornerUpRight,
  Folder,
  ListX,
  MoreHorizontal,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'

import {
  Button,
  Claude,
  Cursor,
  Inspector,
  OpenAI,
  ZLM,
  cn,
} from '@inspector/ui'
import type { Editor } from '@tiptap/react'

import { ImagePreviewCard } from '../components/ImagePreviewCard'
import { PageReferenceCard } from '../components/PageReferenceCard'
import { QuoteReferenceCard } from '../components/QuoteReferenceCard'
import { GeneratingIndicator } from '../components/GeneratingIndicator'
import { ContextUsageIndicatorMini } from '../components/ContextUsageIndicator'
import { ModelSelector } from './ModelSelector'
import { PermissionSelector } from './PermissionSelector'
import { PlanModeToggle } from './PlanModeToggle'
import { ProviderSelector } from './ProviderSelector'
import { ReviewActionsPanel } from '../components/ReviewActionsPanel'
import { TipTapEditor } from './TipTapEditor'
import type {
  ChatInputAttachmentsFeature,
  ChatInputContextUsageFeature,
  ChatInputEditorFeature,
  ChatInputIntelligenceFeature,
  ChatInputModelsFeature,
  ChatInputPermissionsFeature,
  ChatInputProjectContextFeature,
  ChatInputProvidersFeature,
  ChatInputQueueFeature,
  ChatInputReviewFeature,
  ChatInputShortcuts,
  ChatInputSpeedFeature,
  ChatInputToolbarAction,
} from './composerTypes'

type ChatInputProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  sendDisabled?: boolean
  onSend?: () => void
  isStreaming?: boolean
  onStop?: () => void
  minimal?: boolean
  providers?: false | ChatInputProvidersFeature
  permissions?: false | ChatInputPermissionsFeature
  models?: false | ChatInputModelsFeature
  intelligence?: false | ChatInputIntelligenceFeature
  speed?: false | ChatInputSpeedFeature
  contextUsage?: false | ChatInputContextUsageFeature
  attachments?: false | ChatInputAttachmentsFeature
  projectContext?: false | ChatInputProjectContextFeature
  review?: false | ChatInputReviewFeature
  queue?: false | ChatInputQueueFeature
  actions?: {
    elementPicker?: ChatInputToolbarAction
    consoleLogs?: ChatInputToolbarAction
    screenshot?: ChatInputToolbarAction
  }
  shellClassName?: string
  editor?: ChatInputEditorFeature
  shortcuts?: ChatInputShortcuts
}

function getProviderIcon(provider: string) {
  switch (provider) {
    case 'Cursor Agent':
      return <Cursor className="size-3.5" />
    case 'Claude':
      return <Claude className="size-3.5" />
    case 'Codex':
      return <OpenAI className="size-3.5" />
    case 'Inspector Agent':
    case 'Inspector':
      return <Inspector className="size-4" />
    case 'Z.AI':
      return <ZLM className="size-3.5" />
    default:
      return <Inspector className="size-4" />
  }
}

function renderToolbarAction(action?: ChatInputToolbarAction) {
  if (!action || action.hidden) return null

  return (
    <Button
      key={action.ariaLabel}
      variant="ghost"
      size="icon"
      className="size-8 rounded-full text-[var(--chat-toolbar-icon)] transition-colors hover:bg-[var(--chat-surface-muted)] hover:text-[var(--chat-toolbar-icon-hover)] active:bg-[var(--chat-surface-muted)]"
      disabled={action.disabled || !action.onClick}
      onClick={action.onClick}
      aria-label={action.ariaLabel}
      title={action.title}
    >
      {action.icon}
    </Button>
  )
}

export function ChatInput({
  value,
  onChange,
  placeholder = 'Plan, @ for context, / for skills, ...',
  disabled = false,
  sendDisabled = false,
  onSend,
  isStreaming = false,
  onStop,
  minimal = false,
  providers = false,
  permissions = false,
  models = false,
  intelligence = false,
  speed = false,
  contextUsage = false,
  attachments = false,
  projectContext = false,
  review = false,
  queue = false,
  actions,
  shellClassName,
  editor,
  shortcuts,
}: ChatInputProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const editorRef = React.useRef<Editor | null>(null)
  const providerFeature = providers || undefined
  const providerPresentation = providerFeature?.presentation ?? 'dropdown'
  const permissionFeature = permissions || undefined
  const modelFeature = models || undefined
  const intelligenceFeature = intelligence || undefined
  const speedFeature = speed || undefined
  const contextUsageFeature = contextUsage || undefined
  const attachmentFeature = attachments || undefined
  const projectContextFeature = projectContext || undefined
  const reviewFeature = review || undefined
  const queueFeature = queue || undefined

  const providerOptions = React.useMemo(() => {
    if (!providerFeature) return []
    return providerFeature.options.map((option) => ({
      ...option,
      icon: option.icon ?? getProviderIcon(option.id),
    }))
  }, [providerFeature])

  const [providerValue, setProviderValue] = React.useState(
    providerFeature
      ? providerFeature.value ?? providerFeature.defaultValue ?? providerOptions.find((option) => !option.hidden)?.id ?? ''
      : '',
  )
  const [permissionValue, setPermissionValue] = React.useState(
    permissionFeature
      ? permissionFeature.value ?? permissionFeature.defaultValue ?? permissionFeature.options[0]?.id ?? ''
      : '',
  )
  const [modelValue, setModelValue] = React.useState(
    modelFeature ? modelFeature.value ?? modelFeature.defaultValue ?? modelFeature.options[0]?.id ?? '' : '',
  )
  const [intelligenceValue, setIntelligenceValue] = React.useState(
    intelligenceFeature
      ? intelligenceFeature.value ?? intelligenceFeature.defaultValue ?? intelligenceFeature.options[0]?.id ?? ''
      : '',
  )
  const [speedValue, setSpeedValue] = React.useState(
    speedFeature ? speedFeature.value ?? speedFeature.defaultValue ?? speedFeature.options[0]?.id ?? '' : '',
  )
  const [isEditorFocused, setIsEditorFocused] = React.useState(false)
  const [shortProviderText, setShortProviderText] = React.useState(true)
  const [hideElementPicker, setHideElementPicker] = React.useState(false)
  const [hideConsoleLogs, setHideConsoleLogs] = React.useState(false)
  const [hideScreenshot, setHideScreenshot] = React.useState(false)
  const [hideAgentText, setHideAgentText] = React.useState(false)
  const [compactRuntimeControls, setCompactRuntimeControls] = React.useState(false)
  const [openQueuedMessageMenuId, setOpenQueuedMessageMenuId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!providerFeature) return
    const nextProviderValue =
      providerFeature.value ?? providerFeature.defaultValue ?? providerOptions.find((option) => !option.hidden)?.id ?? ''
    setProviderValue(nextProviderValue)
  }, [providerFeature, providerOptions])

  React.useEffect(() => {
    if (!permissionFeature) return
    const nextPermissionValue =
      permissionFeature.value ?? permissionFeature.defaultValue ?? permissionFeature.options[0]?.id ?? ''
    setPermissionValue(nextPermissionValue)
  }, [permissionFeature])

  React.useEffect(() => {
    if (!modelFeature) return
    const nextModelValue = modelFeature.value ?? modelFeature.defaultValue ?? modelFeature.options[0]?.id ?? ''
    setModelValue(nextModelValue)
  }, [modelFeature])

  React.useEffect(() => {
    if (!intelligenceFeature) return
    const nextValue =
      intelligenceFeature.value ?? intelligenceFeature.defaultValue ?? intelligenceFeature.options[0]?.id ?? ''
    setIntelligenceValue(nextValue)
  }, [intelligenceFeature])

  React.useEffect(() => {
    if (!speedFeature) return
    const nextValue = speedFeature.value ?? speedFeature.defaultValue ?? speedFeature.options[0]?.id ?? ''
    setSpeedValue(nextValue)
  }, [speedFeature])

  React.useEffect(() => {
    const element = containerRef.current
    if (!element) return

    const compute = () => {
      const width = element.clientWidth
      setShortProviderText(width < 400)
      setHideElementPicker(width < 260)
      setHideConsoleLogs(width < 220)
      setHideScreenshot(width < 180)
      setHideAgentText(width < 330)
      setCompactRuntimeControls(width < 330)
    }

    compute()
    const observer = new ResizeObserver(compute)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const attachmentItems = attachmentFeature?.items ?? []
  const queuedMessages = queueFeature?.messages ?? []
  const hasAttachments = attachmentItems.length > 0
  const hasQueuedMessages = queuedMessages.length > 0
  const isDragOver = attachmentFeature?.isDragOver ?? false
  const canSend = value.trim().length > 0 || hasAttachments
  const actionQueuesWhileStreaming = isStreaming && canSend && typeof editor?.onQueueWithContent === 'function'
  const actionIsStop = isStreaming && !actionQueuesWhileStreaming && typeof onStop === 'function'
  const actionDisabled = actionIsStop ? false : disabled || sendDisabled || !canSend
  const planProviderOption = providerOptions.find((option) => option.id === 'plan' && !option.hidden)
  const agentProviderOption = providerOptions.find((option) => option.id === 'agent' && !option.hidden)
  const canTogglePlanMode =
    providerPresentation === 'plan-toggle'
    && Boolean(planProviderOption && !planProviderOption.disabled)
    && Boolean(agentProviderOption && !agentProviderOption.disabled)
  const showPlanToggle = providerPresentation === 'plan-toggle' && providerValue === 'plan'

  React.useEffect(() => {
    if (!openQueuedMessageMenuId) return
    if (queuedMessages.some((message) => message.id === openQueuedMessageMenuId)) return
    setOpenQueuedMessageMenuId(null)
  }, [openQueuedMessageMenuId, queuedMessages])

  React.useEffect(() => {
    if (!openQueuedMessageMenuId) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-chat-queued-message-menu]')) return
      setOpenQueuedMessageMenuId(null)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenQueuedMessageMenuId(null)
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [openQueuedMessageMenuId])

  const cycleProvider = React.useCallback(
    (direction: 1 | -1 = 1) => {
      if (!providerFeature) return
      const availableOptions = providerOptions.filter((option) => !option.hidden && !option.disabled)
      if (!availableOptions.length) return

      const currentIndex = Math.max(
        0,
        availableOptions.findIndex((option) => option.id === providerValue),
      )
      const nextIndex = (currentIndex + direction + availableOptions.length) % availableOptions.length
      const nextProvider = availableOptions[nextIndex]
      setProviderValue(nextProvider.id)
      providerFeature.onChange?.(nextProvider.id)
    },
    [providerFeature, providerOptions, providerValue],
  )

  const handleProviderChange = React.useCallback(
    (nextProvider: string) => {
      setProviderValue(nextProvider)
      providerFeature?.onChange?.(nextProvider)
    },
    [providerFeature],
  )

  const handlePlanModeToggle = React.useCallback(() => {
    if (!providerFeature || providerPresentation !== 'plan-toggle' || disabled || !canTogglePlanMode) return false
    const nextProvider = providerValue === 'plan' ? 'agent' : 'plan'
    const nextOption = providerOptions.find((option) => option.id === nextProvider)
    if (!nextOption || nextOption.hidden || nextOption.disabled) return false

    setProviderValue(nextProvider)
    providerFeature.onActivate?.()
    providerFeature.onChange?.(nextProvider)
    editorRef.current?.commands.focus()
    return true
  }, [canTogglePlanMode, disabled, providerFeature, providerOptions, providerPresentation, providerValue])

  const handlePermissionChange = React.useCallback(
    (nextPermissionMode: string) => {
      setPermissionValue(nextPermissionMode)
      permissionFeature?.onChange?.(nextPermissionMode)
    },
    [permissionFeature],
  )

  const handleModelChange = React.useCallback(
    (nextModel: string) => {
      setModelValue(nextModel)
      modelFeature?.onChange?.(nextModel)
      editorRef.current?.commands.focus()
    },
    [modelFeature],
  )

  const handleIntelligenceChange = React.useCallback(
    (nextLevel: string) => {
      setIntelligenceValue(nextLevel)
      intelligenceFeature?.onChange?.(nextLevel)
      editorRef.current?.commands.focus()
    },
    [intelligenceFeature],
  )

  const handleSpeedChange = React.useCallback(
    (nextSpeed: string) => {
      setSpeedValue(nextSpeed)
      speedFeature?.onChange?.(nextSpeed)
      editorRef.current?.commands.focus()
    },
    [speedFeature],
  )

  const handleActionClick = () => {
    if (actionIsStop) {
      onStop?.()
      return
    }

    if (!canSend) return
    if (editor?.isSendBlocked?.(editorRef.current) === true) return

    if (isStreaming) {
      editor?.onQueueWithContent?.(getCurrentEditorContent())
      return
    }

    if (editor?.onSendWithContent && editorRef.current) {
      editor.onSendWithContent(getCurrentEditorContent())
    } else {
      onSend?.()
    }
  }

  const getCurrentEditorContent = () => ({
    text: value,
    html: editorRef.current?.getHTML() ?? '',
  })

  const handleEditorKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'c' && event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && isStreaming && onStop) {
      event.preventDefault()
      onStop()
      return true
    }

    if (event.key === 'Tab' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (providerPresentation === 'plan-toggle') {
        if (!handlePlanModeToggle()) return false
        event.preventDefault()
        return true
      }

      event.preventDefault()
      cycleProvider(-1)
      return true
    }

    if (event.key === '.' && event.metaKey) {
      if (providerPresentation === 'plan-toggle') return false
      event.preventDefault()
      cycleProvider(1)
      return true
    }

    if (event.key === 'n' && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      shortcuts?.onNewChatTab?.()
      return true
    }

    if (event.key === 'w' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.stopPropagation()
      shortcuts?.onCloseChatTab?.()
      return true
    }

    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !disabled &&
      !sendDisabled &&
      isStreaming &&
      canSend
    ) {
      if (editor?.isSendBlocked?.(editorRef.current) === true) {
        return false
      }

      if (event.metaKey && !event.ctrlKey && !event.altKey && editor?.onSteerWithContent) {
        event.preventDefault()
        editor.onSteerWithContent(getCurrentEditorContent())
        return true
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey && editor?.onQueueWithContent) {
        event.preventDefault()
        editor.onQueueWithContent(getCurrentEditorContent())
        return true
      }
    }

    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !disabled &&
      !sendDisabled &&
      !isStreaming &&
      canSend
    ) {
      if (editor?.isSendBlocked?.(editorRef.current) === true) {
        return false
      }

      event.preventDefault()
      if (editor?.onSendWithContent && editorRef.current) {
        editor.onSendWithContent({
          text: value,
          html: editorRef.current.getHTML(),
        })
      } else {
        onSend?.()
      }
      return true
    }

    return false
  }

  const queuedMessagesPanel = hasQueuedMessages ? (
    <div className="mx-auto w-[calc(100%-24px)] max-w-[752px] min-w-0 overflow-visible rounded-t-2xl border border-b-0 border-[var(--chat-input-border)] bg-[var(--chat-input-bg)] shadow-[var(--chat-input-shadow)] sm:w-[calc(100%-48px)]">
      {queuedMessages.map((message) => (
        <div
          key={message.id}
          data-chat-queued-message=""
          className="flex min-h-8 items-center gap-2 border-t border-[var(--chat-input-border)] px-3 py-1.5 text-[13px] leading-5 text-neutral-600 first:border-t-0 dark:text-neutral-300"
        >
          <CornerDownRight className="size-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
          <span className="min-w-0 flex-1 truncate" title={message.text}>
            {message.text}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 gap-1 rounded-md px-1.5 text-[13px] font-normal text-neutral-500 hover:bg-[var(--chat-surface-muted)] hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100"
            disabled={!queueFeature?.onSteer}
            onClick={() => queueFeature?.onSteer?.(message.id)}
            aria-label="Steer with queued message"
            title="Steer"
          >
            <CornerUpRight className="size-3.5" />
            <span>Steer</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6 shrink-0 rounded-md text-neutral-400 hover:bg-[var(--chat-surface-muted)] hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200"
            disabled={!queueFeature?.onDelete}
            onClick={() => queueFeature?.onDelete?.(message.id)}
            aria-label="Delete queued message"
            title="Delete"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <div className="relative shrink-0 pr-0.5" data-chat-queued-message-menu="">
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'size-6 shrink-0 rounded-md text-neutral-400 hover:bg-[var(--chat-surface-muted)] hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200',
                openQueuedMessageMenuId === message.id && 'bg-[var(--chat-surface-muted)] text-neutral-700 dark:text-neutral-200',
              )}
              aria-label="Queued message actions"
              title="More"
              aria-haspopup="menu"
              aria-expanded={openQueuedMessageMenuId === message.id}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setOpenQueuedMessageMenuId((current) => current === message.id ? null : message.id)
              }}
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
            {openQueuedMessageMenuId === message.id ? (
              <div
                className="absolute right-0 top-[calc(100%+4px)] z-[80] w-[176px] overflow-hidden rounded-xl border border-neutral-200 bg-white p-1 shadow-[0_14px_32px_rgba(15,23,42,0.16)] dark:border-neutral-700 dark:bg-neutral-900 dark:shadow-[0_18px_36px_rgba(0,0,0,0.42)]"
                role="menu"
                data-chat-queued-message-menu-content=""
              >
                <button
                  type="button"
                  role="menuitem"
                  className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] text-neutral-700 outline-none hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-50 dark:text-neutral-100 dark:hover:bg-neutral-800"
                  disabled={!queueFeature?.onEdit}
                  data-chat-queued-message-edit=""
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setOpenQueuedMessageMenuId(null)
                    queueFeature?.onEdit?.(message.id)
                  }}
                >
                  <Pencil className="size-4" />
                  <span>Edit message</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] text-neutral-700 outline-none hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-50 dark:text-neutral-100 dark:hover:bg-neutral-800"
                  disabled={!queueFeature?.onTurnOffQueueing}
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setOpenQueuedMessageMenuId(null)
                    queueFeature?.onTurnOffQueueing?.()
                  }}
                >
                  <ListX className="size-4" />
                  <span>Turn off queueing</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  ) : null
  const showGeneratingIndicator = !hasQueuedMessages && !reviewFeature?.visible && isStreaming

  const containerClasses = minimal
    ? 'border-none shadow-none bg-transparent dark:bg-transparent px-2 py-1'
    : 'rounded-2xl border border-[var(--chat-input-border)] bg-[var(--chat-input-bg)] px-3 pt-1 pb-2 shadow-[var(--chat-input-shadow)] transition-all duration-150'

  return (
    <div
      data-chat-input-drop-zone=""
      onDragEnter={attachmentFeature?.onDragEnter}
      onDragOver={attachmentFeature?.onDragOver}
      onDragLeave={attachmentFeature?.onDragLeave}
      onDrop={attachmentFeature?.onDrop}
      className={cn(
        'relative overflow-visible px-2 transition-all duration-120 ease-in-out',
        minimal && !value && !isDragOver ? 'pb-0' : 'pb-0.5',
      )}
    >
      {reviewFeature?.visible || queuedMessagesPanel || showGeneratingIndicator ? (
        <div className="pointer-events-auto absolute bottom-full left-0 right-0 z-40 px-2">
          <div className="flex flex-col">
            {reviewFeature?.visible ? (
              <ReviewActionsPanel
                onUndoAll={reviewFeature.onUndoAll}
                onKeepAll={reviewFeature.onKeepAll}
                onStop={reviewFeature.onStop}
                files={reviewFeature.files}
                fileCount={reviewFeature.fileCount}
                isProcessing={reviewFeature.isProcessing}
                isStreaming={reviewFeature.isStreaming}
              />
            ) : null}
            {queuedMessagesPanel}
            {showGeneratingIndicator ? (
              <GeneratingIndicator isStreaming={isStreaming} onStop={onStop} />
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        ref={containerRef}
        className={cn(
          'relative z-30 mt-0 w-full self-start transition-colors',
          containerClasses,
          isDragOver && 'border-[rgb(96_165_250)] dark:border-[rgb(96_165_250)]',
          shellClassName,
        )}
        data-chat-input-drop-active={isDragOver ? 'true' : undefined}
      >
        <div className="flex flex-col">
            <div className="flex flex-col gap-1">
            {attachmentItems.length > 0 ? (
              <div className="-mx-1 flex flex-row gap-2 overflow-x-auto overflow-y-visible rounded-t-2xl px-1 pb-2 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {attachmentItems.map((attachmentItem) => {
                  const removeHandler = attachmentFeature?.onRemove
                    ? () => { attachmentFeature.onRemove?.(attachmentItem.id) }
                    : undefined

                  if (attachmentItem.kind === 'page') {
                    return (
                      <PageReferenceCard
                        key={attachmentItem.id}
                        title={attachmentItem.title ?? 'Page'}
                        subtitle={attachmentItem.subtitle}
                        icon={attachmentItem.icon}
                        onRemove={removeHandler}
                      />
                    )
                  }

                  if (attachmentItem.kind === 'quote') {
                    return (
                      <QuoteReferenceCard
                        key={attachmentItem.id}
                        text={attachmentItem.title ?? ''}
                        onRemove={removeHandler}
                      />
                    )
                  }

                  return (
                    <ImagePreviewCard
                      key={attachmentItem.id}
                      src={attachmentItem.previewUrl ?? ''}
                      alt={attachmentItem.alt}
                      warningText={attachmentItem.warningText}
                      onRemove={removeHandler}
                    />
                  )
                })}
              </div>
            ) : null}

            <TipTapEditor
              value={value}
              onChange={onChange}
              placeholder={placeholder}
              disabled={disabled}
              onKeyDown={handleEditorKeyDown}
              editorRef={editorRef}
              workspacePath={editor?.workspacePath}
              onEditorReady={(nextEditor) => {
                editorRef.current = nextEditor
                editor?.onEditorReady?.(editorRef)
              }}
              htmlValue={editor?.htmlValue}
              onFocus={() => {
                setIsEditorFocused(true)
                editor?.onFocus?.()
              }}
              onBlur={() => {
                setIsEditorFocused(false)
                editor?.onBlur?.()
              }}
              readOnlyMaxHeight={editor?.readOnlyMaxHeight}
              extensions={editor?.extensions}
            />
          </div>

          <div className={`overflow-visible transition-all duration-120 ease-in-out ${minimal && !value && !hasAttachments ? 'mt-0 max-h-0 opacity-0' : 'mt-1.5 max-h-10 opacity-100'}`}>
            <div className="flex items-center justify-between gap-3 px-0.5">
              <div className="flex min-w-0 items-center gap-2">
                {projectContextFeature?.item ? (
                  <div
                    className="flex h-8 min-w-0 max-w-[220px] items-center gap-1.5 rounded-md border border-[var(--chat-input-border)] bg-[var(--chat-surface-muted)] px-2 text-[13px] text-[var(--chat-toolbar-icon-hover)]"
                    title={projectContextFeature.item.path}
                  >
                    <Folder className="size-3.5 shrink-0 text-[var(--chat-toolbar-icon)]" />
                    <span className="truncate">{projectContextFeature.item.label}</span>
                    {!projectContextFeature.item.locked && projectContextFeature.onRemove ? (
                      <button
                        type="button"
                        className="-mr-1 flex size-5 shrink-0 items-center justify-center rounded text-[var(--chat-toolbar-icon)] hover:text-[var(--chat-toolbar-icon-hover)]"
                        onClick={projectContextFeature.onRemove}
                        aria-label="Clear project context"
                        title="Clear project"
                      >
                        <X className="size-3" />
                      </button>
                    ) : null}
                  </div>
                ) : projectContextFeature?.picker ? (
                  <div className="-ml-1 shrink-0">
                    {renderToolbarAction(projectContextFeature.picker)}
                  </div>
                ) : null}

                {permissionFeature ? (
                  <div className="-ml-1 min-w-0 shrink-0">
                    <PermissionSelector
                      value={permissionValue}
                      options={permissionFeature.options}
                      disabled={disabled || permissionFeature.disabled}
                      hideText={permissionFeature.hideText ?? hideAgentText}
                      hideChevron={permissionFeature.hideText ?? hideAgentText}
                      shortText={permissionFeature.shortText ?? shortProviderText}
                      openDirection={permissionFeature.openDirection}
                      isActive={permissionFeature.isActive}
                      onActivate={permissionFeature.onActivate}
                      onChange={handlePermissionChange}
                    />
                  </div>
                ) : null}

                {providerFeature && (providerPresentation !== 'plan-toggle' || showPlanToggle) ? (
                  <div className="shrink-0">
                    {providerPresentation === 'plan-toggle' ? (
                      <PlanModeToggle
                        active={showPlanToggle}
                        disabled={disabled || !canTogglePlanMode}
                        icon={planProviderOption?.icon}
                        onFocus={providerFeature.onActivate}
                        onToggle={handlePlanModeToggle}
                      />
                    ) : (
                      <ProviderSelector
                        value={providerValue}
                        options={providerOptions}
                        connectionStatus={providerFeature.connectionStatus}
                        onBeforeOpen={providerFeature.onBeforeOpen}
                        onOpenSettings={providerFeature.onOpenSettings}
                        settingsLabel={providerFeature.settingsLabel}
                        disabled={disabled}
                        hideText={providerFeature.hideText ?? hideAgentText}
                        shortText={providerFeature.shortText ?? shortProviderText}
                        openDirection={providerFeature.openDirection}
                        isActive={providerFeature.isActive}
                        onActivate={providerFeature.onActivate}
                        enableShortcut={providerFeature.enableShortcut ?? false}
                        onChange={handleProviderChange}
                      />
                    )}
                  </div>
                ) : null}

              </div>

              <div className="flex shrink-0 items-center justify-end gap-1">
                {contextUsageFeature ? (
                  <ContextUsageIndicatorMini
                    contextState={contextUsageFeature.contextState}
                    className="shrink-0"
                  />
                ) : null}
                {modelFeature && modelFeature.options.length >= 1 ? (
                  <div className="min-w-0 shrink-0">
                    <ModelSelector
                      value={modelValue}
                      options={modelFeature.options}
                      intelligence={
                        intelligenceFeature
                          ? {
                              value: intelligenceValue,
                              options: intelligenceFeature.options,
                              onChange: handleIntelligenceChange,
                            }
                          : undefined
                      }
                      speed={
                        speedFeature
                          ? {
                              value: speedValue,
                              options: speedFeature.options,
                              onChange: handleSpeedChange,
                            }
                          : undefined
                      }
                      disabled={disabled}
                      onOpenSettings={modelFeature.onOpenSettings}
                      settingsLabel={modelFeature.settingsLabel}
                      openDirection={modelFeature.openDirection}
                      onActivate={modelFeature.onActivate}
                      enableShortcut={modelFeature.enableShortcut ?? isEditorFocused}
                      compact={compactRuntimeControls}
                      onChange={handleModelChange}
                      onModelSelected={() => editorRef.current?.commands.focus()}
                    />
                  </div>
                ) : null}
                {renderToolbarAction(
                  actions?.elementPicker
                    ? { ...actions.elementPicker, hidden: actions.elementPicker.hidden ?? hideElementPicker }
                    : undefined,
                )}
                {renderToolbarAction(
                  actions?.consoleLogs
                    ? { ...actions.consoleLogs, hidden: actions.consoleLogs.hidden ?? hideConsoleLogs }
                    : undefined,
                )}
                {renderToolbarAction(
                  actions?.screenshot
                    ? { ...actions.screenshot, hidden: actions.screenshot.hidden ?? hideScreenshot }
                    : undefined,
                )}
                {renderToolbarAction(attachmentFeature?.imagePicker)}
                <Button
                  size="icon"
                  className="size-8 rounded-full bg-[var(--chat-input-send-bg)] text-[var(--chat-input-send-fg)] hover:bg-[var(--chat-input-send-bg-hover)] transition-none"
                  disabled={actionDisabled}
                  onClick={handleActionClick}
                  aria-label={actionIsStop ? 'Stop run' : 'Send message'}
                >
                  {actionIsStop ? (
                    <span aria-hidden="true" className="block size-2.5 shrink-0 rounded-[2px] bg-current" />
                  ) : (
                    <ArrowUp className="size-5 stroke-[2.5]" />
                  )}
                </Button>
              </div>
            </div>
            </div>
          </div>
      </div>
    </div>
  )
}
