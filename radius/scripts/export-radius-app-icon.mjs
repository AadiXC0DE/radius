#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workspaceRoot = path.resolve(radiusRoot, '..')
// The installed bundle and the live Dock must use the same Cobalt Enamel
// artwork. This master already includes its optical inset and shadow; adding
// Icon Composer padding here would make the icon change size at launch.
const iconSource = path.join(radiusRoot, 'assets/app-icons/masters/cobalt.svg')
const canvasSize = 1024

const pngOutputs = [
  path.join(radiusRoot, 'assets/app-icons/cobalt.png'),
  path.join(radiusRoot, 'assets/app-icons/default.png'),
  path.join(workspaceRoot, 'packages/brand/src/assets/icons/app-icon.png'),
  path.join(radiusRoot, 'resources/build/icons/radius-prod.png'),
  path.join(radiusRoot, 'resources/build/icons/radius-dev.png'),
  path.join(radiusRoot, 'src/renderer/assets/brand/app-icon.png'),
  ...(existsSync(path.join(workspaceRoot, 'website'))
    ? [path.join(workspaceRoot, 'website/src/app/(marketing)/icon.png')]
    : []),
]

const iconsetEntries = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
]

function requirePath(filePath, label) {
  if (!existsSync(filePath)) {
    throw new Error(`${label} is missing at ${filePath}`)
  }
}

requirePath(iconSource, 'Cobalt Enamel icon source')

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'radius-app-icon-'))
const renderedIconPath = path.join(temporaryDirectory, 'app-icon.png')
const iconsetPath = path.join(temporaryDirectory, 'radius-prod.iconset')
const productionIcnsPath = path.join(radiusRoot, 'resources/build/icons/radius-prod.icns')
const developmentIcnsPath = path.join(radiusRoot, 'resources/build/icons/radius-dev.icns')

try {
  await sharp(iconSource)
    .resize(canvasSize, canvasSize)
    .png()
    .toFile(renderedIconPath)

  for (const outputPath of pngOutputs) {
    mkdirSync(path.dirname(outputPath), { recursive: true })
    copyFileSync(renderedIconPath, outputPath)
  }

  mkdirSync(iconsetPath)
  await Promise.all(
    iconsetEntries.map(([fileName, pixelSize]) =>
      sharp(renderedIconPath)
        .resize(pixelSize, pixelSize, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
        .png()
        .toFile(path.join(iconsetPath, fileName)),
    ),
  )

  execFileSync('/usr/bin/iconutil', [
    '-c',
    'icns',
    iconsetPath,
    '-o',
    productionIcnsPath,
  ], { stdio: 'inherit' })
  copyFileSync(productionIcnsPath, developmentIcnsPath)

  console.log('Exported Cobalt Enamel as the bundled and runtime default Radius app icon.')
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true })
}
