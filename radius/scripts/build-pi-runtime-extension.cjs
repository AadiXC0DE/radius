#!/usr/bin/env node

// Bundles `src/main/lib/pi/runtime-extension/index.ts` into a single CommonJS file at
// `out/main/pi-inspector-runtime-extension.cjs`. The Pi CLI loads this file as an extension
// via `createRequire(extensionPath).require(...)` from a child Node process, so it must be
// CJS with `module.exports = function inspectorRuntimeSettings(pi) { ... }`.

const path = require('node:path')
const { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } = require('node:fs')

const STAMP_VERSION = 2
const STAMP_FILENAME = '.pi-runtime-extension-stamp.json'
const ENTRY_REL_PATH = 'src/main/lib/pi/runtime-extension/index.ts'
// The bundle pulls in the harness-agnostic browser-use primitive via relative imports, so
// the incremental fingerprint must watch both trees or browser-use edits ship stale bundles.
const SOURCE_DIR_REL_PATHS = ['src/main/lib/pi/runtime-extension', 'src/main/lib/browser-use']
// Sibling to `out/main/` instead of inside it: `electron-vite dev/build` empties `out/main/`
// every time it rebuilds the main process, which would wipe our bundle. Keeping the bundle
// in its own directory means predev artifacts survive electron-vite's outDir cleanup.
const OUT_DIR_REL_PATH = 'out/pi'
const OUT_FILE_NAME = 'pi-inspector-runtime-extension.cjs'
const PROMPT_ASSET_FILENAMES = ['agent-system-prompt.md', 'skills-system-prompt.md']

const appRoot = path.join(__dirname, '..')
const entry = path.join(appRoot, ENTRY_REL_PATH)
const sourceDirs = SOURCE_DIR_REL_PATHS.map((rel) => path.join(appRoot, rel))
const promptAssetDir = sourceDirs[0]
const outDir = path.join(appRoot, OUT_DIR_REL_PATH)
const outFile = path.join(outDir, OUT_FILE_NAME)
const stampFile = path.join(outDir, STAMP_FILENAME)

if (!existsSync(entry)) {
  console.error('[pi-runtime-extension] missing entry at ' + entry)
  process.exit(1)
}

const forceRebuild = process.env.RADIUS_FORCE_REBUILD_PI_RUNTIME_EXTENSION === '1'

function walkSync(rootDir) {
  const collected = []
  if (!existsSync(rootDir)) return collected
  const stack = [rootDir]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile()) {
        collected.push(full)
      }
    }
  }
  return collected.sort()
}

function fingerprint() {
  const inputs = sourceDirs.flatMap(walkSync)
  const mtimes = {}
  for (const file of inputs) {
    try {
      mtimes[path.relative(appRoot, file)] = statSync(file).mtimeMs
    } catch {
      // Ignore unreadable files; the build will surface them.
    }
  }
  return { stampVersion: STAMP_VERSION, inputs: mtimes }
}

function readStamp() {
  if (!existsSync(stampFile)) return null
  try {
    return JSON.parse(readFileSync(stampFile, 'utf8'))
  } catch {
    return null
  }
}

function writeStamp(value) {
  mkdirSync(path.dirname(stampFile), { recursive: true })
  writeFileSync(stampFile, JSON.stringify(value, null, 2))
}

function copyPromptAssets() {
  mkdirSync(outDir, { recursive: true })
  for (const fileName of PROMPT_ASSET_FILENAMES) {
    const source = path.join(promptAssetDir, fileName)
    if (!existsSync(source)) continue
    writeFileSync(path.join(outDir, fileName), readFileSync(source, 'utf8'))
  }
}

function fingerprintsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

async function build() {
  // `vite` is the only bundler reachable from radius's top-level `node_modules`; it ships
  // esbuild + rollup transitively. We deliberately invoke vite's programmatic build API
  // rather than spawning the CLI so we can pin every output knob (CJS, default-export
  // unwrapping, inlined dynamic imports) without an extra config file.
  const { build: viteBuild } = require('vite')
  const result = await viteBuild({
    build: {
      ssr: true,
      target: 'node20',
      outDir,
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      rollupOptions: {
        input: entry,
        // Keep all `node:*` builtins, http, https, fs, path, os, crypto external; they're
        // resolved at runtime by the Pi CLI's Node process.
        external: (id) => id.startsWith('node:'),
        output: {
          format: 'cjs',
          entryFileNames: OUT_FILE_NAME,
          chunkFileNames: 'pi-inspector-runtime-extension-[hash].cjs',
          inlineDynamicImports: true,
          // Critical: Pi loads this via `module.exports = function inspectorRuntimeSettings(pi)`,
          // so rollup must hoist the default export to be the entire module.exports.
          exports: 'default',
        },
      },
    },
    logLevel: 'warn',
  })
  // `viteBuild` returns the rollup output(s); we don't need to inspect them — the file is
  // already on disk in `outDir`. Just sanity-check that the entry was emitted.
  if (!existsSync(outFile)) {
    console.error('[pi-runtime-extension] vite build did not emit ' + outFile)
    if (Array.isArray(result)) {
      for (const r of result) {
        if (r && r.output) {
          for (const chunk of r.output) {
            console.error('  - ' + chunk.fileName)
          }
        }
      }
    }
    process.exit(1)
  }
}

async function main() {
  const fp = fingerprint()
  if (!forceRebuild && existsSync(outFile) && fingerprintsEqual(readStamp(), fp)) {
    copyPromptAssets()
    console.log('[pi-runtime-extension] up-to-date, skipping')
    return
  }
  const start = Date.now()
  await build()
  copyPromptAssets()
  writeStamp(fp)
  console.log('[pi-runtime-extension] built ' + OUT_FILE_NAME + ' in ' + (Date.now() - start) + 'ms')
}

main().catch((err) => {
  console.error('[pi-runtime-extension] failed:', err)
  process.exit(1)
})
