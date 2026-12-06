import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

// A host virtual display is NOT authority to relaunch. The entry repeats guards.
test('one native warning: Cancel preserves drafts; consent force-closes and relaunches the owned guest process', {
  skip: process.env.RADIUS_RESTART_DISPOSABLE_GUEST !== '1', timeout: 75000,
}, async () => {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.env.RADIUS_RESTART_TART_VM, 'radius-slack-weekly-b-20261204')
  assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/)
  assert(process.env.RADIUS_RESTART_STAGED_RUNTIME, 'Explicit staged runtime path required')
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Explicit staged Electron executable required')
  const runtimeRoot = await realpath(process.env.RADIUS_RESTART_STAGED_RUNTIME)
  const executable = await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH)
  assert.equal(executable, await realpath(join(runtimeRoot, 'Electron.app/Contents/MacOS/Electron')))
  const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex')
  assert.equal(await hash(executable), '66c9709da2f4238ab5d49f33ea923d3aab9a902784cd03ac12ef9e12ba5332f0')
  assert.equal(await hash(join(runtimeRoot, 'Electron.app/Contents/Frameworks/Electron Framework.framework/Electron Framework')),
    'f372c8c719798b96fdce67e1d0483c124ae9213a99c151abc803e9a42e931ceb')
  const dir = await mkdtemp(join(process.env.RADIUS_RESTART_RESULTS_ROOT || tmpdir(), 'radius-global-force-restart-'))
  const root = resolve(import.meta.dirname, '../..')
  const require = createRequire(import.meta.url)
  const bundle = join(dir, 'main.cjs')
  if (process.env.RADIUS_RESTART_STAGED_BUNDLE) {
    const source = await readFile(process.env.RADIUS_RESTART_STAGED_BUNDLE)
    assert.equal(createHash('sha256').update(source).digest('hex'), process.env.RADIUS_RESTART_STAGED_BUNDLE_SHA256)
    await writeFile(bundle, source)
  } else {
    const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
    await esbuild.build({ entryPoints: [join(import.meta.dirname, 'fixtures/global-restart-electron.ts')],
      outfile: bundle, bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
      tsconfig: join(root, 'tsconfig.node.json') })
  }
  const token = randomUUID()
  // Explicit allowlist: no copied host secrets, SDK configuration or profile.
  const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME,
    USER: process.env.USER, LOGNAME: process.env.LOGNAME, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
    RADIUS_RESTART_DISPOSABLE_GUEST: '1', RADIUS_RESTART_TART_VM: process.env.RADIUS_RESTART_TART_VM,
    RADIUS_RESTART_TEST_DIR: dir, RADIUS_RESTART_RUN_TOKEN: token,
    RADIUS_APP_ROOT: process.env.RADIUS_RESTART_NATIVE_APP_ROOT || root,
    RADIUS_ELECTRON_EXEC_PATH: executable,
  }
  if (process.env.RADIUS_RESTART_CAPTURE_GATE) env.RADIUS_RESTART_CAPTURE_GATE = process.env.RADIUS_RESTART_CAPTURE_GATE
  if (process.env.RADIUS_RESTART_CAPTURE_STOP_ACK) env.RADIUS_RESTART_CAPTURE_STOP_ACK = process.env.RADIUS_RESTART_CAPTURE_STOP_ACK
  await writeFile(join(dir, 'runner.json'), JSON.stringify({ token, executable, bundleSHA256: await hash(bundle), sdkBoundary: 'app.relaunch stand-in only' }, null, 2))
  console.log(`Global forced-restart evidence: ${dir}`)
  const child = spawn(executable, [bundle, '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = '', spawnError, exited = false, code, secondPid
  child.once('error', error => { spawnError = error; exited = true })
  child.once('exit', value => { code = value; exited = true })
  for (const pipe of [child.stdout, child.stderr]) pipe.on('data', chunk => {
    output = (output + chunk).slice(-128000)
    if (process.env.RADIUS_RESTART_VERBOSE === '1') process.stdout.write(chunk)
  })
  const optionalJSON = async name => {
    try { return JSON.parse(await readFile(join(dir, name), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error; return null }
  }
  try {
    const deadline = Date.now() + 55000
    let report
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      if (exited) assert.equal(code, 0, output.slice(-8000))
      const started = await optionalJSON('phase2-started.json')
      if (started) {
        assert.equal(started.token, token)
        assert.equal(started.firstPid, child.pid)
        assert(Number.isSafeInteger(started.pid) && started.pid > 1 && started.pid !== child.pid)
        secondPid = started.pid
      }
      report = await optionalJSON('result.json')
      if (report) break
      await delay(100)
    }
    assert(report, `Missing second-process result: ${output.slice(-8000)}`)
    assert.equal(report.passed, true, JSON.stringify(report))
    assert.equal(report.token, token)
    assert.equal(report.firstPid, child.pid)
    assert.equal(report.secondPid, secondPid)
    assert.notEqual(report.firstPid, report.secondPid)
    for (const key of ['cancelledIntact', 'immutableWarning', 'persistenceAborted', 'allOwnedWindowsDestroyed', 'relaunchRequested', 'actualProcessRestart']) assert.equal(report[key], true, key)
    for (const key of ['nativeUpdates', 'fallbackDialogs', 'prepareBrowserWindowCloseCalls', 'closeEventsDuringForce', 'realSDKInstallCalls']) assert.equal(report[key], 0, key)
    assert.equal(report.nativeWarnings, 2, 'One warning per each of two independent decisions')
    assert.equal(report.nativeHides, 2)
    assert.equal(report.persistenceCalls, 1)
    assert(report.persistenceElapsedMs >= 5900 && report.persistenceElapsedMs < 10000)
    const stopDeadline = Date.now() + 5000
    let secondStopped = false
    while (Date.now() < stopDeadline) {
      try { process.kill(secondPid, 0) } catch (error) {
        if (error.code !== 'ESRCH') throw error
        secondStopped = true; break
      }
      await delay(50)
    }
    assert(secondStopped, 'Second owned fixture process must exit after its receipt')
    assert(exited && code === 0)
  } finally {
    if (!exited) child.kill('SIGKILL')
    // Only a token-bound second-phase process is eligible for task cleanup.
    if (secondPid) {
      try {
        const command = execFileSync('/bin/ps', ['-p', String(secondPid), '-o', 'command='], { encoding: 'utf8' })
        if (command.includes(bundle) && command.includes(`--radius-restart-token=${token}`)) process.kill(secondPid, 'SIGKILL')
      } catch { /* Already exited. Never kill by a broad process-name pattern. */ }
    }
    await writeFile(join(dir, 'runtime.log'), output)
  }
})
