import * as React from 'react'
import { Check, ChevronDown, Clipboard, Download, type LucideIcon } from 'lucide-react'

import { cn } from '@inspector/ui'

import { MemoizedMarkdownMessage } from '../../markdown/MemoizedMarkdownMessage'
import { createAssistantMarkdownComponents } from '../../markdown/assistantMarkdownComponents'

export interface PlanDocumentPresentationProps {
  markdown: string
  title?: string
  isStreaming?: boolean
}

const planMarkdownComponents = {
  ...createAssistantMarkdownComponents(),
  h1({ children, ...props }: any) {
    return <h1 className="mb-4 text-[23px] font-medium leading-[1.3] tracking-normal text-neutral-950 not-first:mt-7 dark:text-neutral-50" {...props}>{children}</h1>
  },
  h2({ children, ...props }: any) {
    return <h2 className="mb-2.5 text-[19px] font-medium leading-[1.35] tracking-normal text-neutral-950 not-first:mt-6 dark:text-neutral-50" {...props}>{children}</h2>
  },
  h3({ children, ...props }: any) {
    return <h3 className="mb-2 text-[16px] font-medium leading-[1.4] tracking-normal text-neutral-900 not-first:mt-5 dark:text-neutral-100" {...props}>{children}</h3>
  },
  p({ children, ...props }: any) {
    return <p className="not-first:mt-3" {...props}>{children}</p>
  },
  ul(props: any) {
    return <ul className="my-3 ml-6 list-outside list-disc space-y-2" {...props} />
  },
  ol(props: any) {
    return <ol className="my-3 ml-6 list-outside list-decimal space-y-2" {...props} />
  },
  li(props: any) {
    return <li className="pl-0.5" {...props} />
  },
  strong(props: any) {
    return <strong className="font-normal" {...props} />
  },
}
const COLLAPSED_MAX_HEIGHT = 410
const COLLAPSED_SURFACE_MASK = 'linear-gradient(to bottom, black 0%, black calc(100% - 56px), transparent 100%)'

type BrowserShellHost = {
  writeClipboardText?: (text: string) => Promise<boolean>
  saveTextFile?: (request: { defaultPath?: string; content: string }) => Promise<{ success: boolean }>
}

function getBrowserShellHost(): BrowserShellHost | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as Window & { browserShell?: BrowserShellHost }).browserShell
}

async function copyText(text: string): Promise<boolean> {
  const browserShell = getBrowserShellHost()
  if (browserShell?.writeClipboardText) {
    await browserShell.writeClipboardText(text)
    return true
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return true
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } finally {
    document.body.removeChild(textarea)
  }
}

async function savePlanText(markdown: string): Promise<boolean> {
  const browserShell = getBrowserShellHost()
  if (browserShell?.saveTextFile) {
    const result = await browserShell.saveTextFile({
      defaultPath: 'plan.md',
      content: markdown,
    })
    return result.success
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'plan.md'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  document.body.removeChild(anchor)
  return true
}

function normalizePlanMarkdown(markdown: string): string {
  return markdown.replace(
    /^(#{1,6}\s+.+?)(?:\s+[—-]\s+Decision-Complete Plan)(\s*)$/im,
    '$1$2',
  )
}

function useTemporarySuccessState<TSuccess extends string>(successState: TSuccess) {
  const [state, setState] = React.useState<'idle' | TSuccess>('idle')

  React.useEffect(() => {
    if (state === 'idle') return
    const timeout = window.setTimeout(() => setState('idle'), 1200)
    return () => window.clearTimeout(timeout)
  }, [state])

  const setSucceeded = React.useCallback((succeeded: boolean) => {
    setState(succeeded ? successState : 'idle')
  }, [successState])

  return [state, setSucceeded] as const
}

function PlanDocumentActionButton({
  label,
  icon: Icon,
  isSuccessful,
  onClick,
}: {
  label: string
  icon: LucideIcon
  isSuccessful: boolean
  onClick: () => void | Promise<void>
}) {
  return (
    <button
      type="button"
      className="inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-black/5 hover:text-neutral-800 dark:hover:bg-white/10 dark:hover:text-neutral-100"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <span className="relative inline-flex size-3.5 items-center justify-center">
        <Icon
          className={cn(
            'absolute size-3.5 transition-all duration-150 ease-out',
            isSuccessful ? 'scale-75 opacity-0' : 'scale-100 opacity-100',
          )}
        />
        <Check
          className={cn(
            'absolute size-3.5 transition-all duration-150 ease-out',
            isSuccessful ? 'scale-100 opacity-100' : 'scale-75 opacity-0',
          )}
        />
      </span>
    </button>
  )
}

function PlanDocumentHeader({
  title,
  copyState,
  downloadState,
  hasOverflow,
  expanded,
  onCopy,
  onDownload,
  onToggleExpanded,
}: {
  title: string
  copyState: 'idle' | 'copied'
  downloadState: 'idle' | 'saved'
  hasOverflow: boolean
  expanded: boolean
  onCopy: () => void | Promise<void>
  onDownload: () => void | Promise<void>
  onToggleExpanded: () => void
}) {
  return (
    <header className="relative z-10 flex items-center gap-3 px-4 pb-4 pt-3.5">
      <h2 className="text-[14px] font-medium leading-5 tracking-normal text-neutral-900 dark:text-neutral-100">{title}</h2>
      <div className="ml-auto flex items-center gap-1 text-neutral-500 dark:text-neutral-400">
        <PlanDocumentActionButton
          label="Download plan"
          icon={Download}
          isSuccessful={downloadState === 'saved'}
          onClick={onDownload}
        />
        <PlanDocumentActionButton
          label="Copy plan"
          icon={Clipboard}
          isSuccessful={copyState === 'copied'}
          onClick={onCopy}
        />
        {hasOverflow ? (
          <button
            type="button"
            className="inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-black/5 hover:text-neutral-800 dark:hover:bg-white/10 dark:hover:text-neutral-100"
            onClick={onToggleExpanded}
            aria-label={expanded ? 'Collapse plan' : 'Expand plan'}
            title={expanded ? 'Collapse plan' : 'Expand plan'}
          >
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-200 ease-out',
                expanded ? 'rotate-180' : 'rotate-0',
              )}
            />
          </button>
        ) : null}
      </div>
    </header>
  )
}

export function PlanDocumentPresentation({
  markdown,
  title = 'Plan',
  isStreaming = false,
}: PlanDocumentPresentationProps) {
  const [expanded, setExpanded] = React.useState(false)
  const [copyState, setCopySucceeded] = useTemporarySuccessState('copied')
  const [downloadState, setDownloadSucceeded] = useTemporarySuccessState('saved')
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const [hasOverflow, setHasOverflow] = React.useState(false)
  const displayMarkdown = React.useMemo(() => normalizePlanMarkdown(markdown), [markdown])

  React.useLayoutEffect(() => {
    const element = contentRef.current
    if (!element) return
    setHasOverflow(element.scrollHeight > COLLAPSED_MAX_HEIGHT + 8)
  }, [displayMarkdown, expanded])

  const shouldCollapse = hasOverflow && !expanded

  const copyPlan = React.useCallback(async () => {
    try {
      setCopySucceeded(await copyText(displayMarkdown))
    } catch {
      setCopySucceeded(false)
    }
  }, [displayMarkdown, setCopySucceeded])

  const downloadPlan = React.useCallback(async () => {
    try {
      setDownloadSucceeded(await savePlanText(displayMarkdown))
    } catch {
      setDownloadSucceeded(false)
    }
  }, [displayMarkdown, setDownloadSucceeded])

  if (!displayMarkdown.trim()) return null

  return (
    <section
      className="relative overflow-hidden rounded-2xl text-neutral-900 [--plan-surface-bg:rgb(245_245_245)] dark:text-neutral-100 dark:[--plan-surface-bg:rgb(23_23_23_/_0.8)]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-2xl"
        style={{
          background: 'var(--plan-surface-bg, rgb(245 245 245))',
          maskImage: shouldCollapse ? COLLAPSED_SURFACE_MASK : undefined,
          WebkitMaskImage: shouldCollapse ? COLLAPSED_SURFACE_MASK : undefined,
        }}
      />

      <PlanDocumentHeader
        title={title}
        copyState={copyState}
        downloadState={downloadState}
        hasOverflow={hasOverflow}
        expanded={expanded}
        onCopy={copyPlan}
        onDownload={downloadPlan}
        onToggleExpanded={() => setExpanded((value) => !value)}
      />

      <div className={cn('relative z-10 px-4', expanded ? 'pb-5' : 'pb-1')}>
        <div
          ref={contentRef}
          className={cn(
            'overflow-hidden transition-[max-height] duration-200 ease-out',
          )}
          style={{ maxHeight: expanded ? undefined : COLLAPSED_MAX_HEIGHT }}
        >
          <MemoizedMarkdownMessage
            id="codex-plan-markdown"
            text={displayMarkdown}
            isStreaming={isStreaming}
            components={planMarkdownComponents}
            className="text-[14px] font-normal leading-6 text-neutral-800 dark:text-neutral-200 [&_code]:bg-black/5 dark:[&_code]:bg-white/10"
          />
        </div>

        {shouldCollapse ? (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[var(--plan-chat-bg)] via-[var(--plan-chat-bg)] to-transparent"
            style={{
              ['--plan-chat-bg' as string]: 'var(--pane-bg-solid, var(--window-c-bg-base, #fff))',
            }}
          >
            <button
              type="button"
              className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-neutral-950 px-3.5 py-1.5 text-[12px] font-medium leading-4 text-white shadow-sm transition-colors hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-white"
              onClick={() => setExpanded(true)}
            >
              Expand plan
            </button>
          </div>
        ) : null}
      </div>

    </section>
  )
}
