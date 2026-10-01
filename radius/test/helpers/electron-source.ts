import { resolve } from 'node:path'

const workspaceRoot = resolve(import.meta.dirname, '../../..')

export function resolveElectronSourcePath(
  relativePath: string,
  sourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT,
): string {
  return resolve(sourceRoot || resolve(workspaceRoot, 'electron-dev/src'), relativePath)
}
