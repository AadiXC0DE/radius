import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'
import { build as viteBuild } from 'vite'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const { createPackage } = createRequire(builderRequire.resolve('app-builder-lib/package.json'))('@electron/asar')

test('ASAR terminal page opens real shells without renderer Web Crypto or Node access', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 90_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-terminal-packaged-'))
  const source = join(dir, 'source')
  await mkdir(source)
  // A downloaded app's unmodified page directory can also be tested. Copy it
  // into our owned archive; never rewrite the installed signed application.
  if (process.env.RADIUS_PACKAGED_TERMINAL_PAGE_ROOT) {
    await cp(resolve(process.env.RADIUS_PACKAGED_TERMINAL_PAGE_ROOT), join(source, 'page'), { recursive: true })
  } else {
    const previousPage = process.env.INTERNAL_PAGE
    process.env.INTERNAL_PAGE = 'terminal'
    try {
      await viteBuild({ configFile: join(radius, 'internal-pages.vite.config.ts'),
        logLevel: 'warn', build: { outDir: join(source, 'page'), sourcemap: false } })
    } finally {
      if (previousPage === undefined) delete process.env.INTERNAL_PAGE
      else process.env.INTERNAL_PAGE = previousPage
    }
  }
  await build({ absWorkingDir: radius, bundle: true, platform: 'node', format: 'cjs',
    tsconfig: 'tsconfig.test.json', outfile: join(source, 'service.cjs'), external: ['electron'],
    stdin: { resolveDir: radius, contents: `
      export * from './src/main/lib/terminal/terminal-service.ts';
      export * from './src/main/lib/terminal/terminal-session.ts';
    ` },
    plugins: [{ name: 'isolated-terminal-settings', setup(builder) {
      builder.onResolve({ filter: /^node-pty$/ }, () => ({ path: require.resolve('node-pty'), external: true }))
      // Only project configuration is synthetic. Shell creation, PTY IO,
      // renderer boot, Wasm integrity and terminal rendering are production code.
      builder.onResolve({ filter: /@main\/features\/(project-settings\/project-settings-service|worktrees\/worktree-service|worktrees\/workspace-activity-guard)$/ }, args => ({ path: args.path, namespace: 'settings' }))
      builder.onLoad({ filter: /.*/, namespace: 'settings' }, () => ({ loader: 'js', contents: `
        export const getProjectSettingsEnvironment = () => ({});
        export const getProjectSettingsSnapshot = () => ({ effective: { git: { baseRef: 'main' }, scripts: { runScripts: [] } } });
        export const resolveSourceProjectPathForWorkspace = path => path;
        export const assertWorkspaceActivityAllowed = () => {};
        export const isPathWithinWorkspace = (a, b) => a === b;
      ` }))
    } }],
  })
  for (const name of ['ghostty-packaged-startup-electron.cjs', 'ghostty-packaged-startup-preload.cjs']) {
    await copyFile(join(import.meta.dirname, 'fixtures', name), join(source, name))
  }
  await writeFile(join(source, 'package.json'), JSON.stringify({ main: 'ghostty-packaged-startup-electron.cjs' }))
  const archive = join(dir, 'app.asar')
  await createPackage(source, archive)
  const env = { ...process.env, RADIUS_PACKAGED_TERMINAL_DIR: dir,
    HOME: dir, ZDOTDIR: dir, SHELL: '/bin/bash' }
  // No dev scheme injection: the fixture declares the scheme before ready.
  delete env.ELECTRON_EARLY_REGISTER_SCHEMES
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH,
    [archive, '--use-mock-keychain', '--disable-background-networking'],
    { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output = (output + data).slice(-32000) })
  child.stderr.on('data', data => { output = (output + data).slice(-32000) })
  const timer = setTimeout(() => child.kill('SIGKILL'), 40_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'electron.log'), output)
  console.log(`Packaged terminal evidence: ${dir}`)
  assert.equal(code, 0, output)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(report.passed, true, JSON.stringify(report))
  assert.equal(report.cases.length, 3)
  for (const entry of report.cases) {
    assert.equal(entry.subtle, 'undefined')
    assert.equal(entry.randomUUID, 'undefined')
    assert.equal(entry.require, 'undefined')
    assert.equal(entry.canvas, true)
    assert.equal(entry.outputPainted, true)
  }
})
