import type {
  BrowserPageLocatorDescriptor,
  BrowserPageLocatorKind,
} from '../../page-session/index.ts'

export type BrowserRunLocatorKind = BrowserPageLocatorKind

export type BrowserRunLocatorDescriptor = BrowserPageLocatorDescriptor

export type BrowserRunLocatorOptions = {
  exact?: boolean
  name?: string | RegExp
  timeout?: number
  timeoutMs?: number
  state?: 'attached' | 'detached' | 'visible' | 'hidden'
}

export type BrowserRunLocatorFilterOptions = {
  hasText?: string | RegExp
}

export type BrowserRunTextMatcher = {
  kind: 'text' | 'regex'
  value?: string
  source?: string
  flags?: string
}

export function isRegExpLike(value: unknown): value is RegExp {
  return Object.prototype.toString.call(value) === '[object RegExp]'
}

export function normalizeLocatorName(value: string | RegExp | undefined): string | undefined {
  if (value === undefined) return undefined
  return isRegExpLike(value) ? undefined : String(value)
}

export function normalizeLocatorNamePattern(value: string | RegExp | undefined): string | undefined {
  return isRegExpLike(value) ? String((value as RegExp).source) : undefined
}

export function normalizeLocatorValue(value: string | RegExp): { value: string; valuePattern?: string } {
  if (isRegExpLike(value)) {
    return {
      value: value.source,
      valuePattern: value.source,
    }
  }
  return { value: String(value) }
}

/**
 * Serialises a string/RegExp matcher into the wire shape consumed by the
 * page-side `selectModernControlOption` helper.
 */
export function serializeBrowserRunTextMatcher(value: unknown, label: string): BrowserRunTextMatcher {
  if (isRegExpLike(value)) {
    return {
      kind: 'regex',
      source: value.source,
      flags: value.flags,
    }
  }
  if (typeof value === 'string' && value.trim()) {
    return {
      kind: 'text',
      value: value.trim(),
    }
  }
  throw new Error(`${label} must be a non-empty string or RegExp.`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/**
 * Accepts the various shapes user code passes for source/target locators
 * (selector strings, our own locator objects with a hidden `__descriptor`,
 * Playwright-shaped option bags) and returns the canonical descriptor.
 */
export function browserRunLocatorDescriptorFromTarget(value: unknown, label: string): BrowserRunLocatorDescriptor {
  if (typeof value === 'string') return parseBrowserRunLocatorSelector(value)
  if (!isRecord(value)) {
    throw new Error(`${label} must be a selector string, locator, or descriptor object.`)
  }

  const descriptor = value.__descriptor
  if (isRecord(descriptor) && typeof descriptor.kind === 'string' && typeof descriptor.value === 'string') {
    return descriptor as BrowserRunLocatorDescriptor
  }
  if (typeof value.selector === 'string') return parseBrowserRunLocatorSelector(value.selector)
  if (typeof value.text === 'string') {
    return { kind: 'text', value: value.text, exact: value.exact === true }
  }
  if (typeof value.role === 'string') {
    return {
      kind: 'role',
      value: value.role,
      exact: value.exact === true,
      name: normalizeLocatorName(value.name as string | RegExp | undefined),
      namePattern: normalizeLocatorNamePattern(value.name as string | RegExp | undefined),
    }
  }
  if (typeof value.label === 'string') return { kind: 'label', value: value.label, exact: value.exact === true }
  if (typeof value.placeholder === 'string') return { kind: 'placeholder', value: value.placeholder, exact: value.exact === true }
  if (typeof value.testId === 'string') return { kind: 'testid', value: value.testId }
  if (typeof value.testid === 'string') return { kind: 'testid', value: value.testid }
  throw new Error(`${label} could not be converted into a browser locator descriptor.`)
}

/**
 * Translates the small subset of Playwright-style selector syntax we support
 * (`text=...`, `:has-text(...)`) into our descriptor shape so the same
 * selector strings work in both `tab.solwright` and `tab.playwright`.
 */
export function parseBrowserRunLocatorSelector(selector: string): BrowserRunLocatorDescriptor {
  const value = String(selector ?? '').trim()
  if (value.startsWith('text=')) {
    return { kind: 'text', value: value.slice('text='.length) }
  }

  const hasText = value.match(/:has-text\((["'])(.*?)\1\)/) ?? value.match(/:has-text\(([^)]*)\)/)
  if (hasText) {
    const text = (hasText[2] ?? hasText[1] ?? '').trim()
    const css = value.replace(hasText[0], '').trim() || '*'
    return { kind: 'css', value: css, hasText: text }
  }

  return { kind: 'css', value }
}
