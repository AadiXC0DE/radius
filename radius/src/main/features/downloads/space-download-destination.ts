import fs from 'node:fs'
import path from 'node:path'

/** Explicit Space overrides only. Default downloads and Save As remain native. */
export class SpaceDownloadDestination {
  private readonly reservations = new Set<string>()
  apply(item: { getSavePath(): string; getFilename(): string; setSavePath(path: string): void; once(event: 'done', listener: () => void): unknown }, directory?: string | null): void {
    if (!directory || item.getSavePath()) return
    if (!path.isAbsolute(directory) || !fs.statSync(directory).isDirectory()) throw new Error('The Space download folder is unavailable.')
    fs.accessSync(directory, fs.constants.W_OK)
    // Remove control characters as well as filesystem separators from server-provided names.
    // eslint-disable-next-line no-control-regex
    const filename = path.basename(item.getFilename()).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    const safe = !filename || filename === '.' || filename === '..' ? 'download' : filename
    const ext = path.extname(safe), stem = safe.slice(0, safe.length - ext.length)
    let target = path.join(directory, safe)
    for (let suffix = 1; fs.existsSync(target) || this.reservations.has(target); suffix++) {
      target = path.join(directory, `${stem} (${suffix})${ext}`)
    }
    this.reservations.add(target)
    try {
      item.setSavePath(target)
      item.once('done', () => this.reservations.delete(target))
    } catch (error) { this.reservations.delete(target); throw error }
  }
}
