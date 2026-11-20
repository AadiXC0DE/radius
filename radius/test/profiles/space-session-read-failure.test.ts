import assert from 'node:assert/strict'
import test from 'node:test'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import { SpaceSessionRouter, type SpaceSessionRoutingState } from '../../src/main/features/profiles/window-manager/space-session-router'
import { loadSpaceSessionRouting } from './fixtures/space-session-routing-harness'

for (const failure of ['native-error', 'invalid-snapshot', 'api-unavailable']) {
  for (const operation of ['select', 'reserveRestore', 'additionalStartupRoots']) test(`the shipped router ${operation} fails closed on ${failure}, then retries its own association`, () => {
    const registry = new SpaceRegistry({ profiles: () => ['default', 'work'].map(id => ({ id, name: id,
      avatar: '', partition: `persist:${id}`, createdAtMs: 1 })), load: () => null, save() {} })
    const root = { profileId: 'work', spaceId: 'work', sessionId: registry.newWindowSessionId('work') }
    const own = { profileId: 'default', spaceId: 'default', sessionId: 'legacy-own' }
    const other = { ...own, sessionId: 'legacy-other' }
    let state: SpaceSessionRoutingState = { version: 1, surfaces: [
      [{ ...root, durable: true }, { ...own, durable: true }], [{ ...other, durable: true }],
    ] }
    const original = JSON.stringify(state)
    const saved = { id: own.sessionId, updatedAt: 1, tabs: [{ id: 'owned', url: 'https://example.test/owned' }], groups: [], activeTabId: 'owned' }
    let fail = true
    const context = { spaceSessionRouter: undefined, spaceRegistry: registry,
      readTabSessionProfile: (_: string, strict = false) => {
        if (fail) { if (strict) throw new Error(failure); return null }
        return { version: 3, windows: [saved], lastActiveWindowId: saved.id }
      },
      createSpaceSessionRouter: (host: object) => new SpaceSessionRouter({ ...host,
        load: () => state, save: value => { state = value }, report() {},
      } as ConstructorParameters<typeof SpaceSessionRouter>[0]),
    }
    const api = loadSpaceSessionRouting(context, undefined, ['getSpaceSessionRouter'])
    const router = api.getSpaceSessionRouter() as SpaceSessionRouter
    assert.throws(() => {
      if (operation === 'reserveRestore') router.reserveRestore([root])
      else if (operation === 'additionalStartupRoots') router.additionalStartupRoots(registry.get('work')!, [root])
      else router.select(root, registry.get('default')!)
    }, new RegExp(failure))
    assert.equal(JSON.stringify(state), original, 'Failed reads cannot change durable ownership')
    fail = false
    const retry = router.select(root, registry.get('default')!)
    assert.equal(retry.saved, saved)
    assert.equal(retry.reference.sessionId, own.sessionId)
    assert.equal(JSON.stringify(state), original, 'Retry must not steal the other surface association')
  })
}

test('a confirmed empty native profile can still prepare a new Space', () => {
  const registry = new SpaceRegistry({ profiles: () => ['default', 'work'].map(id => ({ id, name: id,
    avatar: '', partition: `persist:${id}`, createdAtMs: 1 })), load: () => null, save() {} })
  const root = { profileId: 'work', spaceId: 'work', sessionId: registry.newWindowSessionId('work') }
  const api = loadSpaceSessionRouting({ spaceSessionRouter: undefined, spaceRegistry: registry,
    readTabSessionProfile: () => null,
    createSpaceSessionRouter: (host: object) => new SpaceSessionRouter({ ...host,
      load: () => null, save() {}, report() {},
    } as ConstructorParameters<typeof SpaceSessionRouter>[0]),
  }, undefined, ['getSpaceSessionRouter'])
  const router = api.getSpaceSessionRouter() as SpaceSessionRouter
  router.remember(root)
  const selected = router.select(root, registry.get('default')!)
  assert.equal(selected.saved, null)
  assert.match(selected.reference.sessionId, /^space:default:/)
})
