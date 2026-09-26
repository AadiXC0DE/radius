import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import sharp from 'sharp'

const require = createRequire(import.meta.url)
const macOS = { skip: process.platform !== 'darwin' }
function loadBridge() {
  // Deliberately fail if not built: this suite must test native artwork, not mocks.
  return require('../../native/macos-application-icon/build/Release/application_icon_bridge.node')
}

async function createApplication(root, name, background) {
  const app = join(root, `${name}.app`)
  const resources = join(app, 'Contents', 'Resources')
  await mkdir(resources, { recursive: true })
  await mkdir(join(app, 'Contents', 'MacOS'))
  // A non-runnable bundle gets a macOS prohibition badge over its real icon.
  // Supply a valid executable for Finder's metadata checks; never launch it.
  await writeFile(join(app, 'Contents', 'MacOS', name), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const png = await sharp({ create: { width: 256, height: 256, channels: 4, background } }).png().toBuffer()
  const header = Buffer.alloc(16)
  header.write('icns', 0)
  header.writeUInt32BE(16 + png.length, 4)
  header.write('ic08', 8) // 256x256 PNG representation in an ICNS container.
  header.writeUInt32BE(8 + png.length, 12)
  await writeFile(join(resources, 'icon.icns'), Buffer.concat([header, png]))
  await writeFile(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict>
      <key>CFBundlePackageType</key><string>APPL</string>
      <key>CFBundleIdentifier</key><string>test.radius.icons.${name}</string>
      <key>CFBundleExecutable</key><string>${name}</string>
      <key>CFBundleIconFile</key><string>icon.icns</string>
    </dict></plist>`)
  return app
}

async function centerPixel(png) {
  assert.ok(Buffer.isBuffer(png))
  assert.ok(png.length > 0 && png.length <= 64 * 1024)
  const metadata = await sharp(png).metadata()
  assert.equal(metadata.format, 'png')
  assert.equal(metadata.width, 32)
  assert.equal(metadata.height, 32)
  return sharp(png).ensureAlpha().extract({ left: 16, top: 16, width: 1, height: 1 }).raw().toBuffer()
}

test('native lookup returns each application artwork, not a shared .app type icon', macOS, async () => {
  const bridge = loadBridge()
  const root = await mkdtemp(join(tmpdir(), 'radius-application-icons-'))
  try {
    const redApp = await createApplication(root, 'Red', { r: 255, g: 0, b: 0, alpha: 1 })
    const blueApp = await createApplication(root, 'Blue', { r: 0, g: 0, b: 255, alpha: 1 })
    const [red, blue] = await Promise.all([bridge.getApplicationIcon(redApp), bridge.getApplicationIcon(blueApp)])
    assert.notDeepEqual(red, blue)
    const [r, b] = await Promise.all([centerPixel(red), centerPixel(blue)])
    assert.ok(r[0] > 200 && r[1] < 30 && r[2] < 30 && r[3] > 240, `expected red app, got ${[...r]}`)
    assert.ok(b[0] < 30 && b[1] < 30 && b[2] > 200 && b[3] > 240, `expected blue app, got ${[...b]}`)
    // Cross-application concurrency must not contaminate cached NSImages.
    const repeated = await Promise.all(Array.from({ length: 24 }, (_, i) => bridge.getApplicationIcon(i % 2 ? redApp : blueApp)))
    const expectedPixels = await Promise.all([blue, red].map((png) => sharp(png).ensureAlpha().raw().toBuffer()))
    // AppKit may round shadow/antialias channels differently between renders.
    // Compare decoded artwork within two channel levels, not compressed bytes.
    for (const [i, png] of repeated.entries()) {
      const actualPixels = await sharp(png).ensureAlpha().raw().toBuffer()
      const expected = expectedPixels[i % 2]
      let maxDifference = 0
      for (let j = 0; j < actualPixels.length; j++) maxDifference = Math.max(maxDifference, Math.abs(actualPixels[j] - expected[j]))
      assert.ok(maxDifference <= 2, `concurrent icon ${i}: maximum pixel channel difference ${maxDifference}`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('native lookup safely rejects malformed, missing, and non-application paths', macOS, async () => {
  const bridge = loadBridge()
  const root = await mkdtemp(join(tmpdir(), 'radius-invalid-icons-'))
  try {
    const fakeApp = join(root, 'NotAnApplication.app')
    await mkdir(fakeApp)
    for (const value of [undefined, null, 42, {}, '', 'relative.app', '/missing-radius-app.app', root, fakeApp, 'a'.repeat(4097), '/Applications/Preview.app\0junk']) {
      assert.equal(await bridge.getApplicationIcon(value), null)
    }
    assert.equal(await bridge.getApplicationIcon(), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
