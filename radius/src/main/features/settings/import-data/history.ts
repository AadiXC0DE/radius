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
          // Yield between pages; bound each cycle for large source histories.
          for (let page = 0; page < 20; page++) {
            if (
              this.stopped ||
              generation !== this.generation ||
              !source.enabled
            )
              return
            const next = await this.deps.read({ ...source })
            if (
              this.stopped ||
              generation !== this.generation ||
              !source.enabled
            )
              return
            if (next.cursor <= source.cursor) break
            await this.deps.write(source.destination, next.entries)
            source.cursor = next.cursor
            source.error = undefined
            this.deps.save(this.sources)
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
