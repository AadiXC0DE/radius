import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../page-session/index.ts'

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

type SearchPageData = {
  error?: string
  matches?: SearchMatch[]
  total?: number
  has_more?: boolean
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
}

export async function evaluateSearchPageInWebContents(
  wc: WebContents,
  parsed: BrowserHarnessSearchPageInput,
  label = 'tab.query.searchPage',
): Promise<Record<string, unknown>> {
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
    ok: true,
    pattern: parsed.pattern,
    regex: parsed.regex,
    caseSensitive: parsed.caseSensitive,
    cssScope: parsed.cssScope,
    total: data.total ?? 0,
    hasMore: data.has_more === true,
    matches: data.matches ?? [],
    text: formatSearchResults(data, parsed.pattern),
  }
}

export async function evaluateFindElementsInWebContents(
  wc: WebContents,
  parsed: BrowserHarnessFindElementsInput,
): Promise<Record<string, unknown>> {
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
    ok: true,
    selector: parsed.selector,
    attributes: parsed.attributes,
    includeText: parsed.includeText,
    total: data.total ?? 0,
    showing: data.showing ?? 0,
    elements: data.elements ?? [],
    text: formatFindResults(data, parsed.selector),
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

function searchPageInPage(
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
      if (fullText && !/\s$/.test(fullText) && !/^\s/.test(text)) fullText += ' '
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
      if (matches.length < maxResults) {
        const start = Math.max(0, matchIndex - contextChars)
        const end = Math.min(fullText.length, matchIndex + match[0].length + contextChars)
        const offset = nodeOffsets.find((candidate) => (
          candidate.offset <= matchIndex && candidate.offset + candidate.length > matchIndex
        ))
        matches.push({
          match_text: match[0],
          context: `${start > 0 ? '...' : ''}${fullText.slice(start, end)}${end < fullText.length ? '...' : ''}`,
          element_path: offset?.node.parentElement ? elementPath(offset.node.parentElement) : '',
          char_position: matchIndex,
        })
      }
      if (match[0].length === 0) re.lastIndex += 1
    }
    return { matches, total: totalFound, has_more: totalFound > maxResults }
  } catch (error) {
    return {
      error: `search_page error: ${error instanceof Error ? error.message : String(error)}`,
      matches: [],
      total: 0,
    }
  }
}

function findElementsInPage(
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
    return { elements: results, total, showing: limit }
  } catch (error) {
    return {
      error: `find_elements error: ${error instanceof Error ? error.message : String(error)}`,
      elements: [],
      total: 0,
    }
  }
}
