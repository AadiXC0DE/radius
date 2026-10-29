import type { RampartResult } from './model-service'

/** Exact, full-context verdicts from one fixed model/policy worker lifetime.
 * RAM only. No normalized keys, substring approvals, or failed verdicts.
 */
export class ModelResultCache {
  private entries = new Map<string, { result: RampartResult; bytes: number }>()
  private bytes = 0

  constructor(private maxBytes = 2 * 1024 * 1024, private maxEntries = 2048) {}

  get(text: string): RampartResult | undefined {
    const entry = this.entries.get(text)
    if (!entry) return undefined
    this.entries.delete(text)
    this.entries.set(text, entry)
    return { spans: entry.result.spans.map(span => ({ ...span })) }
  }

  put(text: string, result: RampartResult): void {
    // Charge for UTF-16, map/object overhead, and span objects, not just text.
    const bytes = text.length * 2 + 256 + result.spans.length * 64
    if (bytes > this.maxBytes || this.maxEntries < 1) return
    const previous = this.entries.get(text)
    if (previous) { this.entries.delete(text); this.bytes -= previous.bytes }
    while (this.entries.size && (this.bytes + bytes > this.maxBytes || this.entries.size >= this.maxEntries)) {
      const oldest = this.entries.entries().next()
      if (oldest.done) break
      this.entries.delete(oldest.value[0]); this.bytes -= oldest.value[1].bytes
    }
    this.entries.set(text, { bytes, result: { spans: result.spans.map(span => ({ ...span })) } })
    this.bytes += bytes
  }

  clear(): void { this.entries.clear(); this.bytes = 0 }
}
