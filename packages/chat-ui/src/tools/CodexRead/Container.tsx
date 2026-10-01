import * as React from 'react'

import { ReadToolPresentation as ReadToolView } from '../Read'
import type { ToolItem } from '@inspector/chat-core'
import { getFileName } from '../helpers'
import { isMemoryFilePath } from '../../helpers/memoryDisplay'
import { useToolHostContext } from '../ToolHostContext'

function extractInnerCommand(command: string): string {
  const shellWrapperMatch = command.match(/(?:\/bin\/(?:zsh|bash|sh)|zsh|bash|sh)\s+(?:-[a-z]+\s+)*['"]?(.+?)['"]?$/)
  if (shellWrapperMatch) return shellWrapperMatch[1].trim()
  return command.trim()
}

function filterSandboxNoise(output: string): string {
  if (!output) return output
  const noisePatterns = [
    /^.*brew\.sh:.*cannot create temp file for here document.*$/gm,
    /^.*shellenv\.sh:.*\/bin\/ps: Operation not permitted.*$/gm,
    /^.*Operation not permitted.*$/gm,
  ]
  let filtered = output
  for (const pattern of noisePatterns) {
    filtered = filtered.replace(pattern, '')
  }
  return filtered.replace(/\n{3,}/g, '\n\n').trim()
}

function extractFileFromCommand(command: string): string {
  const inner = extractInnerCommand(command)

  const sedMatch = inner.match(/\bsed\s+-n\s+['"][^'"]+['"]\s+(.+)$/)
  if (sedMatch) return sedMatch[1].trim()

  const readMatch = inner.match(/\b(?:cat|head|tail|less|more)\s+(?:-[a-zA-Z0-9]+\s+)*(.+)$/)
  if (readMatch) {
    const args = readMatch[1].trim().split(/\s+/)
    for (const arg of args) {
      if (!arg.startsWith('-')) return arg
    }
  }

  return ''
}

function extractLineRange(command: string): { start?: number; end?: number } | null {
  const inner = extractInnerCommand(command)

  const sedMatch = inner.match(/\bsed\s+-n\s+['"](\d+),(\d+)p['"]/)
  if (sedMatch) return { start: parseInt(sedMatch[1], 10), end: parseInt(sedMatch[2], 10) }

  const headMatch = inner.match(/\bhead\s+-n\s*(\d+)/)
  if (headMatch) return { start: 1, end: parseInt(headMatch[1], 10) }

  const tailMatch = inner.match(/\btail\s+-n\s*(\d+)/)
  if (tailMatch) return { end: parseInt(tailMatch[1], 10) }

  return null
}

function countLines(output: string): number {
  if (!output) return 0
  return output.split('\n').length
}

export const CodexReadTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const args = payload?.args ?? {}
  const result = payload?.result?.success ?? {}
  const streamingOutput = payload?.streamingOutput ?? ''

  const command = result?.command ?? args?.command ?? ''

  // Completion can restore an early prefix omitted from output deltas.
  const rawOutput = active ? streamingOutput : (result?.stdout ?? streamingOutput)
  const output = filterSandboxNoise(rawOutput)
  const filePath = extractFileFromCommand(command)
  const isMemoryRead = isMemoryFilePath(filePath) || isMemoryFilePath(command)
  const fileName = isMemoryRead ? 'memory' : getFileName(filePath) || 'file'
  const lineRange = extractLineRange(command)
  const lineCount = countLines(output)

  return (
    <ReadToolView
      active={active}
      path={isMemoryRead ? '' : filePath}
      displayName={fileName}
      range={
        !isMemoryRead && lineRange?.start && lineRange?.end
          ? { startLine: lineRange.start, endLine: lineRange.end }
          : undefined
      }
      meta={!isMemoryRead && !lineRange && !active && lineCount > 0 ? { totalLines: lineCount } : undefined}
      shimmerStyle={shimmerStyle}
      className={isMemoryRead ? 'flex min-w-0 items-center gap-1.5 text-sm leading-6 text-(--browser-chrome-icon)' : undefined}
    />
  )
}
