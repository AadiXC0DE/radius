/**
 * Per-conversation sources tracker — port of Dia's `SourcesController`.
 *
 * Each resolved attachment gets a stable source ID; the agent's reply
 * can reference `[src:N]` (or `[1]`, `[2]`...) and the renderer hydrates
 * those into citation chips.
 *
 * Persisted alongside chat messages so a reload still resolves citations.
 */

import type { ResolvedAttachmentContent } from '@inspector/contracts'

export interface SourceRecord {
  /** Stable 1-based citation id for this conversation. */
  sourceId: number
  /** URL after canonicalisation. */
  canonicalUrl: string
  urlTransformHash: string
  title: string
  favicon?: string
  fetchedAt: number
  /** Snippet shown on hover (first ~280 chars of content). */
  snippet: string
  /** Method chain (e.g. ['notion', 'rule:notion@v1']). */
  methods: string[]
}

export interface SourceMapState {
  /** All registered sources for this conversation, in insertion order. */
  sources: SourceRecord[]
  /** Map from URL transform hash → source ID, for de-dup. */
  hashToSourceId: Map<string, number>
  /** Maps incoming `[src:N]` ids to renderer state (e.g. open count). */
  sourceIdMap: Map<number, SourceRecord>
}

export class SourcesController {
  private state: SourceMapState

  constructor(initial?: SourceRecord[]) {
    this.state = {
      sources: [...(initial ?? [])],
      hashToSourceId: new Map(),
      sourceIdMap: new Map(),
    }
    for (const src of this.state.sources) {
      this.state.hashToSourceId.set(src.urlTransformHash, src.sourceId)
      this.state.sourceIdMap.set(src.sourceId, src)
    }
  }

  /**
   * Register a resolved attachment. Returns the source id (existing one
   * if the URL hash already matches, new one otherwise).
   */
  addScraped(content: ResolvedAttachmentContent): SourceRecord {
    const existing = this.state.hashToSourceId.get(content.urlTransformHash)
    if (existing !== undefined) {
      const found = this.state.sourceIdMap.get(existing)
      if (found) return found
    }
    const sourceId = this.state.sources.length + 1
    const snippet = content.contentMarkdown.replace(/\s+/g, ' ').trim().slice(0, 280)
    const record: SourceRecord = {
      sourceId,
      canonicalUrl: content.canonicalUrl,
      urlTransformHash: content.urlTransformHash,
      title: content.title,
      favicon: content.descriptor.favicon,
      fetchedAt: content.fetchedAt,
      snippet,
      methods: content.methods,
    }
    this.state.sources.push(record)
    this.state.hashToSourceId.set(record.urlTransformHash, record.sourceId)
    this.state.sourceIdMap.set(record.sourceId, record)
    return record
  }

  getById(sourceId: number): SourceRecord | undefined {
    return this.state.sourceIdMap.get(sourceId)
  }

  getByHash(urlTransformHash: string): SourceRecord | undefined {
    const id = this.state.hashToSourceId.get(urlTransformHash)
    return id !== undefined ? this.state.sourceIdMap.get(id) : undefined
  }

  size(): number {
    return this.state.sources.length
  }

  toJSON(): SourceRecord[] {
    return [...this.state.sources]
  }

  /**
   * Hydrate `[src:N]` markers in agent text into renderable spans.
   * Mirrors Dia's `addScrapedURLMap` post-processing.
   */
  hydrateCitations(text: string): {
    text: string
    citations: { sourceId: number; record: SourceRecord; range: { start: number; end: number } }[]
  } {
    const re = /\[src:(\d+)\]/g
    const citations: ReturnType<SourcesController['hydrateCitations']>['citations'] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const id = Number.parseInt(m[1], 10)
      const record = this.state.sourceIdMap.get(id)
      if (!record) continue
      citations.push({ sourceId: id, record, range: { start: m.index, end: m.index + m[0].length } })
    }
    return { text, citations }
  }
}

export function makeSourcesController(initial?: SourceRecord[]): SourcesController {
  return new SourcesController(initial)
}
