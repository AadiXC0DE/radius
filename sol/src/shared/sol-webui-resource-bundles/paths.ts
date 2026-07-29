import { resolve, sep } from 'node:path'

export const SOL_WEBUI_RESOURCE_BUNDLES_OUTPUT_DIR = ['out', 'sol-webui-resources'] as const

function maybeAsarUnpackedPath(path: string): string {
  const marker = `${sep}app.asar${sep}`
  if (!path.includes(marker)) return path
  return path.replace(marker, `${sep}app.asar.unpacked${sep}`)
}

export function resolveSolWebUiResourceBundlesPathFromAppPath(appPath: string): string {
  return maybeAsarUnpackedPath(resolve(appPath, ...SOL_WEBUI_RESOURCE_BUNDLES_OUTPUT_DIR))
}
