import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SidebarNativeTransactionSnapshotGate,
} from '../../src/renderer/features/tabs/lib/sidebar-native-transaction-snapshot-gate.ts'

type TestSnapshot = {
  cause: { operationId: string | null }
  ids: number[]
  layoutRevision: number
  revision: number
}

function snapshot(
  operationId: string | null,
  revision: number,
  ids: number[] = [1, 2, 3],
  layoutRevision = revision,
): TestSnapshot {
  return {
    cause: { operationId },
    ids,
    layoutRevision,
    revision,
  }
}

test('event-before-reply snapshot is quarantined and deduped against the authoritative reply', () => {
  const gate = new SidebarNativeTransactionSnapshotGate<TestSnapshot>()
  gate.begin('drop-1')

  assert.equal(gate.quarantine(snapshot('drop-1', 11)), true)
  assert.equal(gate.quarantine(snapshot('other-drop', 12)), false)
  assert.deepEqual(gate.complete('drop-1', snapshot('drop-1', 11)), {
    status: 'equivalent',
    snapshot: snapshot('drop-1', 11),
  })
  assert.equal(gate.has('drop-1'), false)
})

test('the latest matching event is retained and divergence remains explicit', () => {
  const gate = new SidebarNativeTransactionSnapshotGate<TestSnapshot>()
  gate.begin('drop-2')

  gate.quarantine(snapshot('drop-2', 20, [1, 3, 2]))
  gate.quarantine(snapshot('drop-2', 21, [3, 1, 2]))

  assert.deepEqual(gate.complete('drop-2', snapshot('drop-2', 20, [1, 3, 2])), {
    status: 'diverged',
    snapshot: snapshot('drop-2', 21, [3, 1, 2]),
  })
})

test('failed transactions release a quarantined authoritative event for recovery', () => {
  const gate = new SidebarNativeTransactionSnapshotGate<TestSnapshot>()
  const event = snapshot('drop-3', 30)
  gate.begin('drop-3')
  gate.quarantine(event)

  assert.equal(gate.fail('drop-3'), event)
  assert.equal(gate.fail('drop-3'), null)
})

test('equal tab revisions retain the newest layout revision', () => {
  const gate = new SidebarNativeTransactionSnapshotGate<TestSnapshot>()
  gate.begin('drop-layout')
  gate.quarantine(snapshot('drop-layout', 40, [1, 2, 3], 41))
  gate.quarantine(snapshot('drop-layout', 40, [1, 2, 3], 43))
  gate.quarantine(snapshot('drop-layout', 40, [1, 2, 3], 42))

  assert.deepEqual(gate.complete('drop-layout', snapshot('drop-layout', 40, [1, 2, 3], 41)), {
    status: 'diverged',
    snapshot: snapshot('drop-layout', 40, [1, 2, 3], 43),
  })
})

test('drain releases every quarantined operation and clears the gate', () => {
  const gate = new SidebarNativeTransactionSnapshotGate<TestSnapshot>()
  const first = snapshot('drop-a', 50)
  const second = snapshot('drop-b', 51)
  gate.begin('drop-a')
  gate.begin('drop-b')
  gate.quarantine(first)
  gate.quarantine(second)

  assert.deepEqual(gate.drain(), [first, second])
  assert.equal(gate.has('drop-a'), false)
  assert.equal(gate.has('drop-b'), false)
})
