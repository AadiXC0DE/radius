import type * as React from 'react'
import type { AgentEventItem } from '@inspector/chat-core'
import {
  getBrowserHarnessTranscriptTitle,
  isBrowserHarnessToolName,
  redactBrowserHarnessArgs,
  redactBrowserHarnessValue,
} from '@inspector/chat-core/agent/browser-harness'
import type { SolRendererRegistry } from '../sol'
import { MemoizedMarkdownMessage } from '../markdown/MemoizedMarkdownMessage'
import { BoundedStreamView } from '../components/BoundedStreamView'
import { CodeBlock } from '../markdown/CodeBlock'
import { EditToolPresentation } from '../tools/Edit'
import { GenericToolPresentation } from '../tools/Generic'
import { McpToolPresentation } from '../tools/Mcp'
import { PlanDocumentTool, extractPlanDocumentPayload } from '../tools/PlanDocument'
import { ReadToolPresentation } from '../tools/Read'
import { SystemNoticeView, type SharedSystemItem } from '../components/SystemNoticeView'
import { TerminalToolPresentation } from '../tools/Terminal'
import { TodosToolPresentation, type SharedTodoItem } from '../tools/Todos'
import { WebFetchToolPresentation } from '../tools/WebFetch'
import { WebSearchToolPresentation, type WebSearchResult } from '../tools/WebSearch'
import { WriteToolPresentation } from '../tools/Write'
import { SharedAssistantTextView } from './SharedAssistantTextView'
import { createAssistantMarkdownComponents } from '../markdown/assistantMarkdownComponents'
import {
  bytesWrittenFromToolContent,
  deriveFileResultViewModel,
  deriveIsNewFile,
  extractFileResults,
  fileContentFromToolContent,
  getDomain,
  getFileName,
  toolContentToString,
} from '../helpers/toolViewUtils'
import { normalizeLanguage } from '../helpers/diffUtils'
import { getSetiIconData } from './languageIcon'

export interface SharedAgentItemRendererProps {
  item: AgentEventItem
  isStreaming?: boolean
  solRendererRegistry?: SolRendererRegistry
  nestedInSharedHeading?: boolean
}

const assistantMarkdownComponents = createAssistantMarkdownComponents()

export function SharedAgentItemRenderer({
  item,
  isStreaming = false,
  solRendererRegistry,
  nestedInSharedHeading = false,
}: SharedAgentItemRendererProps) {
  const renderDefault = (): React.ReactNode => {
    switch (item.kind) {
    case 'assistant':
      return (
        <SharedAssistantTextView
          text={item.text}
          segmentId={item.segmentId}
          runId={item.runId}
          isFinal={item.isFinal || !isStreaming}
          memoryCitation={item.memoryCitation}
          components={assistantMarkdownComponents}
        />
      )
    case 'thinking':
      if (!item.text) return null
      return (
        <BoundedStreamView active={!item.isComplete} maxHeight={160} fadeEdges="top">
          <MemoizedMarkdownMessage
            id={item.key}
            text={item.text}
            variant="thinking"
            components={assistantMarkdownComponents}
            isStreaming={!item.isComplete}
          />
        </BoundedStreamView>
      )
    case 'tool':
      return <SharedToolItemView item={item} nestedInSharedHeading={nestedInSharedHeading} />
    case 'system':
      return <SystemNoticeView item={item as unknown as SharedSystemItem} />
    case 'error':
      return (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
          <div className="font-medium">Error{item.source ? ` · ${item.source}` : ''}</div>
          <div className="mt-1 whitespace-pre-wrap">{item.message}</div>
        </div>
      )
    case 'log':
      return (
        <pre className="overflow-x-auto rounded-md bg-neutral-100 px-2 py-1 text-[11px] leading-snug text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
          {item.text}
        </pre>
      )
    case 'interleaved-explore':
    case 'explore':
      return (
        <div className="space-y-1 border-l border-(--chat-surface-border) pl-3">
          {item.items.map((child, index) => (
            <SharedAgentItemRenderer
              key={child.key || `${item.key}-${index}`}
              item={child.kind === 'thinking-segment'
                ? {
                    kind: 'thinking',
                    key: child.key,
                    runId: item.runId,
                    text: child.text,
                    isComplete: true,
                  }
                : child}
              isStreaming={isStreaming && index === item.items.length - 1}
              solRendererRegistry={solRendererRegistry}
              nestedInSharedHeading={child.kind === 'tool' ? true : nestedInSharedHeading}
            />
          ))}
        </div>
      )
    default:
      return null
    }
  }

  const extensionRendered = solRendererRegistry?.render(item, {
    isStreaming,
    renderDefault,
  })
  if (extensionRendered !== undefined) return <>{extensionRendered}</>

  return <>{renderDefault()}</>
}

function SharedToolItemView({
  item,
  nestedInSharedHeading,
}: {
  item: Extract<AgentEventItem, { kind: 'tool' }>
  nestedInSharedHeading: boolean
}) {
  const active = item.status === 'pending' || item.status === 'started' || item.status === 'streaming'
  const wasCancelled = item.status === 'cancelled' || item.status === 'skipped'
  const payload = (item.payload ?? {}) as {
    args?: Record<string, unknown>
    result?: { success?: unknown; error?: unknown }
    streamingOutput?: string
  }
  const args = payload.args ?? {}
  const success = (payload.result?.success ?? {}) as Record<string, unknown>
  const errorObj = payload.result?.error as Record<string, unknown> | undefined
  const hasError = Boolean(errorObj)
  const toolName = (item.toolName ?? '').toLowerCase()

  if (isBrowserHarnessToolName(toolName)) {
    const displayArgs = redactBrowserHarnessArgs(toolName, args)
    const displayResult = payload.result ? redactBrowserHarnessValue(payload.result) : undefined
    const transcriptTitle = getBrowserHarnessTranscriptTitle(toolName, item.status)
    return (
      <GenericToolPresentation
        label={transcriptTitle}
        status={active ? 'active' : wasCancelled ? 'cancelled' : 'idle'}
        activeLabel={transcriptTitle}
        summary={{
          label: hasError || wasCancelled ? 'Failed' : 'Completed',
          detail: Object.keys(args).length > 0 ? Object.keys(args).join(', ') : undefined,
          success: !hasError && !wasCancelled,
        }}
        hasError={hasError || wasCancelled}
        jsonString={safeJson({
          toolName: item.toolName,
          status: item.status,
          callId: item.callId,
          args: displayArgs,
          ...(displayResult ? { result: displayResult } : {}),
          ...(payload.streamingOutput ? { streamingOutput: payload.streamingOutput } : {}),
        })}
      />
    )
  }

  if (item.tool?.protocol === 'mcp' || item.toolName?.includes('__') || item.toolName === 'CodexMcpTool') {
    return (
      <McpToolPresentation
        status={active ? 'running' : item.status === 'completed' ? 'completed' : 'pending'}
        displayName={item.label || item.toolName || 'MCP Tool'}
        argsKeys={Object.keys(args)}
        resultText={typeof success === 'string' ? success : safeJson(success)}
        hasError={hasError}
        showIcon={!nestedInSharedHeading}
      />
    )
  }

  if (extractPlanDocumentPayload(item, payload)) {
    return <PlanDocumentTool item={item} payload={payload} />
  }

  if (toolName === 'todowrite' || toolName === 'todoread' || toolName === 'codexplan') {
    const todos = ((success as { todos?: unknown }).todos ?? (args as { todos?: unknown }).todos ?? []) as SharedTodoItem[]
    const totalCount = Number((success as { totalCount?: unknown }).totalCount ?? (Array.isArray(todos) ? todos.length : 0))
    const hasExplicitMerge = (args as { merge?: unknown }).merge !== undefined
    const hasCompletedTodo = Array.isArray(todos) && todos.some((todo) =>
      todo.status === 'completed' || todo.status === 'TODO_STATUS_COMPLETED',
    )
    return (
      <TodosToolPresentation
        active={active}
        globalIsStreaming={active}
        todos={Array.isArray(todos) ? todos : []}
        totalCount={Number.isFinite(totalCount) ? totalCount : undefined}
        merge={hasExplicitMerge ? Boolean((args as { merge?: unknown }).merge) : hasCompletedTodo}
      />
    )
  }

  if (/(?:^|_)(bash|terminal|run|exec|shell)(?:$|_)/.test(toolName)) {
    const command = String((args as { command?: unknown }).command ?? '')
    const output = String((success as { output?: unknown; stdout?: unknown }).output ?? (success as { stdout?: unknown }).stdout ?? '')
    return <TerminalToolPresentation active={active} wasCancelled={wasCancelled} hasError={hasError} command={command} output={output} />
  }

  if (
    /(?:^|_)(write|create|edit|patch)(?:$|_)/.test(toolName) ||
    toolName === 'str_replace' ||
    toolName === 'str_replace_editor' ||
    toolName === 'apply_diff'
  ) {
    const fileResults = extractFileResults(success)

    if (fileResults.length > 0) {
      return (
        <div className="space-y-1.5">
          {fileResults.map((fileSuccess, index) => {
            const view = deriveFileResultViewModel(fileSuccess, index)
            const iconData = getSetiIconData(view.filePath)
            const IconComponent = iconData.component

            return (
              <EditToolPresentation
                key={`${view.filePath}-${index}`}
                active={active}
                wasCancelled={wasCancelled}
                fileName={getFileName(view.filePath || 'file')}
                language={normalizeLanguage(view.filePath.split('.').pop() || 'text')}
                diffContent={view.diffContent || undefined}
                oldContent={view.beforeContent}
                newContent={view.afterContent}
                hasError={hasError}
                leading={
                  <IconComponent className={`size-4 ${iconData.colorClass}`} fontSize="1.85em" />
                }
                newFile={view.isNewFile}
                linesAdded={view.linesAdded}
                linesRemoved={view.linesRemoved}
                replacements={view.replacements}
                debugFilePath={view.filePath}
              />
            )
          })}
        </div>
      )
    }

    const filePath = String((args as { path?: unknown; filePath?: unknown; file_path?: unknown }).path ??
      (args as { filePath?: unknown }).filePath ??
      (args as { file_path?: unknown }).file_path ??
      (success as { path?: unknown }).path ??
      '')
    const diffString = toolContentToString((success as { diffString?: unknown }).diffString) ||
      toolContentToString((success as { diff?: unknown }).diff) ||
      undefined
    const streamingOutput = fileContentFromToolContent(payload.streamingOutput)
    const beforeContent = toolContentToString((success as { beforeFullFileContent?: unknown }).beforeFullFileContent)
    const content =
      toolContentToString((success as { afterFullFileContent?: unknown }).afterFullFileContent) ||
      fileContentFromToolContent((success as { content?: unknown }).content) ||
      toolContentToString((args as { content?: unknown }).content) ||
      streamingOutput ||
      undefined

    const iconData = getSetiIconData(filePath)
    const IconComponent = iconData.component
    const leading = (
      <IconComponent className={`size-4 ${iconData.colorClass}`} fontSize="1.85em" />
    )
    const linesAdded = typeof success.linesAdded === 'number' ? success.linesAdded : undefined
    const linesRemoved = typeof success.linesRemoved === 'number' ? success.linesRemoved : undefined
    const replacements = typeof success.replacements === 'number' ? success.replacements : undefined
    const isNewFile = deriveIsNewFile(beforeContent, content, (success as { newFile?: unknown }).newFile)

    if (diffString || content || streamingOutput) {
      return (
        <EditToolPresentation
          active={active}
          wasCancelled={wasCancelled}
          fileName={getFileName(filePath || 'file')}
          language={normalizeLanguage(filePath.split('.').pop() || 'text')}
          diffContent={diffString}
          oldContent={beforeContent}
          newContent={content}
          streamingOutput={streamingOutput}
          hasError={hasError}
          leading={leading}
          newFile={isNewFile}
          linesAdded={linesAdded}
          linesRemoved={linesRemoved}
          replacements={replacements}
          debugFilePath={filePath}
        />
      )
    }

    return (
      <WriteToolPresentation
        active={active}
        wasCancelled={wasCancelled}
        fileName={getFileName(filePath || 'file')}
        bytesWritten={bytesWrittenFromToolContent((success as { content?: unknown }).content)}
        isNewFile={Boolean((success as { newFile?: unknown }).newFile ?? true)}
        hasError={hasError}
        leading={leading}
      />
    )
  }

  if (/(?:^|_)(read|view|open)(?:$|_)/.test(toolName)) {
    const path = String((args as { path?: unknown; filePath?: unknown }).path ?? (args as { filePath?: unknown }).filePath ?? '')
    return <ReadToolPresentation active={active} displayName={getFileName(path) || 'file'} path={path} />
  }

  if (/(?:^|_)(webfetch|web_fetch|fetch|browser)(?:$|_)/.test(toolName)) {
    const url = String((args as { url?: unknown }).url ?? '')
    return <WebFetchToolPresentation active={active} url={url} domain={getDomain(url)} errorMessage={hasError ? safeJson(errorObj) : undefined} />
  }

  if (/(?:^|_)(websearch|web_search|search)(?:$|_)/.test(toolName)) {
    const nestedDetails = success && typeof success === 'object' && 'details' in success && (success as { details?: unknown }).details && typeof (success as { details?: unknown }).details === 'object'
      ? (success as { details: Record<string, unknown> }).details
      : undefined
    const searchSuccess = nestedDetails ?? success
    const query = String((searchSuccess as { query?: unknown }).query ?? (args as { query?: unknown }).query ?? (args as { pattern?: unknown }).pattern ?? '')
    const results = ((searchSuccess as { results?: unknown }).results ?? []) as WebSearchResult[]
    return <WebSearchToolPresentation active={active} query={query} results={Array.isArray(results) ? results : []} getDomain={getDomain} errorMessage={hasError ? safeJson(errorObj) : undefined} />
  }

  if (typeof success === 'string') {
    return <CodeBlock code={success} language="text" />
  }

  return (
    <GenericToolPresentation
      label={item.label || item.toolName || 'Tool'}
      status={active ? 'active' : wasCancelled ? 'cancelled' : 'idle'}
      summary={null}
      hasError={hasError}
      jsonString={safeJson(success || args)}
    />
  )
}

function safeJson(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value ?? '')
  }
}
