import * as React from 'react'

import { TerminalToolPresentation } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'
import { commandOutputToString } from '../../helpers/toolViewUtils'

export const TerminalTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const wasCancelled = item.status === 'cancelled' || ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)

  const args = payload?.args ?? {}
  const result = payload?.result ?? {}
  const success = result?.success
  const error = result?.error
  const hasError = Boolean(error)
  const streamingOutput = commandOutputToString(payload?.streamingOutput)
  const command: string =
    success?.command ??
    args.command ??
    (Array.isArray(args.simpleCommands) ? args.simpleCommands.join(' ') : '') ??
    ''
  const stdout = commandOutputToString(success?.stdout ?? error?.stdout)
  const stderr = commandOutputToString(success?.stderr ?? error?.stderr)
  const content = commandOutputToString(success?.content ?? error?.content ?? success?.text ?? error?.message)

  const output = active ? streamingOutput : (stdout || stderr || content || streamingOutput || '')

  return (
    <TerminalToolPresentation
      active={active}
      wasCancelled={wasCancelled}
      hasError={hasError}
      command={command}
      output={output}
      shimmerStyle={shimmerStyle}
    />
  )
}
