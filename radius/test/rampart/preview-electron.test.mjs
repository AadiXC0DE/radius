import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'

test('real Rampart preview on native tabs with the selected published Electron', { skip: !process.env.RADIUS_ELECTRON_EXEC_PATH }, async context => {
  const root = resolve(import.meta.dirname, '../..')
  const require = createRequire(join(root, 'package.json'))
  const { build } = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }))
  const dir = await mkdtemp(join(tmpdir(), 'radius-rampart-runtime-'))
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir')
  await build({ stdin: { resolveDir: root, contents: `export { RampartPreviewService } from './src/main/features/rampart/preview-service'; export { RampartModelService } from './src/main/features/rampart/model-service';` },
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(dir, 'controller.cjs') })
  await build({ entryPoints: [join(root, 'src/main/features/rampart/model-worker.ts')], bundle: true,
    platform: 'node', format: 'cjs', packages: 'external', outfile: join(dir, 'model.cjs') })
  const env = { ...process.env, RAMPART_TEST_DIR: dir, RAMPART_MODEL_DIR: join(root, 'resources/rampart'),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/preview-electron.cjs'), '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
  let code
  try { code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  context.diagnostic(`Runtime evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(() => { throw Error(output.slice(-3000)) }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true, JSON.stringify(report))
})
