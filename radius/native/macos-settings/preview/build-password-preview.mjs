#!/usr/bin/env node
// Build-only companion to scripts/dev-native-settings.mjs. Same translation
// unit, flags and frameworks; never launches a window. Keeps output for review.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const preview = dirname(fileURLToPath(import.meta.url))
const radius = resolve(preview, '../../..')
const headers = [process.env.RADIUS_NODE_HEADERS,
  join(radius, '../vendor/electron-dev/src/third_party/electron_node/src'),
  resolve(dirname(process.execPath), '../include/node'), '/opt/homebrew/include/node',
].find(path => path && existsSync(join(path, 'node_api.h')))
if (process.platform !== 'darwin' || !headers) throw new Error('macOS and Node headers required; set RADIUS_NODE_HEADERS.')
const output = join(preview, '.build')
mkdirSync(output, { recursive: true })
const bin = join(output, 'settings-password-preview')
const app = join(output, 'Radius Password Preview.app')
const appBin = join(app, 'Contents/MacOS/settings-password-preview')
mkdirSync(dirname(appBin), { recursive: true })
const next = `${appBin}.${process.pid}.next`
// The shared bridge now imports Contacts; the existing dev runner omits its
// linkage. Explicitly link here without changing that out-of-scope runner.
const frameworks = ['AppKit', 'Contacts', 'CoreImage', 'CoreText', 'QuartzCore', 'Metal', 'Security', 'SecurityInterface', 'UniformTypeIdentifiers']
const build = spawnSync('clang++', ['-fobjc-arc', '-std=c++20', '-mmacosx-version-min=13.0', `-I${headers}`,
  join(preview, 'main.mm'), '-o', next, ...frameworks.flatMap(name => ['-framework', name]), '-Wl,-undefined,dynamic_lookup'], { stdio: 'inherit' })
if (build.status !== 0) { rmSync(next, { force: true }); process.exit(build.status ?? 1) }
const checks = spawnSync(next, ['--password-model-checks'], { stdio: 'inherit' })
if (checks.status !== 0) { rmSync(next, { force: true }); process.exit(checks.status ?? 1) }
// Rename replaces directory entries, never the inode of a running executable.
// Keep the bare path for existing scripts as well as the CUA-discoverable app.
const bareNext = `${bin}.${process.pid}.next`
copyFileSync(next, bareNext)
renameSync(bareNext, bin)
renameSync(next, appBin)
const plist = join(app, 'Contents/Info.plist')
const plistNext = `${plist}.${process.pid}.next`
copyFileSync(join(preview, 'PasswordPreview-Info.plist'), plistNext)
renameSync(plistNext, plist)
console.log(`Retained preview app: ${app}\nApp executable: ${appBin}\nBare executable: ${bin}`)
