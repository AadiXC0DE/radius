import * as React from 'react'

import { BashExploreToolPresentation } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'
import { commandOutputToString } from '../../helpers/toolViewUtils'

function extractCommand(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const p = payload as Record<string, unknown>
  const args = p.args as Record<string, unknown> | undefined
  const result = p.result as Record<string, unknown> | undefined
  const success = result?.success as Record<string, unknown> | undefined
  return (success?.command ?? args?.command ?? '') as string
}

function extractOutput(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const p = payload as Record<string, unknown>
  const result = p.result as Record<string, unknown> | undefined
  const success = result?.success as Record<string, unknown> | undefined
  const error = result?.error as Record<string, unknown> | undefined
  const stdout = commandOutputToString(success?.stdout ?? error?.stdout)
  const stderr = commandOutputToString(success?.stderr ?? error?.stderr)
  const content = commandOutputToString(success?.content ?? error?.content ?? success?.text ?? error?.message)
  return stdout || stderr || content || ''
}

function getCommandDescription(command: string): string {
  const cmd = command.trim().split(/\s+/)[0]
  switch (cmd) {
    case 'ls': return 'Listed directory'
    case 'find': return 'Found files'
    case 'tree': return 'Listed tree'
    case 'cat': return 'Read file'
    case 'head': return 'Read file start'
    case 'tail': return 'Read file end'
    case 'wc': return 'Counted'
    case 'file': return 'Checked type'
    case 'stat': return 'Got stats'
    case 'du': return 'Checked disk usage'
    case 'df': return 'Checked disk space'
    default: return 'Ran command'
  }
}

function getCommandTarget(command: string): string {
  const parts = command.trim().split(/\s+/)
  if (parts.length <= 1) return ''
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i]
    if (part.startsWith('-')) continue
    if (part === '|') break
    if (part) {
      if (part.length > 40) {
        const lastSlash = part.lastIndexOf('/')
        if (lastSlash > 10) {
          return '...' + part.substring(lastSlash)
        }
      }
      return part
    }
  }
  return ''
}

interface BashExploreToolProps {
  item: ToolItem
  payload: unknown
}

export const BashExploreTool: React.FC<BashExploreToolProps> = ({ item, payload }) => {
  const { isGlobalStreaming } = useToolHostContext()

  const command = extractCommand(payload)
  const output = extractOutput(payload)
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const description = getCommandDescription(command)
  const target = getCommandTarget(command)
  return (
    <BashExploreToolPresentation
      active={active}
      description={description}
      target={target || undefined}
      command={command}
      output={output}
    />
  )
}
