import * as React from 'react'

import type { AgentMemoryCitation, AgentRunEntry } from '@inspector/chat-core'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'

import type { UserMessageEntry } from './chat-surface.helpers'

export interface SyntheticMarkdownStreamFrame {
  caseName?: string
  frameIndex?: number
  text: string
  isFinal?: boolean
  memoryCitation?: AgentMemoryCitation
}

interface SyntheticMarkdownStreamSnapshot {
  active: boolean
  caseName: string | null
  frameIndex: number | null
  textLength: number
  isFinal: boolean
  panelMode: 'closed' | 'fullscreen' | 'docked'
  presentation: 'default' | 'fullscreen'
}

interface SyntheticMarkdownStreamController {
  setFrame: (frame: SyntheticMarkdownStreamFrame) => SyntheticMarkdownStreamSnapshot
  clear: () => SyntheticMarkdownStreamSnapshot
  getSnapshot: () => SyntheticMarkdownStreamSnapshot
}

declare global {
  interface Window {
    __BROWSER_SHELL_REPLAY_DEBUG_ENABLED__?: boolean
    __browserShellSyntheticMarkdownStream?: SyntheticMarkdownStreamController
  }
}

export function useSyntheticMarkdownStreamDebug({
  panelMode,
  presentation,
  runtime,
}: {
  panelMode: 'closed' | 'fullscreen' | 'docked'
  presentation: 'default' | 'fullscreen'
  runtime: { provider: string; model: string }
}): {
  agentRuns: AgentRunEntry[] | null
  isStreaming: boolean
  userMessageEntries: UserMessageEntry[] | null
} {
  const [frame, setFrame] = React.useState<SyntheticMarkdownStreamFrame | null>(null)
  const frameRef = useLatestRef(frame)

  React.useEffect(() => {
    if (!isSyntheticMarkdownStreamDebugEnabled()) return

    const buildSnapshot = (nextFrame = frameRef.current): SyntheticMarkdownStreamSnapshot => ({
      active: Boolean(nextFrame),
      caseName: nextFrame?.caseName ?? null,
      frameIndex: typeof nextFrame?.frameIndex === 'number' ? nextFrame.frameIndex : null,
      textLength: nextFrame?.text.length ?? 0,
      isFinal: nextFrame?.isFinal === true,
      panelMode,
      presentation,
    })

    const controller: SyntheticMarkdownStreamController = {
      setFrame: (input) => {
        const nextFrame = normalizeSyntheticMarkdownStreamFrame(input)
        setFrame(nextFrame)
        return buildSnapshot(nextFrame)
      },
      clear: () => {
        setFrame(null)
        return buildSnapshot(null)
      },
      getSnapshot: () => buildSnapshot(),
    }

    window.__browserShellSyntheticMarkdownStream = controller

    return () => {
      if (window.__browserShellSyntheticMarkdownStream === controller) {
        delete window.__browserShellSyntheticMarkdownStream
      }
    }
  }, [frameRef, panelMode, presentation])

  const userMessageEntries = React.useMemo(
    () => (frame ? [buildSyntheticMarkdownUserEntry(frame, runtime)] : null),
    [runtime, frame],
  )
  const agentRuns = React.useMemo(
    () => (frame ? [buildSyntheticMarkdownAgentRun(frame)] : null),
    [frame],
  )

  return {
    agentRuns,
    isStreaming: frame ? frame.isFinal !== true : false,
    userMessageEntries,
  }
}

function buildSyntheticMarkdownUserEntry(
  frame: SyntheticMarkdownStreamFrame,
  runtime: { provider: string; model: string },
): UserMessageEntry {
  const label = frame.caseName ? ` (${frame.caseName})` : ''
  return {
    key: 'synthetic-markdown-stream-user',
    turnIndex: 0,
    messageIndex: 0,
    text: `Synthetic markdown stream${label}`,
    contentAsHTML: false,
    providerId: runtime.provider,
    modelId: runtime.model,
    sentAt: 0,
    imageAttachments: [],
  }
}

function buildSyntheticMarkdownAgentRun(frame: SyntheticMarkdownStreamFrame): AgentRunEntry {
  return {
    key: 'synthetic-markdown-stream-run',
    turnIndex: 0,
    runId: 'synthetic-markdown-stream',
    items: [
      {
        kind: 'assistant',
        key: 'synthetic-markdown-stream-assistant',
        runId: 'synthetic-markdown-stream',
        segmentId: 'synthetic-markdown-stream-segment',
        text: frame.text,
        isFinal: frame.isFinal === true,
        ...(frame.memoryCitation ? { memoryCitation: frame.memoryCitation } : {}),
      },
    ],
  }
}

function normalizeSyntheticMarkdownStreamFrame(
  input: SyntheticMarkdownStreamFrame,
): SyntheticMarkdownStreamFrame {
  return {
    caseName: typeof input.caseName === 'string' ? input.caseName : undefined,
    frameIndex: typeof input.frameIndex === 'number' ? input.frameIndex : undefined,
    text: typeof input.text === 'string' ? input.text : '',
    isFinal: input.isFinal === true,
    ...(input.memoryCitation ? { memoryCitation: input.memoryCitation } : {}),
  }
}

function isSyntheticMarkdownStreamDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false
  if (window.__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ === true) return true
  try {
    return window.localStorage.getItem('browser-shell:chat-debug') === '1'
  } catch {
    return false
  }
}
