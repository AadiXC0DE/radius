import { app, BrowserWindow, type Session } from 'electron'
import type {
  ImportBatch,
  ImportCookie,
  ImportDestinationWriter,
  ImportWriteResult,
} from './models'

class CookieStoreInterrupted extends Error {}
const COOKIE_WRITE_SLICE = 250
async function cookieStoreOperation(
  operation: () => Promise<void>,
): Promise<void> {
  let cleanup = () => {}
  try {
    await new Promise<void>((resolve, reject) => {
      const onExit = (
        _event: unknown,
        details: { type: string; serviceName?: string },
      ) => {
        if (
          details.type === 'Utility' &&
          details.serviceName === 'network.mojom.NetworkService'
        )
          reject(new CookieStoreInterrupted())
      }
      const timer = setTimeout(
        () => reject(new CookieStoreInterrupted()),
        15000,
      )
      app.on('child-process-gone', onExit)
      cleanup = () => {
        clearTimeout(timer)
        app.removeListener('child-process-gone', onExit)
      }
      Promise.resolve().then(operation).then(resolve, reject)
    })
  } finally {
    cleanup()
  }
}

/** Uses Chromium's own autofill service through the privileged Settings API.
 * No direct writes to Web Data, no separate Radius vault, and no preflight secrets.
 * The WebUI exists only during the confirmed import and is never shown.
 */
export class ChromiumDestinationWriter implements ImportDestinationWriter {
  private window?: BrowserWindow
  constructor(private session: Session) {}
  async close(): Promise<void> {
    this.window?.destroy()
    this.window = undefined
  }
  async write(batch: ImportBatch): Promise<ImportWriteResult> {
    if (!batch.entries.length) return { count: 0, skipped: 0, warnings: [] }
    if (batch.kind === 'addresses' || batch.kind === 'cards')
      return this.writeAutofill(batch)
    if (batch.kind === 'cookies') return this.writeCookies(batch.entries)
    if (batch.kind === 'bookmarks') return this.writeBookmarks(batch.entries)
    const method = {
      passwords: 'importPasswords',
      cookies: 'importCookies',
      history: 'importHistory',
    }[batch.kind] as 'importPasswords'
    const write = this.session[method]
    if (typeof write !== 'function')
      throw new Error(`This Radius engine cannot import ${batch.kind}.`)
    const result = await write.call(
      this.session,
      batch.entries as Parameters<typeof write>[0],
      { conflictPolicy: 'skip' },
    )
    const skipped = (result.skipped ?? []).reduce(
      (sum, item) => sum + (item.count ?? 0),
      0,
    )
    const warnings = [
      ...(result.warnings ?? []),
      ...(result.skipped ?? [])
        .filter((item) => !/duplicat|already|conflict/i.test(item.reason))
        .map((item) => item.reason),
    ]
    if (!result.success && !warnings.length)
      warnings.push(`Couldn’t save ${batch.kind}.`)
    return { count: result.counts?.[batch.kind] ?? 0, skipped, warnings }
  }
  private async writeBookmarks(
    entries: Extract<ImportBatch, { kind: 'bookmarks' }>['entries'],
  ): Promise<ImportWriteResult> {
    if (typeof this.session.importBookmarks !== 'function')
      throw new Error('This Radius engine cannot import bookmarks.')
    // Native bookmark insertion is not an upsert, even with conflictPolicy:
    // 'skip'. Once called it may have created folders/URLs before failing.
    // Never replay this stage on a retry of another store in the same job.
    try {
      const result = await this.session.importBookmarks(entries)
      const skipped = (result.skipped ?? []).reduce((sum, item) => sum + (item.count ?? 0), 0)
      const empty = (result.skipped ?? []).filter(item => item.reason === 'empty-node')
        .reduce((sum, item) => sum + (item.count ?? 0), 0)
      const warnings = [
        ...(result.warnings ?? []),
        ...(result.skipped ?? []).filter(item => item.reason !== 'empty-node').map(item => item.reason),
      ]
      if (!result.success && !warnings.length) warnings.push('Couldn’t finish saving bookmarks.')
      return {
        count: result.counts?.bookmarkUrls ?? result.counts?.bookmarks ?? 0,
        skipped,
        warnings,
        notes: empty ? [`${empty} empty bookmark folders were skipped.`] : [],
        retryable: false,
      }
    } catch {
      return {
        count: 0, skipped: 0, retryable: false,
        warnings: ['Bookmark import was interrupted. Some bookmarks may already have been added; review them before starting another import.'],
      }
    }
  }
  private async writeCookies(
    entries: ImportCookie[],
  ): Promise<ImportWriteResult> {
    let count = 0,
      skipped = 0
    const warnings: string[] = []
    for (const entry of entries) {
      // cookies.set retains partition identity and native creation/access times.
      // A source session replaces an older destination session with the same key.
      try {
        await cookieStoreOperation(() => this.session.cookies.set(entry))
        count++
        // Thousands of back-to-back store calls keep the main thread from
        // ever going idle, and AppKit only draws when it does: progress would
        // not appear until the last cookie. A real pause every so often lets
        // Settings repaint and stay responsive.
        if (count % COOKIE_WRITE_SLICE === 0) await new Promise<void>((resolve) => setTimeout(resolve, 4))
      } catch (error) {
        if (error instanceof CookieStoreInterrupted)
          return {
            count,
            skipped: entries.length - count,
            warnings: [
              'The browser stopped responding while saving sign-ins. Try again.',
            ],
          }
        skipped++
        warnings.push('Some sign-ins were rejected by the browser.')
      }
    }
    let flushed = true
    try {
      await cookieStoreOperation(() => this.session.cookies.flushStore())
    } catch {
      flushed = false
      warnings.push('The browser could not finish saving sign-ins. Try again.')
    }
    return {
      count,
      skipped,
      warnings: [...new Set(warnings)],
      // A refused cookie is refused again on retry; only an unfinished save is worth repeating.
      ...(skipped && flushed ? { retryable: false } : {}),
    }
  }
  private async writeAutofill(
    batch: Extract<ImportBatch, { kind: 'cards' | 'addresses' }>,
  ): Promise<ImportWriteResult> {
    if (!this.window) {
      // Profile setup already enables this native Settings surface. Never widen
      // an existing profile's policy just to perform a write.
      if (!this.session.isChromeWebUIEnabled())
        throw new Error(
          'Enable native browser Settings for this profile to import autofill.',
        )
      this.window = new BrowserWindow({
        show: false,
        webPreferences: {
          session: this.session,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      })
      this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      this.window.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith('chrome://settings/')) event.preventDefault()
      })
      await this.window.loadURL('chrome://settings/addresses')
    }
    if (!this.window.webContents.getURL().startsWith('chrome://settings/'))
      throw new Error('The native Settings service is unavailable.')
    // Data is JSON encoded, never interpolated as source text or placed in a URL.
    return this.window.webContents.executeJavaScript(
      `(${AUTOFILL_WRITER_SCRIPT})(${JSON.stringify(batch)})`,
    )
  }
}

/** Serialized into a trusted chrome://settings renderer; keep it self-contained. */
export const AUTOFILL_WRITER_SCRIPT = String.raw`async function (batch) {
  const api = globalThis.chrome?.autofillPrivate
  if (!api) throw new Error('The native autofill service is unavailable.')
  const card = batch.kind === 'cards'
  const get = () => card ? api.getCreditCardList() : api.getAddressList()
  const key = (item) => card
    ? String(item.cardNumber ?? '').replace(/\D/g, '')
    : JSON.stringify((item.fields ?? []).map((f) => [f.type, String(f.value).trim().toLocaleLowerCase()]).filter((f) => f[1]).sort((a, b) => a[0].localeCompare(b[0])))
  const existing = await get()
  const seen = new Set(existing.map(key))
  let count = 0, skipped = 0
  const warnings = []
  for (const entry of batch.entries) {
    const identity = key(entry)
    if (seen.has(identity)) { skipped++; continue }
    if (card && (!/^\d{12,19}$/.test(identity) || !/^\d{4}$/.test(entry.expirationYear) || Number(entry.expirationMonth) < 1 || Number(entry.expirationMonth) > 12)) {
      skipped++; warnings.push('Some cards have invalid numbers or expiration dates.'); continue
    }
    try {
      if (card) await api.saveCreditCard({ ...entry, cardNumber: identity })
      else await api.saveAddress(entry)
      // A completed API call may precede the PersonalDataManager notification.
      let saved = false
      for (let i = 0; i < 40; i++) {
        if ((await get()).some((item) => key(item) === identity)) { saved = true; break }
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      if (!saved) throw new Error('Store did not confirm the write')
      seen.add(identity); count++
    } catch { skipped++; warnings.push('Couldn’t save some ' + (card ? 'cards' : 'addresses') + '. Try again.') }
  }
  return { count, skipped, warnings: [...new Set(warnings)] }
}`
