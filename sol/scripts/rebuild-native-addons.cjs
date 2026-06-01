#!/usr/bin/env node

const {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} = require('node:fs')
const { spawn } = require('node:child_process')
const path = require('node:path')

// Bump when the build args/flags or stamp shape change so all callers
// invalidate their caches on next run.
const STAMP_VERSION = 1
const STAMP_FILENAME = '.sol-stamp.json'

const appRoot = path.join(__dirname, '..')
const nativeRoot = path.join(appRoot, 'native')

if (process.platform !== 'darwin') {
  console.log('[native] skipping Sol native addons (not on macOS)')
  process.exit(0)
}

const electronPackageJson = path.join(appRoot, 'node_modules', 'electron', 'package.json')
const nodeGypBin = path.join(appRoot, 'node_modules', '.bin', 'node-gyp')

if (!existsSync(electronPackageJson)) {
  console.error('[native] electron is not installed in sol/node_modules. Run `make setup-sol` first.')
  process.exit(1)
}

if (!existsSync(nodeGypBin)) {
  console.error('[native] node-gyp is not installed in sol/node_modules. Run `cd sol && pnpm install` first.')
  process.exit(1)
}

const electronPackage = require(electronPackageJson)
const electronPackageVersion = electronPackage.version
const electronHeadersVersion =
  process.env.SOL_ELECTRON_HEADERS_VERSION ||
  process.env.npm_config_target ||
  electronPackage.electronUpstream ||
  electronPackageVersion

const forceRebuild = process.env.SOL_FORCE_REBUILD_NATIVE === '1'

const solNativeAddonDirs = existsSync(nativeRoot)
  ? readdirSync(nativeRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(nativeRoot, entry.name))
      .filter((addonDir) => existsSync(path.join(addonDir, 'binding.gyp')))
      .sort()
  : []
const externalNativeAddonDirs = [
  path.join(appRoot, 'node_modules', 'node-pty'),
].filter((addonDir) => existsSync(path.join(addonDir, 'binding.gyp')))
const addonDirs = [...solNativeAddonDirs, ...externalNativeAddonDirs].sort()

if (addonDirs.length === 0) {
  console.log('[native] no Sol native addons found')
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
// product name. Every Sol binding.gyp declares exactly one target.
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
  const inputFiles = [bindingGyp, ...walkSync(srcDir)].sort()
  const inputs = {}
  for (const file of inputFiles) {
    const stat = statSync(file)
    inputs[path.relative(addonDir, file)] = stat.mtimeMs
  }
  return {
    stampVersion: STAMP_VERSION,
    electronPackageVersion,
    electronHeadersVersion,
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

function runOne(addonDir, relativeAddonDir) {
  return new Promise((resolve) => {
    const start = Date.now()
    const child = spawn(
      nodeGypBin,
      [
        'rebuild',
        '--directory',
        addonDir,
        `--target=${electronHeadersVersion}`,
        '--dist-url=https://electronjs.org/headers',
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
  console.log(`[native] running ${toBuild.length} rebuild(s) in parallel...`)

  const results = await Promise.all(
    toBuild.map(({ addonDir, relativeAddonDir }) => runOne(addonDir, relativeAddonDir)),
  )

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
    console.error(`[native] ${failures.length} addon(s) failed to build`)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('[native] unexpected error:', err)
  process.exit(1)
})
