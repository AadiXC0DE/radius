import type { GateDecision } from '@nationaldesignstudio/rampart-edge'

export function browserSpans(text: string, decision: GateDecision) {
  if (!decision?.model || !Array.isArray(decision.spans)) throw Error('Full model result unavailable')
  const spans: { start: number; end: number }[] = decision.spans.map(span => ({ start: span.start, end: span.end }))
  // Validators already supply exact offsets. A validator-only localized result
  // must not turn an email/SSN into a mask over the surrounding paragraph.
  if (decision.verdict === 'BLOCK' && decision.spans.length === 0 && text.length) {
    spans.push({ start: 0, end: text.length })
  }
  for (const pattern of [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|ghp_[A-Za-z0-9]{24,})\b/g]) {
    for (const match of text.matchAll(pattern)) spans.push({ start: match.index, end: match.index + match[0].length })
  }
  for (const span of spans) {
    if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end > text.length || span.end <= span.start) throw Error('Invalid model span')
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  const merged: typeof spans = []
  for (const span of spans) {
    const tail = merged.at(-1)
    if (tail && span.start <= tail.end) tail.end = Math.max(tail.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}
