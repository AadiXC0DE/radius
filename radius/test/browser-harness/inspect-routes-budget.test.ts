import test from 'node:test'
import assert from 'node:assert/strict'

import {
  INSPECT_ROUTES_MIN_ROUTE_MS,
  INSPECT_ROUTES_RESERVE_MS,
  inspectRouteBudget,
} from '../../src/main/features/browser-harness/user-runtime/inspect-routes-budget.ts'

test('inspectRoutes keeps the full navigate timeout when no cell deadline is known', () => {
  assert.deepEqual(inspectRouteBudget(null, 30_000), { proceed: true, timeoutMs: 30_000 })
  assert.deepEqual(inspectRouteBudget(undefined, 30_000), { proceed: true, timeoutMs: 30_000 })
})

test('inspectRoutes caps each route to what the cell has left minus the reserve', () => {
  // speedo in fleet-50-1006-b-fixes-r1: four routes in a 10 s cell took the
  // whole cell down. With 8 s left a route gets 5.5 s, not 30 s.
  assert.deepEqual(inspectRouteBudget(8_000, 30_000), { proceed: true, timeoutMs: 8_000 - INSPECT_ROUTES_RESERVE_MS })
  // A generous cell still never exceeds the normal navigate cap.
  assert.deepEqual(inspectRouteBudget(120_000, 30_000), { proceed: true, timeoutMs: 30_000 })
})

test('inspectRoutes stops starting routes once the remaining budget is too small', () => {
  const tooSmall = INSPECT_ROUTES_RESERVE_MS + INSPECT_ROUTES_MIN_ROUTE_MS - 1
  assert.deepEqual(inspectRouteBudget(tooSmall, 30_000), { proceed: false, reason: 'cell-budget', remainingMs: tooSmall })
  assert.deepEqual(inspectRouteBudget(0, 30_000), { proceed: false, reason: 'cell-budget', remainingMs: 0 })
  assert.deepEqual(inspectRouteBudget(-50, 30_000), { proceed: false, reason: 'cell-budget', remainingMs: 0 })
})
