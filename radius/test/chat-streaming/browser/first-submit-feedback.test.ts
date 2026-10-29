import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import { build, preview, type InlineConfig } from 'vite'
import {
  buildRadiusViteAliases,
  RADIUS_VITE_DEDUPE,
  RADIUS_VITE_RESOLVE_EXTENSIONS,
} from '../../../build/radius-vite-aliases'

const fixtureDir = dirname(fileURLToPath(import.meta.url))
const radiusRoot = resolve(fixtureDir, '../../..')
const repoRoot = resolve(radiusRoot, '..')

test('new worktree submission paints feedback before delayed host acceptance and stream attachment', { timeout: 120_000 }, async (t) => {
  const profile = await mkdtemp(resolve(tmpdir(), 'radius-first-submit-feedback-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const config: InlineConfig = {
    configFile: false,
    root: fixtureDir,
    cacheDir: resolve(profile, 'vite-cache'),
    logLevel: 'error',
    plugins: [tailwindcss()],
    define: {
      __RADIUS_BROWSER_VERSION__: '"0.0.0-test"',
      __RADIUS_BROWSER_SENTRY_DSN__: '""',
      __RADIUS_BROWSER_SENTRY_ENABLE_DEV__: 'false',
      __RADIUS_BROWSER_RELEASE_LANE__: '"development"',
      __RADIUS_BROWSER_RELEASE_CHANNEL__: '"development"',
      __RADIUS_BROWSER_UPDATE_CHECKS_ENABLED__: 'false',
    },
    esbuild: { jsx: 'automatic' },
    resolve: {
      alias: buildRadiusViteAliases({
        rootDir: radiusRoot,
        packagesDir: resolve(repoRoot, 'packages'),
        stubsDir: resolve(radiusRoot, 'src/renderer/shared/inspector-stubs'),
        prependAliases: ['react-dom', 'react'].map((name) => ({
          find: name, replacement: resolve(radiusRoot, 'node_modules', name),
        })),
      }),
      extensions: [...RADIUS_VITE_RESOLVE_EXTENSIONS],
      dedupe: [...RADIUS_VITE_DEDUPE],
    },
    build: {
      outDir: resolve(profile, 'dist'),
      rollupOptions: { input: resolve(fixtureDir, 'first-submit-feedback.html') },
    },
    preview: { host: '127.0.0.1', port: 0 },
  }
  await build(config)
  const server = await preview(config)
  t.after(() => new Promise<void>((resolveClose, reject) => {
    server.httpServer.close((error) => error ? reject(error) : resolveClose())
  }))
  const electron = execFileSync(process.execPath, ['scripts/resolve-electron-exec-path.cjs'], {
    cwd: radiusRoot, encoding: 'utf8',
  }).trim()
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_EARLY_REGISTER_SCHEMES
  const { stdout } = await promisify(execFile)(electron, [
    resolve(fixtureDir, 'first-submit-feedback-electron.mjs'),
    `${server.resolvedUrls!.local[0]}first-submit-feedback.html`,
    profile,
  ], { env, timeout: 100_000, maxBuffer: 2 * 1024 * 1024 })
  const marker = 'FIRST_SUBMIT_FEEDBACK='
  const report = stdout.split('\n').find((line) => line.startsWith(marker))
  assert.ok(report, `Missing browser measurements: ${stdout}`)
  const measurements = JSON.parse(report.slice(marker.length))
  assert.equal(measurements.length, 2)
})
