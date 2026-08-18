import { resolve, sep } from 'node:path'

export const RADIUS_CORE_EXTENSION_OUTPUT_DIR = ['out', 'radius-core-extension'] as const

function maybeAsarUnpackedPath(path: string): string {
  const marker = `${sep}app.asar${sep}`
  if (!path.includes(marker)) return path
  return path.replace(marker, `${sep}app.asar.unpacked${sep}`)
}

export function resolveRadiusCoreExtensionPathFromAppPath(appPath: string): string {
  return maybeAsarUnpackedPath(resolve(appPath, ...RADIUS_CORE_EXTENSION_OUTPUT_DIR))
}
