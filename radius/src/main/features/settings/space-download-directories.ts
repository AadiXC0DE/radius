import { isAbsolute } from 'node:path'

type Data = { version: 1; directories: Record<string, string> }
export class SpaceDownloadDirectories {
  private directories = new Map<string, string>()
  constructor(private readonly host: { load(): unknown; save(data: Data): void; validateDirectory(path: string): void }) {
    const raw = host.load() as Data | null
    if (raw == null) return
    if (raw.version !== 1 || !raw.directories || typeof raw.directories !== 'object' || Array.isArray(raw.directories)
      || Object.values(raw.directories).some(path => typeof path !== 'string' || !isAbsolute(path) || path.includes('\0'))) {
      throw new Error('Invalid local Space download settings. Existing data was not overwritten.')
    }
    this.directories = new Map(Object.entries(raw.directories))
  }
  get(id: string): string | undefined { return this.directories.get(id) }
  set(id: string, directory: string | null): void {
    if (!id) throw new Error('Choose a Space.')
    if (directory !== null) {
      if (typeof directory !== 'string' || !isAbsolute(directory) || directory.includes('\0')) throw new Error('Choose an absolute download folder.')
      this.host.validateDirectory(directory)
    }
    const next = new Map(this.directories)
    if (directory === null) next.delete(id)
    else next.set(id, directory)
    this.host.save({ version: 1, directories: Object.fromEntries(next) })
    this.directories = next
  }
}
