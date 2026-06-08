import * as React from 'react'
import { ChevronDown, CircleX, PencilLine, X } from 'lucide-react'
import { MultiFileDiff, PatchDiff } from '@pierre/diffs/react'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { vscDarkPlus, vs } from 'react-syntax-highlighter/dist/cjs/styles/prism'

import { GradientSpinner } from '../../components/GradientSpinner'
import {
  createTransparentTheme,
  normalizeLanguage,
} from '../../helpers/diffUtils'
import { isReplayDebugEnabled } from '../../helpers/replayDebug'
import { toolContentToString } from '../../helpers/toolViewUtils'

const vsDarkTransparent = createTransparentTheme(vscDarkPlus)
const vsLightTransparent = createTransparentTheme(vs)

const plainTextStyles: React.CSSProperties = {
  fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  fontSize: '0.75rem',
  lineHeight: 1.5,
}

// Shared SyntaxHighlighter base props so the two fallback renderers
// (and the streaming output above them) stay visually consistent.
// Per-callsite extras (`display: 'inline'` for inline runs, `minWidth`
// for block-level patches, etc.) are spread on top of these defaults.
const HIGHLIGHTER_BASE_CUSTOM_STYLE: React.CSSProperties = {
  margin: 0,
  padding: 0,
  background: 'transparent',
  border: 'none',
  boxShadow: 'none',
  fontSize: '0.75rem',
  lineHeight: 1.5,
}

const HIGHLIGHTER_CODE_TAG_STYLE: React.CSSProperties = {
  fontFamily: plainTextStyles.fontFamily,
  fontSize: '0.75rem',
  background: 'transparent',
  border: 'none',
  boxShadow: 'none',
}

export interface EditToolPresentationProps {
  active: boolean
  wasCancelled: boolean
  hasError: boolean
  fileName?: string
  newFile?: boolean
  diffContent?: string
  oldContent?: string
  newContent?: string
  streamingOutput?: string
  language?: string
  linesAdded?: number
  linesRemoved?: number
  replacements?: number
  shimmerStyle?: React.CSSProperties
  leading?: React.ReactNode
  actionSlot?: React.ReactNode
  debugFilePath?: string
}

function useIsDarkMode() {
  const [isDarkMode, setIsDarkMode] = React.useState(() => {
    if (typeof document === 'undefined') return false
    return document.documentElement.classList.contains('dark')
  })

  React.useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const update = () => setIsDarkMode(root.classList.contains('dark'))
    update()

    if (typeof MutationObserver === 'undefined') return

    const observer = new MutationObserver(() => update())
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  return isDarkMode
}

function PlainDiffFallback({
  oldContent,
  newContent,
  language,
}: {
  oldContent: string
  newContent: string
  language: string
}) {
  const oldLines = oldContent ? oldContent.split('\n') : []
  const newLines = newContent ? newContent.split('\n') : []
  const lines = newLines.length > 0
    ? newLines.map((line, index) => ({ type: 'add' as const, number: index + 1, text: line }))
    : oldLines.map((line, index) => ({ type: 'del' as const, number: index + 1, text: line }))

  return (
    <div className="overflow-x-auto bg-(--chat-canvas) px-1 py-1 font-mono text-xs">
      <div className="min-w-max">
        {lines.map((line) => (
          <div
            key={`${line.type}-${line.number}`}
            className="grid grid-cols-[3rem_1fr] border-l-[3px]"
            style={{
              borderLeftColor: line.type === 'add' ? 'var(--chat-browser-status-success)' : 'var(--chat-browser-status-danger)',
              background: line.type === 'add' ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
            }}
          >
            <span className="select-none px-2 text-right text-(--browser-chrome-icon)">{line.number}</span>
            <SyntaxHighlighter
              language={language}
              style={vsLightTransparent}
              customStyle={{ ...HIGHLIGHTER_BASE_CUSTOM_STYLE, display: 'inline' }}
              codeTagProps={{ style: HIGHLIGHTER_CODE_TAG_STYLE }}
              PreTag="span"
            >
              {line.text || ' '}
            </SyntaxHighlighter>
          </div>
        ))}
      </div>
    </div>
  )
}

function PlainPatchFallback({
  content,
  isDarkMode,
}: {
  content: string
  isDarkMode: boolean
}) {
  return (
    <div className="overflow-x-auto bg-(--chat-canvas) px-2 py-2 font-mono text-xs">
      <SyntaxHighlighter
        language="diff"
        style={isDarkMode ? vsDarkTransparent : vsLightTransparent}
        customStyle={{ ...HIGHLIGHTER_BASE_CUSTOM_STYLE, minWidth: 'max-content' }}
        codeTagProps={{ style: HIGHLIGHTER_CODE_TAG_STYLE }}
      >
        {content}
      </SyntaxHighlighter>
    </div>
  )
}

function getEditStatusLabel({
  active,
  hasError,
  wasCancelled,
  newFile,
}: {
  active: boolean
  hasError: boolean
  wasCancelled: boolean
  newFile: boolean
}) {
  if (active) return newFile ? 'Creating' : 'Editing'
  if (hasError) return 'Failed'
  if (wasCancelled) return 'Cancelled'
  return newFile ? 'Created' : 'Edited'
}

function splitContentLines(content: string) {
  if (!content) return []
  return content.endsWith('\n') ? content.slice(0, -1).split('\n') : content.split('\n')
}

function countChangedLines(oldContent: string, newContent: string) {
  const oldLines = splitContentLines(oldContent)
  const newLines = splitContentLines(newContent)
  let start = 0

  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start += 1
  }

  let oldEnd = oldLines.length - 1
  let newEnd = newLines.length - 1

  while (
    oldEnd >= start &&
    newEnd >= start &&
    oldLines[oldEnd] === newLines[newEnd]
  ) {
    oldEnd -= 1
    newEnd -= 1
  }

  return {
    added: Math.max(0, newEnd - start + 1),
    removed: Math.max(0, oldEnd - start + 1),
  }
}

function createNewFilePatch(fileName: string, content: string) {
  const lines = splitContentLines(content)
  const addedLines = lines.map((line) => `+${line}`).join('\n')
  const body = addedLines ? `${addedLines}\n` : ''

  return [
    `diff --git a/${fileName} b/${fileName}`,
    'new file mode 100644',
    'index 0000000..0000000',
    '--- /dev/null',
    `+++ b/${fileName}`,
    `@@ -0,0 +1,${lines.length} @@`,
    body,
  ].join('\n')
}

export function EditToolPresentation({
  active,
  wasCancelled,
  hasError,
  fileName,
  newFile = false,
  diffContent: rawDiffContent = '',
  oldContent: rawOldContent = '',
  newContent: rawNewContent = '',
  streamingOutput: rawStreamingOutput = '',
  language,
  linesAdded,
  linesRemoved,
  replacements,
  shimmerStyle,
  leading,
  actionSlot,
  debugFilePath,
}: EditToolPresentationProps) {
  const [contentVisible, setContentVisible] = React.useState(true)
  const [isHeaderHovered, setIsHeaderHovered] = React.useState(false)
  const [isActionButtonHovered, setIsActionButtonHovered] = React.useState(false)
  const [usePlainFallback, setUsePlainFallback] = React.useState(false)
  const streamingContainerRef = React.useRef<HTMLDivElement>(null)
  const diffContainerRef = React.useRef<HTMLDivElement>(null)
  const isDarkMode = useIsDarkMode()
  const displayName = fileName || 'file'
  const diffContent = toolContentToString(rawDiffContent)
  const oldContent = toolContentToString(rawOldContent)
  const newContent = toolContentToString(rawNewContent)
  const streamingOutput = toolContentToString(rawStreamingOutput)
  const normalizedLanguage = React.useMemo(() => normalizeLanguage(language), [language])
  const explicitPatch = React.useMemo(() => diffContent.trim(), [diffContent])
  const synthesizedNewFilePatch = React.useMemo(() => {
    if (explicitPatch || oldContent || !newContent || !newFile) return ''
    return createNewFilePatch(displayName, newContent)
  }, [displayName, explicitPatch, newContent, newFile, oldContent])
  const renderPatch = explicitPatch || synthesizedNewFilePatch
  const hasRenderableFiles = oldContent.length > 0 || newContent.length > 0
  const canRenderPatch =
    renderPatch.length > 0 && /(^diff --git)|(^--- )|(^@@ )/m.test(renderPatch)
  const showDiff = !hasError && (hasRenderableFiles || canRenderPatch)
  const oldFileData = React.useMemo(
    () => ({ name: displayName, contents: oldContent, lang: normalizedLanguage }),
    [displayName, oldContent, normalizedLanguage],
  )
  const newFileData = React.useMemo(
    () => ({ name: displayName, contents: newContent, lang: normalizedLanguage }),
    [displayName, newContent, normalizedLanguage],
  )
  const computedAdded = React.useMemo(() => {
    const explicitAdded = typeof linesAdded === 'number' ? linesAdded : undefined
    const explicitRemoved = typeof linesRemoved === 'number' ? linesRemoved : undefined
    if ((explicitAdded ?? 0) > 0 || (explicitRemoved ?? 0) > 0 || (replacements ?? 0) > 0) {
      return explicitAdded ?? 0
    }
    if (!renderPatch) return 0
    return renderPatch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).length
  }, [linesAdded, linesRemoved, renderPatch, replacements])
  const computedRemoved = React.useMemo(() => {
    const explicitAdded = typeof linesAdded === 'number' ? linesAdded : undefined
    const explicitRemoved = typeof linesRemoved === 'number' ? linesRemoved : undefined
    if ((explicitAdded ?? 0) > 0 || (explicitRemoved ?? 0) > 0 || (replacements ?? 0) > 0) {
      return explicitRemoved ?? 0
    }
    if (!renderPatch) return 0
    return renderPatch.split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).length
  }, [linesAdded, linesRemoved, renderPatch, replacements])
  const contentChangeCounts = React.useMemo(
    () => countChangedLines(oldContent, newContent),
    [oldContent, newContent],
  )
  const useContentCountsForNewFile = newFile && !oldContent && !!newContent
  const displayAdded = useContentCountsForNewFile
    ? contentChangeCounts.added
    : computedAdded || (!renderPatch ? contentChangeCounts.added : 0)
  const displayRemoved = useContentCountsForNewFile
    ? contentChangeCounts.removed
    : computedRemoved || (!renderPatch ? contentChangeCounts.removed : 0)
  const diffStyle = React.useMemo(
    () =>
      ({
        '--diffs-font-family': plainTextStyles.fontFamily,
        '--diffs-header-font-family':
          'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        '--diffs-font-size': '12px',
        '--diffs-line-height': '18px',
        '--diffs-gap-inline': '0px',
        '--diffs-gap-block': '0px',
        '--diffs-selection-color-override': 'var(--chat-browser-accent)',
        '--diffs-bg-selection-override': 'var(--chat-browser-accent-soft)',
        '--diffs-bg-selection-number-override': 'var(--chat-browser-accent-border)',
        '--diffs-bg-selection-background-override': 'var(--chat-browser-accent-soft)',
        '--diffs-bg-selection-number-background-override': 'var(--chat-browser-accent-border)',
        '--diffs-addition-color-override': 'var(--chat-browser-status-success)',
        '--diffs-deletion-color-override': 'var(--chat-browser-status-danger)',
        '--diffs-modified-color-override': 'var(--chat-browser-status-info)',
      }) as React.CSSProperties,
    [],
  )
  const diffOptions = React.useMemo(
    () => ({
      theme: { dark: 'pierre-dark', light: 'pierre-light' },
      themeType: isDarkMode ? ('dark' as const) : ('light' as const),
      diffStyle: 'unified' as const,
      hunkSeparators: 'line-info-basic' as const,
      overflow: 'scroll' as const,
      disableFileHeader: true,
      tokenizeMaxLineLength: 1000,
      expansionLineCount: 40,
      collapsedContextThreshold: 1,
    }),
    [isDarkMode],
  )
  const showHoverEffect = isHeaderHovered && !isActionButtonHovered && !active && showDiff
  const statusLabel = getEditStatusLabel({ active, hasError, wasCancelled, newFile })
  const showStatusLabel = active || hasError || wasCancelled
  const compact = !active && !showDiff && !diffContent && !hasRenderableFiles

  React.useEffect(() => {
    setUsePlainFallback(false)
  }, [diffContent, oldContent, newContent, fileName])

  React.useEffect(() => {
    if (!showDiff || !contentVisible) return
    const wrapper = diffContainerRef.current
    const diffsEl = wrapper?.querySelector('diffs-container') as HTMLElement | null
    const hasRenderedRows = Boolean(
      diffsEl?.shadowRoot?.querySelector('pre, [data-diff], [data-file], [data-line], code'),
    )
    if (!hasRenderedRows && (newContent || oldContent || diffContent)) {
      setUsePlainFallback(true)
    }
  }, [showDiff, contentVisible, diffContent, oldContent, newContent])

  const replayDebugAttrs = isReplayDebugEnabled()
    ? {
        'data-replay-edit-card': '',
        'data-replay-file-name': displayName,
        'data-replay-file-path': debugFilePath ?? displayName,
        'data-replay-lines-added': displayAdded,
        'data-replay-lines-removed': displayRemoved,
        'data-replay-has-diff': showDiff ? 'true' : 'false',
      }
    : undefined

  if (compact) {
    return (
      <div className="inline-flex w-fit max-w-full items-center gap-1 self-start text-left leading-5 text-neutral-400 dark:text-neutral-500">
        {hasError ? (
          <X className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
        ) : wasCancelled ? (
          <CircleX className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
        ) : (
          <PencilLine className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
        )}
        <span className="flex min-w-0 max-w-[min(56rem,calc(100vw-10rem))] items-center gap-1.5 overflow-hidden truncate text-sm leading-5">
          <span className="shrink-0 text-current">{statusLabel}</span>
          <span className="truncate text-current">{displayName}</span>
        </span>
      </div>
    )
  }

  return (
    <div
      className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs"
      {...replayDebugAttrs}
    >
      <header
        className={`flex items-center gap-1.5 px-2 py-1.5 text-xs leading-3.5 transition-colors duration-150 ${
          showHoverEffect ? 'bg-(--browser-chrome-hover-bg)' : ''
        } ${!active && showDiff ? 'cursor-pointer' : ''}`}
        onClick={!active && showDiff ? () => setContentVisible(!contentVisible) : undefined}
        onMouseEnter={() => setIsHeaderHovered(true)}
        onMouseLeave={() => setIsHeaderHovered(false)}
      >
        <div className="relative size-4 shrink-0">
          {active ? (
            <GradientSpinner size={14} className="shrink-0 text-(--browser-chrome-icon)" />
          ) : hasError ? (
            <div className="absolute inset-0 flex translate-y-[0.5px] items-center justify-center">
              <X className="size-4 text-(--browser-chrome-icon)" />
            </div>
          ) : wasCancelled ? (
            <div className="absolute inset-0 flex translate-y-[0.5px] items-center justify-center">
              <CircleX className="size-4 text-(--browser-chrome-icon)" />
            </div>
          ) : (
            <>
              <div className={`absolute inset-0 flex translate-y-[0.5px] items-center justify-center transition-opacity duration-150 ${showHoverEffect ? 'opacity-0' : 'opacity-100'}`}>
                {leading}
              </div>
              <div className={`absolute inset-0 flex translate-y-[0.5px] items-center justify-center transition-opacity duration-150 ${showHoverEffect ? 'opacity-100' : 'opacity-0'}`}>
                <ChevronDown className={`size-4 text-(--browser-chrome-icon) transition-transform duration-150 ${!contentVisible ? '-rotate-90' : ''}`} />
              </div>
            </>
          )}
        </div>

        <span
          className="flex min-w-0 translate-y-[0.5px] items-center gap-1 font-medium leading-3.5 text-(--browser-chrome-icon)"
          style={active ? shimmerStyle : undefined}
        >
          {showStatusLabel ? (
            <span className="shrink-0 text-(--browser-chrome-icon)">{statusLabel}</span>
          ) : null}
          <span className="truncate font-normal text-(--browser-chrome-icon)">{displayName}</span>
        </span>

        {!active && !hasError && (displayAdded > 0 || displayRemoved > 0) ? (
          <div className="flex items-center gap-1.5">
            {(() => {
              const effectiveAdded =
                displayAdded === displayRemoved && replacements && replacements > 0
                  ? replacements
                  : displayAdded
              const effectiveRemoved =
                displayAdded === displayRemoved && replacements && replacements > 0
                  ? replacements
                  : displayRemoved
              return (
                <>
                  {effectiveAdded > 0 ? (
                    <span className="font-mono text-[10px] font-medium text-(--chat-browser-status-success)">+{effectiveAdded}</span>
                  ) : null}
                  {effectiveRemoved > 0 ? (
                    <span className="font-mono text-[10px] font-medium text-(--chat-browser-status-danger)">-{effectiveRemoved}</span>
                  ) : null}
                </>
              )
            })()}
          </div>
        ) : null}

        {!active && actionSlot ? (
          <>
            <div className="flex-1" />
            <div
              onMouseEnter={() => setIsActionButtonHovered(true)}
              onMouseLeave={() => setIsActionButtonHovered(false)}
              onClick={(event) => event.stopPropagation()}
            >
              {actionSlot}
            </div>
          </>
        ) : null}
      </header>

      {active && streamingOutput ? (
        <div
          ref={streamingContainerRef}
          className="scrollbar-hide overflow-x-auto border-t border-(--chat-surface-border) bg-(--chat-canvas) px-1 pb-1 pt-1 font-mono text-sm"
        >
          <div className="min-w-max">
            {streamingOutput.split('\n').map((line, index) => (
              <div
                key={index}
                className="whitespace-pre border-l-[3px] bg-amber-50/50 px-3 dark:bg-amber-900/20"
                style={{
                  borderLeftColor: isDarkMode ? '#92702B' : '#D4A847',
                }}
              >
                <SyntaxHighlighter
                  language={normalizedLanguage}
                  style={isDarkMode ? vsDarkTransparent : vsLightTransparent}
                  customStyle={{ ...HIGHLIGHTER_BASE_CUSTOM_STYLE, display: 'inline' }}
                  codeTagProps={{ style: HIGHLIGHTER_CODE_TAG_STYLE }}
                  PreTag="span"
                >
                  {line || ' '}
                </SyntaxHighlighter>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {!active && showDiff ? (
        <div
          ref={diffContainerRef}
          className={`border-t border-(--chat-surface-border) bg-(--chat-canvas) px-2 py-1 ${
            contentVisible ? 'max-h-[420px] overflow-y-auto scrollbar-hide' : 'hidden'
          }`}
        >
          {usePlainFallback ? (
            <PlainDiffFallback
              oldContent={oldContent}
              newContent={newContent}
              language={normalizedLanguage}
            />
          ) : canRenderPatch ? (
            <PatchDiff
              patch={renderPatch}
              options={diffOptions}
              style={diffStyle}
              disableWorkerPool
            />
          ) : hasRenderableFiles ? (
            <MultiFileDiff
              oldFile={oldFileData}
              newFile={newFileData}
              options={diffOptions}
              style={diffStyle}
              disableWorkerPool
            />
          ) : (
            <div className="px-1 py-1">
              <p className="text-[11px] text-(--browser-chrome-icon)">Diff data was provided in a non-patch format.</p>
            </div>
          )}
        </div>
      ) : null}

      {!active && !hasError && !hasRenderableFiles && !canRenderPatch && diffContent ? (
        <div
          className={`border-t border-(--chat-surface-border) ${
            contentVisible ? 'max-h-[420px] overflow-y-auto scrollbar-hide' : 'hidden'
          }`}
        >
          <PlainPatchFallback content={diffContent} isDarkMode={isDarkMode} />
        </div>
      ) : null}
    </div>
  )
}
