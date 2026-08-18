import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import {
  HELPER_FACTORY_SOURCE,
  HELPER_INSTALL_SOURCE,
  RADIUS_HELPER_KEY,
} from '../../src/main/features/browser-harness/page-session/helper-source.ts'

// The engine ships by stringifying browserPageHelperFactory and evaluating it in
// an isolated world. These guards catch the classic failure modes: a closure ref
// that doesn't survive .toString(), or a syntax error that would only surface in
// the page at runtime.

test('HELPER_FACTORY_SOURCE is a parseable function expression', () => {
  assert.equal(typeof HELPER_FACTORY_SOURCE, 'string')
  assert.match(HELPER_FACTORY_SOURCE, /^\(/)
  // Throws SyntaxError if the stringified factory is not valid JS.
  const factory = runInNewContext(HELPER_FACTORY_SOURCE, {})
  assert.equal(typeof factory, 'function')
})

test('HELPER_INSTALL_SOURCE installs the helper into a bare globalThis', () => {
  const context: Record<string, unknown> = {}
  context.globalThis = context
  // The test compiler (esbuild/tsx, keepNames) wraps inner functions in a
  // module-scope __name() helper that isn't captured by Function.prototype
  // .toString(); the production build provides it. Shim it so the test exercises
  // the factory's own self-containment, not the bundler's helper.
  context.__name = (fn: unknown) => fn
  runInNewContext(HELPER_INSTALL_SOURCE, context)
  const helper = context[RADIUS_HELPER_KEY] as Record<string, unknown> | undefined
  assert.ok(helper, 'helper global was installed')
  assert.equal(typeof helper.performLocatorAction, 'function')
  assert.equal(typeof helper.performLocatorPrep, 'function')
})

test('the stringified factory carries the ported semantics and settle loop', () => {
  // Behavioural cross-checks live in the dedicated suites; here just assert the
  // sources made it into the shipped string (catches accidental tree-shaking or
  // a rename that breaks the inlined copy).
  for (const token of ['computeVisible', 'elementState', 'runSettleLoop', 'isFatalPrepError', 'performLocatorActionable']) {
    assert.ok(HELPER_FACTORY_SOURCE.includes(token), `factory source is missing ${token}`)
  }
})
