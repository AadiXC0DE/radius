import { collectHostedSearchEvents, readResponseText } from './sse.ts'
import { createHostedSearchRequest, resolveHostedSearchTransport } from './transport.ts'
import { webSearchResultsFromEvents } from './results.ts'
import type { ToolContext, ToolResult, ToolUpdate } from '../types.ts'

export function webSearchToolResult(value: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    details: value,
  }
}

export async function executeHostedWebSearch(
  query: string,
  maxResults: number,
  signal: AbortSignal | undefined,
  onUpdate: ToolUpdate | undefined,
  ctx: ToolContext | undefined,
): Promise<ToolResult> {
  if (!query) throw new Error('web_search expects a non-empty query.')
  if (typeof fetch !== 'function') throw new Error('web_search requires a runtime with fetch support.')
  const transport = resolveHostedSearchTransport(ctx)
  const body = createHostedSearchRequest(query, maxResults, transport.modelId)
  if (onUpdate) onUpdate({ query, results: [] })
  const response = await fetch(transport.url, {
    method: 'POST',
    headers: transport.headers,
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    const message = await readResponseText(response)
    throw new Error('OpenAI web_search request failed with status ' + response.status + (message ? ': ' + message : ''))
  }
  const collected = webSearchResultsFromEvents(await collectHostedSearchEvents(response), maxResults)
  const value = {
    query,
    results: collected.results,
    total_results: collected.results.length,
    content: collected.text,
    actions: collected.actions,
    sources: collected.sources,
  }
  if (onUpdate) onUpdate(value)
  return webSearchToolResult(value)
}
