import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readImportZIP, listImportZIP } from './zip'
import {
  parseBookmarkFile,
  parseHistoryFile,
  parsePasswordFileWithWarnings,
} from './file-parsers'
import type { ImportBatch, ImportCard, ImportStore } from './models'

export function parseSafariArchive(bytes: Buffer, selectedStores?: readonly ImportStore[]): ImportBatch[] {
  const files = readImportZIP(bytes)
  const batches: ImportBatch[] = []
  const wants = (kind: ImportStore) => !selectedStores || selectedStores.includes(kind)
  try {
    for (const [name, data] of files) {
      if (
        name.startsWith('__MACOSX/') ||
        name.split('/').pop()?.startsWith('.')
      )
        continue
      const text = data.toString('utf8')
      if (wants('bookmarks') && /\.html?$/i.test(name) && /NETSCAPE-BOOKMARK|<DL/i.test(text))
        batches.push({ kind: 'bookmarks', entries: parseBookmarkFile(text) })
      else if (/\.csv$/i.test(name)) {
        if (/password/i.test(text.split(/\r?\n/, 1)[0]) && wants('passwords')) {
          const parsed = parsePasswordFileWithWarnings(text)
          batches.push({
            kind: 'passwords',
            entries: parsed.entries,
            ...(parsed.skipped ? { skipped: parsed.skipped, warnings: parsed.warnings, retryable: false } : {}),
          })
        } else if (/history/i.test(name) && wants('history'))
          batches.push({
            kind: 'history',
            entries: parseHistoryFile(text, 'csv'),
          })
      } else if (/\.json$/i.test(name)) {
        if (!wants('cards') && !wants('history')) continue
        if (/payment.?cards/i.test(name) && !wants('cards')) continue
        if (/history/i.test(name) && !wants('history')) continue
        const value = JSON.parse(text)
        if (value.metadata?.data_type === 'payment_cards') {
          if (!wants('cards')) continue
          const rows = value.payment_cards ?? value.data
          if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
            throw new Error('Invalid Safari cards export.')
          const entries = rows.map(
            (row: Record<string, unknown>): ImportCard => ({
              name: String(row.cardholder_name ?? ''),
              cardNumber: String(row.card_number ?? ''),
              expirationMonth: String(row.card_expiration_month ?? ''),
              expirationYear: String(row.card_expiration_year ?? ''),
              nickname: String(row.card_name ?? ''),
            }),
          )
          batches.push({ kind: 'cards', entries })
        } else if (
          /history/i.test(name) ||
          value.metadata?.data_type === 'browsing_history'
        ) {
          if (!wants('history')) continue
          batches.push({
            kind: 'history',
            entries: parseHistoryFile(
              Array.isArray(value.data) ? JSON.stringify(value.data) : text,
              'json',
            ),
          })
        }
      }
    }
    if (!batches.length && !selectedStores)
      throw new Error('This ZIP does not contain Safari browsing data.')
    return batches
  } finally {
    for (const data of files.values()) data.fill(0)
  }
}

/** Started by Open Safari; never selects an old ZIP or imports automatically. */
export class SafariExportWatch {
  private seen = new Map<
    string,
    { size: number; mtime: number; since: number }
  >()
  private timer?: ReturnType<typeof setInterval>
  private stopped = false
  private scanning = false
  constructor(
    private directory: string,
    private found: (path: string) => void,
    private now = Date.now,
    private start = now(),
  ) {}
  startWatching(): void {
    this.timer = setInterval(() => {
      void this.scan()
    }, 1000)
    this.timer.unref()
    void this.scan()
  }
  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
  }
  async scan(): Promise<void> {
    if (this.scanning || this.stopped) return
    if (this.now() - this.start > 600000) {
      this.stop()
      return
    }
    this.scanning = true
    try {
      for (const name of await readdir(this.directory)) {
        if (this.stopped || !/\.zip$/i.test(name)) continue
        const path = join(this.directory, name)
        const info = await stat(path).catch(() => null)
        if (
          !info?.isFile() ||
          info.mtimeMs < this.start ||
          !info.size ||
          info.size > 256 * 1024 * 1024
        )
          continue
        const previous = this.seen.get(path)
        if (
          !previous ||
          previous.size !== info.size ||
          previous.mtime !== info.mtimeMs
        ) {
          this.seen.set(path, {
            size: info.size,
            mtime: info.mtimeMs,
            since: this.now(),
          })
          continue
        }
        if (this.now() - previous.since < 1000) continue
        let bytes: Buffer | undefined
        try {
          bytes = await readFile(path)
          const names = listImportZIP(bytes)
          if (
            names.some((name) =>
              /(?:password|history|bookmark|payment|card).*\.(?:json|csv|html?)$/i.test(
                name,
              ),
            ) &&
            !this.stopped
          ) {
            this.stop()
            this.found(path)
            return
          }
        } catch {
          /* A different ZIP or an export still being written. */
        } finally {
          bytes?.fill(0)
        }
      }
    } catch {
      /* Downloads may need user folder access; manual picking stays available. */
    } finally {
      this.scanning = false
    }
  }
}
