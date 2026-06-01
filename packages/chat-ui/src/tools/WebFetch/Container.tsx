import * as React from 'react'

import { WebFetchToolPresentation } from './Presentation'
import { getDomain } from '../../helpers/toolViewUtils'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const WebFetchTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const success = payload?.result?.success
  const error = payload?.result?.error
  const args = payload?.args ?? {}

  const url = success?.url ?? args?.url ?? ''
  const finalUrl = success?.final_url
  const statusCode = success?.status_code
  const response = success?.response ?? ''
  const prompt = args?.prompt ?? ''

  const domain = React.useMemo(() => getDomain(url), [url])

  return (
    <WebFetchToolPresentation
      active={active}
      url={url}
      finalUrl={finalUrl}
      statusCode={statusCode}
      response={response}
      prompt={prompt}
      errorMessage={error?.message}
      domain={domain}
      shimmerStyle={shimmerStyle}
    />
  )
}
