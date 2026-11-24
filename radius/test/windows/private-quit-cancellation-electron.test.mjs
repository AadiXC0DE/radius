/* global process, console, setTimeout, clearTimeout */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

test('native private guest veto resets production quit hooks before newly opened windows retry', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 35_000,
}, async () => {
  const repo = resolve(import.meta.dirname, '../../..')
  const base = resolve(process.env.RADIUS_PRIVATE_QUIT_OUTPUT || join(repo, 'tmp/w01-private-quit-veto'))
  await mkdir(base, { recursive: true })
  const dir = await mkdtemp(join(base, 'native-'))
  const source = process.env.RADIUS_QUIT_BASELINE_REF
    ? execFileSync('git', ['show', `${process.env.RADIUS_QUIT_BASELINE_REF}:radius/src/main/index.ts`], { cwd: repo, encoding: 'utf8' })
    : await readFile(join(repo, 'radius/src/main/index.ts'), 'utf8')
  const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const names = new Set(['installLastBrowserSurfaceCloseHandler', 'installWindowQuitCancellationHandler',
    'createManagedWindow', 'createPrivateBrowsingWindowForProfile', 'prepareAppQuit'])
  const hooks = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? ''))
  const registration = tree.statements.find(node => ts.isExpressionStatement(node) &&
    node.getText(tree).startsWith("app.on('browser-window-created'"))
  assert(registration)
  const generated = ts.transpileModule([...hooks, registration].map(node => node.getText(tree)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  await writeFile(join(dir, 'production-hooks.js'), generated)
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [join(import.meta.dirname, 'fixtures/private-quit-cancellation-electron.ts')],
    outfile: join(dir, 'main.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
    define: { __W01_QUIT_PRODUCTION_SOURCE__: JSON.stringify(generated) } })
  await Promise.all(['home', 'radius-home', 'codex-home'].map(name => mkdir(join(dir, name))))
  const env = Object.fromEntries(['PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ'].filter(key => process.env[key])
    .map(key => [key, process.env[key]]))
  Object.assign(env, { HOME: join(dir, 'home'), CFFIXED_USER_HOME: join(dir, 'home'),
    RADIUS_HOME: join(dir, 'radius-home'), CODEX_HOME: join(dir, 'codex-home'),
    RADIUS_QUIT_TEST_DIR: dir, CODEX_VIRTUAL_DISPLAY_ID: process.env.CODEX_VIRTUAL_DISPLAY_ID,
    RADIUS_QUIT_DISPLAY_INSPECTOR: join(repo, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'),
  })
  const args = [join(dir, 'main.cjs'), '--use-mock-keychain', '--disable-background-networking', '--force-prefers-reduced-motion']
  const child = spawn(process.env.RADIUS_ELECTRON_EXEC_PATH, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = '', forced = false
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  // A main thread blocked in a native modal or sync call ignores SIGTERM;
  // escalate so a hung fixture fails this test instead of the whole shard.
  let kill
  const timeout = setTimeout(() => {
    forced = true; child.kill('SIGTERM')
    kill = setTimeout(() => child.kill('SIGKILL'), 3_000)
  }, 28_000)
  const exit = await new Promise((accept, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => accept({ code, signal, pid: child.pid }))
  }).finally(() => { clearTimeout(timeout); clearTimeout(kill) })
  await writeFile(join(dir, 'runtime.log'), output)
  await writeFile(join(dir, 'receipt.json'), JSON.stringify({ executable: process.env.RADIUS_ELECTRON_EXEC_PATH,
    args, env, exit, forced, sourceSha256: createHash('sha256').update(source).digest('hex'),
    baselineRef: process.env.RADIUS_QUIT_BASELINE_REF ?? null,
    scope: 'Real native guest veto with source-extracted production window constructors, construction hooks and prepareAppQuit; fixture service dependencies, not full Radius UI.' }, null, 2))
  console.log(`Private quit native evidence: ${dir}`)
  assert.equal(forced, false, `Fixture hung; its stages and output:\n${output.slice(-3000)}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  // The fixture records its own failure in result.json; show it when stdout is empty.
  assert.equal(exit.code, 0, output.slice(-3000) || report.error || JSON.stringify(report))
  assert.equal(report.passed, true, JSON.stringify(report))
})
