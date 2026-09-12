const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inventory, compare } = require('../../scripts/audit-profile-contract-coverage.cjs');

function snapshot(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-ledger-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fixture.ts');
  fs.writeFileSync(file, text);
  return inventory(file);
}

test('ledger counts assertions after failures and inside loops as static expressions', t => {
  const result = snapshot(t, `test('owner', { timeout: 100 }, () => {
    assert(false); for (const n of [1, 2]) assert.equal(n, 1); assertIncludes(source, 'later');
  });`);
  assert.equal(result.tests[0].assertions.length, 3);
});

test('ledger preserves duplicate assertions and reports missing and added tests', t => {
  const before = snapshot(t, `test('a', () => { assert.ok(x); assert.ok(x); }); test('b', () => {});`);
  const after = snapshot(t, `test('a', () => { assert.ok(x); }); test('c', () => { assert.ok(y); });`);
  const result = compare(before, after);
  assert.equal(result.summary.retained, 1);
  assert.equal(result.summary.removedOrReplaced, 1);
  assert.equal(result.summary.added, 1);
  assert.deepEqual(result.summary.missingTests, ['b']);
  assert.deepEqual(result.summary.addedTests, ['c']);
});

test('ledger flags extraction scope changes even with identical assertion text', t => {
  const before = snapshot(t, `test('a', () => { const source = read('old.cc'); assert.ok(source); });`);
  const after = snapshot(t, `test('a', () => { const source = read('new.cc'); assert.ok(source); });`);
  const result = compare(before, after);
  assert.equal(result.summary.retained, 1);
  assert.equal(result.changes[0].callbackChanged, true);
});

test('ledger ignores formatting and comments but not literal or predicate changes', t => {
  const before = snapshot(t, `test('a',()=>{assert.equal(x, 'a b');});`);
  const formatted = snapshot(t, `test('a', () => { /* note */ assert.equal(x, 'a b'); });`);
  const changed = snapshot(t, `test('a',()=>{assert.notEqual(x, 'ab');});`);
  assert.equal(compare(before, formatted).changes[0].callbackChanged, false);
  assert.equal(compare(before, changed).summary.removedOrReplaced, 1);
});

test('ledger fails closed on invalid syntax, duplicate names and opaque callbacks', t => {
  assert.throws(() => snapshot(t, `test('a', () => {`), /invalid TypeScript/);
  assert.throws(() => snapshot(t, `test('a', () => {}); test('a', () => {});`), /duplicate/);
  assert.throws(() => snapshot(t, `test('a', callback);`), /statically inspectable/);
});
