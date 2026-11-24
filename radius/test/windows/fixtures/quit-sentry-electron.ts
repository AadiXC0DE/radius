import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import radiusPackage from '../../../package.json'
import { AppQuitLifecycle } from '../../../src/main/windows/app-quit-lifecycle'
import { installQuitSentryFixture } from './quit-sentry-fixture'

const dir = process.env.RADIUS_QUIT_TEST_DIR!
app.setPath('userData', join(dir, 'profile'))
app.setActivationPolicy('prohibited')
const fixture = installQuitSentryFixture(dir, process.env.RADIUS_QUIT_TEST_DISABLE_SDK_DRAIN === '1')
const { diagnostics } = fixture
const deadline = setTimeout(() => fail(new Error('Normal SDK quit drain timed out')), 15_000)
function fail(error: unknown) {
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed: false, error: String(error) }))
  app.exit(1)
}
const lifecycle = new AppQuitLifecycle({
  requested: () => { if (lifecycle.phase === 'idle') diagnostics.begin() },
  prepare: async () => { diagnostics.setPhase('saving') },
  closingWindows: () => diagnostics.setPhase('voting'),
  cleanup: async () => { diagnostics.setPhase('cleaning'); diagnostics.setPhase('ready') },
  cancelled: () => diagnostics.finish('cancelled'),
  failed: fail,
  requestQuit: () => app.quit(),
})
app.on('before-quit', event => lifecycle.beforeQuit(event))
app.on('will-quit', event => {
  lifecycle.willQuit(event)
  if (lifecycle.phase === 'ready') diagnostics.record('fixture.final-will-quit')
})
app.once('quit', () => {
  try {
    const result = fixture.assertDrained()
    assert.equal(lifecycle.phase, 'ready')
    diagnostics.finish('exited')
    clearTimeout(deadline)
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed: true, ...result }))
  } catch (error) { fail(error) }
})
void app.whenReady().then(() => {
  assert.equal(process.versions.electron, radiusPackage.devDependencies['@sandbox-technologies/electron'])
  // No windows or display needed to exercise the real Electron quit events.
  app.quit()
}).catch(fail)
