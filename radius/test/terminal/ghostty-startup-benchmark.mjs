import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const radius = resolve(import.meta.dirname, '../..')
const label = process.env.GHOSTTY_BENCH_LABEL || 'current'
assert(/^[a-z0-9-]+$/.test(label))
assert(process.env.CODEX_VIRTUAL_DISPLAY_ID && process.env.RADIUS_ELECTRON_EXEC_PATH)
const dir = resolve(radius, '../tmp/ghostty-startup', label)
await mkdir(dir, { recursive: true })
if (process.env.GHOSTTY_BENCH_REUSE !== '1') {
  const wasm = await readFile(resolve(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  await build({ absWorkingDir: radius, bundle: true, platform: 'browser', format: 'iife', minify: true,
    tsconfig: 'tsconfig.web.json', outfile: join(dir, 'page.js'),
    define: { 'process.env.NODE_ENV': '"production"' },
    entryPoints: [join(import.meta.dirname, 'fixtures/ghostty-startup-page.tsx')],
    plugins: [{ name: 'startup-asset', setup(builder) {
      builder.onResolve({ filter: /ghostty-vt\.wasm\?url&inline$/ }, () => ({ path: 'asset', namespace: 'asset' }))
      builder.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
        contents: `export default ${JSON.stringify(`data:application/wasm;base64,${wasm.toString('base64')}`)}`, loader: 'js',
      }))
    } }],
  })
  await build({ absWorkingDir: radius, bundle: true, platform: 'node', format: 'cjs', tsconfig: 'tsconfig.test.json',
    outfile: join(dir, 'service.cjs'), external: ['electron'],
    stdin: { resolveDir: radius, contents: `
      export * from './src/main/lib/terminal/terminal-service.ts';
      export * from './src/main/lib/terminal/terminal-session.ts';
      export * from './src/main/lib/terminal/terminal-cwd-integration.ts';
    ` },
    plugins: [{ name: 'isolated-project-settings', setup(builder) {
      builder.onResolve({ filter: /^node-pty$/ }, () => ({ path: require.resolve('node-pty'), external: true }))
      builder.onResolve({ filter: /@main\/features\/(project-settings\/project-settings-service|worktrees\/worktree-service|worktrees\/workspace-activity-guard)$/ }, args => ({ path: args.path, namespace: 'settings' }))
      builder.onLoad({ filter: /.*/, namespace: 'settings' }, () => ({ contents: `
        export const getProjectSettingsEnvironment = () => ({});
        export const getProjectSettingsSnapshot = () => ({ effective: { git: { baseRef: 'main' }, scripts: { runScripts: [] } } });
        export const resolveSourceProjectPathForWorkspace = path => path;
        export const assertWorkspaceActivityAllowed = () => {};
        export const isPathWithinWorkspace = (a, b) => a === b;
      `, loader: 'js' }))
    } }],
  })
  await writeFile(join(dir, 'page.html'), '<!doctype html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0;background:white}.surface{height:100%;position:relative;overflow:hidden}</style><div id="root"></div><script src="./page.js"></script>')
  await writeFile(join(dir, 'identity.json'), JSON.stringify({ label,
    wasm: createHash('sha256').update(wasm).digest('hex'),
    page: createHash('sha256').update(await readFile(join(dir, 'page.js'))).digest('hex'),
    electron: process.env.RADIUS_ELECTRON_EXEC_PATH,
  }, null, 2))
}
const env = { ...process.env, GHOSTTY_STARTUP_DIR: dir, HOME: dir, ZDOTDIR: dir, SHELL: '/bin/zsh',
  GHOSTTY_PRODUCTION_PAGE_ROOT: process.env.GHOSTTY_PRODUCTION_PAGE_ROOT || resolve(radius, 'out/internal-pages/terminal') }
if (env.GHOSTTY_BENCH_PRODUCTION_PAGE === '1') {
  const root = env.GHOSTTY_PRODUCTION_PAGE_ROOT
  const files = ['index.html', ...(await readdir(join(root, 'assets'))).filter(name => /\.(js|css|wasm)$/.test(name)).map(name => 'assets/' + name)]
  await writeFile(join(dir, 'production-assets.json'), JSON.stringify({ root,
    files: await Promise.all(files.map(async path => {
      const bytes = await readFile(join(root, path))
      return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })),
  }, null, 2))
}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH,
  [join(import.meta.dirname, 'fixtures/ghostty-startup-electron.cjs'), '--use-mock-keychain', '--js-flags=--expose-gc'],
  { env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
child.stdout.on('data', chunk => { output += chunk })
child.stderr.on('data', chunk => { output += chunk })
const timer = setTimeout(() => child.kill('SIGKILL'), 55_000)
let code
try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
finally { clearTimeout(timer) }
await writeFile(join(dir, 'electron.log'), output)
assert.equal(code, 0, `${dir}\n${output.slice(-2500)}`)
log(`Startup evidence: ${dir}`)
log(await readFile(join(dir, 'summary.json'), 'utf8'))
