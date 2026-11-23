import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pbkdf2Sync } from 'node:crypto'
import {
  CHROMIUM_IMPORT_SOURCES,
  type ChromiumImportSource,
} from '@shared/profiles/import-sources'
const exec = promisify(execFile)
/** Constructed at Bring In, shared by jobs in that run, disposed even on failure. */
export class ImportContext {
  private keys = new Map<string, Promise<Buffer>>()
  private disposed = false
  constructor(
    private load: (service: string) => Promise<Buffer> = async (service) => {
      const { stdout } = await exec(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-w'],
        { encoding: 'buffer', maxBuffer: 65536 },
      )
      // security appends a newline; do not trim spaces from the actual secret.
      return stdout.subarray(
        0,
        stdout.at(-1) === 10 ? stdout.length - 1 : stdout.length,
      )
    },
    private beforeNewKey?: () => void,
  ) {}
  key(source: ChromiumImportSource): Promise<Buffer> {
    if (this.disposed)
      return Promise.reject(new Error('This import has ended.'))
    const service = CHROMIUM_IMPORT_SOURCES[source].service
    let key = this.keys.get(service)
    if (!key) {
      this.beforeNewKey?.()
      key = this.load(service)
        .then((secret) => {
          try {
            if (this.disposed) throw new Error('This import has ended.')
            return pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1')
          } finally {
            secret.fill(0)
          }
        })
        .catch(() => {
          throw new Error(
            `Couldn’t unlock ${CHROMIUM_IMPORT_SOURCES[source].name}. Allow access and try again.`,
          )
        })
      this.keys.set(service, key)
    }
    return key
  }
  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.all(
      [...this.keys.values()].map((key) =>
        key.then(
          (value) => {
            value.fill(0)
          },
          () => {},
        ),
      ),
    )
    this.keys.clear()
  }
}
