import { mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { URL } from 'node:url'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import console from 'node:console'
const { build } = createRequire(new URL('../../../website/package.json', import.meta.url))('esbuild')

if (!process.env.CODEX_VIRTUAL_DISPLAY_ID || !process.env.RADIUS_ELECTRON_EXEC_PATH) throw new Error('Run through virtual-display-run with an exact Electron executable')
const directory = await mkdtemp(join(tmpdir(), 'radius-sync-settings-'))
const script = join(directory, 'preview.cjs')
const status = { signedIn: true, enabled: true, busy: false, state: {
  categories: { preferences: true, bookmarks: true, tabs: true }, profiles: { work: 'shared_profile_12345' },
  engine: { deviceId: 'local_device_123456', documents: {}, devices: [], lastSuccess: Date.now() },
} }
await build({ entryPoints: [join(import.meta.dirname, 'settings-preview.electron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: script, logLevel: 'silent',
  plugins: [{ name: 'isolated-sync-preview', setup(build) {
    build.onResolve({ filter: /^\.\/sync-service$/ }, () => ({ path: 'service', namespace: 'sync-preview' }))
    build.onResolve({ filter: /^@main\/features\/profiles\/registry\/profile-registry$/ }, () => ({ path: 'profiles', namespace: 'sync-preview' }))
    build.onLoad({ filter: /.*/, namespace: 'sync-preview' }, args => ({ contents: args.path === 'service'
      ? `export const browserSync = { status: () => (${JSON.stringify(status)}) };`
      : `export function getProfileRegistry() { return { listProfiles: () => [{id:'work',name:'Work'},{id:'personal',name:'Personal'}] }; }`, loader: 'ts' }))
  } }],
})
const env = { ...process.env, RADIUS_SYNC_PREVIEW_DIR: directory, RADIUS_SYNC_SETTINGS_ADDON: resolve(import.meta.dirname, '../../native/macos-settings/build/Release/macos_settings_bridge.node') }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [script, '--use-mock-keychain'], { env, stdio: 'inherit' })
const timeout = setTimeout(() => child.kill('SIGTERM'), 20_000)
try { process.exitCode = await new Promise((resolve, reject) => { child.once('exit', code => resolve(code ?? 1)); child.once('error', reject) }) }
finally { clearTimeout(timeout); console.log(`Sync settings preview: ${directory}`) }
