import * as React from 'react'

import { WebSearchToolPresentation, type WebSearchResult } from './Presentation'
import { getDomain } from '../../helpers/toolViewUtils'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const WebSearchTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const rawSuccess = payload?.result?.success
  const nestedDetails = rawSuccess?.details && typeof rawSuccess.details === 'object' ? rawSuccess.details : undefined
  const success = nestedDetails ?? rawSuccess
  const error = payload?.result?.error
  const args = payload?.args ?? {}

  const query = success?.query ?? args?.query ?? ''
  const results: WebSearchResult[] = success?.results ?? []
  const totalResults = success?.total_results ?? results.length

  return (
    <WebSearchToolPresentation
      active={active}
      query={query}
      results={results}
      totalResults={totalResults}
      errorMessage={error?.message}
      getDomain={getDomain}
      shimmerStyle={shimmerStyle}
    />
  )
}
