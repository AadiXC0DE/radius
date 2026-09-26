import { mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface FileSaveStorage {
  exchangeFiles(source: string, target: string): Promise<void>
  recoveryRoot(target: string): Promise<string>
}

export async function nativeFileSaveStorage(): Promise<FileSaveStorage> {
  const { app } = await import('electron')
  const { loadNativeModule } = await import('../native/load-native-module')
  const native = loadNativeModule<Pick<FileSaveStorage, 'exchangeFiles'>>('macos-file-exchange', 'file_exchange.node')
  if (!native) throw new Error('Safe file saving is unavailable. Rebuild or update Radius before saving; your edits have not been written.')
  return {
    exchangeFiles: (source, target) => native.exchangeFiles(source, target),
    async recoveryRoot(target) {
      const root = join(app.getPath('userData'), 'file-recovery')
      await mkdir(root, { recursive: true, mode: 0o700 })
      const [rootStats, targetStats] = await Promise.all([stat(root), stat(dirname(target))])
      return rootStats.dev === targetStats.dev ? root : join(dirname(target), '.radius-file-recovery')
    },
  }
}
