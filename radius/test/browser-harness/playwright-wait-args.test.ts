import test from 'node:test'
import assert from 'node:assert/strict'

import {
  WAIT_CELL_BUDGET_MARGIN_MS,
  clampWaitToCellBudget,
  normalizeWaitForLoadStateArgs,
} from '../../src/main/features/browser-harness/user-runtime/facades/playwright.ts'

// fork2-250 / dck-0928: 91% of waitForLoadState calls used the object form and
// every timed-out wait cell did. The object fell through as `state = [object]`,
// so the session waited for `load` with the 30 s default while the page had
// been ready all along.
test('waitForLoadState: object form { state, timeout } is honored', () => {
  const parsed = normalizeWaitForLoadStateArgs({ state: 'domcontentloaded', timeout: 7000 }, undefined)
  assert.deepEqual(parsed, { state: 'domcontentloaded', requestedState: 'domcontentloaded', requestedTimeoutMs: 7000 })
})

test('waitForLoadState: object form accepts waitUntil / timeoutMs aliases', () => {
  const parsed = normalizeWaitForLoadStateArgs({ waitUntil: 'load', timeoutMs: 2500 }, undefined)
  assert.deepEqual(parsed, { state: 'load', requestedState: 'load', requestedTimeoutMs: 2500 })
})

test('waitForLoadState: Playwright form (state, { timeout }) still works', () => {
  assert.deepEqual(normalizeWaitForLoadStateArgs('domcontentloaded', { timeout: 4000 }), {
    state: 'domcontentloaded', requestedState: 'domcontentloaded', requestedTimeoutMs: 4000,
  })
  assert.deepEqual(normalizeWaitForLoadStateArgs('load', { timeoutMs: 1200 }), {
    state: 'load', requestedState: 'load', requestedTimeoutMs: 1200,
  })
})

test('waitForLoadState: no arguments defaults to load with no explicit timeout', () => {
  assert.deepEqual(normalizeWaitForLoadStateArgs(undefined, undefined), { state: 'load', requestedState: 'load', requestedTimeoutMs: undefined })
})

test('waitForLoadState: networkidle maps to load, commit maps to domcontentloaded, junk maps to load', () => {
  assert.equal(normalizeWaitForLoadStateArgs('networkidle', {}).state, 'load')
  assert.equal(normalizeWaitForLoadStateArgs({ state: 'networkidle' }, undefined).state, 'load')
  assert.equal(normalizeWaitForLoadStateArgs('commit', {}).state, 'domcontentloaded')
  assert.equal(normalizeWaitForLoadStateArgs(' DOMContentLoaded ', {}).state, 'domcontentloaded')
  assert.equal(normalizeWaitForLoadStateArgs('interactive', {}).state, 'load')
  assert.equal(normalizeWaitForLoadStateArgs(42, {}).state, 'load')
})

test('waitForLoadState: invalid timeouts are ignored, object timeout wins over trailing options', () => {
  assert.equal(normalizeWaitForLoadStateArgs('load', { timeout: -5 }).requestedTimeoutMs, undefined)
  assert.equal(normalizeWaitForLoadStateArgs('load', { timeout: 'soon' }).requestedTimeoutMs, undefined)
  assert.equal(normalizeWaitForLoadStateArgs({ state: 'load', timeout: 900 }, { timeout: 5000 }).requestedTimeoutMs, 900)
  assert.equal(normalizeWaitForLoadStateArgs({ state: 'load' }, { timeout: 5000 }).requestedTimeoutMs, 5000)
})

test('clampWaitToCellBudget: no guard leaves the wait alone', () => {
  assert.deepEqual(clampWaitToCellBudget(30_000, undefined), { timeoutMs: 30_000, clamped: false })
  assert.deepEqual(clampWaitToCellBudget(30_000, Number.NaN), { timeoutMs: 30_000, clamped: false })
})

test('clampWaitToCellBudget: a wait longer than the cell has left is cut to the budget minus margin', () => {
  assert.deepEqual(clampWaitToCellBudget(30_000, 8_000), { timeoutMs: 8_000 - WAIT_CELL_BUDGET_MARGIN_MS, clamped: true })
  assert.deepEqual(clampWaitToCellBudget(7_000, 7_100), { timeoutMs: 7_100 - WAIT_CELL_BUDGET_MARGIN_MS, clamped: true })
})

test('clampWaitToCellBudget: a wait that fits is unchanged; an exhausted budget yields zero', () => {
  assert.deepEqual(clampWaitToCellBudget(2_000, 8_000), { timeoutMs: 2_000, clamped: false })
  assert.deepEqual(clampWaitToCellBudget(2_000, 100), { timeoutMs: 0, clamped: true })
  assert.deepEqual(clampWaitToCellBudget(2_000, 0), { timeoutMs: 0, clamped: true })
})
