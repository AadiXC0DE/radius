import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../page-session/index.ts'
import type {
  BrowserRunActionReview,
  BrowserRunReadMatch,
  BrowserRunReadVisibility,
  BrowserRunReviewViewport,
} from '../user-runtime/action-trace.ts'

import {
  type BrowserHarnessFindElementsInput,
  type BrowserHarnessSearchPageInput,
} from './browser-harness-inputs.ts'
import { withTimeout } from './browser-harness-utils.ts'

type SearchMatch = {
  match_text?: string
  context?: string
  element_path?: string
  char_position?: number
}

// Geometry of what a query touched, computed in the page alongside the result.
// It is handed to the action trace for reviewers and never returned to the
// agent, so the tool result stays exactly what it was.
type PageReadReview = {
  viewport?: BrowserRunReviewViewport
  counted?: number
  counts?: Partial<Record<BrowserRunReadVisibility, number>>
  matches?: BrowserRunReadMatch[]
}

type SearchPageData = {
  error?: string
  matches?: SearchMatch[]
  total?: number
  has_more?: boolean
  review?: PageReadReview
}

type FoundElement = {
  index?: number
  tag?: string
  text?: string
  attrs?: Record<string, string>
  children_count?: number
}

type FindElementsData = {
  error?: string
  elements?: FoundElement[]
  total?: number
  showing?: number
  review?: PageReadReview
}

export type PageQueryOutcome = {
  result: Record<string, unknown>
  review: BrowserRunActionReview
}

function readReview(total: number, review: PageReadReview | undefined): BrowserRunActionReview {
  return {
    ...(review?.viewport ? { viewport: review.viewport } : {}),
    read: {
      total,
      counted: review?.counted ?? 0,
      counts: review?.counts ?? {},
      matches: review?.matches ?? [],
    },
  }
}

export async function evaluateSearchPageInWebContents(
  wc: WebContents,
  parsed: BrowserHarnessSearchPageInput,
  label = 'tab.query.searchPage',
): Promise<PageQueryOutcome> {
  const raw = await withTimeout(
    Promise.resolve(getBrowserPageSession(wc).evaluatePageFunction(searchPageInPage, [
      parsed.pattern,
      parsed.regex,
      parsed.caseSensitive,
      parsed.contextChars,
      parsed.cssScope,
      parsed.maxResults,
    ], { world: 'main', readonly: false })),
    parsed.timeoutMs,
    label,
  )
  const data = normalizeSearchPageData(raw)
  if (data.error) throw new Error(`${label}: ${data.error}`)
  return {
    result: {
      ok: true,
      pattern: parsed.pattern,
      regex: parsed.regex,
      caseSensitive: parsed.caseSensitive,
      cssScope: parsed.cssScope,
      total: data.total ?? 0,
      hasMore: data.has_more === true,
      matches: data.matches ?? [],
      text: formatSearchResults(data, parsed.pattern),
    },
    review: readReview(data.total ?? 0, data.review),
  }
}

export async function evaluateFindElementsInWebContents(
  wc: WebContents,
  parsed: BrowserHarnessFindElementsInput,
): Promise<PageQueryOutcome> {
  const raw = await withTimeout(
    Promise.resolve(getBrowserPageSession(wc).evaluatePageFunction(findElementsInPage, [
      parsed.selector,
      parsed.attributes,
      parsed.maxResults,
      parsed.includeText,
    ], { world: 'main', readonly: false })),
    parsed.timeoutMs,
    'find_elements',
  )
  const data = normalizeFindElementsData(raw)
  if (data.error) throw new Error(`find_elements: ${data.error}`)
  return {
    result: {
      ok: true,
      selector: parsed.selector,
      attributes: parsed.attributes,
      includeText: parsed.includeText,
      total: data.total ?? 0,
      showing: data.showing ?? 0,
      elements: data.elements ?? [],
      text: formatFindResults(data, parsed.selector),
    },
    review: readReview(data.total ?? 0, data.review),
  }
}

function normalizeSearchPageData(value: unknown): SearchPageData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: `search_page returned unexpected result: ${String(value)}`, matches: [], total: 0 }
  }
  return value as SearchPageData
}

function normalizeFindElementsData(value: unknown): FindElementsData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: `find_elements returned unexpected result: ${String(value)}`, elements: [], total: 0 }
  }
  return value as FindElementsData
}

export function formatSearchResults(data: SearchPageData, pattern: string): string {
  const matches = Array.isArray(data.matches) ? data.matches : []
  const total = typeof data.total === 'number' ? data.total : 0
  const hasMore = data.has_more === true

  if (total === 0) return `No matches found for "${pattern}" on page.`

  const lines = [`Found ${total} match${total === 1 ? '' : 'es'} for "${pattern}" on page:`, '']
  for (const [index, match] of matches.entries()) {
    const context = typeof match.context === 'string' ? match.context : ''
    const path = typeof match.element_path === 'string' ? match.element_path : ''
    lines.push(`[${index + 1}] ${context}${path ? ` (in ${path})` : ''}`)
  }
  if (hasMore) {
    lines.push(`\n... showing ${matches.length} of ${total} total matches. Increase max_results to see more.`)
  }
  return lines.join('\n')
}

export function formatFindResults(data: FindElementsData, selector: string): string {
  const elements = Array.isArray(data.elements) ? data.elements : []
  const total = typeof data.total === 'number' ? data.total : 0
  const showing = typeof data.showing === 'number' ? data.showing : elements.length

  if (total === 0) return `No elements found matching "${selector}".`

  const lines = [`Found ${total} element${total === 1 ? '' : 's'} matching "${selector}":`, '']
  for (const element of elements) {
    const parts = [`[${element.index ?? 0}] <${element.tag ?? '?'}>`]
    if (typeof element.text === 'string' && element.text) {
      const collapsed = element.text.split(/\s+/).join(' ')
      parts.push(`"${collapsed.length > 120 ? `${collapsed.slice(0, 120)}...` : collapsed}"`)
    }
    if (element.attrs && Object.keys(element.attrs).length > 0) {
      parts.push(`{${Object.entries(element.attrs).map(([key, value]) => `${key}="${value}"`).join(', ')}}`)
    }
    parts.push(`(${element.children_count ?? 0} children)`)
    lines.push(parts.join(' '))
  }
  if (showing < total) {
    lines.push(`\nShowing ${showing} of ${total} total elements. Increase max_results to see more.`)
  }
  return lines.join('\n')
}

// Exported for tests; both run serialized in the page.
export function searchPageInPage(
  pattern: string,
  isRegex: boolean,
  caseSensitive: boolean,
  contextChars: number,
  cssScope: string | null,
  maxResults: number,
): SearchPageData {
  function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function isVisibleForQuery(el: Element): boolean {
    if (!el.isConnected) return false
    if (el.closest('script,style,noscript,template,[hidden],input[type="hidden"]')) return false
    let current: Element | null = el
    while (current) {
      const style = window.getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
      current = current.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function elementPath(el: Element): string {
    const parts: string[] = []
    let current: Element | null = el
    while (current && current !== document.body && current !== document.documentElement) {
      let desc = current.tagName ? current.tagName.toLowerCase() : ''
      if (!desc) break
      if (current.id) {
        desc += `#${current.id}`
      } else if (typeof current.className === 'string') {
        const classes = current.className.trim().split(/\s+/).slice(0, 2).join('.')
        if (classes) desc += `.${classes}`
      }
      parts.unshift(desc)
      current = current.parentElement
    }
    return parts.join(' > ')
  }

  // Reviewer geometry (see PageReadReview). Bounded so a pattern with thousands
  // of matches costs a fixed amount of layout work.
  const REVIEW_COUNT_LIMIT = 200
  const REVIEW_LIST_LIMIT = 12
  type Visibility = 'visible' | 'covered' | 'offscreen' | 'hidden'
  const reviewCounts: Partial<Record<Visibility, number>> = {}
  const reviewMatches: NonNullable<PageReadReview['matches']> = []
  let reviewCounted = 0

  function matchRect(node: Node, start: number, length: number): DOMRect | null {
    try {
      const max = (node.textContent || '').length
      const range = document.createRange()
      range.setStart(node, Math.max(0, Math.min(max, start)))
      range.setEnd(node, Math.max(0, Math.min(max, start + length)))
      const rect = range.getBoundingClientRect()
      if (rect.width > 0 || rect.height > 0) return rect
    } catch {
      // fall through to the element box
    }
    return node.parentElement ? node.parentElement.getBoundingClientRect() : null
  }

  // A hit test costs ~0.2 ms on a large document, so only the listed matches
  // get one: beyond those, a match in the viewport counts as visible.
  function visibilityOf(el: Element, rect: DOMRect | null, hitTest: boolean): Visibility {
    if (!rect || (rect.width <= 0 && rect.height <= 0)) return 'hidden'
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= vh || rect.left >= vw) return 'offscreen'
    if (!hitTest) return 'visible'
    const x = Math.min(vw - 1, Math.max(0, rect.left + rect.width / 2))
    const y = Math.min(vh - 1, Math.max(0, rect.top + rect.height / 2))
    const hit = document.elementFromPoint(x, y)
    if (!hit) return 'covered'
    return hit === el || el.contains(hit) || hit.contains(el) ? 'visible' : 'covered'
  }

  // Never lets a geometry failure reach the query result.
  function noteMatch(node: Node, start: number, text: string): void {
    try {
      const el = node.parentElement
      if (!el || reviewCounted >= REVIEW_COUNT_LIMIT) return
      const rect = matchRect(node, start, text.length)
      const visibility = visibilityOf(el, rect, reviewMatches.length < REVIEW_LIST_LIMIT)
      reviewCounted += 1
      reviewCounts[visibility] = (reviewCounts[visibility] ?? 0) + 1
      if (reviewMatches.length >= REVIEW_LIST_LIMIT) return
      reviewMatches.push({
        text: text.length > 80 ? `${text.slice(0, 80)}...` : text,
        path: elementPath(el),
        rect: rect && (rect.width > 0 || rect.height > 0)
          ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          : null,
        visibility,
      })
    } catch {
      // reviewer context only
    }
  }

  function reviewData(): PageReadReview | undefined {
    try {
      const root = document.documentElement
      return {
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          scrollX: Math.round(window.scrollX),
          scrollY: Math.round(window.scrollY),
          documentWidth: root ? root.scrollWidth : 0,
          documentHeight: root ? root.scrollHeight : 0,
        },
        counted: reviewCounted,
        counts: reviewCounts,
        matches: reviewMatches,
      }
    } catch {
      return undefined
    }
  }

  try {
    const scope = cssScope ? document.querySelector(cssScope) : document.body
    if (!scope) {
      return { error: `CSS scope selector not found: ${cssScope}`, matches: [], total: 0 }
    }
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    const nodeOffsets: Array<{ offset: number; length: number; node: Node }> = []
    let fullText = ''
    while (walker.nextNode()) {
      const node = walker.currentNode
      const parent = node.parentElement
      if (!parent || !isVisibleForQuery(parent)) continue
      const text = node.textContent || ''
      if (!text.trim()) continue
      // Test only the last code unit: an unanchored /\s$/ rescans the whole
      // growing buffer for every text node. \s chars are all single code units.
      if (fullText && !/\s/.test(fullText.charAt(fullText.length - 1)) && !/^\s/.test(text)) fullText += ' '
      nodeOffsets.push({ offset: fullText.length, length: text.length, node })
      fullText += text
    }

    let re: RegExp
    try {
      const flags = caseSensitive ? 'g' : 'gi'
      re = isRegex ? new RegExp(pattern, flags) : new RegExp(escapeRegex(pattern), flags)
    } catch (error) {
      return {
        error: `Invalid regex pattern: ${error instanceof Error ? error.message : String(error)}`,
        matches: [],
        total: 0,
      }
    }

    const matches: SearchMatch[] = []
    let totalFound = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(fullText)) !== null) {
      const matchIndex = match.index
      totalFound += 1
      const offset = totalFound <= Math.max(maxResults, REVIEW_COUNT_LIMIT)
        ? nodeOffsets.find((candidate) => (
          candidate.offset <= matchIndex && candidate.offset + candidate.length > matchIndex
        ))
        : undefined
      if (offset) noteMatch(offset.node, matchIndex - offset.offset, match[0])
      if (matches.length < maxResults) {
        const start = Math.max(0, matchIndex - contextChars)
        const end = Math.min(fullText.length, matchIndex + match[0].length + contextChars)
        matches.push({
          match_text: match[0],
          context: `${start > 0 ? '...' : ''}${fullText.slice(start, end)}${end < fullText.length ? '...' : ''}`,
          element_path: offset?.node.parentElement ? elementPath(offset.node.parentElement) : '',
          char_position: matchIndex,
        })
      }
      if (match[0].length === 0) re.lastIndex += 1
    }
    return { matches, total: totalFound, has_more: totalFound > maxResults, review: reviewData() }
  } catch (error) {
    return {
      error: `search_page error: ${error instanceof Error ? error.message : String(error)}`,
      matches: [],
      total: 0,
    }
  }
}

export function findElementsInPage(
  selector: string,
  attributes: string[] | null,
  maxResults: number,
  includeText: boolean,
): FindElementsData {
  function isSensitiveFormControl(el: Element): boolean {
    if (!(el instanceof HTMLInputElement)) return false
    return el.type === 'password' || el.type === 'hidden'
  }

  function isSensitiveAttributeName(name: string): boolean {
    return name === 'value' ||
      name.includes('password') ||
      name.includes('token') ||
      name.includes('secret') ||
      name.includes('cookie') ||
      name.includes('session') ||
      name.includes('auth') ||
      name.includes('otp')
  }

  function isVisibleForQuery(el: Element): boolean {
    if (!el.isConnected) return false
    if (el.closest('script,style,noscript,template,[hidden],input[type="hidden"]')) return false
    let current: Element | null = el
    while (current) {
      const style = window.getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
      current = current.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function safeElementText(el: Element): string {
    if (isSensitiveFormControl(el)) return ''
    return (el.textContent || '').trim()
  }

  // Reviewer geometry (see PageReadReview), bounded like the text search's.
  const REVIEW_COUNT_LIMIT = 200
  const REVIEW_LIST_LIMIT = 12
  type Visibility = 'visible' | 'covered' | 'offscreen' | 'hidden'

  function visibilityOf(el: Element, rect: DOMRect, hitTest: boolean): Visibility {
    if (!isVisibleForQuery(el)) return 'hidden'
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= vh || rect.left >= vw) return 'offscreen'
    if (!hitTest) return 'visible'
    const x = Math.min(vw - 1, Math.max(0, rect.left + rect.width / 2))
    const y = Math.min(vh - 1, Math.max(0, rect.top + rect.height / 2))
    const hit = document.elementFromPoint(x, y)
    if (!hit) return 'covered'
    return hit === el || el.contains(hit) || hit.contains(el) ? 'visible' : 'covered'
  }

  // Never lets a geometry failure reach the query result.
  function reviewData(elements: NodeListOf<Element>): PageReadReview | undefined {
    try {
      const counts: Partial<Record<Visibility, number>> = {}
      const matches: NonNullable<PageReadReview['matches']> = []
      const counted = Math.min(elements.length, REVIEW_COUNT_LIMIT)
      for (let i = 0; i < counted; i += 1) {
        const el = elements[i]
        const rect = el.getBoundingClientRect()
        const visibility = visibilityOf(el, rect, matches.length < REVIEW_LIST_LIMIT)
        counts[visibility] = (counts[visibility] ?? 0) + 1
        if (matches.length >= REVIEW_LIST_LIMIT) continue
        const text = visibility === 'hidden' ? '' : safeElementText(el).split(/\s+/).join(' ')
        const tag = el.tagName.toLowerCase()
        matches.push({
          text: text.length > 80 ? `${text.slice(0, 80)}...` : text,
          path: el.id ? `${tag}#${el.id}` : tag,
          rect: rect.width > 0 || rect.height > 0
            ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            : null,
          visibility,
        })
      }
      const root = document.documentElement
      return {
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          scrollX: Math.round(window.scrollX),
          scrollY: Math.round(window.scrollY),
          documentWidth: root ? root.scrollWidth : 0,
          documentHeight: root ? root.scrollHeight : 0,
        },
        counted,
        counts,
        matches,
      }
    } catch {
      return undefined
    }
  }

  function safeAttributeValue(el: Element, attrName: string): string | null {
    const lower = attrName.toLowerCase()
    if (isSensitiveAttributeName(lower) || isSensitiveFormControl(el)) {
      return el.hasAttribute(attrName) ? '[redacted]' : null
    }
    if ((lower === 'src' || lower === 'href') && attrName in el) {
      const elementWithResolvedAttributes = el as Element & { href?: unknown; src?: unknown }
      const value = lower === 'href' ? elementWithResolvedAttributes.href : elementWithResolvedAttributes.src
      if (typeof value === 'string' && value) return value
    }
    return el.getAttribute(attrName)
  }

  try {
    let elements: NodeListOf<Element>
    try {
      elements = document.querySelectorAll(selector)
    } catch (error) {
      return {
        error: `Invalid CSS selector: ${error instanceof Error ? error.message : String(error)}`,
        elements: [],
        total: 0,
      }
    }

    const total = elements.length
    const limit = Math.min(total, maxResults)
    const results: FoundElement[] = []
    for (let i = 0; i < limit; i += 1) {
      const el = elements[i]
      const item: FoundElement = {
        index: i,
        tag: el.tagName.toLowerCase(),
      }

      if (includeText && isVisibleForQuery(el)) {
        const text = safeElementText(el)
        item.text = text.length > 300 ? `${text.slice(0, 300)}...` : text
      }

      if (attributes && attributes.length > 0) {
        const attrs: Record<string, string> = {}
        for (const attrName of attributes) {
          const value = safeAttributeValue(el, attrName)
          if (value !== null) {
            attrs[attrName] = value.length > 500 ? `${value.slice(0, 500)}...` : value
          }
        }
        if (Object.keys(attrs).length > 0) item.attrs = attrs
      }

      item.children_count = el.children.length
      results.push(item)
    }
    return { elements: results, total, showing: limit, review: reviewData(elements) }
  } catch (error) {
    return {
      error: `find_elements error: ${error instanceof Error ? error.message : String(error)}`,
      elements: [],
      total: 0,
    }
  }
}
