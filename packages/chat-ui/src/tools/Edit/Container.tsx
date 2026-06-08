import * as React from 'react'

import { EditToolPresentation } from './Presentation'
import { detectLanguageFromPath, getSetiIconData } from '../../agent-items/languageIcon'
import { normalizeLanguage } from '../../helpers/diffUtils'
import {
  deriveFileResultViewModel,
  deriveIsNewFile,
  extractFileResults,
  fileContentFromToolContent,
  getFileName,
  toolContentToString,
} from '../../helpers/toolViewUtils'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const EditTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, renderOpenInEditor, workspacePath, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const wasCancelled =
    item.status === 'cancelled' ||
    ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)

  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const success = result && typeof result === 'object' ? result.success : undefined
  const error =
    (result && typeof result === 'object' ? result.error : undefined) ??
    (payload && typeof payload === 'object' ? payload.error : undefined)
  const args = payload && typeof payload === 'object' ? (payload.args ?? {}) : {}
  const streamingOutput = toolContentToString(payload?.streamingOutput)

  const path =
    (success && typeof success === 'object' ? success.path : undefined) ??
    args?.path ??
    args?.file_path ??
    ''

  const diffContent = React.useMemo(
    () => toolContentToString(success?.diffString) || toolContentToString(success?.diff),
    [success?.diffString, success?.diff],
  )
  const beforeContent = toolContentToString(success?.beforeFullFileContent)
  const afterContent =
    toolContentToString(success?.afterFullFileContent) ||
    fileContentFromToolContent(success?.content) ||
    toolContentToString(args?.content)
  const fileResults = extractFileResults(success)

  const fileName = React.useMemo(() => getFileName(path), [path])
  const iconData = React.useMemo(() => getSetiIconData(path), [path])
  const IconComponent = iconData.component
  const language = React.useMemo(() => normalizeLanguage(detectLanguageFromPath(path)), [path])
  const canOpenInEditor = Boolean(path && renderOpenInEditor)

  if (fileResults.length > 0) {
    return (
      <div className="space-y-1.5">
        {fileResults.map((fileSuccess, index) => {
          const view = deriveFileResultViewModel(fileSuccess, index)
          const childIconData = getSetiIconData(view.filePath)
          const ChildIconComponent = childIconData.component

          return (
            <EditToolPresentation
              key={`${view.filePath}-${index}`}
              active={active}
              wasCancelled={wasCancelled}
              hasError={Boolean(error)}
              fileName={getFileName(view.filePath) || 'file'}
              newFile={view.isNewFile}
              diffContent={view.diffContent}
              oldContent={view.beforeContent}
              newContent={view.afterContent}
              streamingOutput=""
              language={normalizeLanguage(detectLanguageFromPath(view.filePath))}
              linesAdded={view.linesAdded}
              linesRemoved={view.linesRemoved}
              replacements={view.replacements}
              shimmerStyle={shimmerStyle}
              leading={
                <ChildIconComponent className={`size-4 ${childIconData.colorClass}`} fontSize="1.85em" />
              }
              actionSlot={
                renderOpenInEditor
                  ? renderOpenInEditor(view.filePath, {
                      workspacePath,
                      variant: 'button',
                      size: 'sm',
                      showLabel: false,
                    })
                  : undefined
              }
              debugFilePath={view.filePath}
            />
          )
        })}
      </div>
    )
  }

  return (
    <EditToolPresentation
      active={active}
      wasCancelled={wasCancelled}
      hasError={Boolean(error)}
      fileName={fileName || 'file'}
      newFile={deriveIsNewFile(beforeContent, afterContent, success?.newFile)}
      diffContent={diffContent}
      oldContent={beforeContent}
      newContent={afterContent}
      streamingOutput={streamingOutput}
      language={language}
      linesAdded={success?.linesAdded}
      linesRemoved={success?.linesRemoved}
      replacements={success?.replacements}
      shimmerStyle={shimmerStyle}
      leading={
        <IconComponent className={`size-4 ${iconData.colorClass}`} fontSize="1.85em" />
      }
      actionSlot={
        canOpenInEditor && renderOpenInEditor
          ? renderOpenInEditor(path, {
              workspacePath,
              variant: 'button',
              size: 'sm',
              showLabel: false,
            })
          : undefined
      }
      debugFilePath={String(path)}
    />
  )
}
