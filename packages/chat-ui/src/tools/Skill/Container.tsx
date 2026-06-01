import * as React from 'react'

import { InlineToolStatusView } from '../../InlineToolStatusView'
import type { ToolItem } from '@inspector/chat-core'
import { getSkillDisplayName } from '../helpers'
import { useToolHostContext } from '../ToolHostContext'

export const SkillTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const args = payload && typeof payload === 'object' ? payload.args : undefined
  const skillId = args && typeof args === 'object' ? args.skill : undefined
  const displayName = getSkillDisplayName(skillId)

  const title = active ? 'Reading' : 'Read'

  return (
    <InlineToolStatusView
      active={active}
      shimmerStyle={shimmerStyle}
      activeLabel={
        <>
          <span className="shrink-0 text-neutral-500 dark:text-neutral-400">{title}</span>
          <span className="truncate text-neutral-400 dark:text-neutral-500">{displayName} skill</span>
        </>
      }
      completedLabel={
        <>
          <span className="shrink-0 text-neutral-500 dark:text-neutral-400">{title}</span>
          <span className="truncate text-neutral-400 dark:text-neutral-500">{displayName} skill</span>
        </>
      }
    />
  )
}
