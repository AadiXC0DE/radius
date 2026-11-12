#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nativeRoot = join(root, 'native/macos-settings')
const args = process.argv.slice(2).filter(arg => arg !== '--')
const options = { pane: 'appearance', theme: 'light', fixture: join(nativeRoot, 'preview/fixture.json'), check: false, watch: true }
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--check') options.check = true
  else if (arg === '--catalog') options.catalog = true
  else if (arg === '--no-watch') options.watch = false
  else if (['--pane', '--theme', '--fixture', '--sync-state'].includes(arg) && args[i + 1]) options[arg.slice(2)] = args[++i]
  else if (arg === '--help') {
    console.log('pnpm dev:settings [--catalog] [--pane appearance] [--theme light|dark|system] [--fixture path.json] [--sync-state off|signed-out|on|paused|revoked|error] [--no-watch] [--check]')
    process.exit(0)
  } else throw new Error(`Unknown or incomplete option: ${arg}`)
}
if (process.platform !== 'darwin') throw new Error('The native settings stub requires macOS.')
if (options.catalog && !args.includes('--pane')) options.pane = 'catalog-appearance'
if (!['light', 'dark', 'system'].includes(options.theme)) throw new Error('Theme must be light, dark or system.')
const fixturePath = resolve(options.fixture)
const headers = [
  process.env.RADIUS_NODE_HEADERS,
  join(root, '../vendor/electron-dev/src/third_party/electron_node/src'),
  resolve(dirname(process.execPath), '../include/node'),
].find(path => path && existsSync(join(path, 'node_api.h')))
if (!headers) throw new Error('Set RADIUS_NODE_HEADERS to the directory containing node_api.h. No Electron executable is required.')

const output = mkdtempSync(join(tmpdir(), 'radius-settings-stub-'))
const appPath = join(output, 'Radius Settings Stub.app')
const bin = join(appPath, 'Contents/MacOS/settings-stub')
const fixtureOutput = join(output, 'fixture.json')
const statePath = join(output, 'state.json')
mkdirSync(dirname(bin), { recursive: true })
writeFileSync(join(appPath, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.radius.settings-stub</string>
<key>CFBundleName</key><string>Radius Settings Stub</string>
<key>CFBundleExecutable</key><string>settings-stub</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>`)

let child
let compiler
let rebuilding = false
let queued = false
let closing = false
let debounce
const watchers = []
const exits = new WeakMap()
function run(command, commandArgs, cwd = root) {
  const process = spawn(command, commandArgs, { cwd, stdio: 'inherit' })
  exits.set(process, new Promise((resolve, reject) => {
    process.once('error', reject)
    process.once('exit', (code, signal) => resolve({ code, signal }))
  }))
  return process
}
async function stopChild() {
  if (!child) return
  const current = child
  child = undefined
  current.kill('SIGTERM')
  await exits.get(current)
}
async function finish(code = 0) {
  if (closing) return
  closing = true
  clearTimeout(debounce)
  watchers.forEach(watcher => watcher.close())
  compiler?.kill('SIGTERM')
  await stopChild()
  rmSync(output, { recursive: true, force: true })
  process.exit(code)
}
process.on('SIGINT', () => void finish())
process.on('SIGTERM', () => void finish())

async function prepareFixture() {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'), (_key, value) =>
    typeof value === 'string' && value.startsWith('@assets/') ? join(root, 'assets', value.slice(8)) : value)
  if (options['sync-state']) {
    const mode = options['sync-state']
    if (!['off', 'signed-out', 'on', 'paused', 'revoked', 'error'].includes(mode)) throw new Error('Unknown sync state')
    const pane = fixture.panes.sync
    pane.sync = { signedIn: mode !== 'signed-out', configured: !['off', 'signed-out'].includes(mode), enabled: ['on', 'error'].includes(mode), busy: false, revoked: mode === 'revoked' }
    const toggle = pane.rows.find(row => row.id === 'sync-enabled')
    toggle.buttonLabel = pane.sync.enabled ? 'Turn Off on This Device' : 'Turn On Sync'
    toggle.actionPayload.operation = pane.sync.revoked ? 'join' : pane.sync.enabled ? 'pause' : 'resume'
    pane.rows.find(row => row.id === 'sync-now').buttonEnabled = pane.sync.enabled
    if (mode === 'error') {
      pane.sync.error = 'Sync could not reach the server. Your local changes are safe.'
      Object.assign(pane.rows.find(row => row.id === 'sync-status'), { value: 'Needs attention', description: pane.sync.error, buttonLabel: 'Details…', actionPayload: { type: 'browser-sync', operation: 'details' } })
    }
  }
  if (options.catalog) {
    const { addComponentCatalog } = await import(`../native/macos-settings/preview/catalog.mjs?reload=${Date.now()}`)
    addComponentCatalog(fixture)
  }
  if (!fixture.panes?.[options.pane]) throw new Error(`Fixture has no '${options.pane}' pane.`)
  writeFileSync(fixtureOutput, JSON.stringify(fixture))
}

async function rebuild() {
  if (closing) return
  if (rebuilding) { queued = true; return }
  rebuilding = true
  const start = performance.now()
  try {
    await prepareFixture()
    console.log('[settings stub] Building native settings…')
    compiler = run('clang++', [
      '-fobjc-arc', '-std=c++20', '-mmacosx-version-min=13.0', `-I${headers}`,
      join(nativeRoot, 'preview/main.mm'), '-o', `${bin}.next`,
      ...['AppKit', 'CoreImage', 'CoreText', 'QuartzCore', 'Metal', 'Security', 'SecurityInterface', 'UniformTypeIdentifiers'].flatMap(name => ['-framework', name]),
      '-Wl,-undefined,dynamic_lookup',
    ])
    const result = await exits.get(compiler)
    compiler = undefined
    if (closing) return
    if (result.code !== 0) {
      if (!child) return await finish(1)
      console.error('[settings stub] Build failed; the previous preview remains open. Fix the source to retry.')
      return
    }
    await stopChild()
    renameSync(`${bin}.next`, bin)
    child = run(bin, [fixtureOutput, statePath, options.pane, options.theme, options.check ? 'check' : 'show'])
    const launched = child
    console.log(`[settings stub] Built in ${((performance.now() - start) / 1000).toFixed(1)}s. ${options.check ? 'Checking fixture…' : `Watching ${nativeRoot}/src`}`)
    if (!options.check) console.log(`[settings stub] App: ${appPath}\n[settings stub] Fixture: ${fixturePath}\n[settings stub] Preview menu: Light / Dark / System, Reset Fixture (⌘R). Ctrl+C stops.`)
    exits.get(launched).then(result => {
      if (child === launched && !closing) { child = undefined; void finish(result.code ?? 1) }
    }).catch(error => { console.error(error); void finish(1) })
  } catch (error) {
    console.error(error)
    if (!child) await finish(1)
  } finally {
    rebuilding = false
    if (queued && !closing) { queued = false; void rebuild() }
  }
}
if (options.watch && !options.check) {
  const changed = () => { clearTimeout(debounce); debounce = setTimeout(() => void rebuild(), 200) }
  watchers.push(watch(join(nativeRoot, 'src'), { recursive: true }, changed))
  watchers.push(watch(join(nativeRoot, 'preview'), { recursive: true }, changed))
  if (dirname(fixturePath) !== join(nativeRoot, 'preview')) watchers.push(watch(fixturePath, changed))
}
await rebuild()
