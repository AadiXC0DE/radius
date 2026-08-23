#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workspaceRoot = path.resolve(radiusRoot, '..')
const iconComposerExecutable =
  '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'
const iconComposerSource = path.join(
  workspaceRoot,
  'packages/brand/src/assets/icons/radius-app-icon.icon',
)

const canvasSize = 1024
// Modern macOS icons use an 824px optical square on the 1024px source canvas.
// Icon Composer's image export is full bleed, so Electron/ICNS consumers need
// this 100px transparent safe area added explicitly to avoid an oversized Dock icon.
const artworkSize = 824
const inset = (canvasSize - artworkSize) / 2

const pngOutputs = [
  path.join(workspaceRoot, 'packages/brand/src/assets/icons/app-icon.png'),
  path.join(radiusRoot, 'resources/build/icons/radius-prod.png'),
  path.join(radiusRoot, 'resources/build/icons/radius-dev.png'),
  path.join(radiusRoot, 'src/renderer/assets/brand/app-icon.png'),
  path.join(workspaceRoot, 'website/src/app/(marketing)/icon.png'),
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

requirePath(iconComposerExecutable, 'Icon Composer command-line tool')
requirePath(iconComposerSource, 'Radius Icon Composer source')

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'radius-app-icon-'))
const rawIconPath = path.join(temporaryDirectory, 'raw.png')
const paddedIconPath = path.join(temporaryDirectory, 'app-icon.png')
const iconsetPath = path.join(temporaryDirectory, 'radius-prod.iconset')
const productionIcnsPath = path.join(radiusRoot, 'resources/build/icons/radius-prod.icns')
const developmentIcnsPath = path.join(radiusRoot, 'resources/build/icons/radius-dev.icns')

try {
  execFileSync(iconComposerExecutable, [
    iconComposerSource,
    '--export-image',
    '--output-file',
    rawIconPath,
    '--platform',
    'macOS',
    '--rendition',
    'Default',
    '--width',
    String(canvasSize),
    '--height',
    String(canvasSize),
    '--scale',
    '1',
  ], { stdio: 'inherit' })

  await sharp(rawIconPath)
    .resize(artworkSize, artworkSize, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .extend({
      top: inset,
      bottom: inset,
      left: inset,
      right: inset,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(paddedIconPath)

  for (const outputPath of pngOutputs) {
    mkdirSync(path.dirname(outputPath), { recursive: true })
    copyFileSync(paddedIconPath, outputPath)
  }

  mkdirSync(iconsetPath)
  await Promise.all(
    iconsetEntries.map(([fileName, pixelSize]) =>
      sharp(paddedIconPath)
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

  console.log(`Exported Radius app icon with ${inset}px macOS optical insets.`)
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true })
}
