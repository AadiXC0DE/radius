import { join } from 'node:path'
import type { ImportedHistoryEntry } from 'electron'
import {
  querySqliteSnapshot,
  querySqliteRows,
} from '@main/features/profiles/import/browser-sqlite'
import { isChromiumImportSource } from '@shared/profiles/import-sources'
import type { SettingsImportSource } from '@shared/settings/import-data'

export type HistorySource = {
  id: string
  source: SettingsImportSource
  profilePath: string
  name: string
  destination: string
  enabled: boolean
  cursor: number
  error?: string
}
export type HistoryPage = { entries: ImportedHistoryEntry[]; cursor: number }
/** Public history only. The integer visit id supports bounded pages and restarts. */
export function readHistoryPage(
  source: Pick<HistorySource, 'source' | 'profilePath' | 'cursor'>,
  snapshotPath?: string,
): HistoryPage {
  const chromium = isChromiumImportSource(source.source)
  if (!chromium && source.source !== 'firefox' && source.source !== 'zen')
    throw new Error('Unsupported history source.')
  const cursor =
    Number.isSafeInteger(source.cursor) && source.cursor >= 0
      ? source.cursor
      : 0
  const query = snapshotPath
    ? (sql: string) => querySqliteRows(snapshotPath, sql)
    : (sql: string) =>
        querySqliteSnapshot(
          join(source.profilePath, chromium ? 'History' : 'places.sqlite'),
          sql,
        )
  const rows = query(
    chromium
      ? `SELECT v.id,u.url,u.title,v.visit_time AS time,v.transition & 255 AS typed,u.hidden FROM visits v JOIN urls u ON u.id=v.url WHERE v.id>${cursor} ORDER BY v.id LIMIT 500`
      : `SELECT v.id,p.url,p.title,v.visit_date AS time,v.visit_type AS typed,p.hidden FROM moz_historyvisits v JOIN moz_places p ON p.id=v.place_id WHERE v.id>${cursor} ORDER BY v.id LIMIT 500`,
  )
  return {
    entries: rows.flatMap((row) => {
      const time = Number(row.time) / 1000 - (chromium ? 11644473600000 : 0)
      if (
        row.hidden ||
        !/^https?:\/\//i.test(String(row.url)) ||
        !Number.isFinite(time) ||
        time <= 0
      )
        return []
      return [
        {
          url: String(row.url),
          title: String(row.title ?? ''),
          visitTime: time,
          visitCount: 1,
          typedCount: Number(row.typed) === (chromium ? 1 : 2) ? 1 : 0,
        },
      ]
    }),
    cursor: rows.length ? Number(rows.at(-1)?.id ?? cursor) : cursor,
  }
}

/** Persisted, explicitly enabled sources. Disabling invalidates in-flight reads. */
export class HistoryImportService {
  private sources: HistorySource[]
  private active = false
  private timer?: ReturnType<typeof setInterval>
  private generation = 0
  private stopped = false
  constructor(
    private deps: {
      load: () => HistorySource[]
      save: (sources: HistorySource[]) => void
      read: (source: HistorySource) => Promise<HistoryPage>
      write: (
        destination: string,
        entries: ImportedHistoryEntry[],
      ) => Promise<void>
      changed: () => void
      /** Records that `cursor` has reached the destination and returns how
       * far this source's history has been brought into it by any route. A
       * manual import of the same source shares this progress, so neither
       * replays visits the other already added. */
      progress?: (source: HistorySource, cursor: number) => number
      /** Runs one page with no other import of the same source into the same
       * destination in between. */
      turn?: <T>(source: HistorySource, run: () => Promise<T>) => Promise<T>
    },
  ) {
    this.sources = deps.load()
  }
  list(): HistorySource[] {
    return this.sources.map((source) => ({ ...source }))
  }
  enable(source: Omit<HistorySource, 'enabled' | 'cursor'>, cursor = 0): void {
    const previous = this.sources.find((item) => item.id === source.id)
    this.sources = this.sources.filter((item) => item.id !== source.id)
    this.sources.push({
      ...source,
      enabled: true,
      cursor: Math.max(previous?.cursor ?? 0, cursor),
    })
    this.generation++
    this.deps.save(this.sources)
    this.deps.changed()
    this.start()
  }
  /** A deleted destination has nowhere to keep history updated. */
  forgetDestination(destination: string): void {
    const kept = this.sources.filter((item) => item.destination !== destination)
    if (kept.length === this.sources.length) return
    this.sources = kept
    this.generation++
    this.deps.save(this.sources)
    this.deps.changed()
  }
  /** The source's visit ids restarted, so its saved position means nothing. */
  rewind(source: Pick<HistorySource, 'source' | 'profilePath' | 'destination'>): void {
    const stale = this.sources.filter((item) => item.cursor > 0 && item.source === source.source
      && item.profilePath === source.profilePath && item.destination === source.destination)
    if (!stale.length) return
    for (const item of stale) item.cursor = 0
    this.generation++
    this.deps.save(this.sources)
  }
  setEnabled(id: string, enabled: boolean): void {
    const source = this.sources.find((item) => item.id === id)
    if (!source) return
    source.enabled = enabled
    source.error = undefined
    this.generation++
    this.deps.save(this.sources)
    this.deps.changed()
    if (enabled) this.start()
  }
  start(): void {
    this.stopped = false
    if (!this.timer) {
      this.timer = setInterval(() => {
        void this.refresh()
      }, 60000)
      this.timer.unref()
    }
    void this.refresh()
  }
  stop(): void {
    this.stopped = true
    this.generation++
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }
  async refresh(): Promise<void> {
    if (this.active || this.stopped) return
    this.active = true
    const generation = this.generation
    try {
      for (const source of this.sources.filter((item) => item.enabled)) {
        try {
          const halted = () => this.stopped || generation !== this.generation || !source.enabled
          const turn = this.deps.turn ?? ((_source: HistorySource, run: () => Promise<'more' | 'done' | 'halt'>) => run())
          // Yield between pages; bound each cycle for large source histories.
          for (let page = 0; page < 20; page++) {
            if (halted()) return
            // A page is read from wherever any route has brought this source
            // to, and that position is only looked up once no other import of
            // it can be between its own read and its own save.
            const outcome = await turn(source, async () => {
              // Updates may have been turned off while this waited its turn.
              if (halted()) return 'halt'
              const reached = this.deps.progress?.(source, source.cursor) ?? source.cursor
              if (reached > source.cursor) {
                source.cursor = reached
                this.deps.save(this.sources)
              }
              const next = await this.deps.read({ ...source })
              if (halted()) return 'halt'
              if (next.cursor <= source.cursor) return 'done'
              await this.deps.write(source.destination, next.entries)
              source.cursor = next.cursor
              source.error = undefined
              this.deps.save(this.sources)
              this.deps.progress?.(source, next.cursor)
              return 'more'
            })
            if (outcome === 'halt') return
            if (outcome === 'done') break
          }
        } catch {
          source.error =
            'Couldn’t read or save history. Check the source and destination.'
        }
      }
    } finally {
      this.active = false
      this.deps.changed()
    }
  }
}
