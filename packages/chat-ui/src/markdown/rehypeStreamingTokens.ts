/**
 * rehypeStreamingTokens — wraps each whitespace-delimited word in a
 * <span class="streaming-token"> so a CSS keyframe can fade them in on
 * first paint. Replaces the JS-measured per-line CSS-mask reveal that
 * `LineRevealMask` used to do.
 *
 * Skip ancestors:
 *   - <pre>, <code>, <table>, <thead>, <tbody>, <math>, <script>, <style>
 *   - any element with `data-line-reveal-skip` (legacy hook from the
 *     mask era; preserved for back-compat with markdown components that
 *     opt out).
 *
 * CJK ranges are passed through unchanged (whitespace splitting doesn't
 * yield words for Chinese/Japanese/Korean text — better to skip than to
 * mis-split).
 *
 * Gated by `options.enabled`. Pass `false` for settled (non-streaming)
 * messages so historical content doesn't pay the wrap cost on every
 * re-render.
 */

interface HastText {
  type: 'text'
  value: string
}

interface HastElement {
  type: 'element'
  tagName: string
  properties?: Record<string, unknown> & { className?: string[] | string }
  children: HastChild[]
}

interface HastRoot {
  type: 'root'
  children: HastChild[]
}

interface HastOther {
  type: 'comment' | 'doctype' | 'raw'
  value?: string
}

type HastChild = HastElement | HastText | HastOther
type HastTree = HastRoot | HastElement

const SKIP_TAGS = new Set([
  'pre', 'code', 'table', 'thead', 'tbody', 'math', 'script', 'style',
])

// Hangul Syllables, Hiragana/Katakana, CJK Unified Ideographs (incl. ext. A),
// CJK punctuation/fullwidth forms.
const CJK_RE =
  /[\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF]/

const WS_SPLIT_RE = /(\s+)/
const STREAMING_TOKEN_CLASS = 'streaming-token'

export interface RehypeStreamingTokensOptions {
  /** When false, the plugin returns the tree unchanged. Default: true. */
  enabled?: boolean
}

/**
 * Returns a unified-compatible transformer that walks the HAST tree
 * and replaces qualifying text nodes with alternating
 * `<span class="streaming-token">word</span>` / whitespace text.
 */
export function rehypeStreamingTokens(
  options: RehypeStreamingTokensOptions = {},
) {
  const enabled = options.enabled ?? true

  return function transform(tree: HastTree): HastTree {
    if (!enabled) return tree
    visit(tree, false)
    return tree

    function visit(node: HastRoot | HastElement, inSkip: boolean): void {
      const children = node.children
      if (!children || children.length === 0) return

      const next: HastChild[] = []
      let mutated = false

      for (const child of children) {
        if (child.type === 'element') {
          const childInSkip
            = inSkip
              || SKIP_TAGS.has(child.tagName)
              || isMarkedSkip(child)
              || hasStreamingTokenClass(child)
          visit(child, childInSkip)
          next.push(child)
          continue
        }

        if (child.type === 'text' && !inSkip && !CJK_RE.test(child.value)) {
          const wrapped = wrapTextInSpans(child)
          if (wrapped) {
            next.push(...wrapped)
            mutated = true
            continue
          }
        }

        next.push(child)
      }

      if (mutated) {
        ;(node as { children: HastChild[] }).children = next
      }
    }
  }
}

function isMarkedSkip(el: HastElement): boolean {
  const props = el.properties
  if (!props) return false
  // hast attribute-key conventions:
  //   data-line-reveal-skip → dataLineRevealSkip
  return Boolean((props as Record<string, unknown>).dataLineRevealSkip)
}

function hasStreamingTokenClass(el: HastElement): boolean {
  const cls = el.properties?.className
  if (!cls) return false
  if (Array.isArray(cls)) return cls.includes(STREAMING_TOKEN_CLASS)
  if (typeof cls === 'string') return cls.split(/\s+/).includes(STREAMING_TOKEN_CLASS)
  return false
}

function wrapTextInSpans(textNode: HastText): HastChild[] | null {
  const value = textNode.value
  if (!value) return null

  if (!/\s/.test(value)) {
    return [makeTokenSpan(value)]
  }

  const parts = value.split(WS_SPLIT_RE)
  if (parts.length <= 1) return null

  const out: HastChild[] = []
  for (const part of parts) {
    if (!part) continue
    if (/^\s+$/.test(part)) {
      out.push({ type: 'text', value: part })
    }
    else {
      out.push(makeTokenSpan(part))
    }
  }

  return out.length > 0 ? out : null
}

function makeTokenSpan(value: string): HastElement {
  return {
    type: 'element',
    tagName: 'span',
    properties: { className: [STREAMING_TOKEN_CLASS] },
    children: [{ type: 'text', value }],
  }
}
