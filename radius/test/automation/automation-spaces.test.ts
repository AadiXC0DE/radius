import assert from 'node:assert/strict'
import test from 'node:test'
import { AutomationSpaces } from '../../src/main/features/automation/automation-spaces'
import type { BrowserShellSpace } from '../../src/shared/profiles/spaces'

test('Space discovery reports same-surface windows and same-Profile transfer eligibility', () => {
  const catalog: BrowserShellSpace[] = [
    { id: 'home', name: 'Home', profileId: 'p', color: 'blue', createdAtMs: 1 },
    { id: 'work', name: 'Work', profileId: 'p', color: 'blue', createdAtMs: 2 },
    { id: 'other', name: 'Other', profileId: 'q', color: 'blue', createdAtMs: 3 },
    { id: 'cold', name: 'Cold', profileId: 'p', color: 'blue', createdAtMs: 4 },
  ]
  const windows = [{ id: 1, space: 'home', host: 1 }, { id: 2, space: 'work', host: 1 }, { id: 3, space: 'work', host: 3 }]
  const service = new AutomationSpaces({
    listSpaces: () => catalog,
    spaceForWindow: window => catalog.find(space => space.id === window.space) ?? null,
    sharesSurface: (source, target) => source.host === target.host,
    windows: () => windows,
  })
  assert.deepEqual(service.get(windows[0], 'work'), {
    id: 'work', name: 'Work', profileId: 'p', current: false, canMoveTo: true, windowIds: ['window_2'],
  })
  assert.equal(service.requireDestination(windows[0], 'cold').canMoveTo, true)
  assert.deepEqual(service.get(windows[0], 'cold').windowIds, [])
  assert.throws(() => service.requireDestination(windows[0], 'home'), { code: 'INVALID_REQUEST' })
  assert.throws(() => service.requireDestination(windows[0], 'other'), { code: 'INVALID_REQUEST' })
  assert.throws(() => service.get(windows[0], 'deleted'), { code: 'SPACE_NOT_FOUND' })
  assert.throws(() => service.requireDestination({ id: 4, space: 'private', host: 4 }, 'work'), { code: 'INVALID_REQUEST' })
})
