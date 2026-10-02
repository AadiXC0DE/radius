import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dispatchNativeBrowserShellIntent } from '../../src/renderer/features/native-shell/native-browser-shell-intents'
import type { NativeBrowserShellIntentEffects, NativeBrowserShellCommandActions } from '../../src/renderer/features/native-shell/native-browser-shell-intents'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize'

const schema = JSON.parse(readFileSync(new URL('../../src/shared/native-shell/protocol-schema.json', import.meta.url), 'utf8'))

test('native Spaces sanitize untrusted profile metadata and bound the footer list', () => {
  const state = sanitizeNativeBrowserShellState({ ...schema.stateFixture, spaces: [
    null, { id: '' }, { id: 'a', name: 'A', color: 'url(untrusted)', active: 'yes' }, { id: 'a' },
    ...Array.from({ length: 110 }, (_, i) => ({ id: `p${i}`, name: 'x'.repeat(200), color: '#112233', active: false })),
  ] })
  assert.equal(state.spaces?.length, 97)
  assert.deepEqual(state.spaces?.[0], { id: 'a', name: 'A', color: '#808080', active: false })
  assert.equal(state.spaces?.[1].name.length, 160)
})

test('native Space intent is identity-fenced and does not issue a tab mutation', async () => {
  const state = sanitizeNativeBrowserShellState(schema.stateFixture)
  const example = schema.intents.find((intent: { action: string }) => intent.action === 'select-space').example
  const intent = parseNativeBrowserShellIntent(JSON.stringify({ ...example, protocolVersion: state.protocolVersion,
    commandId: 'select-space-test', shellId: state.shellId, action: 'select-space', profileId: 'work',
    sourceRevision: state.revision, sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision }))
  assert(intent?.action === 'select-space')
  const selected: string[] = []
  const effects = { selectSpace: async (id: string) => { selected.push(id) } } as NativeBrowserShellIntentEffects
  const actions = new Proxy({}, { get() { throw new Error('Space switching must not mutate tabs') } }) as NativeBrowserShellCommandActions
  assert.equal((await dispatchNativeBrowserShellIntent({ state, intent, effects, actions })).status, 'accepted')
  assert.deepEqual(selected, ['work'])
  assert.equal((await dispatchNativeBrowserShellIntent({ state, intent: { ...intent, profileId: 'deleted' }, effects, actions })).status, 'rejected')
  assert.deepEqual(selected, ['work'])
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({ ...intent, profileId: '' })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({ ...intent, profileId: 'x'.repeat(257) })), null)
})
