import type { BrowserHarnessCursorPoint } from '@shared/browser-harness/cursor-contracts'

import {
  BROWSER_RUN_NAVIGATE_TIMEOUT_MS,
} from './constants.ts'

export type BrowserRunClickInput = {
  x: number
  y: number
  button: 'left' | 'right' | 'middle'
  clickCount: number
}

export type BrowserRunDragInput = {
  path: BrowserHarnessCursorPoint[]
  button: 'left' | 'right' | 'middle'
  modifiers: Array<'alt' | 'control' | 'meta' | 'shift'>
}

export type BrowserRunKeypressInput = {
  key: string
  modifiers: Array<'alt' | 'control' | 'meta' | 'shift'>
}

export type BrowserRunScrollInput = {
  x?: number
  y?: number
  deltaX: number
  deltaY: number
}

export type BrowserRunDomNodeInput = {
  nodeId: string
}

export type BrowserRunTypeInput = {
  text: string
}

export type BrowserRunDomScrollInput = BrowserRunScrollInput & {
  nodeId?: string
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function clampTimeout(value: unknown, fallback: number, max: number): number {
  const candidate = finiteNumber(value)
  return candidate === null ? fallback : Math.max(100, Math.min(candidate, max))
}

export function parseBrowserRunNavigateInput(input: { url: string; timeoutMs?: unknown }): { url: string; timeoutMs: number } {
  if (typeof input.url !== 'string' || input.url.trim().length === 0) {
    throw new Error('tab.goto expects a non-empty url string.')
  }
  const url = input.url.trim()
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:', 'browser-shell:'].includes(parsed.protocol)) {
      throw new Error(`Unsupported navigation protocol: ${parsed.protocol}`)
    }
    const isAllowedStartPage =
      (parsed.hostname === 'chat' || parsed.hostname === 'newtab') &&
      (parsed.pathname === '/' || parsed.pathname === '') &&
      !parsed.searchParams.has('id')
    if (parsed.protocol === 'browser-shell:' && !isAllowedStartPage) {
      throw new Error('tab.goto only allows browser-shell://chat/ internal navigation.')
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Unsupported navigation protocol')) throw error
    if (error instanceof Error && error.message.startsWith('tab.goto only allows')) throw error
    throw new Error(`tab.goto expects a valid URL: ${error instanceof Error ? error.message : String(error)}`)
  }
  return {
    url,
    timeoutMs: clampTimeout(input.timeoutMs, BROWSER_RUN_NAVIGATE_TIMEOUT_MS, BROWSER_RUN_NAVIGATE_TIMEOUT_MS),
  }
}

export function parseBrowserRunClickInput(input: unknown): BrowserRunClickInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  if (x === null || y === null) {
    throw new Error('click expects numeric x and y viewport CSS pixel coordinates.')
  }
  const button = candidate.button === 'right' || candidate.button === 'middle' ? candidate.button : 'left'
  const rawClickCount = finiteNumber(candidate.clickCount)
  const clickCount = rawClickCount === null ? 1 : Math.max(1, Math.min(Math.round(rawClickCount), 3))
  return { x, y, button, clickCount }
}

export function parseBrowserRunMoveInput(input: unknown): { x: number; y: number } {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  if (x === null || y === null) {
    throw new Error('move expects numeric x and y viewport CSS pixel coordinates.')
  }
  return { x, y }
}

export function parseBrowserRunDragInput(input: unknown): BrowserRunDragInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const rawPath = Array.isArray(candidate.path) ? candidate.path : null
  if (!rawPath || rawPath.length < 2) {
    throw new Error('drag expects a path with at least two viewport CSS pixel points.')
  }
  const path = rawPath.map((point) => {
    const pointRecord = point && typeof point === 'object' ? point as Record<string, unknown> : {}
    const x = finiteNumber(pointRecord.x)
    const y = finiteNumber(pointRecord.y)
    if (x === null || y === null) {
      throw new Error('drag path points require numeric x and y viewport CSS pixel coordinates.')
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
    .map(normalizeBrowserRunKeyModifier)
    .filter((modifier): modifier is 'alt' | 'control' | 'meta' | 'shift' => Boolean(modifier))
  return { path, button, modifiers: Array.from(new Set(modifiers)) }
}

export function parseBrowserRunTypeInput(input: string | unknown): BrowserRunTypeInput {
  if (typeof input === 'string') return { text: input }
  const candidate = input && typeof input === 'object' ? input as { text?: unknown } : {}
  if (typeof candidate.text !== 'string') {
    throw new Error('type expects a text string.')
  }
  return { text: candidate.text }
}

function normalizeBrowserRunKeyModifier(value: unknown): 'alt' | 'control' | 'meta' | 'shift' | null {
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

export function normalizeBrowserRunKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('keypress expects a non-empty key string.')
  }
  const raw = value.trim()
  const special: Record<string, string> = {
    enter: 'Enter',
    tab: 'Tab',
    escape: 'Escape',
    esc: 'Escape',
    backspace: 'Backspace',
    delete: 'Delete',
    arrowup: 'ArrowUp',
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight',
    home: 'Home',
    end: 'End',
    pageup: 'PageUp',
    pagedown: 'PageDown',
  }
  const mapped = special[raw.toLowerCase()]
  if (mapped) return mapped
  if (raw.length === 1 && raw >= ' ' && raw <= '~') return raw
  throw new Error(`keypress does not support key ${raw}. Use special keys or one printable shortcut key.`)
}

export function parseBrowserRunKeypressInput(input: unknown): BrowserRunKeypressInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const key = normalizeBrowserRunKey(candidate.key)
  const modifiers = Array.isArray(candidate.modifiers)
    ? candidate.modifiers.map(normalizeBrowserRunKeyModifier).filter((modifier): modifier is 'alt' | 'control' | 'meta' | 'shift' => Boolean(modifier))
    : []
  return { key, modifiers: Array.from(new Set(modifiers)) }
}

export function parseBrowserRunScrollInput(input: unknown): BrowserRunScrollInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const x = finiteNumber(candidate.x)
  const y = finiteNumber(candidate.y)
  const deltaX = finiteNumber(candidate.deltaX) ?? 0
  const deltaY = finiteNumber(candidate.deltaY) ?? 0
  if (deltaX === 0 && deltaY === 0) {
    throw new Error('scroll expects non-zero deltaX or deltaY.')
  }
  return {
    ...(x === null ? {} : { x }),
    ...(y === null ? {} : { y }),
    deltaX,
    deltaY,
  }
}

export function parseBrowserRunDomNodeInput(input: unknown, method: string): BrowserRunDomNodeInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const nodeId = typeof candidate.node_id === 'string'
    ? candidate.node_id
    : typeof candidate.nodeId === 'string'
      ? candidate.nodeId
      : ''
  if (!nodeId.trim()) {
    throw new Error(`${method} expects a node_id from tab.dom_cua.get_visible_dom().`)
  }
  return { nodeId: nodeId.trim() }
}

export function parseBrowserRunDomScrollInput(input: unknown): BrowserRunDomScrollInput {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const base = parseBrowserRunScrollInput(input)
  const nodeId = typeof candidate.node_id === 'string'
    ? candidate.node_id
    : typeof candidate.nodeId === 'string'
      ? candidate.nodeId
      : undefined
  return {
    ...base,
    ...(nodeId?.trim() ? { nodeId: nodeId.trim() } : {}),
  }
}
