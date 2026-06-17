import { resolve, sep } from 'node:path'

export const SOL_CORE_EXTENSION_OUTPUT_DIR = ['out', 'sol-core-extension'] as const

function maybeAsarUnpackedPath(path: string): string {
  const marker = `${sep}app.asar${sep}`
  if (!path.includes(marker)) return path
  return path.replace(marker, `${sep}app.asar.unpacked${sep}`)
}

export function resolveSolCoreExtensionPathFromAppPath(appPath: string): string {
  return maybeAsarUnpackedPath(resolve(appPath, ...SOL_CORE_EXTENSION_OUTPUT_DIR))
}
