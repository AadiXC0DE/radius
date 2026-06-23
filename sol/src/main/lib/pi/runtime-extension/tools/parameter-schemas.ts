import type { JsonSchema } from '../types.ts'

const cropSchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y', 'width', 'height'],
  properties: {
    x: { type: 'number', description: 'Viewport CSS pixel x coordinate.' },
    y: { type: 'number', description: 'Viewport CSS pixel y coordinate.' },
    width: { type: 'number', description: 'Viewport CSS pixel width.' },
    height: { type: 'number', description: 'Viewport CSS pixel height.' },
  },
}

export const WebSearchParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['query'],
  properties: {
    query: { type: 'string', description: 'Search query for current and factual information from the web.' },
    maxResults: { type: 'number', description: 'Maximum number of results to return. Defaults to 5.' },
  },
}

export const BrowserObserveParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    screenshot: { type: 'boolean', description: 'Include a viewport screenshot image and metadata. Defaults to true.' },
    visibleDom: { type: 'boolean', description: 'Include the conservative visible DOM projection with node ids and boxes. Defaults to false.' },
    maxChars: { type: 'number', description: 'Maximum visible text excerpt length for observation and visible DOM.' },
    crop: cropSchema,
    format: { type: 'string', enum: ['png', 'jpeg'] },
    quality: { type: 'number', description: 'JPEG quality from 1 to 100.' },
    timeoutMs: { type: 'number', description: 'Optional timeout from 100 to 10000 milliseconds.' },
  },
}

export const BrowserNavigateParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['url'],
  properties: {
    url: { type: 'string', description: 'Absolute http(s) URL to load in the active Sol browser tab.' },
    groupTitle: {
      type: 'string',
      description: 'Concise task title for the non-pinned tab group Sol creates only if this call must open a new agent-owned tab. Existing tabs keep their current tab and group layout.',
    },
    timeoutMs: { type: 'number', description: 'Optional timeout from 1000 to 30000 milliseconds.' },
  },
}

export const BrowserTabsParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
}

export const FigmaCopySvgParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    nodeUrl: {
      type: 'string',
      description:
        'Optional figma.com node URL (with ?node-id=…) to select before exporting. If omitted, the currently selected node is exported.',
    },
    savePath: {
      type: 'string',
      description:
        'Optional absolute file path to write the SVG to. If omitted, the SVG is written to a temp file and the path is returned.',
    },
  },
}

export const BrowserClaimTabParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tabId: {
      anyOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Tab id from browser_tabs/openBrowserTabs.',
    },
    browserTabId: {
      anyOf: [{ type: 'string' }, { type: 'number' }],
      description: 'Native browserTabId from browser_tabs/openBrowserTabs.',
    },
    targetId: { type: 'string', description: 'Harness target id such as wc:123 from targetDelta.opened.' },
    url: { type: 'string', description: 'Exact tab URL from browser_tabs/openBrowserTabs.' },
  },
}

export const BrowserRunParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code'],
  properties: {
    code: {
      type: 'string',
      description:
        'Async JavaScript body in a persistent browser workbench. Globals include browser, tab, page, helpers, context, sleep, and cdp. Use globalThis.* for state across calls and return the value you want to inspect.',
    },
    timeoutMs: { type: 'number', description: 'Optional timeout from 1000 to 30000 milliseconds.' },
    groupTitle: {
      type: 'string',
      description: 'Concise task title for the non-pinned tab group Sol creates only if this browser_run must open a new agent-owned tab. Existing tabs keep their current tab and group layout.',
    },
  },
}

export const BrowserSaveSkillParams: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['content'],
  properties: {
    kind: { type: 'string', enum: ['helper', 'domain', 'interaction', 'workflow'] },
    name: { type: 'string' },
    domain: { type: 'string' },
    content: { type: 'string' },
  },
}
