#!/usr/bin/env node

const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} = require('node:fs')
const { createWriteStream } = require('node:fs')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { homedir, tmpdir } = require('node:os')
const http = require('node:http')
const https = require('node:https')
const path = require('node:path')
const { localElectronHeaders, headerIdentity } = require('./lib/local-electron-headers.cjs')

// Bump when the build args/flags or stamp shape change so all callers
// invalidate their caches on next run.
const STAMP_VERSION = 3
const STAMP_FILENAME = '.radius-stamp.json'

const appRoot = path.join(__dirname, '..')
const nativeRoot = path.join(appRoot, 'native')

if (process.platform !== 'darwin') {
  console.log('[native] skipping Radius native addons (not on macOS)')
  process.exit(0)
}

const electronPackageJson = path.join(appRoot, 'node_modules', 'electron', 'package.json')
const nodeGypBin = path.join(appRoot, 'node_modules', '.bin', 'node-gyp')

if (!existsSync(electronPackageJson)) {
  console.error('[native] electron is not installed in radius/node_modules. Run `make setup-radius` first.')
  process.exit(1)
}

if (!existsSync(nodeGypBin)) {
  console.error('[native] node-gyp is not installed in radius/node_modules. Run `cd radius && pnpm install` first.')
  process.exit(1)
}

const electronPackage = require(electronPackageJson)
const electronPackageVersion = electronPackage.version
const explicitHeaders = process.env.RADIUS_ELECTRON_HEADERS_VERSION ||
  process.env.RADIUS_ELECTRON_HEADERS_TARBALL || process.env.npm_config_target ||
  process.env.RADIUS_ELECTRON_HEADERS_DIST_URL || process.env.RADIUS_ELECTRON_HEADERS_ARTIFACT_VERSION ||
  process.env.npm_config_disturl || process.env.npm_config_dist_url ||
  process.env.npm_config_electron_mirror || process.env.npm_config_nodedir
const localHeaders = explicitHeaders ? null : localElectronHeaders(process.env.RADIUS_ELECTRON_EXEC_PATH)
const electronHeadersVersion =
  process.env.RADIUS_ELECTRON_HEADERS_VERSION ||
  process.env.npm_config_target ||
  localHeaders?.version ||
  electronPackage.electronUpstream ||
  electronPackageVersion
const electronHeadersArtifactVersion =
  process.env.RADIUS_ELECTRON_HEADERS_ARTIFACT_VERSION ||
  electronPackageVersion
const electronHeadersDistUrl =
  process.env.RADIUS_ELECTRON_HEADERS_DIST_URL ||
  process.env.npm_config_disturl ||
  process.env.npm_config_dist_url ||
  process.env.npm_config_electron_mirror ||
  electronPackage.releaseKitElectronMirror
if (!electronHeadersDistUrl) {
  console.error('[native] Electron package does not declare a releaseKitElectronMirror.')
  process.exit(1)
}
let electronHeadersTarball = process.env.RADIUS_ELECTRON_HEADERS_TARBALL || localHeaders?.tarball || ''
let headersIdentity
const configuredHeadersDir = process.env.npm_config_nodedir || ''

const forceRebuild = process.env.RADIUS_FORCE_REBUILD_NATIVE === '1'

const radiusNativeAddonDirs = existsSync(nativeRoot)
  ? readdirSync(nativeRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(nativeRoot, entry.name))
      .filter((addonDir) => existsSync(path.join(addonDir, 'binding.gyp')))
      .sort()
  : []
const externalNativeAddonDirs = [
  path.join(appRoot, 'node_modules', 'node-pty'),
].filter((addonDir) => existsSync(path.join(addonDir, 'binding.gyp')))
const addonDirs = [...radiusNativeAddonDirs, ...externalNativeAddonDirs].sort()

if (addonDirs.length === 0) {
  console.log('[native] no Radius native addons found')
  process.exit(0)
}

// --- helpers ---

function walkSync(rootDir) {
  if (!existsSync(rootDir)) return []
  const out = []
  const stack = [rootDir]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile()) {
        out.push(full)
      }
    }
  }
  return out
}

// `binding.gyp` is JSON-superset (Python-style dict, can have trailing
// commas), so a regex is more reliable than JSON.parse for extracting the
// product name. Every Radius binding.gyp declares exactly one target.
function getTargetName(bindingGypPath) {
  try {
    const raw = readFileSync(bindingGypPath, 'utf8')
    const addonName = path.basename(path.dirname(bindingGypPath))
    if (addonName === 'node-pty' && process.platform !== 'win32') {
      return 'pty'
    }
    const match = /["']target_name["']\s*:\s*["']([^"']+)["']/.exec(raw)
    return match ? match[1] : null
  } catch {
    return null
  }
}

function computeFingerprint(addonDir) {
  const bindingGyp = path.join(addonDir, 'binding.gyp')
  const srcDir = path.join(addonDir, 'src')
  const targetName = getTargetName(bindingGyp)
  // Shared native dialog tokens live above the addon roots. Include them in
  // cache invalidation so a palette/metric change cannot leave stale addons.
  const usesSharedDialogStyle = ['macos-worktree-delete-dialog', 'macos-password-save-prompt', 'macos-chooser-dialog'].includes(path.basename(addonDir))
  const sharedDialogInputs = ['dialog-style.h', 'dialog-button.inc.h'].map((file) => path.join(nativeRoot, file)).filter(existsSync)
  const inputFiles = [bindingGyp, ...walkSync(srcDir),
    ...(usesSharedDialogStyle ? sharedDialogInputs : []),
  ].sort()
  const inputs = {}
  for (const file of inputFiles) {
    const stat = statSync(file)
    inputs[path.relative(addonDir, file)] = stat.mtimeMs
  }
  return {
    stampVersion: STAMP_VERSION,
    electronPackageVersion,
    electronHeadersVersion,
    headersIdentity,
    targetName,
    inputs,
  }
}

function stampPath(addonDir) {
  return path.join(addonDir, 'build', STAMP_FILENAME)
}

function readStamp(addonDir) {
  const p = stampPath(addonDir)
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

function writeStamp(addonDir, fingerprint) {
  const p = stampPath(addonDir)
  mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(fingerprint, null, 2))
  renameSync(tmp, p)
}

function fingerprintsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function isUpToDate(addonDir, fingerprint) {
  if (!fingerprint.targetName) return false
  const stamp = readStamp(addonDir)
  if (!stamp) return false
  if (!fingerprintsEqual(stamp, fingerprint)) return false
  const productPath = path.join(addonDir, 'build', 'Release', `${fingerprint.targetName}.node`)
  return existsSync(productPath)
}

function runOne(addonDir, relativeAddonDir, headersDirectory) {
  return new Promise((resolve) => {
    const start = Date.now()
    const child = spawn(
      nodeGypBin,
      [
        'rebuild',
        '--directory',
        addonDir,
        `--target=${electronHeadersVersion}`,
        `--nodedir=${headersDirectory}`,
      ],
      { cwd: appRoot, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const chunks = []
    child.stdout.on('data', (c) => chunks.push(c))
    child.stderr.on('data', (c) => chunks.push(c))
    child.on('error', (err) => {
      resolve({
        addonDir,
        relativeAddonDir,
        status: 1,
        durationMs: Date.now() - start,
        output: String(err.stack || err),
      })
    })
    child.on('close', (code) => {
      resolve({
        addonDir,
        relativeAddonDir,
        status: code ?? 1,
        durationMs: Date.now() - start,
        output: Buffer.concat(chunks).toString('utf8'),
      })
    })
  })
}

function getElectronHeadersArgs() {
  return electronHeadersTarball
    ? [`--tarball=${electronHeadersTarball}`]
    : [`--dist-url=${electronHeadersDistUrl}`]
}

function ensureNodeGypHeadersInstalled(headersCacheDirectory) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      nodeGypBin,
      [
        'install',
        `--target=${electronHeadersVersion}`,
        '--ensure',
        `--devdir=${headersCacheDirectory}`,
        ...getElectronHeadersArgs(),
      ],
      { cwd: appRoot, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const chunks = []
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => chunks.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      const output = Buffer.concat(chunks).toString('utf8')
      if (code === 0) {
        resolve()
        return
      }
      reject(
        new Error(
          `[native] failed to install Electron ${electronHeadersVersion} headers before parallel rebuilds` +
            (output ? `\n${output}` : ''),
        ),
      )
    })
  })
}

function requestUrl(url, onResponse) {
  const client = url.startsWith('https:') ? https : http
  return new Promise((resolve, reject) => {
    const req = client.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        resolve(requestUrl(new URL(res.headers.location, url).toString(), onResponse))
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`GET ${url} failed with ${res.statusCode}`))
        return
      }
      resolve(onResponse(res))
    })
    req.on('error', reject)
  })
}

async function downloadText(url) {
  return requestUrl(url, (res) => new Promise((resolve, reject) => {
    const chunks = []
    res.on('data', (chunk) => chunks.push(chunk))
    res.on('error', reject)
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  }))
}

async function downloadFile(url, destination) {
  const tmp = `${destination}.tmp-${process.pid}`
  await requestUrl(url, (res) => new Promise((resolve, reject) => {
    const out = createWriteStream(tmp)
    res.pipe(out)
    res.on('error', reject)
    out.on('error', reject)
    out.on('finish', resolve)
  }))
  renameSync(tmp, destination)
}

function parseShasums(raw) {
  const checksums = new Map()
  for (const line of raw.trim().split('\n')) {
    const [checksum, filename] = line.trim().split(/\s+/)
    if (!checksum || !filename) continue
    checksums.set(filename.replace(/^\.\//, '').replace(/^\*/, ''), checksum)
  }
  return checksums
}

function fileSha256(file) {
  const hash = createHash('sha256')
  hash.update(readFileSync(file))
  return hash.digest('hex')
}

async function ensureElectronHeadersTarball() {
  if (electronHeadersTarball) return
  if (!/^https?:\/\//.test(electronHeadersDistUrl)) return

  const baseUrl = electronHeadersDistUrl.replace(/\/+$/, '')
  const filename = `node-v${electronHeadersArtifactVersion}-headers.tar.gz`
  const versionDir = `v${electronHeadersArtifactVersion}`
  const cacheDir = path.join(homedir(), 'Library', 'Caches', 'radius-electron-headers', versionDir)
  const tarballPath = path.join(cacheDir, filename)
  const shasumsUrl = `${baseUrl}/${versionDir}/SHASUMS256.txt`
  const tarballUrl = `${baseUrl}/${versionDir}/${filename}`
  const checksums = parseShasums(await downloadText(shasumsUrl))
  const expected = checksums.get(filename)
  if (!expected) {
    throw new Error(`[native] ${shasumsUrl} does not list ${filename}`)
  }

  mkdirSync(cacheDir, { recursive: true })
  if (!existsSync(tarballPath) || fileSha256(tarballPath) !== expected) {
    await downloadFile(tarballUrl, tarballPath)
  }
  const actual = fileSha256(tarballPath)
  if (actual !== expected) {
    throw new Error(`[native] ${filename} checksum ${actual} does not match ${expected}`)
  }
  electronHeadersTarball = tarballPath
}

function flushAddonOutput(result) {
  process.stdout.write(`--- ${result.relativeAddonDir} ---\n`)
  if (result.output.length > 0) {
    process.stdout.write(result.output)
    if (!result.output.endsWith('\n')) process.stdout.write('\n')
  }
  const verdict = result.status === 0 ? 'done' : 'FAILED'
  process.stdout.write(`--- ${result.relativeAddonDir} ${verdict} in ${result.durationMs}ms ---\n`)
}

// --- main ---

async function main() {
  if (!configuredHeadersDir) await ensureElectronHeadersTarball()
  headersIdentity = headerIdentity({
    version: electronHeadersVersion,
    artifactVersion: electronHeadersArtifactVersion,
    distUrl: electronHeadersDistUrl,
    tarball: electronHeadersTarball,
    local: localHeaders,
    arch: process.env.npm_config_arch || process.arch,
  })
  if (localHeaders) console.log(`[native] exact local Electron: ${localHeaders.execPath}`)

  const skipped = []
  const toBuild = []
  const fingerprints = new Map()

  for (const addonDir of addonDirs) {
    const relativeAddonDir = path.relative(appRoot, addonDir)
    const fingerprint = computeFingerprint(addonDir)
    fingerprints.set(addonDir, fingerprint)
    if (!forceRebuild && isUpToDate(addonDir, fingerprint)) {
      console.log(`[native] ${relativeAddonDir} up-to-date, skipping`)
      skipped.push(relativeAddonDir)
      continue
    }
    toBuild.push({ addonDir, relativeAddonDir })
  }

  if (toBuild.length === 0) {
    console.log(`[native] all ${addonDirs.length} addon(s) up-to-date`)
    return
  }

  for (const { relativeAddonDir } of toBuild) {
    console.log(
      `[native] rebuilding ${relativeAddonDir} for Electron ${electronPackageVersion} ` +
        `(headers ${electronHeadersVersion})`,
    )
  }
  // `rebuild --tarball` always re-extracts, even after an explicit install.
  // Use a private install and --nodedir so parallel compilers only read it,
  // and another lane cannot replace same-version headers during this build.
  console.log(`[native] ensuring Electron ${electronHeadersVersion} headers are installed...`)
  const headersCacheDirectory = configuredHeadersDir
    ? null
    : mkdtempSync(path.join(tmpdir(), 'radius-native-headers-'))
  let results
  try {
    let headersDirectory = configuredHeadersDir
    if (headersCacheDirectory) {
      await ensureNodeGypHeadersInstalled(headersCacheDirectory)
      const installedHeaders = readdirSync(headersCacheDirectory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(headersCacheDirectory, entry.name))
        .filter((directory) => existsSync(path.join(directory, 'include', 'node', 'common.gypi')))
      if (installedHeaders.length !== 1) {
        throw new Error(`[native] expected one installed Electron header directory, found ${installedHeaders.length}`)
      }
      headersDirectory = installedHeaders[0]
    }
    if (!existsSync(path.join(headersDirectory, 'include', 'node', 'common.gypi'))) {
      throw new Error(`[native] installed Electron headers are incomplete: ${headersDirectory}`)
    }
    console.log(`[native] running ${toBuild.length} rebuild(s) in parallel...`)
    results = await Promise.all(
      toBuild.map(({ addonDir, relativeAddonDir }) => runOne(addonDir, relativeAddonDir, headersDirectory)),
    )
  } finally {
    if (headersCacheDirectory) rmSync(headersCacheDirectory, { recursive: true, force: true })
  }

  for (const result of results) {
    flushAddonOutput(result)
  }

  for (const result of results) {
    if (result.status === 0) {
      try {
        writeStamp(result.addonDir, fingerprints.get(result.addonDir))
      } catch (err) {
        console.error(
          `[native] failed to write stamp for ${result.relativeAddonDir}: ${err.message ?? err}`,
        )
      }
    }
  }

  const failures = results.filter((r) => r.status !== 0)

  console.log('')
  console.log('[native] summary:')
  for (const relativeAddonDir of skipped) {
    console.log(`  skipped  ${relativeAddonDir}`)
  }
  for (const result of results) {
    const label = result.status === 0 ? 'built    ' : 'FAILED   '
    console.log(`  ${label}${result.relativeAddonDir} (${result.durationMs}ms)`)
  }

  if (failures.length > 0) {
    throw new Error(`[native] ${failures.length} addon(s) failed to build`)
  }
}

main().catch((err) => {
  console.error('[native] unexpected error:', err)
  process.exit(1)
})
