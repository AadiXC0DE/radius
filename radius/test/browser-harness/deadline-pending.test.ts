import test from 'node:test'
import assert from 'node:assert/strict'
import { describePendingAtDeadline } from '../../src/main/features/browser-harness/user-runtime/deadline-pending.ts'

const pending = (method: string, startedAtMs: number) => ({ method, status: 'pending' as const, startedAtMs })
const returned = (method: string, startedAtMs: number) => ({ method, status: 'returned' as const, startedAtMs })

test('a cell with no harness call in flight was waiting on its own script', () => {
  assert.deepEqual(describePendingAtDeadline([], 1_000), { pending: 'script', pendingMs: 0 })
  assert.deepEqual(
    describePendingAtDeadline([returned('tab.goto', 100), { method: 'tab.click', status: 'threw', startedAtMs: 200 }], 1_000),
    { pending: 'script', pendingMs: 0 },
  )
})

test('the pending call is reported as a category and an age, never as its method path', () => {
  for (const [method, kind] of [
    ['tab.goto', 'navigation'],
    ['tab.reload', 'navigation'],
    ['playwright.waitForLoadState', 'navigation'],
    ['radiuswright.getByRole(["button",{"name":"Private name"}]).click', 'action'],
    ['radiuswright.locator(["#secret"]).fill', 'action'],
    ['radiuswright.locator(["#secret"]).waitFor', 'wait'],
    ['playwright.waitForSelector', 'wait'],
    ['verify.expectVisible', 'wait'],
    ['tab.ax.get', 'observation'],
    ['tab.screenshot', 'observation'],
    ['radiuswright.locator(["#secret"]).innerText', 'other'],
    ['tab.evaluate', 'other'],
  ] as const) {
    const described = describePendingAtDeadline([pending(method, 400)], 1_000)
    assert.deepEqual(described, { pending: kind, pendingMs: 600 }, method)
    assert.doesNotMatch(JSON.stringify(described), /secret|Private/)
  }
})

test('with concurrent calls the oldest one still in flight is the one that held the cell', () => {
  assert.deepEqual(describePendingAtDeadline([
    returned('tab.goto', 0),
    pending('tab.ax.get', 700),
    pending('radiuswright.locator(["a"]).click', 300),
    pending('playwright.waitForSelector', 900),
  ], 1_000), { pending: 'action', pendingMs: 700 })
})

test('a clock that moved backwards never yields a negative age', () => {
  assert.deepEqual(describePendingAtDeadline([pending('tab.goto', 2_000)], 1_000), { pending: 'navigation', pendingMs: 0 })
})
