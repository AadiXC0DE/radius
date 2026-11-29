import type { Rectangle } from 'electron'

import { resolveInternalPageAlias } from '../../../../shared/internal-pages/urls.ts'

import { normalizeKeyName } from './key-names.ts'
import { validateScreenshotSavePath } from './screenshot-save.ts'
import {
  BROWSER_NAVIGATE_TIMEOUT_MS,
  BROWSER_PAGE_QUERY_TIMEOUT_MS,
  BROWSER_RUN_TIMEOUT_MS,
  BROWSER_SCREENSHOT_TIMEOUT_MS,
  BROWSER_VISIBLE_DOM_TEXT_LIMIT,
  BROWSER_WAIT_TIMEOUT_MS,
} from './browser-harness-constants.ts'

export type BrowserHarnessScreenshotInput = {
  crop?: Rectangle
  format: 'png' | 'jpeg'
  quality: number
  timeoutMs: number
  path?: string
}

export type BrowserHarnessObserveInput = {
  screenshot: boolean
  visibleDom: boolean
  /** `axBaseline: 'preserve'` — this observation is not the agent's; leave its diff baseline alone. */
  preserveAxBaseline: boolean
  /** Wait up to this long for the page to stop changing before observing (settled evidence frames); 0 = immediate. */
  quietMs: number
  maxChars: number
  screenshotInput: Partial<BrowserHarnessScreenshotInput>
}

export type BrowserHarnessClickInput = {
  x: number
  y: number
  button: 'left' | 'right' | 'middle'
  clickCount: number
}

export type BrowserHarnessMoveInput = {
  x: number
  y: number
}

export type BrowserHarnessDragInput = {
  path: Array<{ x: number; y: number }>
  button: 'left' | 'right' | 'middle'
  modifiers: Array<'alt' | 'control' | 'meta' | 'shift'>
}

export type BrowserHarnessTypeInput = {
  text: string
}

export type BrowserHarnessKeypressInput = {
  key: string
  modifiers: Array<'alt' | 'control' | 'meta' | 'shift'>
}

export type BrowserHarnessScrollInput = {
  x?: number
  y?: number
  deltaX: number
  deltaY: number
}

export type BrowserHarnessWaitInput = {
  kind: 'url' | 'load' | 'timeout'
  urlPattern?: string
  loadState: 'load' | 'domcontentloaded'
  timeoutMs: number
}

export type BrowserHarnessClaimTabInput = {
  tabId?: string
  browserTabId?: string
  targetId?: string
  url?: string
}

function parseOptionalAgentGroupTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const title = value.trim().replace(/\s+/g, ' ').slice(0, 80)
  return title ? title : undefined
}

export type BrowserHarnessDomNodeInput = {
  nodeId: string
}

export type BrowserHarnessDomScrollInput = {
  nodeId?: string
  x?: number
  y?: number
  deltaX: number
  deltaY: number
}

export type BrowserHarnessClipboardEntry = {
  mimeType: string
  text?: string
  base64?: string
}

export type BrowserHarnessClipboardItem = {
  entries: BrowserHarnessClipboardEntry[]
  presentationStyle?: 'unspecified' | 'inline' | 'attachment'
}

export type BrowserHarnessSearchPageInput = {
  pattern: string
  regex: boolean
  caseSensitive: boolean
  contextChars: number
  cssScope: string | null
  maxResults: number
  timeoutMs: number
}

export type BrowserHarnessFindElementsInput = {
  selector: string
  attributes: string[] | null
  maxResults: number
  includeText: boolean
  timeoutMs: number
}

export function parseBrowserRunInput(input: unknown): { code: string; timeoutMs: number; title?: string; groupTitle?: string } {
  if (!input || typeof input !== 'object') {
    throw new Error('browser_run expects an object input with a code string.')
  }
  const candidate = input as { code?: unknown; timeoutMs?: unknown; title?: unknown; groupTitle?: unknown }
  if (typeof candidate.code !== 'string' || candidate.code.trim().length === 0) {
    throw new Error('browser_run expects a non-empty code string.')
  }
  const timeoutMs = typeof candidate.timeoutMs === 'number' && Number.isFinite(candidate.timeoutMs)
    ? Math.max(1_000, Math.min(candidate.timeoutMs, BROWSER_RUN_TIMEOUT_MS))
    : BROWSER_RUN_TIMEOUT_MS
  const title = parseOptionalAgentGroupTitle(candidate.title)
  const groupTitle = parseOptionalAgentGroupTitle(candidate.groupTitle)
  return {
    code: candidate.code,
    timeoutMs,
    ...(title ? { title } : {}),
    ...(groupTitle ? { groupTitle } : {}),
  }
}

export function parseBrowserNavigateInput(input: unknown): { url: string; timeoutMs: number; groupTitle?: string } {
  const candidate = typeof input === 'string'
    ? { url: input }
    : input && typeof input === 'object'
      ? input as { url?: unknown; timeoutMs?: unknown; groupTitle?: unknown }
      : null

  if (!candidate || typeof candidate.url !== 'string' || candidate.url.trim().length === 0) {
    throw new Error('browser_navigate expects an object input with a non-empty url string.')
  }

  const url = candidate.url.trim()
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:', 'radius:'].includes(parsed.protocol)) {
      throw new Error(`Unsupported navigation protocol: ${parsed.protocol}`)
    }
    const isAllowedStartPage =
      (parsed.hostname === 'chat' || parsed.hostname === 'newtab') &&
      (parsed.pathname === '/' || parsed.pathname === '') &&
      !parsed.searchParams.has('id')
    if (parsed.protocol === 'radius:' && !isAllowedStartPage) {
      throw new Error('browser_navigate only allows radius://chat/ internal navigation.')
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Unsupported navigation protocol')) {
      throw error
    }
    if (error instanceof Error && error.message.startsWith('browser_navigate only allows')) {
      throw error
    }
    throw new Error(`browser_navigate expects a valid URL: ${error instanceof Error ? error.message : String(error)}`)
  }

  const timeoutMs = typeof candidate.timeoutMs === 'number' && Number.isFinite(candidate.timeoutMs)
    ? Math.max(1_000, Math.min(candidate.timeoutMs, BROWSER_NAVIGATE_TIMEOUT_MS))
    : BROWSER_NAVIGATE_TIMEOUT_MS
  const groupTitle = parseOptionalAgentGroupTitle(candidate.groupTitle)
  return {
    url: resolveInternalPageAlias(url),
    timeoutMs,
    ...(groupTitle ? { groupTitle } : {}),
  }
}

export function parseFigmaCopySvgInput(input: unknown): { nodeUrl: string | null; savePath: string | null } {
  const candidate = typeof input === 'string'
    ? { nodeUrl: input }
    : input && typeof input === 'object'
      ? input as { nodeUrl?: unknown; url?: unknown; savePath?: unknown }
      : {}

  const rawUrl = typeof candidate.nodeUrl === 'string'
    ? candidate.nodeUrl
    : typeof candidate.url === 'string'
      ? candidate.url
      : ''
  let nodeUrl: string | null = null
  if (rawUrl.trim()) {
    const trimmed = rawUrl.trim()
    if (!/^https?:\/\/([a-z0-9-]+\.)?figma\.com\//i.test(trimmed)) {
      throw new Error('figma_copy_svg nodeUrl must be a figma.com URL.')
    }
    nodeUrl = trimmed
  }

  const savePath = typeof candidate.savePath === 'string' && candidate.savePath.trim()
    ? candidate.savePath.trim()
    : null

  return { nodeUrl, savePath }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function clampTimeout(value: unknown, fallback: number, max: number): number {
  const candidate = finiteNumber(value)
  return candidate === null ? fallback : Math.max(100, Math.min(candidate, max))
}

export function parseBrowserScreenshotInput(input: unknown): BrowserHarnessScreenshotInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const explicitFormat = candidate.format === 'jpeg'
    ? 'jpeg'
    : candidate.format === 'png'
      ? 'png'
      : undefined
  let savePath: string | undefined
  if (candidate.path !== undefined && typeof candidate.path !== 'string') {
    throw new Error('tab.screenshot({ path }) must be a non-empty string path inside the task workspace.')
  }
  if (candidate.savePath !== undefined && typeof candidate.savePath !== 'string') {
    throw new Error('tab.screenshot({ savePath }) must be a non-empty string path inside the task workspace.')
  }
  if (typeof candidate.path === 'string' && typeof candidate.savePath === 'string' && candidate.path.trim() !== candidate.savePath.trim()) {
    throw new Error('tab.screenshot received conflicting path and savePath options.')
  }
  const rawSavePath = typeof candidate.path === 'string'
    ? candidate.path
    : typeof candidate.savePath === 'string'
      ? candidate.savePath
      : undefined
  let format: 'png' | 'jpeg' = explicitFormat ?? 'png'
  if (rawSavePath !== undefined) {
    const validated = validateScreenshotSavePath(rawSavePath, explicitFormat)
    savePath = validated.path
    format = validated.format
  }
  const quality = Math.max(1, Math.min(finiteNumber(candidate.quality) ?? 80, 100))
  const timeoutMs = clampTimeout(candidate.timeoutMs, BROWSER_SCREENSHOT_TIMEOUT_MS, BROWSER_SCREENSHOT_TIMEOUT_MS)
  const cropCandidate = candidate.crop && typeof candidate.crop === 'object'
    ? candidate.crop as Record<string, unknown>
    : null
  let crop: Rectangle | undefined
  if (cropCandidate) {
    const x = finiteNumber(cropCandidate.x)
    const y = finiteNumber(cropCandidate.y)
    const width = finiteNumber(cropCandidate.width)
    const height = finiteNumber(cropCandidate.height)
    if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) {
      throw new Error('browser_screenshot crop expects positive numeric x, y, width, and height in viewport CSS pixels.')
    }
    crop = { x, y, width, height }
  }
  return { crop, format, quality, timeoutMs, ...(savePath ? { path: savePath } : {}) }
}

export function parseBrowserObserveInput(input: unknown): BrowserHarnessObserveInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const maxChars = finiteNumber(candidate.maxChars)
  const screenshot = candidate.screenshot === false || candidate.includeScreenshot === false
    ? false
    : true
  const visibleDom = candidate.visibleDom === true || candidate.includeVisibleDom === true
  const preserveAxBaseline = candidate.axBaseline === 'preserve' || candidate.preserveAxBaseline === true
  const quietMs = Math.max(0, Math.min(finiteNumber(candidate.quietMs) ?? 0, 5_000))
  return {
    screenshot,
    visibleDom,
    preserveAxBaseline,
    quietMs,
    maxChars: maxChars === null
      ? BROWSER_VISIBLE_DOM_TEXT_LIMIT
      : Math.max(0, Math.min(maxChars, 20_000)),
    screenshotInput: {
      crop: candidate.crop as Rectangle | undefined,
      format: candidate.format === 'jpeg' ? 'jpeg' : 'png',
      quality: finiteNumber(candidate.quality) ?? undefined,
      timeoutMs: finiteNumber(candidate.timeoutMs) ?? undefined,
    },
  }
}

export function parseBrowserVisibleDomInput(input: unknown): { maxChars: number } {
  const candidate = input && typeof input === 'object' ? input as { maxChars?: unknown } : {}
  const maxChars = finiteNumber(candidate.maxChars)
  return {
    maxChars: maxChars === null
      ? BROWSER_VISIBLE_DOM_TEXT_LIMIT
      : Math.max(0, Math.min(maxChars, 20_000)),
  }
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const candidate = finiteNumber(value)
  if (candidate === null) return fallback
  return Math.max(min, Math.min(Math.round(candidate), max))
}

export function parseBrowserSearchPageInput(input: unknown): BrowserHarnessSearchPageInput {
  const candidate = typeof input === 'string'
    ? { pattern: input }
    : input && typeof input === 'object'
      ? input as Record<string, unknown>
      : {}
  const pattern = typeof candidate.pattern === 'string'
    ? candidate.pattern.trim()
    : typeof candidate.text === 'string'
      ? candidate.text.trim()
      : typeof candidate.query === 'string'
        ? candidate.query.trim()
        : ''
  if (!pattern) {
    throw new Error('search_page expects a non-empty pattern string.')
  }

  const cssScope = typeof candidate.css_scope === 'string'
    ? candidate.css_scope.trim()
    : typeof candidate.cssScope === 'string'
      ? candidate.cssScope.trim()
      : ''
  return {
    pattern,
    regex: candidate.regex === true,
    caseSensitive: candidate.case_sensitive === true || candidate.caseSensitive === true,
    contextChars: clampInteger(candidate.context_chars ?? candidate.contextChars, 150, 0, 1_000),
    cssScope: cssScope || null,
    maxResults: clampInteger(candidate.max_results ?? candidate.maxResults, 25, 1, 100),
    timeoutMs: clampTimeout(candidate.timeoutMs, BROWSER_PAGE_QUERY_TIMEOUT_MS, BROWSER_PAGE_QUERY_TIMEOUT_MS),
  }
}

export function parseBrowserFindTextInput(input: unknown): BrowserHarnessSearchPageInput {
  const candidate = typeof input === 'string'
    ? { pattern: input }
    : input && typeof input === 'object'
      ? input as Record<string, unknown>
      : {}
  const pattern = typeof candidate.text === 'string'
    ? candidate.text
    : typeof candidate.pattern === 'string'
      ? candidate.pattern
      : typeof candidate.query === 'string'
        ? candidate.query
        : ''
  return parseBrowserSearchPageInput({
    ...candidate,
    pattern,
    regex: false,
  })
}

export function parseBrowserFindElementsInput(input: unknown): BrowserHarnessFindElementsInput {
  const candidate = typeof input === 'string'
    ? { selector: input }
    : input && typeof input === 'object'
      ? input as Record<string, unknown>
      : {}
  const selector = typeof candidate.selector === 'string' ? candidate.selector.trim() : ''
  if (!selector) {
    throw new Error('find_elements expects a non-empty CSS selector string.')
  }

  const rawAttributes = Array.isArray(candidate.attributes) ? candidate.attributes : null
  const attributes = rawAttributes
    ? Array.from(new Set(rawAttributes
      .map((attribute) => typeof attribute === 'string' ? attribute.trim() : '')
      .filter(Boolean)))
      .slice(0, 20)
    : null

  return {
    selector,
    attributes,
    maxResults: clampInteger(candidate.max_results ?? candidate.maxResults, 50, 1, 200),
    includeText: candidate.include_text === false || candidate.includeText === false ? false : true,
    timeoutMs: clampTimeout(candidate.timeoutMs, BROWSER_PAGE_QUERY_TIMEOUT_MS, BROWSER_PAGE_QUERY_TIMEOUT_MS),
  }
}

export function parseBrowserClickInput(input: unknown): BrowserHarnessClickInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  if (x === null || y === null) {
    throw new Error('browser_click expects numeric x and y viewport CSS pixel coordinates.')
  }
  const button = candidate.button === 'right' || candidate.button === 'middle' ? candidate.button : 'left'
  const rawClickCount = finiteNumber(candidate.clickCount)
  const clickCount = rawClickCount === null ? 1 : Math.max(1, Math.min(Math.round(rawClickCount), 3))
  return { x, y, button, clickCount }
}

export function parseBrowserMoveInput(input: unknown): BrowserHarnessMoveInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  if (x === null || y === null) {
    throw new Error('browser_move expects numeric x and y viewport CSS pixel coordinates.')
  }
  return { x, y }
}

export function parseBrowserDragInput(input: unknown): BrowserHarnessDragInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const rawPath = Array.isArray(candidate.path) ? candidate.path : null
  if (!rawPath || rawPath.length < 2) {
    throw new Error('browser_drag expects a path with at least two viewport CSS pixel points.')
  }
  const path = rawPath.map((point) => {
    const pointRecord = point && typeof point === 'object' ? point as Record<string, unknown> : {}
    const x = finiteNumber(pointRecord.x)
    const y = finiteNumber(pointRecord.y)
    if (x === null || y === null) {
      throw new Error('browser_drag path points require numeric x and y viewport CSS pixel coordinates.')
    }
    return { x, y }
  })
  const button = candidate.button === 'right' || candidate.button === 'middle' ? candidate.button : 'left'
  const rawModifiers = Array.isArray(candidate.modifiers)
    ? candidate.modifiers
    : Array.isArray(candidate.keys)
      ? candidate.keys
      : []
  const modifiers = rawModifiers
    .map(normalizeKeyModifier)
    .filter((modifier): modifier is 'alt' | 'control' | 'meta' | 'shift' => Boolean(modifier))
  return { path, button, modifiers: Array.from(new Set(modifiers)) }
}

export function parseBrowserTypeInput(input: unknown): BrowserHarnessTypeInput {
  const candidate = input && typeof input === 'object' ? input as { text?: unknown } : {}
  if (typeof candidate.text !== 'string') {
    throw new Error('browser_type expects an object input with a text string.')
  }
  return { text: candidate.text }
}

function normalizeKeyModifier(value: unknown): 'alt' | 'control' | 'meta' | 'shift' | null {
  if (typeof value !== 'string') return null
  switch (value.toLowerCase()) {
    case 'alt':
      return 'alt'
    case 'control':
      return 'control'
    case 'meta':
      return 'meta'
    case 'shift':
      return 'shift'
    case 'controlormeta':
      return process.platform === 'darwin' ? 'meta' : 'control'
    default:
      return null
  }
}

function normalizeBrowserKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('browser_keypress expects a non-empty key string.')
  }
  const raw = value.trim()
  const mapped = normalizeKeyName(raw)
  if (mapped) return mapped
  throw new Error(`browser_keypress does not support key ${raw}. Use special keys (Enter, Tab, Escape, Backspace, Delete, arrows, Home/End, PageUp/PageDown), Playwright key names (Space, Period, Comma, Digit1, KeyA, ...), or one printable character.`)
}

export function parseBrowserKeypressInput(input: unknown): BrowserHarnessKeypressInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const key = normalizeBrowserKey(candidate.key)
  const modifiers = Array.isArray(candidate.modifiers)
    ? candidate.modifiers.map(normalizeKeyModifier).filter((modifier): modifier is 'alt' | 'control' | 'meta' | 'shift' => Boolean(modifier))
    : []
  return { key, modifiers: Array.from(new Set(modifiers)) }
}

export function parseBrowserScrollInput(input: unknown): BrowserHarnessScrollInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  const deltaX = finiteNumber(candidate.deltaX) ?? 0
  const deltaY = finiteNumber(candidate.deltaY) ?? 0
  if (deltaX === 0 && deltaY === 0) {
    throw new Error('browser_scroll expects non-zero deltaX or deltaY.')
  }
  return {
    ...(x === null ? {} : { x }),
    ...(y === null ? {} : { y }),
    deltaX,
    deltaY,
  }
}

export function parseBrowserWaitInput(input: unknown): BrowserHarnessWaitInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const kind = candidate.kind === 'url' || candidate.kind === 'load' || candidate.kind === 'timeout'
    ? candidate.kind
    : null
  if (!kind) {
    throw new Error('browser_wait expects kind to be "url", "load", or "timeout".')
  }
  const loadState = candidate.loadState === 'domcontentloaded' ? 'domcontentloaded' : 'load'
  const timeoutMs = clampTimeout(candidate.timeoutMs, BROWSER_WAIT_TIMEOUT_MS, BROWSER_WAIT_TIMEOUT_MS)
  const urlPattern = typeof candidate.urlPattern === 'string' ? candidate.urlPattern : undefined
  if (kind === 'url' && !urlPattern) {
    throw new Error('browser_wait with kind "url" expects a urlPattern string.')
  }
  return { kind, urlPattern, loadState, timeoutMs }
}

export function parseBrowserClaimTabInput(input: unknown): BrowserHarnessClaimTabInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const tabId = stringId(candidate.tabId)
  const browserTabId = stringId(candidate.browserTabId)
  const targetId = typeof candidate.targetId === 'string' && candidate.targetId.trim() ? candidate.targetId.trim() : undefined
  const url = typeof candidate.url === 'string' && candidate.url.trim() ? candidate.url.trim() : undefined
  if (!tabId && !browserTabId && !targetId && !url) {
    throw new Error('browser_claim_tab expects tabId, browserTabId, targetId, or url.')
  }
  return { tabId, browserTabId, targetId, url }
}

export function parseBrowserHarnessTargetId(targetId: string): number | null {
  const raw = targetId.startsWith('wc:') ? targetId.slice('wc:'.length) : targetId
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function stringId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && value.trim()) return value.trim()
  return undefined
}

export function parseBrowserDomNodeInput(input: unknown, method: string): BrowserHarnessDomNodeInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const nodeId = typeof candidate.node_id === 'string'
    ? candidate.node_id
    : typeof candidate.nodeId === 'string'
      ? candidate.nodeId
      : ''
  if (!nodeId.trim()) {
    throw new Error(`${method} expects a node_id from browser_visible_dom.`)
  }
  return { nodeId: nodeId.trim() }
}

export function parseBrowserDomScrollInput(input: unknown): BrowserHarnessDomScrollInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const nodeId = typeof candidate.node_id === 'string'
    ? candidate.node_id
    : typeof candidate.nodeId === 'string'
      ? candidate.nodeId
      : undefined
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  const deltaX = finiteNumber(candidate.deltaX) ?? finiteNumber(candidate.scrollX) ?? 0
  const deltaY = finiteNumber(candidate.deltaY) ?? finiteNumber(candidate.scrollY) ?? 0
  if (deltaX === 0 && deltaY === 0) {
    throw new Error('browser_dom_scroll expects non-zero deltaX/deltaY or scrollX/scrollY.')
  }
  return {
    ...(nodeId?.trim() ? { nodeId: nodeId.trim() } : {}),
    ...(x === null ? {} : { x }),
    ...(y === null ? {} : { y }),
    deltaX,
    deltaY,
  }
}

function normalizeClipboardMimeType(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase()
}

export function parseBrowserClipboardItemsInput(input: unknown): BrowserHarnessClipboardItem[] {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const rawItems = Array.isArray(candidate.items) ? candidate.items : []
  if (rawItems.length === 0) {
    throw new Error('browser_clipboard_write expects a non-empty items array.')
  }

  return rawItems.map((item, itemIndex) => {
    const itemRecord = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    const rawEntries = Array.isArray(itemRecord.entries) ? itemRecord.entries : []
    if (rawEntries.length === 0) {
      throw new Error(`browser_clipboard_write item ${itemIndex} expects at least one entry.`)
    }
    const entries = rawEntries.map((entry, entryIndex) => {
      const entryRecord = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
      const mimeType = normalizeClipboardMimeType(entryRecord.mimeType ?? entryRecord.mime_type)
      const text = typeof entryRecord.text === 'string' ? entryRecord.text : undefined
      const base64 = typeof entryRecord.base64 === 'string' ? entryRecord.base64 : undefined
      if (!mimeType) {
        throw new Error(`browser_clipboard_write item ${itemIndex} entry ${entryIndex} expects mimeType.`)
      }
      if ((text ? 1 : 0) + (base64 ? 1 : 0) !== 1) {
        throw new Error(`browser_clipboard_write item ${itemIndex} entry ${entryIndex} expects exactly one of text or base64.`)
      }
      return {
        mimeType,
        ...(text === undefined ? {} : { text }),
        ...(base64 === undefined ? {} : { base64 }),
      }
    })
    const presentationStyle =
      itemRecord.presentationStyle === 'inline' || itemRecord.presentationStyle === 'attachment'
        ? itemRecord.presentationStyle
        : itemRecord.presentation_style === 'inline' || itemRecord.presentation_style === 'attachment'
          ? itemRecord.presentation_style
          : 'unspecified'
    return { entries, presentationStyle }
  })
}
