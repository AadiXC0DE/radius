import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { RadiusProcess } from './fixtures/space-session-full-radius-harness.mjs'

test('combined inspector never resolves the npm Electron installer before main is loaded', async () => {
  let lookups = 0
  const app = new RadiusProcess({})
  app.evaluate = expression => vm.runInNewContext(expression, {
    process: { getBuiltinModule() { lookups++; throw Error('Installer resolution must not run') } },
  })
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  assert.equal(lookups, 0)
})

test('combined inspector executes the requested callback after the main seam is loaded', async () => {
  let lookups = 0
  const app = new RadiusProcess({})
  app.evaluate = expression => vm.runInNewContext(expression, {
    __w08FullApp: {},
    process: {
      cwd: () => '/isolated-fixture',
      getBuiltinModule: () => ({ createRequire: () => name => {
        assert.equal(name, 'electron')
        lookups++
        return { app: { getVersion: () => 'combined-fixture' } }
      } }),
    },
  })
  assert.equal(await app.main('return e.app.getVersion()'), 'combined-fixture')
  assert.equal(lookups, 1)
})
