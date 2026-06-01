import { executeHostedWebSearch } from '../web-search/execute.ts'
import { clampWebSearchMaxResults } from '../web-search/results.ts'
import { WebSearchParams } from './parameter-schemas.ts'
import { prepareWebSearchArguments } from './prepare-arguments.ts'
import type { ToolDefinition } from '../types.ts'

export const HOSTED_WEB_SEARCH_TOOL_DEFINITION: ToolDefinition = {
  name: 'web_search',
  label: 'Web search',
  description:
    'Searches the web for current and factual information, returning relevant results with titles, URLs, and content snippets.',
  promptSnippet: 'web_search: search the web for current and factual information; returns titles, URLs, and snippets.',
  promptGuidelines: [
    'Use web_search when the task needs current, recent, or externally factual information that may have changed.',
    'Prefer web_search over guessing from memory for news, prices, laws, schedules, product specs, and other time-sensitive facts.',
    'Cite or name sources from returned URLs when you rely on web_search results.',
  ],
  parameters: WebSearchParams,
  prepareArguments: prepareWebSearchArguments,
  execute: async (_toolCallId, params, signal, onUpdate, ctx) => {
    const prepared = prepareWebSearchArguments(params)
    const query = typeof prepared.query === 'string' ? prepared.query : ''
    return executeHostedWebSearch(query, clampWebSearchMaxResults(prepared.maxResults), signal, onUpdate, ctx)
  },
}
