import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import type { AgentEvent, AgentToolCallEvent, ToolKind, ToolMetadata } from '@inspector/chat-core'
import { processAgentDataOnce } from '@inspector/chat-core'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { AgentItemRenderer } from '@renderer/features/chat/components/agent-item-renderer'
import { BrowserShellToolHostProvider } from '@renderer/features/chat/components/browser-shell-tool-host-provider'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()

document.documentElement.dataset.page = 'editing-events'

const WORKSPACE_PATH = '/Users/dev/.codex/worktrees/8724/inspector-monorepo'
const BASE_TIMESTAMP_MS = 1_800_000_000_000
const PRESENTATION_PATH = '/Users/dev/.codex/worktrees/8724/inspector-monorepo/packages/chat-ui/src/tools/Edit/Presentation.tsx'

type PiEditToolName = 'edit' | 'write'
type PiToolExecutionEventType = 'tool_execution_start' | 'tool_execution_update' | 'tool_execution_end'

type PiToolExecutionFixture = {
  type: PiToolExecutionEventType
  toolCallId: string
  toolName: PiEditToolName
  args?: Record<string, unknown>
  result?: unknown
  isError?: boolean
  partialResult?: unknown
}

type PiEditingScenario = {
  id: string
  title: string
  description: string
  isStreaming: boolean
  rawEvents: PiToolExecutionFixture[]
}

const presentationOldBlock = [
  '            <header className="flex items-center gap-1.5 bg-(--chat-surface-muted) px-2 py-1.5 text-xs leading-3.5">',
  '              <span className="min-w-0 truncate font-normal text-[#4DABFF]">',
].join('\n')

const presentationNewBlock = [
  '            <header className="flex min-h-8 items-center gap-1.5 bg-(--chat-surface-muted) px-2.5 py-1 text-sm leading-5">',
  '              <span className="min-w-0 truncate font-normal text-(--theme-fg-muted)">',
].join('\n')

const beforePresentation = [
  '          <div className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs">',
  presentationOldBlock,
  '                {displayName}',
  '',
].join('\n')

const afterPresentation = [
  '          <div className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs">',
  presentationNewBlock,
  '                {displayName}',
  '',
].join('\n')

const presentationPatch = [
  `diff --git a/${PRESENTATION_PATH} b/${PRESENTATION_PATH}`,
  `--- a/${PRESENTATION_PATH}`,
  `+++ b/${PRESENTATION_PATH}`,
  '@@ -431,4 +431,4 @@',
  '           <div className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs">',
  '-            <header className="flex items-center gap-1.5 bg-(--chat-surface-muted) px-2 py-1.5 text-xs leading-3.5">',
  '-              <span className="min-w-0 truncate font-normal text-[#4DABFF]">',
  '+            <header className="flex min-h-8 items-center gap-1.5 bg-(--chat-surface-muted) px-2.5 py-1 text-sm leading-5">',
  '+              <span className="min-w-0 truncate font-normal text-(--theme-fg-muted)">',
  '                 {displayName}',
].join('\n')

const presentationEditArgs = {
  path: PRESENTATION_PATH,
  edits: [
    {
      oldText: presentationOldBlock,
      newText: presentationNewBlock,
    },
  ],
}

function toolKind(toolName: PiEditToolName): ToolKind {
  return toolName === 'write' ? 'write' : 'edit'
}

function toolMetadata(toolName: PiEditToolName): ToolMetadata {
  return {
    kind: toolKind(toolName),
    protocol: 'native',
    isExploreLike: false,
  }
}

function pathArg(args: Record<string, unknown> | undefined): string | undefined {
  for (const key of ['path', 'file', 'filename', 'file_path', 'filePath', 'target_file']) {
    const value = args?.[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

function toolLabel(toolName: PiEditToolName, args: Record<string, unknown> | undefined): string {
  const path = pathArg(args)
  if (toolName === 'write') return path ? `Writing ${path}` : 'write'
  return path ? `Editing ${path}` : 'edit'
}

function stringifyValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function extractToolResultText(value: unknown): string {
  if (!value || typeof value !== 'object') return stringifyValue(value)
  const result = value as { content?: Array<{ type?: string; text?: string }>; details?: unknown }
  if (Array.isArray(result.content)) {
    const text = result.content
      .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .join('\n')
      .trim()
    if (text) return text
  }
  return stringifyValue(result.details ?? value)
}

function normalizeToolResult(raw: PiToolExecutionFixture): unknown {
  if (raw.result && typeof raw.result === 'object') {
    const record = raw.result as Record<string, unknown>
    if ('success' in record || 'error' in record) return raw.result
  }
  return raw.isError ? { error: raw.result } : { success: raw.result }
}

function normalizePiEditingEvent(scenarioId: string, index: number, raw: PiToolExecutionFixture): AgentToolCallEvent {
  const runId = `pi-editing-events-${scenarioId}`
  const base = {
    type: 'tool_call' as const,
    runId,
    callId: raw.toolCallId,
    toolName: raw.toolName,
    toolLabel: toolLabel(raw.toolName, raw.args),
    args: raw.args,
    timestampMs: BASE_TIMESTAMP_MS + index,
    raw: { ...raw, __adapter: 'pi' },
    tool: toolMetadata(raw.toolName),
  }

  switch (raw.type) {
    case 'tool_execution_start':
      return {
        ...base,
        subtype: 'started',
      }
    case 'tool_execution_update':
      return {
        ...base,
        subtype: 'streaming',
        streamingOutput: extractToolResultText(raw.partialResult),
      }
    case 'tool_execution_end':
      return {
        ...base,
        subtype: raw.isError ? 'cancelled' : 'completed',
        result: normalizeToolResult(raw),
        streamingOutput: extractToolResultText(raw.result),
      }
  }
}

function editSuccessResult() {
  return {
    content: [
      {
        type: 'text',
        text: 'Successfully replaced 1 block(s) in packages/chat-ui/src/tools/Edit/Presentation.tsx.',
      },
    ],
    details: {
      diff: presentationPatch,
      diffString: presentationPatch,
      firstChangedLine: 378,
      beforeFullFileContent: beforePresentation,
      afterFullFileContent: afterPresentation,
    },
  }
}

const fullContentFixturePath = 'src/renderer/features/agents/components/agent-send-button.tsx'
const fullContentBefore = Array.from({ length: 230 }, (_, index) => {
  const lineNumber = index + 1
  if (lineNumber === 36) return '  ariaLabel?: string'
  if (lineNumber === 37) return '  /** Current mode, accepted for compatibility; styling stays orange across modes. */'
  if (lineNumber === 38) return '  mode?: AgentMode'
  if (lineNumber === 217) return '  // Send button styling (orange across modes)'
  if (lineNumber === 220) return '  const modeClass ='
  if (lineNumber === 221) return '    "!bg-orange-500 hover:!bg-orange-600 !text-white !shadow-none"'
  return `  // fixture context line ${lineNumber}`
}).join('\n')
const fullContentAfter = Array.from({ length: 230 }, (_, index) => {
  const lineNumber = index + 1
  if (lineNumber === 36) return '  ariaLabel?: string'
  if (lineNumber === 37) return '  /** Current mode, accepted for compatibility; styling stays pink across modes. */'
  if (lineNumber === 38) return '  mode?: AgentMode'
  if (lineNumber === 217) return '  // Send button styling (pink across modes)'
  if (lineNumber === 220) return '  const modeClass ='
  if (lineNumber === 221) return '    "!bg-pink-500 hover:!bg-pink-600 !text-white !shadow-none"'
  return `  // fixture context line ${lineNumber}`
}).join('\n')

function editFullContentSuccessResult() {
  return {
    content: [
      {
        type: 'text',
        text: `Successfully replaced 3 block(s) in ${fullContentFixturePath}`,
      },
    ],
    details: {
      beforeFullFileContent: fullContentBefore,
      afterFullFileContent: fullContentAfter,
      linesAdded: 3,
      linesRemoved: 3,
    },
  }
}

const numberedDiffContent = [
  '     ...',
  '  33   /** Button size */',
  '  34   size?: "sm" | "default" | "lg"',
  '  35   /** Custom aria-label */',
  '  36   ariaLabel?: string',
  '- 37   /** Current mode, accepted for compatibility; styling stays pink across modes. */',
  '+ 37   /** Current mode, accepted for compatibility; styling stays purple across modes. */',
  '  38   mode?: AgentMode',
  '  39   /** Whether input has content (used during streaming to show send-to-queue arrow) */',
  '  40   hasContent?: boolean',
  '  41   /** Whether to show voice input mode (mic icon when no content) */',
  '     ...',
  ' 214   const glowClass = shouldShowGlow',
  ' 215     ? "shadow-[0_0_0_2px_white,0_0_0_4px_rgba(0,0,0,0.06)] dark:shadow-[0_0_0_2px_#1a1a1a,0_0_0_4px_rgba(255,255,255,0.08)]"',
  ' 216     : undefined',
  ' 217 ',
  '-218   // Send button styling (pink across modes)',
  '+218   // Send button styling (purple across modes)',
  ' 219   // Recording state uses same styling as normal mode (wave indicator shows recording state)',
  ' 220   const modeClass =',
  '-221     "!bg-pink-500 hover:!bg-pink-600 !text-white !shadow-none"',
  '+221     "!bg-purple-500 hover:!bg-purple-600 !text-white !shadow-none"',
  ' 222 ',
  ' 223   // Handle button interactions for voice mode',
  ' 224   // Supports both hold-to-talk AND click-to-toggle',
  ' 225   const handleMouseDown = () => {',
  '     ...',
].join('\n')

function editNumberedDiffSuccessResult() {
  return {
    content: [
      {
        type: 'text',
        text: `Successfully replaced 2 block(s) in ${fullContentFixturePath}.`,
      },
    ],
    details: {
      diff: numberedDiffContent,
      firstChangedLine: 37,
    },
  }
}

function writeSuccessResult() {
  return {
    content: [
      {
        type: 'text',
        text: 'Successfully wrote 44 bytes to src/generated/pi-fixture.ts',
      },
    ],
    details: undefined,
  }
}

function errorResult(message: string) {
  return {
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
    details: undefined,
  }
}

// Pi supports tool_execution_update generically, but the built-in edit/write tools
// currently settle via start -> end without partial result updates.
const scenarios: PiEditingScenario[] = [
  {
    id: 'edit-start',
    title: 'edit start',
    description: 'Pi raw tool_execution_start normalized as started.',
    isStreaming: true,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-edit-start',
        toolName: 'edit',
        args: {
          path: 'src/EditingStatus.tsx',
          edits: [
            {
              oldText: "return 'Waiting for edits'",
              newText: "return 'Pi edit events'",
            },
          ],
        },
      },
    ],
  },
  {
    id: 'edit-success',
    title: 'edit success',
    description: 'Pi raw tool_execution_start followed by tool_execution_end normalized as completed, with Pi-style result details.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-edit-success',
        toolName: 'edit',
        args: presentationEditArgs,
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-edit-success',
        toolName: 'edit',
        args: presentationEditArgs,
        result: editSuccessResult(),
        isError: false,
      },
    ],
  },
  {
    id: 'edit-full-content-success',
    title: 'edit full content success',
    description: 'Completed edit with before/after file contents and no explicit patch, matching distant hunk rendering.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-edit-full-content-success',
        toolName: 'edit',
        args: {
          path: fullContentFixturePath,
        },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-edit-full-content-success',
        toolName: 'edit',
        args: {
          path: fullContentFixturePath,
        },
        result: editFullContentSuccessResult(),
        isError: false,
      },
    ],
  },
  {
    id: 'edit-numbered-diff-success',
    title: 'edit numbered diff success',
    description: 'Completed edit with a Pi-style numbered diff in details.diff and no full file contents.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-edit-numbered-diff-success',
        toolName: 'edit',
        args: {
          path: fullContentFixturePath,
        },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-edit-numbered-diff-success',
        toolName: 'edit',
        args: {
          path: fullContentFixturePath,
        },
        result: editNumberedDiffSuccessResult(),
        isError: false,
      },
    ],
  },
  {
    id: 'edit-error',
    title: 'edit error',
    description: 'Pi raw tool_execution_end with isError normalized as cancelled.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-edit-error',
        toolName: 'edit',
        args: {
          path: 'src/EditingStatus.tsx',
          edits: [
            {
              oldText: "return 'Missing old text'",
              newText: "return 'Pi edit events'",
            },
          ],
        },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-edit-error',
        toolName: 'edit',
        args: {
          path: 'src/EditingStatus.tsx',
          edits: [
            {
              oldText: "return 'Missing old text'",
              newText: "return 'Pi edit events'",
            },
          ],
        },
        result: errorResult('Could not edit file: src/EditingStatus.tsx. oldText did not match uniquely.'),
        isError: true,
      },
    ],
  },
  {
    id: 'write-start',
    title: 'write start',
    description: 'Pi raw tool_execution_start for the built-in write tool.',
    isStreaming: true,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-write-start',
        toolName: 'write',
        args: {
          path: 'src/generated/pi-fixture.ts',
          content: [
            "export const source = 'pi-editing-events'",
            '',
          ].join('\n'),
        },
      },
    ],
  },
  {
    id: 'write-success',
    title: 'write success',
    description: 'Pi raw tool_execution_start followed by tool_execution_end normalized as completed.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-write-success',
        toolName: 'write',
        args: {
          path: 'src/generated/pi-fixture.ts',
          content: [
            "export const source = 'pi-editing-events'",
            '',
          ].join('\n'),
        },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-write-success',
        toolName: 'write',
        result: writeSuccessResult(),
        isError: false,
      },
    ],
  },
  {
    id: 'write-error',
    title: 'write error',
    description: 'Pi raw tool_execution_end with isError normalized as cancelled.',
    isStreaming: false,
    rawEvents: [
      {
        type: 'tool_execution_start',
        toolCallId: 'pi-write-error',
        toolName: 'write',
        args: {
          path: '/protected/pi-fixture.ts',
          content: [
            "export const source = 'pi-editing-events'",
            '',
          ].join('\n'),
        },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'pi-write-error',
        toolName: 'write',
        result: errorResult('EACCES: permission denied, open /protected/pi-fixture.ts'),
        isError: true,
      },
    ],
  },
]

function useProcessedScenario(scenario: PiEditingScenario) {
  const events = React.useMemo<AgentEvent[]>(
    () => scenario.rawEvents.map((rawEvent, index) => normalizePiEditingEvent(scenario.id, index, rawEvent)),
    [scenario],
  )

  return React.useMemo(
    () => processAgentDataOnce(events, {
      adapterId: 'pi',
      isStreaming: scenario.isStreaming,
    }),
    [events, scenario.isStreaming],
  )
}

function ScenarioSection({ scenario }: { scenario: PiEditingScenario }) {
  const processed = useProcessedScenario(scenario)

  return (
    <BrowserShellToolHostProvider
      isStreaming={scenario.isStreaming}
      workspacePath={WORKSPACE_PATH}
    >
      <section
        className="min-w-0 rounded-lg border border-(--chat-surface-border) bg-(--chat-surface-elevated) p-4 shadow-[var(--chat-input-shadow)]"
        data-editing-event-scenario={scenario.id}
      >
        <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-medium leading-5 text-(--chat-message-text)">
              {scenario.title}
            </h2>
            <p className="mt-0.5 max-w-2xl text-xs leading-5 text-(--browser-chrome-icon)">
              {scenario.description}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-[11px] text-(--browser-chrome-icon)">
            {scenario.rawEvents.map((event) => (
              <span
                key={`${event.toolCallId}-${event.type}`}
                className="rounded-md border border-(--chat-surface-border) px-1.5 py-0.5"
              >
                {event.type}
              </span>
            ))}
            <span className="rounded-md border border-(--chat-surface-border) px-1.5 py-0.5">
              {scenario.isStreaming ? 'streaming' : 'settled'}
            </span>
          </div>
        </header>
        <div className="space-y-2">
          {processed.items.map((item, index) => (
            <AgentItemRenderer
              key={item.key}
              item={item}
              isStreaming={scenario.isStreaming && index === processed.items.length - 1}
            />
          ))}
        </div>
      </section>
    </BrowserShellToolHostProvider>
  )
}

function EditingEventsPage() {
  return (
    <main className="min-h-screen bg-(--pane-bg-solid) text-(--chat-message-text)">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-6 py-6">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-(--chat-surface-border) pb-4">
          <div>
            <h1 className="text-xl font-semibold leading-7 text-(--theme-fg-primary)">
              Pi editing events
            </h1>
            <p className="mt-1 text-sm leading-6 text-(--browser-chrome-icon)">
              Pi edit/write tool lifecycles rendered through the production chat components.
            </p>
          </div>
          <span className="rounded-md border border-(--chat-surface-border) bg-(--chat-surface-muted) px-2 py-1 text-xs text-(--browser-chrome-icon)">
            sol://editing-events
          </span>
        </header>
        <div className="grid gap-4">
          {scenarios.map((scenario) => (
            <ScenarioSection key={scenario.id} scenario={scenario} />
          ))}
        </div>
      </div>
    </main>
  )
}

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for editing events internal page')
}

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-editing-events">
      <EditingEventsPage />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
