import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { GlobalRampartPreview } from '../../src/main/features/rampart/global-preview'

function fixture() {
  const contents = new Map<number, WebContents>()
  const calls: string[] = []
  let publish: (policy: { enabled: boolean; generation: number }) => Promise<void> = async () => {}
  const add = (id: number) => {
    const item = Object.assign(new EventEmitter(), { id, isDestroyed: () => false }) as unknown as WebContents
    contents.set(id, item)
    return item
  }
  const service = new GlobalRampartPreview({
    installPolicy: enabled => { calls.push(`policy:${enabled}`); return [...contents.keys()] },
    contents: id => contents.get(id),
    enable: async item => { calls.push(`enable:${item.id}`) },
    disable: async item => { calls.push(`disable:${item.id}`) },
    publish: async policy => { calls.push(`publish:${policy.generation}`); await publish(policy) },
    onError: error => { throw error },
  })
  return { service, calls, add, setPublish: (value: typeof publish) => { publish = value } }
}

test('one toggle protects all tabs and windows, and the next disables all', async () => {
  const f = fixture(); f.add(1); f.add(2); f.add(3)
  await f.service.toggle()
  assert.deepEqual(f.calls, ['publish:1', 'policy:true', 'enable:1', 'enable:2', 'enable:3'])
  await f.service.toggle()
  assert.deepEqual(f.calls.slice(5), ['publish:2', 'policy:false', 'disable:1', 'disable:2', 'disable:3'])
})

test('new and restored tabs inherit the mode without a second shortcut', async () => {
  const f = fixture(); f.add(1); await f.service.toggle()
  const created = f.add(2); f.service.attach(created); f.service.attach(created)
  assert.equal(f.calls.filter(value => value === 'enable:2').length, 1)
  created.emit('destroyed')
  const restored = f.add(3); f.service.attach(restored)
  assert.equal(f.calls.at(-1), 'enable:3')
})

test('renderer cache invalidation completes before native policy activation', async () => {
  const f = fixture(); f.add(1)
  let release!: () => void
  f.setPublish(() => new Promise(resolve => { release = resolve }))
  const toggle = f.service.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(f.calls, ['publish:1'])
  release(); await toggle
  assert.deepEqual(f.calls, ['publish:1', 'policy:true', 'enable:1'])
})

test('a superseded enable cannot turn protection back on after disable', async () => {
  const f = fixture(); f.add(1)
  let release!: () => void
  f.setPublish(policy => policy.generation === 1 ? new Promise(resolve => { release = resolve }) : Promise.resolve())
  const enabling = f.service.toggle()
  await new Promise(resolve => setImmediate(resolve))
  const disabling = f.service.toggle()
  release(); await enabling; await disabling
  assert.deepEqual(f.calls, ['publish:1', 'publish:2', 'policy:false', 'disable:1'])
  assert.deepEqual(f.service.state(), { enabled: false, generation: 2 })
})

test('a failed cache acknowledgement does not activate a native policy', async () => {
  const f = fixture(); f.add(1)
  f.setPublish(async () => { throw Error('renderer unavailable') })
  await assert.rejects(f.service.toggle(), /renderer unavailable/)
  assert.deepEqual(f.calls, ['publish:1'])
  f.service.attach(f.add(2))
  assert.equal(f.calls.at(-1), 'disable:2', 'new tabs follow the installed native policy after a failed activation')
  f.setPublish(async () => {})
  await f.service.toggle()
  assert.deepEqual(f.calls.slice(2), ['publish:2', 'policy:false', 'disable:1', 'disable:2'])
})
