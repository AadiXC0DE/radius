export type TextAssertionOptions = { useInnerText?: boolean; normalizeWhitespace?: boolean }
export type TextExcerpt = { value: string; start: number; end: number; length: number; truncated: boolean }
export type TextComparison = {
  source: 'innerText' | 'textContent'
  normalization: 'whitespace' | 'none'
  actual: TextExcerpt
  rawActual: TextExcerpt
  expected: TextExcerpt
}

type RegexLike = { source: string; flags?: string; test: (value: string) => boolean }
export type TextExpectation = string | RegexLike

export function validateTextAssertion(expected: unknown, options: TextAssertionOptions): asserts expected is TextExpectation {
  if (typeof expected !== 'string' && !(expected && typeof expected === 'object'
    && typeof (expected as RegexLike).source === 'string' && typeof (expected as RegexLike).test === 'function')) {
    throw new Error('Text assertions require a string or RegExp.')
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('Text assertion options must be an object. Supported options: useInnerText, normalizeWhitespace.')
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'useInnerText' && key !== 'normalizeWhitespace') {
      throw new Error(`Unsupported text assertion option "${String(key)}". Supported options: useInnerText, normalizeWhitespace. Set polling timeout with tab.expect(locator, { timeout }).`)
    }
    if (typeof options[key] !== 'boolean') throw new Error(`Text assertion option "${key}" must be a boolean.`)
  }
}

export const normalizeTextWhitespace = (value: string) => value.replace(/\s+/g, ' ').trim()

// Clip after comparing, around the match or the closest expected prefix. Never
// let a diagnostic budget change the verdict or strip raw spacing from evidence.
function anchor(actual: string, expected: string): number {
  const match = actual.indexOf(expected)
  if (match >= 0) return match
  for (let size = Math.min(48, expected.length); size >= 4; size = Math.floor(size / 2)) {
    const prefix = actual.indexOf(expected.slice(0, size))
    if (prefix >= 0) return prefix
  }
  return 0
}

export function textExcerpt(value: string, offset = 0): TextExcerpt {
  const start = value.length <= 2_000 ? 0 : Math.max(0, Math.min(offset - 250, value.length - 2_000))
  const end = Math.min(value.length, start + 2_000)
  return { value: value.slice(start, end), start, end, length: value.length, truncated: start > 0 || end < value.length }
}

// Map the comparison position back through whitespace collapsing so the raw
// excerpt explains the same match/mismatch, even after a long whitespace run.
function rawOffsetFor(raw: string, normalizedOffset: number): number {
  let position = 0
  let seenText = false
  let whitespaceStart = -1
  for (let i = 0; i < raw.length; i++) {
    if (/\s/.test(raw[i])) {
      if (seenText && whitespaceStart < 0) whitespaceStart = i
      continue
    }
    if (whitespaceStart >= 0) {
      if (position === normalizedOffset) return whitespaceStart
      position++
      whitespaceStart = -1
    }
    if (position === normalizedOffset) return i
    position++
    seenText = true
  }
  return raw.length
}

export function compareText(raw: string, expected: TextExpectation, contains: boolean, options: TextAssertionOptions) {
  const isString = typeof expected === 'string'
  const normalize = options.normalizeWhitespace ?? isString
  const actual = normalize ? normalizeTextWhitespace(raw) : raw
  const wanted = isString ? (normalize ? normalizeTextWhitespace(expected) : expected) : `/${expected.source}/${expected.flags ?? ''}`
  let matched: boolean
  let offset: number
  if (isString) {
    matched = contains ? actual.includes(wanted) : actual === wanted
    offset = anchor(actual, wanted)
    if (!contains && !matched) {
      offset = 0
      while (offset < actual.length && offset < wanted.length && actual[offset] === wanted[offset]) offset++
    }
  } else if (typeof expected.flags === 'string') {
    // A fresh regex makes global/sticky expressions deterministic across retries
    // and works with RegExp values from the agent's separate VM realm.
    const match = new RegExp(expected.source, expected.flags).exec(actual)
    matched = match !== null
    offset = match?.index ?? 0
  } else {
    matched = expected.test(actual)
    offset = 0
  }
  const comparison: TextComparison = {
    source: options.useInnerText ? 'innerText' : 'textContent',
    normalization: normalize ? 'whitespace' : 'none',
    actual: textExcerpt(actual, offset),
    rawActual: textExcerpt(raw, normalize ? rawOffsetFor(raw, offset) : offset),
    expected: textExcerpt(wanted, contains ? 0 : offset),
  }
  return { matched, comparison }
}
