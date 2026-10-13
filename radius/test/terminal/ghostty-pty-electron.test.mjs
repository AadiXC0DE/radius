/* global process, setTimeout, clearTimeout, console */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const esbuild = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }))

test('real shell and fullscreen application use Ghostty; shared PTY survives until final lease closes', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-ghostty-pty-'))
  await esbuild.build({
    stdin: { resolveDir: radius, contents: `
      export { BrowserShellTerminalService } from './src/main/lib/terminal/terminal-service.ts';
      export { instantiateGhostty } from '../packages/ghostty-terminal/src/engine.ts';
    ` },
    tsconfig: join(radius, 'tsconfig.test.json'), bundle: true, platform: 'node', format: 'cjs',
    outfile: join(runDir, 'service.cjs'),
    external: ['electron', require.resolve('node-pty')],
    plugins: [{ name: 'isolated-project-settings', setup(build) {
      build.onResolve({ filter: /^node-pty$/ }, () => ({ path: require.resolve('node-pty'), external: true }))
      // Configuration fixtures only: production PTY/session/owner/replay/OSC code
      // is bundled unchanged. No access to the user's project settings or worktrees.
      build.onResolve({ filter: /@main\/features\/(project-settings\/project-settings-service|worktrees\/worktree-service|worktrees\/workspace-activity-guard)$/ }, args => ({ path: args.path, namespace: 'settings' }))
      build.onLoad({ filter: /.*/, namespace: 'settings' }, () => ({ contents: `
        export const getProjectSettingsEnvironment = () => ({ RADIUS_GHOSTTY_TEST_ENV: 'preserved' });
        export const getProjectSettingsSnapshot = () => ({ effective: { git: { baseRef: 'main' }, scripts: { runScripts: [{ id: 'smoke', name: 'Smoke', command: 'printf "PROJECT_SCRIPT_OK\\\\n"' }] } } });
        export const resolveSourceProjectPathForWorkspace = path => path;
        export const assertWorkspaceActivityAllowed = () => {};
        export const isPathWithinWorkspace = (candidate, root) => candidate === root || candidate.startsWith(root + '/');
      `, loader: 'js' }))
    } }],
  })
  const env = { ...process.env, RADIUS_GHOSTTY_PTY_RUN_DIR: runDir,
    RADIUS_GHOSTTY_WASM_PATH: resolve(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'),
    HOME: runDir, SHELL: '/bin/bash' }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(import.meta.dirname, 'fixtures/ghostty-pty-electron.cjs'), '--use-mock-keychain'], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timeout = setTimeout(() => child.kill('SIGKILL'), 45_000)
  let status
  try { status = await new Promise((resolveExit, reject) => {
    child.once('error', reject); child.once('exit', resolveExit)
  }) } finally { clearTimeout(timeout) }
  await writeFile(join(runDir, 'electron.log'), output)
  const report = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(status, 0, `${runDir}\n${JSON.stringify(report)}\n${output.slice(-2500)}`)
  assert.equal(report.passed, true)
  assert.equal(report.cases.length, 2)
  console.log(`Ghostty real PTY evidence: ${runDir}`)
})
