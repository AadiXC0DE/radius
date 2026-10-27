import * as React from 'react'
import { codexSubagentActivity, type ToolItem } from '@inspector/chat-core'
import { CodexSubagentAvatar, CodexSubagentContext } from './CodexSubagentContext'

export function CodexSubagentRow({ item }: { item: ToolItem }) {
  const open = React.useContext(CodexSubagentContext)
  const activity = codexSubagentActivity(item)
  if (!activity || activity.activity === 'interacted') return null
  const suffix = ({ started: 'started working', completed: 'finished', interrupted: 'was interrupted' } as Record<string, string>)[activity.activity] ?? activity.activity
  return <div className="flex items-center gap-1 text-sm leading-5 text-neutral-500 dark:text-neutral-400" data-codex-subagent-event={activity.activity}>
    {activity.activity === 'interrupted' ? <span className="inline-flex min-w-0 items-center gap-1.5">
      <CodexSubagentAvatar threadId={activity.threadId} /><span>{activity.name}</span>
    </span> : <button type="button" onClick={() => open?.(activity.threadId)} disabled={!open}
      className="inline-flex min-w-0 items-center gap-1.5 rounded text-left hover:text-neutral-800 focus-visible:outline focus-visible:outline-2 dark:hover:text-neutral-200 disabled:cursor-default"
      aria-label={`Open subagent ${activity.name}`}>
      <CodexSubagentAvatar threadId={activity.threadId} /><span className="truncate">{activity.name}</span>
    </button>}
    <span>{suffix}</span>
  </div>
}
