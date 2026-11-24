import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import test from 'node:test'

test('two Spaces share Profile cookies, retain native tabs, and restore separate sessions after restart', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID, timeout: 100_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(process.env.RADIUS_SPACES_OUTPUT ?? tmpdir(), 'multiple-spaces-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [entry, name] of [
    ['src/main/features/profiles/registry/space-registry.ts', 'registry'],
    ['src/main/features/profiles/window-manager/profile-spaces.ts', 'spaces'],
    ['src/main/features/native-shell/native-space-command-router.ts', 'commands'],
    ['src/main/features/tabs/tab-session-store.ts', 'sessions'],
  ]) await esbuild.build({ entryPoints: [join(radius, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), external: ['electron'], loader: { '.node': 'copy' }, define: { 'import.meta.env': '{}' },
    tsconfig: join(radius, 'tsconfig.test.json'), plugins: [{ name: 'owned-profile-fixture', setup(build) {
      build.onResolve({ filter: /\/profile-registry$/ }, () => ({ path: 'profile-registry', namespace: 'fixture' }))
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents:
        'export const getProfileRegistry = () => globalThis.__spacesTestProfileRegistry' }))
    } }] })
  const source = await readFile(join(radius, 'src/main/index.ts'), 'utf8')
  const begin = source.indexOf('async function createBrowserSpace(')
  const end = source.indexOf('\nfunction beginBrowserSpaceCreation', begin)
  assert(begin >= 0 && end > begin)
  await writeFile(join(dir, 'create-space.js'), require('typescript').transpileModule(source.slice(begin, end), {
    compilerOptions: { target: require('typescript').ScriptTarget.ES2022 },
  }).outputText)
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node'),
    join(import.meta.dirname, 'fixtures/space-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_SPACES_ROOT: radius,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  for (const phase of ['fresh', 'restored']) {
    const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/multiple-spaces-electron.cjs'),
      '--use-mock-keychain', '--disable-background-networking'], { env: { ...env, RADIUS_SPACES_PHASE: phase }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const timer = setTimeout(() => child.kill('SIGTERM'), 40_000)
    let code
    try { code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', done) }) }
    finally { clearTimeout(timer) }
    await writeFile(join(dir, `${phase}.log`), output)
    const report = JSON.parse(await readFile(join(dir, `${phase}.json`), 'utf8').catch(error => {
      throw new Error(`Missing ${phase} report in ${dir}: ${output.slice(-4000)}`, { cause: error })
    }))
    console.log(`${phase} Space evidence: ${dir}`)
    assert.equal(code, 0, JSON.stringify(report))
    assert.equal(report.passed, true)
  }
})
