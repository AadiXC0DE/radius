import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export type HistoryCursorKey = { source: string; profilePath: string; destination: string }
type Entry = HistoryCursorKey & { cursor: number }

const valid = (item: unknown): item is Entry => !!item && typeof item === 'object'
  && typeof (item as Entry).source === 'string' && typeof (item as Entry).profilePath === 'string'
  && typeof (item as Entry).destination === 'string'
  && Number.isSafeInteger((item as Entry).cursor) && (item as Entry).cursor >= 0

/** How far each source's history has been brought into each destination.
 * The browser engine appends visits; it does not recognize one it already
 * has. Without this, bringing the same browser in again would record every
 * visit a second time. The cursor is the source's last imported visit id. */
export class HistoryImportCursors {
  constructor(private readonly path: string) {}

  private load(): Entry[] {
    try {
      if (!existsSync(this.path)) return []
      const data: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      return Array.isArray(data) ? data.filter(valid) : []
    } catch {
      // An unreadable file only costs deduplication for the next import.
      return []
    }
  }
  private save(entries: Entry[]): void {
    writeFileSync(this.path + '.tmp', JSON.stringify(entries), { mode: 0o600 })
    renameSync(this.path + '.tmp', this.path)
  }
  private static same(a: HistoryCursorKey, b: HistoryCursorKey): boolean {
    return a.source === b.source && a.profilePath === b.profilePath && a.destination === b.destination
  }

  get(key: HistoryCursorKey): number {
    return this.load().find(entry => HistoryImportCursors.same(entry, key))?.cursor ?? 0
  }
  /** Never moves backwards, except through `reset`. */
  advance(key: HistoryCursorKey, cursor: number): void {
    if (!Number.isSafeInteger(cursor) || cursor < 0) return
    const entries = this.load()
    const previous = entries.find(entry => HistoryImportCursors.same(entry, key))
    if (previous && previous.cursor >= cursor) return
    this.save([...entries.filter(entry => entry !== previous),
      { source: key.source, profilePath: key.profilePath, destination: key.destination, cursor }])
  }
  /** The source's visit ids restarted (history cleared or the profile replaced). */
  reset(key: HistoryCursorKey): void {
    const entries = this.load()
    const kept = entries.filter(entry => !HistoryImportCursors.same(entry, key))
    if (kept.length !== entries.length) this.save(kept)
  }
  /** A deleted destination's progress must not apply to a later Profile. */
  forgetDestination(destination: string): void {
    const entries = this.load()
    const kept = entries.filter(entry => entry.destination !== destination)
    if (kept.length !== entries.length) this.save(kept)
  }
}

const turns = new Map<string, Promise<void>>()
/** One history import at a time per source and destination. Reading the shared
 * position, adding the visits and recording the new position is one step:
 * the engine appends every visit it is given, so a manual import and a
 * background update that both read the same position would add that page
 * twice. Other sources and destinations are not held up. */
export function withHistoryImportTurn<T>(key: HistoryCursorKey, run: () => Promise<T>): Promise<T> {
  const id = JSON.stringify([key.source, key.profilePath, key.destination])
  const result = (turns.get(id) ?? Promise.resolve()).then(run)
  const settled = result.then(() => {}, () => {})
  turns.set(id, settled)
  void settled.then(() => { if (turns.get(id) === settled) turns.delete(id) })
  return result
}
