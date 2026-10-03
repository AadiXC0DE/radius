import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'

test('Files subaction searches open projects/worktrees over IPC and opens/reuses native file tabs', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH, timeout: 90_000,
}, async () => {
  const dir = await mkdtemp(join(process.env.RADIUS_OMNIBOX_FILES_OUTPUT ?? tmpdir(), 'files-subaction-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [entry, name] of [
    ['fixtures/omnibox-files-page.mjs', 'payload'],
    ['../../src/main/lib/files/workspace-file-search.ts', 'search'],
  ]) await esbuild.build({ entryPoints: [join(import.meta.dirname, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), loader: { '.png': 'dataurl' }, external: ['electron'],
    define: { 'import.meta.env': '{}' }, tsconfig: resolve(import.meta.dirname, '../../tsconfig.test.json') })
  const project = join(dir, 'project')
  await mkdir(join(project, 'src'), { recursive: true })
  execFileSync('git', ['init', '-q', project])
  await writeFile(join(project, '.gitignore'), '*.log\n')
  await writeFile(join(project, 'src/app.ts'), '// Owned fixture\nconst a = 1\nconst b = 2\n')
  await writeFile(join(project, 'src/a b#ü.ts'), '// Unicode owned fixture\n')
  await writeFile(join(project, 'ignored.log'), '')
  execFileSync('git', ['-C', project, 'add', '.'])
  execFileSync('git', ['-C', project, '-c', 'user.name=Radius Test', '-c', 'user.email=fixture@example.test',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Owned file picker fixture'])
  execFileSync('git', ['-C', project, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '-qb', 'owned-feature', join(dir, 'worktree')])
  const env = { ...process.env, RADIUS_OMNIBOX_FILES_RUN: dir,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/omnibox-files-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 75_000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`No report: ${dir}, code=${code}\n${output.slice(-4000)}`, { cause: error })
  }))
  log(`Files subaction evidence: ${dir}`)
  assert.equal(code, 0, JSON.stringify(report.failures))
  assert.equal(report.passed, true)
  assert.equal(report.cases.length, 8)
})
