/**
 * Display-only capping for large tool/terminal output in the renderer.
 *
 * Big browser-tool returns (browser_run dumps, visibleDOM, observe payloads)
 * and terminal stdout/stderr are stored in full in the session JSONL on disk,
 * but mounting the *entire* string into the chat transcript DOM keeps large,
 * long-lived allocations resident in the renderer — a primary driver of the
 * V8 pointer-compression "cage" exhaustion crash.
 *
 * This caps what the renderer mounts to a head + tail window, so multi-MB
 * outputs become a few KB of visible text plus a "show full output" affordance
 * that re-reveals the full string (which the caller still holds / can re-read
 * from disk). It NEVER mutates the persisted payload — it is display-only.
 *
 * Pure + dependency-free so it is unit-testable in isolation.
 */

export interface ToolOutputDisplayCapOptions {
  /** Max characters to keep from the start. */
  headChars?: number
  /** Max characters to keep from the end. */
  tailChars?: number
  /** Max lines to keep from the start. */
  headLines?: number
  /** Max lines to keep from the end. */
  tailLines?: number
  /**
   * Only cap when the input exceeds this many characters. Below it the output
   * is returned untouched so normal-sized results are unaffected.
   */
  thresholdChars?: number
  /** Placeholder inserted between the head and tail windows. */
  marker?: string
}

export interface ToolOutputDisplayCapResult {
  /** The capped (or original) text to mount in the DOM. */
  text: string
  /** True when the input was capped. */
  truncated: boolean
  /** Character length of the original input. */
  originalLength: number
  /** Line count of the original input. */
  originalLineCount: number
  /** Characters omitted from the middle (0 when not truncated). */
  omittedChars: number
}

export const DEFAULT_TOOL_OUTPUT_DISPLAY_CAP: Required<
  Omit<ToolOutputDisplayCapOptions, 'marker'>
> & { marker: string } = {
  // Keep small outputs fully intact, but cap anything larger than ~16 KB to a
  // ~14 KB head + tail window. Tool/terminal/browser_run payloads accumulate
  // across a long session, so an aggressive-but-readable cap keeps the
  // transcript DOM bounded (the V8 cage-exhaustion crash driver) while still
  // showing plenty of context before "show full output".
  //
  // NB: the head + tail budget (14 KB) is deliberately *below* the threshold
  // (16 KB) — otherwise the head + tail window would cover the whole input for
  // everything just over the threshold and the cap would silently never bite.
  headChars: 10_000,
  tailChars: 4_000,
  headLines: 200,
  tailLines: 80,
  thresholdChars: 16_000,
  marker: '\n\n… output truncated for display — show full output to see everything …\n\n',
}

function countLines(text: string): number {
  if (text.length === 0) return 0
  let lines = 1
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10 /* \n */) lines += 1
  }
  return lines
}

/** Take at most `maxLines` lines and `maxChars` chars from the start of `text`. */
function takeHead(text: string, maxLines: number, maxChars: number): string {
  let head = text.slice(0, Math.max(0, maxChars))
  let newlineCount = 0
  for (let index = 0; index < head.length; index += 1) {
    if (head.charCodeAt(index) === 10) {
      newlineCount += 1
      if (newlineCount >= maxLines) {
        head = head.slice(0, index)
        break
      }
    }
  }
  return head
}

/** Take at most `maxLines` lines and `maxChars` chars from the end of `text`. */
function takeTail(text: string, maxLines: number, maxChars: number): string {
  let tail = text.slice(text.length - Math.max(0, maxChars))
  let newlineCount = 0
  for (let index = tail.length - 1; index >= 0; index -= 1) {
    if (tail.charCodeAt(index) === 10) {
      newlineCount += 1
      if (newlineCount >= maxLines) {
        tail = tail.slice(index + 1)
        break
      }
    }
  }
  return tail
}

/**
 * Cap a large output string to a head + tail window for display. Returns the
 * original string unchanged when it is at or below the threshold.
 */
export function capOutputForDisplay(
  input: string,
  options: ToolOutputDisplayCapOptions = {},
): ToolOutputDisplayCapResult {
  const text = typeof input === 'string' ? input : ''
  const headChars = options.headChars ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.headChars
  const tailChars = options.tailChars ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.tailChars
  const headLines = options.headLines ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.headLines
  const tailLines = options.tailLines ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.tailLines
  const thresholdChars = options.thresholdChars ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.thresholdChars
  const marker = options.marker ?? DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.marker

  const originalLength = text.length
  if (originalLength <= thresholdChars) {
    return {
      text,
      truncated: false,
      originalLength,
      originalLineCount: countLines(text),
      omittedChars: 0,
    }
  }

  const head = takeHead(text, headLines, headChars)
  const tail = takeTail(text, tailLines, tailChars)

  // If the head and tail would overlap or cover the whole string, don't cap.
  if (head.length + tail.length >= originalLength) {
    return {
      text,
      truncated: false,
      originalLength,
      originalLineCount: countLines(text),
      omittedChars: 0,
    }
  }

  const omittedChars = originalLength - head.length - tail.length
  return {
    text: `${head}${marker}${tail}`,
    truncated: true,
    originalLength,
    originalLineCount: countLines(text),
    omittedChars,
  }
}
