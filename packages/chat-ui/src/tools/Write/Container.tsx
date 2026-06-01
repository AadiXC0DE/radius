import * as React from 'react'

import { EditToolPresentation } from '../Edit/Presentation'
import { WriteToolPresentation } from './Presentation'
import { detectLanguageFromPath, getSetiIconData } from '../../agent-items/languageIcon'
import { normalizeLanguage } from '../../helpers/diffUtils'
import {
  bytesWrittenFromToolContent,
  fileContentFromToolContent,
  getFileName,
  toolContentToString,
} from '../../helpers/toolViewUtils'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const WriteTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const wasCancelled = item.status === 'cancelled' || ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)
  const success = payload?.result?.success
  const error = payload?.result?.error
  const args = payload?.args ?? {}
  const path =
    success?.path ??
    args?.path ??
    args?.file_path ??
    args?.filePath ??
    ''
  const bytesWritten =
    typeof success?.bytes_written === 'number'
      ? success.bytes_written
      : bytesWrittenFromToolContent(success?.content)
  const isNewFile = success?.newFile ?? true
  const diffContent = toolContentToString(success?.diffString) || toolContentToString(success?.diff)
  const beforeContent = toolContentToString(success?.beforeFullFileContent)
  const afterContent =
    toolContentToString(success?.afterFullFileContent) ||
    fileContentFromToolContent(success?.content) ||
    toolContentToString(args?.content)

  const fileName = React.useMemo(() => getFileName(path), [path])
  const iconData = React.useMemo(() => getSetiIconData(path), [path])
  const IconComponent = iconData.component
  const language = React.useMemo(() => normalizeLanguage(detectLanguageFromPath(path)), [path])
  const leading = IconComponent ? (
    <IconComponent className={`size-4 ${iconData.colorClass}`} fontSize="1.85em" />
  ) : undefined

  if (!active && !wasCancelled && !error && (diffContent || afterContent)) {
    return (
      <EditToolPresentation
        active={false}
        wasCancelled={false}
        hasError={false}
        fileName={fileName || 'file'}
        newFile={isNewFile}
        diffContent={diffContent}
        oldContent={beforeContent}
        newContent={afterContent}
        language={language}
        linesAdded={success?.linesAdded}
        linesRemoved={success?.linesRemoved}
        replacements={success?.replacements}
        shimmerStyle={shimmerStyle}
        leading={leading}
      />
    )
  }

  return (
    <WriteToolPresentation
      active={active}
      wasCancelled={wasCancelled}
      hasError={Boolean(error)}
      fileName={fileName || undefined}
      bytesWritten={bytesWritten}
      isNewFile={isNewFile}
      shimmerStyle={shimmerStyle}
      leading={leading}
    />
  )
}
