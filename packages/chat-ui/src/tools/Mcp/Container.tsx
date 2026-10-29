import * as React from 'react'

import { ImagePreviewModal } from '../../components/ImagePreviewModal'
import { McpToolPresentation, type McpToolStatus } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { extractMcpResultContent, parseMcpToolName } from '../helpers'
import {
  useDefaultInspectorScreenshotData,
  useToolHostContext,
  type ToolHostImage,
} from '../ToolHostContext'

export const McpTool: React.FC<{ item: ToolItem; payload: any; showIcon?: boolean }> = ({ item, payload, showIcon = true }) => {
  const {
    isGlobalStreaming,
    approvalMode,
    setApprovalMode,
    approveTool,
    skipTool,
    approveAllTools,
    inspector,
    onPreviewImage,
    shimmerStyle,
  } = useToolHostContext()

  const status = item.status
  const isPending = status === 'pending'
  const isRunning = (status === 'started' || status === 'streaming') && isGlobalStreaming
  const isCompleted = status === 'completed'
  const skipCheckText =
    payload?.result?.success?.[0]?.text ??
    payload?.result?.success?.content?.[0]?.text ??
    ''
  const wasSkippedByUser =
    isCompleted && typeof skipCheckText === 'string' && skipCheckText.includes('skipped by user')
  const isSkipped = status === 'skipped' || wasSkippedByUser
  const isCancelled = status === 'cancelled'

  const mcpInfo = React.useMemo(() => parseMcpToolName(item.toolName), [item.toolName])
  const metadataMcpInfo = item.tool?.mcp

  const args = payload?.args
  const result = payload?.result

  const isCodexWrapper = item.toolName?.toLowerCase() === 'codexmcptool'
  const hasFormattedLabel = item.label && item.label.includes(':') && isCodexWrapper
  const actualServerName = isCodexWrapper && args?.server ? args.server : metadataMcpInfo?.serverId ?? mcpInfo?.serverName
  const actualToolName = isCodexWrapper && args?.name
    ? args.name
    : metadataMcpInfo?.toolName ?? mcpInfo?.mcpToolName

  const displayName = hasFormattedLabel
    ? item.label
    : (actualServerName && actualToolName
        ? `${actualToolName}:${actualServerName}`
        : (item.label || item.toolName || 'MCP Tool'))

  // Radius hosts wire `useInspectorScreenshotData` to fetch attached
  // screenshots from the screenshot store. Hosts that don't (browser shell)
  // get a no-op default. The hook is always called so React's hook order
  // stays stable across renders.
  const useInspectorScreenshotData =
    inspector?.useInspectorScreenshotData ?? useDefaultInspectorScreenshotData
  const inspectorScreenshotData = useInspectorScreenshotData({
    toolName: item.toolName,
    result,
    isCompleted,
  })

  const fallbackContent = React.useMemo(() => extractMcpResultContent(result), [result])
  const resultText = inspectorScreenshotData.resultText || fallbackContent.text
  const resultImages: ToolHostImage[] =
    inspectorScreenshotData.resultImages.length > 0
      ? inspectorScreenshotData.resultImages
      : fallbackContent.images.map((img) => ({ data: img.data, mimeType: img.mimeType }))

  const isError =
    result?.isError ||
    result?.error ||
    (Array.isArray(result?.success) && result.success.length === 0)

  const viewStatus: McpToolStatus = isPending
    ? 'pending'
    : isRunning
      ? 'running'
      : isSkipped
        ? 'skipped'
        : isCancelled
          ? 'cancelled'
          : 'completed'

  const [previewImage, setPreviewImage] = React.useState<ToolHostImage | null>(null)
  const handlePreviewImage = React.useCallback(
    (image: ToolHostImage) => {
      if (onPreviewImage) {
        onPreviewImage(image)
      } else {
        setPreviewImage(image)
      }
    },
    [onPreviewImage],
  )
  const previewModal = onPreviewImage ? null : (
    <ImagePreviewModal
      open={previewImage !== null}
      src={previewImage ? `data:${previewImage.mimeType};base64,${previewImage.data}` : ''}
      alt="Screenshot"
      onClose={() => setPreviewImage(null)}
    />
  )

  if (inspector?.isNavigateTool?.(item.toolName) && inspector.renderNavigate) {
    return (
      <>
        {inspector.renderNavigate({
          url: args?.url as string | undefined,
          isRunning,
          resultText,
        })}
      </>
    )
  }

  if (inspector?.isVisualTool?.(item.toolName) && inspector.renderScreenshot) {
    return (
      <>
        {inspector.renderScreenshot({
          images: resultImages,
          resultText,
          isRunning,
          onImageClick: handlePreviewImage,
        })}
        {previewModal}
      </>
    )
  }

  return (
    <>
      <McpToolPresentation
        key={`${item.runId}:${item.callId}`}
        status={viewStatus}
        displayName={displayName}
        serverName={actualServerName}
        toolName={actualToolName}
        args={isCodexWrapper && args
          ? Object.fromEntries(Object.entries(args).filter(([name]) => name !== 'server' && name !== 'name'))
          : args}
        resultText={resultText}
        images={resultImages}
        hasError={Boolean(isError)}
        showIcon={showIcon}
        approvalMode={approvalMode}
        shimmerStyle={shimmerStyle}
        onApprove={approveTool ? () => approveTool(item.callId, item.runId) : undefined}
        onSkip={skipTool ? () => skipTool(item.callId, item.runId) : undefined}
        onApproveAll={approveAllTools ? () => approveAllTools(item.runId) : undefined}
        onSetApprovalMode={setApprovalMode}
        onImageClick={handlePreviewImage}
      />
      {previewModal}
    </>
  )
}
