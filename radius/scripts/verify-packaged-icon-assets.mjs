import { readFileSync } from 'node:fs'
import path from 'node:path'

// The bundle ICNS is checked separately against the source production icon.
// Check the *packaged* runtime PNGs too: source files can agree even when a
// prepackaged app contains an older Dock icon or updater image.
export function verifyPackagedIconAssets(resourcesPath, expectedPng) {
  for (const relativePath of [
    'icons/radius-prod.png',
    'assets/app-icons/cobalt.png',
    'assets/app-icons/default.png',
  ]) {
    const filePath = path.join(resourcesPath, relativePath)
    if (!readFileSync(filePath).equals(expectedPng)) {
      throw new Error(`Packaged icon ${relativePath} does not match the production app icon`)
    }
  }
}
