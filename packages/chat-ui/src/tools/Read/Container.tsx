import * as React from 'react'

import { ReadToolPresentation } from './Presentation'
import { getFileName } from '../../helpers/toolViewUtils'
import { isMemoryFilePath } from '../../helpers/memoryDisplay'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const ReadTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, renderOpenInEditor, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const success = result && typeof result === 'object' ? result.success : undefined
  const args = payload && typeof payload === 'object' ? payload.args : undefined

  const path =
    (success && typeof success === 'object' ? success.path : undefined) ??
    (args && typeof args === 'object' ? (args.path ?? args.file_path ?? args.target_file) : undefined) ??
    ''
  const range = success?.readRange
  const meta = success?.meta ?? {
    isEmpty: !success?.content,
    exceededLimit: false,
    totalLines: success?.totalLines,
  }

  const fileName = React.useMemo(() => getFileName(path), [path])
  const isMemoryRead = isMemoryFilePath(path)
  const title = active ? 'Reading' : 'Read'
  const displayName = isMemoryRead ? 'memory' : path ? fileName : 'file'

  return (
    <ReadToolPresentation
      active={active}
      title={title}
      path={isMemoryRead ? '' : path}
      displayName={displayName}
      range={isMemoryRead ? undefined : range}
      meta={isMemoryRead ? undefined : meta}
      shimmerStyle={shimmerStyle}
      className={isMemoryRead ? 'flex min-w-0 items-center gap-1.5 text-sm leading-6 text-(--browser-chrome-icon)' : undefined}
      renderPath={
        renderOpenInEditor
          ? (name, filePath) =>
              renderOpenInEditor(filePath, {
                variant: 'link',
                className: 'truncate text-(--browser-chrome-icon)',
                children: name,
              })
          : undefined
      }
    />
  )
}
