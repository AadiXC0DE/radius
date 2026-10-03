import assert from 'node:assert/strict'
import test from 'node:test'
import { TerminalViewOwners } from '../../src/main/lib/terminal/terminal-view-owners.ts'

test('shared terminal leases survive either view closing and release once at the final owner', () => {
  for (const first of ['dock', 'popout']) {
    const owners = new TerminalViewOwners()
    owners.attach('pty', 'dock')
    owners.attach('pty', 'dock')
    owners.attach('pty', 'popout')
    assert.equal(owners.release('pty', 'unknown'), false)
    assert.equal(owners.release('pty', first), false)
    const last = first === 'dock' ? 'popout' : 'dock'
    assert.equal(owners.canRespond('pty', last), true)
    assert.equal(owners.release('pty', last), true)
    assert.equal(owners.release('pty', last), false)
  }
})

test('only the controlling live Ghostty view may answer PTY queries', () => {
  const owners = new TerminalViewOwners()
  owners.attach('a', 'renderer-1:surface-1')
  owners.attach('a', 'renderer-2:surface-1')
  owners.attach('b', 'renderer-3:surface-1')
  assert(owners.canRespond('a', 'renderer-1:surface-1'))
  assert(!owners.canRespond('a', 'renderer-2:surface-1'))
  owners.control('a', 'renderer-2:surface-1')
  assert(!owners.canRespond('a', 'renderer-1:surface-1'))
  assert(owners.canRespond('a', 'renderer-2:surface-1'))
  assert(!owners.canRespond('a', 'renderer-3:surface-1'))
  owners.control('a', 'forged')
  assert(owners.canRespond('a', 'renderer-2:surface-1'))
  owners.clear('a')
  assert(!owners.canRespond('a', 'renderer-2:surface-1'))
  assert(owners.canRespond('b', 'renderer-3:surface-1'))
})
