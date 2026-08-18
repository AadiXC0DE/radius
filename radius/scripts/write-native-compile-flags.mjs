#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'

const appRoot = resolve(import.meta.dirname, '..')
const nativeRoot = join(appRoot, 'native')
const outputPath = join(nativeRoot, 'compile_flags.txt')

if (process.platform !== 'darwin') {
  console.log('[native clangd] skipping compile_flags.txt generation on non-macOS host')
  process.exit(0)
}

function run(command, args) {
  return spawnSync(command, args, { cwd: appRoot, encoding: 'utf8', stdio: 'pipe' })
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function sdkPath() {
  const result = run('xcrun', ['--sdk', 'macosx', '--show-sdk-path'])
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim()
  return '/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk'
}

const electronPackageJsonPath = join(appRoot, 'node_modules', 'electron', 'package.json')
if (!existsSync(electronPackageJsonPath)) {
  console.error('[native clangd] electron is not installed in radius/node_modules. Run `cd radius && pnpm install` first.')
  process.exit(1)
}

const electronPackage = readJson(electronPackageJsonPath)
const electronHeadersVersion =
  process.env.RADIUS_ELECTRON_HEADERS_VERSION ||
  process.env.npm_config_target ||
  electronPackage.electronUpstream ||
  electronPackage.version

const nodeHeadersPath = join(homedir(), 'Library', 'Caches', 'node-gyp', electronHeadersVersion, 'include', 'node')
if (!existsSync(nodeHeadersPath)) {
  console.error(`[native clangd] missing Electron/node headers at ${nodeHeadersPath}`)
  console.error('[native clangd] run `cd radius && pnpm build:native:addons` once to download the headers, then retry.')
  process.exit(1)
}

const flags = [
  '-x',
  'objective-c++',
  '-std=c++20',
  '-fobjc-arc',
  '-fblocks',
  '-mmacosx-version-min=13.0',
  '-isysroot',
  sdkPath(),
  '-I',
  nodeHeadersPath,
  '-I',
  nativeRoot,
  '-DNODE_GYP_MODULE_NAME=radius_clangd_native_addon',
]

mkdirSync(nativeRoot, { recursive: true })
writeFileSync(outputPath, `${flags.join('\n')}\n`)
console.log(`[native clangd] wrote ${outputPath}`)
