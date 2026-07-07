import * as React from 'react'

import { BackgroundWaitToolPresentation, type BackgroundWaitTaskEntry } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'

/**
 * The `backgroundWait` args block the Claude Code normalizer stamps on the
 * trailing wait row (`claude-bgwait-*`). Its presence is what routes the item
 * here instead of the shimmering subagent line.
 */
export function extractBackgroundWaitPayload(payload: unknown): { tasks: BackgroundWaitTaskEntry[] } | null {
  if (!payload || typeof payload !== 'object') return null
  const args = (payload as { args?: unknown }).args
  if (!args || typeof args !== 'object') return null
  const backgroundWait = (args as { backgroundWait?: unknown }).backgroundWait
  if (!backgroundWait || typeof backgroundWait !== 'object') return null
  const rawTasks = (backgroundWait as { tasks?: unknown }).tasks
  const tasks = Array.isArray(rawTasks)
    ? rawTasks.filter((task): task is BackgroundWaitTaskEntry =>
      Boolean(task) &&
      typeof task === 'object' &&
      typeof (task as BackgroundWaitTaskEntry).id === 'string' &&
      typeof (task as BackgroundWaitTaskEntry).description === 'string',
    )
    : []
  return { tasks }
}

export const BackgroundWaitTool: React.FC<{ item: ToolItem; payload: unknown; tasks: BackgroundWaitTaskEntry[] }> = ({
  item,
  payload,
  tasks,
}) => {
  const result = payload && typeof payload === 'object'
    ? (payload as { result?: unknown }).result
    : undefined
  const hasError = Boolean(result && typeof result === 'object' && 'error' in result)

  return (
    <BackgroundWaitToolPresentation
      label={item.label || 'Waiting on background work'}
      tasks={tasks}
      hasError={hasError}
    />
  )
}
