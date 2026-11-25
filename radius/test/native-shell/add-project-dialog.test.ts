import assert from 'node:assert/strict'
import test from 'node:test'

import type { AddRemoteMachineResult, RemoteMachine, SshHost } from '@sandbox-technologies/radius-cli/machines'

import {
  ADD_PROJECT_POLL_MS,
  runAddProjectDialog,
  statusForFailure,
  terminalCommand,
  type AddProjectChoice,
  type AddProjectDialogDependencies,
} from '../../src/main/features/workspaces/add-project-dialog.ts'
import {
  parseAddProjectDialogEvent,
  type AddProjectDialogEvent,
  type AddProjectDialogRequest,
} from '../../src/shared/workspaces/add-project.ts'

const mini: RemoteMachine = { name: 'mini', target: 'mini', machineId: 'm_1', hostname: 'workstation-mini.local', user: 'devrunner', arch: 'arm64' }
const hosts: SshHost[] = [
  { alias: 'mini', aliases: [], hostname: 'workstation-mini.local', user: 'devrunner', addedAs: 'mini' },
  { alias: 'studio', aliases: ['studio-lan'], hostname: 'studio.local', user: 'michael', addedAs: null },
  { alias: 'jump', aliases: ['bastion'], hostname: null, user: null, addedAs: null },
]

function failure(overrides: Partial<Extract<AddRemoteMachineResult, { ok: false }>>): Extract<AddRemoteMachineResult, { ok: false }> {
  return { ok: false, kind: 'unreachable', message: 'Cannot reach studio: Connection refused', hint: null, command: null, installable: false, ...overrides }
}

/** The card, and the main process's side of it, with nothing real behind either. */
function harness(overrides: Partial<AddProjectDialogDependencies> = {}, options: { shows?: boolean } = {}) {
  const machines: RemoteMachine[] = [mini]
  const requests: AddProjectDialogRequest[] = []
  const added: Array<{ target: string; install?: boolean }> = []
  const timers: Array<{ callback: () => void; ms: number; stopped: boolean }> = []
  let hidden = 0
  let send: (event: AddProjectDialogEvent) => void = () => {}
  let answer: (result: AddRemoteMachineResult) => void = () => {}
  let progress: (message: string) => void = () => {}
  const choice = runAddProjectDialog({
    show: (request, onEvent) => {
      if (options.shows === false) return false
      requests.push(request)
      send = onEvent
      return true
    },
    update: (request) => { requests.push(request); return true },
    hide: () => { hidden += 1 },
  }, {
    listMachines: () => machines,
    listSshHosts: () => hosts,
    addMachine: (request) => {
      added.push({ target: request.target, ...(request.install ? { install: true } : {}) })
      progress = request.onProgress ?? (() => {})
      return new Promise((resolve) => { answer = resolve })
    },
    listFolders: async (machine, path) => path === '~/nope'
      ? { ok: false, message: `There is no folder ~/nope on ${machine} that can be opened.` }
      : { ok: true, path: (path || '~').replace('~', '/Users/devrunner'), names: path ? [] : ['code', 'Desktop'] },
    resolveFolder: async (machine, folder) => folder === '~/missing'
      ? { ok: false, message: `There is no folder /Users/devrunner/missing on ${machine}.` }
      : { ok: true, cwd: folder ? folder.replace('~', '/Users/devrunner') : '/Users/devrunner' },
    savedTargetFor: (target) => (/:\d+$/.test(target) && !target.startsWith('ssh://') ? `ssh://${target}` : target),
    radiusCommand: () => 'radius',
    dark: () => true,
    setInterval: (callback, ms) => { const timer = { callback, ms, stopped: false }; timers.push(timer); return timer },
    clearInterval: (handle) => { (handle as { stopped: boolean }).stopped = true },
    ...overrides,
  })
  const row = (id: string) => requests.at(-1)?.machines.find((machine) => machine.id === id)
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  return { machines, requests, added, timers, choice, row, settle, hidden: () => hidden, send: (event: AddProjectDialogEvent) => send(event), answer: (result: AddRemoteMachineResult) => answer(result), progress: (message: string) => progress(message) }
}

test('the card lists added Macs and ssh hosts, and a folder on this Mac hands over to the folder picker', async () => {
  const { requests, choice, send, hidden } = harness()
  assert.equal(requests.length, 1)
  assert.deepEqual([requests[0].dark, requests[0].source, requests[0].busy, requests[0].folderError, requests[0].machinesNote, requests[0].folders], [true, 'this-mac', false, '', '', null])
  assert.deepEqual(requests[0].machines.map((machine) => [machine.id, machine.name, machine.detail, machine.state, machine.actionLabel, machine.machine]), [
    ['host:mini', 'mini', 'devrunner@workstation-mini.local', 'added', '', 'mini'],
    ['host:studio', 'studio', 'michael@studio.local', 'available', 'Add', ''],
    ['host:jump', 'jump', 'also bastion', 'available', 'Add', ''],
  ])
  send({ action: 'choose-local-folder' })
  assert.deepEqual(await choice, { kind: 'local' })
  assert.equal(hidden(), 1, 'the card is hidden, which also lets its callback go')
  // Nothing after the end is acted on.
  send({ action: 'cancel' })
  assert.equal(hidden(), 1)
})

test('the folder picker for this Mac opens over the card, which is still there when the picker is cancelled', async () => {
  const picked: Array<(path: string | null) => void> = []
  const { requests, choice, send, settle, hidden } = harness({ pickLocalFolder: () => new Promise((resolve) => { picked.push(resolve) }) })
  send({ action: 'choose-local-folder' })
  // Pressed again while the picker is open: one picker.
  send({ action: 'choose-local-folder' })
  assert.equal(picked.length, 1)
  assert.equal(hidden(), 0, 'the card stays behind the picker')

  // Cancelled: nothing is decided, and the card can be used again.
  picked[0](null)
  await settle()
  assert.equal(hidden(), 0)
  send({ action: 'list-folders', machine: 'mini', path: '' })
  await settle()
  assert.equal(requests.at(-1)?.folders?.path, '/Users/devrunner')

  send({ action: 'choose-local-folder' })
  assert.equal(picked.length, 2)
  picked[1]('/Users/me/code/app')
  assert.deepEqual(await choice, { kind: 'local', path: '/Users/me/code/app' } satisfies AddProjectChoice)
  assert.equal(hidden(), 1)

  // The card closed while the picker was open (its window went away): the folder chosen after is not a project.
  const late = harness({ pickLocalFolder: () => new Promise((resolve) => { picked.push(resolve) }) })
  late.send({ action: 'choose-local-folder' })
  late.send({ action: 'cancel' })
  picked[2]('/Users/me/late')
  assert.deepEqual(await late.choice, { kind: 'cancel' })
  // A picker that fails is a picker that chose nothing.
  const broken = harness({ pickLocalFolder: async () => { throw new Error('no window') } })
  broken.send({ action: 'choose-local-folder' })
  await broken.settle()
  assert.equal(broken.hidden(), 0)
})

test('the folders on another Mac are read for the card, and only the last one asked for is shown', async () => {
  const answers: Array<{ path: string; answer: (names: string[] | string) => void }> = []
  const { requests, send, settle, hidden } = harness({
    listFolders: (_machine, path) => new Promise((resolve) => {
      answers.push({ path, answer: (result) => resolve(typeof result === 'string' ? { ok: false, message: result } : { ok: true, path: path || '/Users/devrunner', names: result }) })
    }),
  })
  // The home folder: nothing is known yet, and that is what the card is told.
  send({ action: 'list-folders', machine: 'mini', path: '' })
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'mini', path: '', names: [], loading: true, error: '' })
  answers[0].answer(['code', 'Desktop'])
  await settle()
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'mini', path: '/Users/devrunner', names: ['code', 'Desktop'], loading: false, error: '' })

  // Going somewhere else: what is shown stays until the answer, and a slower answer to an earlier question is dropped.
  send({ action: 'list-folders', machine: 'mini', path: '/Users/devrunner/code' })
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'mini', path: '/Users/devrunner', names: ['code', 'Desktop'], loading: true, error: '' })
  send({ action: 'list-folders', machine: 'mini', path: '/Users/devrunner/Desktop' })
  answers[2].answer(['shots'])
  await settle()
  answers[1].answer(['app'])
  await settle()
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'mini', path: '/Users/devrunner/Desktop', names: ['shots'], loading: false, error: '' })

  // A folder that is not there: said, with what was shown left as it was.
  send({ action: 'list-folders', machine: 'mini', path: '~/nope' })
  answers[3].answer('There is no folder ~/nope on mini that can be opened.')
  await settle()
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'mini', path: '/Users/devrunner/Desktop', names: ['shots'], loading: false, error: 'There is no folder ~/nope on mini that can be opened.' })
  // Another Mac starts from nothing; a Mac that cannot be asked says so.
  send({ action: 'list-folders', machine: 'studio', path: '' })
  assert.deepEqual(requests.at(-1)?.folders, { machine: 'studio', path: '', names: [], loading: true, error: '' })
  assert.equal(hidden(), 0)

  const unreachable = harness({ listFolders: async () => { throw new Error('Could not reach mini: Operation timed out') } })
  unreachable.send({ action: 'list-folders', machine: 'mini', path: '' })
  await unreachable.settle()
  assert.deepEqual(unreachable.requests.at(-1)?.folders, { machine: 'mini', path: '', names: [], loading: false, error: 'Could not reach mini: Operation timed out' })
})

test('cancelling, a window that went away, and a card that cannot be shown', async () => {
  const cancelled = harness()
  cancelled.send({ action: 'cancel' })
  assert.deepEqual(await cancelled.choice, { kind: 'cancel' })

  const gone = new AbortController()
  const choice = runAddProjectDialog({ show: () => true, update: () => true, hide: () => {} }, {
    listMachines: () => [], listSshHosts: () => [], addMachine: async () => failure({}), resolveFolder: async () => ({ ok: true, cwd: '/' }),
    listFolders: async () => ({ ok: true, path: '/', names: [] }),
    savedTargetFor: (target) => target, radiusCommand: () => 'radius', dark: () => false,
  }, gone.signal)
  gone.abort()
  assert.deepEqual(await choice, { kind: 'cancel' })

  // No room for the card: what there was before it, the folder picker.
  assert.deepEqual(await harness({}, { shows: false }).choice, { kind: 'local' })
})

test('the card opens on this Mac unless told otherwise', () => {
  assert.equal(harness().requests[0].source, 'this-mac')
  assert.equal(harness({ initialSource: () => 'other-mac' }).requests[0].source, 'other-mac')
})

test('no Macs and no hosts is said in the list', () => {
  const { requests } = harness({ listMachines: () => [], listSshHosts: () => { throw new Error('unreadable') } })
  assert.deepEqual(requests[0].machines, [])
  assert.match(requests[0].machinesNote, /ssh config lists no hosts/)
})

test('adding a host: working, then added under the same row', async () => {
  const { machines, added, row, send, answer, settle, timers } = harness()
  send({ action: 'add-machine', id: 'host:studio' })
  assert.deepEqual(added, [{ target: 'studio' }])
  assert.deepEqual([row('host:studio')?.state, row('host:studio')?.actionLabel], ['working', ''])
  // A second press while it is being added does nothing.
  send({ action: 'add-machine', id: 'host:studio' })
  assert.equal(added.length, 1)
  // An id the card was never given adds nothing.
  send({ action: 'add-machine', id: 'host:evil; rm -rf' })
  assert.equal(added.length, 1)

  const studio: RemoteMachine = { name: 'studio', target: 'studio', machineId: 'm_2', hostname: 'studio.local', user: 'michael', arch: 'arm64' }
  machines.push(studio)
  answer({ ok: true, machine: studio, alreadyAdded: false, installedVersion: null })
  await settle()
  assert.deepEqual([row('host:studio')?.state, row('host:studio')?.machine, row('host:studio')?.actionLabel], ['added', 'studio', ''])
  assert.equal(timers.length, 0, 'nothing to wait for')
})

test('what ssh needs a person for is the line to run in a terminal, and the list is watched until it is done there', async () => {
  const { machines, row, send, answer, settle, timers, requests, choice } = harness({ radiusCommand: () => "'/Applications/Radius.app/Contents/Resources/cli/radius'" })
  send({ action: 'add-machine', id: 'host:studio' })
  answer(failure({ kind: 'needs_login', message: 'studio wants a login typed by a person (a password, a passphrase or a code)', command: 'radius machine add studio' }))
  await settle()
  assert.deepEqual(
    [row('host:studio')?.state, row('host:studio')?.command, row('host:studio')?.actionLabel],
    ['needs-terminal', "'/Applications/Radius.app/Contents/Resources/cli/radius' machine add studio", 'Try Again'],
  )
  assert.match(row('host:studio')?.message ?? '', /typed by a person.*\. Run this in a terminal, then come back:$/)
  assert.deepEqual(timers.map((timer) => [timer.ms, timer.stopped]), [[ADD_PROJECT_POLL_MS, false]])

  // Nothing yet: the row stays as it is, and one watch is enough.
  const before = requests.length
  timers[0].callback()
  assert.equal(requests.length, before + 1)
  assert.equal(row('host:studio')?.state, 'needs-terminal')
  assert.equal(timers.length, 1)

  // The terminal finished: the Mac is in the list of machines, and the row says so without a press.
  machines.push({ name: 'studio', target: 'studio', machineId: 'm_2', hostname: 'studio.local', user: 'michael', arch: 'arm64' })
  timers[0].callback()
  assert.deepEqual([row('host:studio')?.state, row('host:studio')?.command, row('host:studio')?.machine], ['added', '', 'studio'])
  assert.equal(timers[0].stopped, true, 'nothing left to watch for')

  // Closing the card while a watch is on stops it.
  const waiting = harness()
  waiting.send({ action: 'add-machine', id: 'host:jump' })
  waiting.answer(failure({ kind: 'host_key_unknown', message: 'ssh has not met jump before', command: 'radius machine add jump' }))
  await waiting.settle()
  assert.equal(waiting.timers[0].stopped, false)
  waiting.send({ action: 'cancel' })
  assert.equal(waiting.timers[0].stopped, true)
  send({ action: 'cancel' })
  await choice
})

test('a Mac with no Radius is asked about with a button, and the next press installs it', async () => {
  const { added, row, send, answer, progress, settle, machines } = harness()
  send({ action: 'add-machine', id: 'host:studio' })
  answer(failure({ kind: 'radius_missing', message: 'Radius is not installed on studio', installable: true }))
  await settle()
  assert.deepEqual([row('host:studio')?.state, row('host:studio')?.actionLabel, row('host:studio')?.command], ['needs-install', 'Install Radius', ''])
  assert.match(row('host:studio')?.message ?? '', /^Radius is not installed on studio\. Installing it downloads about 320 MB there\.$/)

  send({ action: 'add-machine', id: 'host:studio' })
  assert.deepEqual(added.at(-1), { target: 'studio', install: true })
  assert.deepEqual([row('host:studio')?.state, row('host:studio')?.message], ['working', 'Installing Radius on studio…'])
  progress('studio now has Radius 0.1.102')
  assert.equal(row('host:studio')?.message, 'studio now has Radius 0.1.102.')
  const studio: RemoteMachine = { name: 'studio', target: 'studio', machineId: 'm_2', hostname: 'studio.local', user: 'michael', arch: 'arm64' }
  machines.push(studio)
  answer({ ok: true, machine: studio, alreadyAdded: false, installedVersion: '0.1.102' })
  await settle()
  assert.equal(row('host:studio')?.state, 'added')

  // One too old to pair with is the same question, worded as an update.
  assert.equal(statusForFailure(failure({ kind: 'incompatible', message: 'studio has a Radius too old to pair with', installable: true }), 'radius').actionLabel, 'Update Radius')
})

test('other failures say why, with the hint, and offer another try only where one could help', () => {
  const refused = statusForFailure(failure({ hint: 'Check that `ssh studio` connects.' }), 'radius')
  assert.deepEqual(refused, { state: 'failed', message: 'Cannot reach studio: Connection refused. Check that `ssh studio` connects.', command: '', actionLabel: 'Try Again' })
  for (const kind of ['is_this_machine', 'already_added', 'unsupported_platform'] as const) {
    assert.equal(statusForFailure(failure({ kind, message: 'studio is this Mac' }), 'radius').actionLabel, '', kind)
  }
  assert.equal(terminalCommand('radius machine add studio --install', "'/x y/radius'"), "'/x y/radius' machine add studio --install")
  assert.equal(terminalCommand('amika auth login', "'/x y/radius'"), 'amika auth login')
})

test('a typed destination gets a row of its own, also when ssh writes it another way', async () => {
  const { machines, added, row, send, answer, settle, requests } = harness()
  send({ action: 'add-target', target: 'me@desk.local:2222' })
  assert.deepEqual(added, [{ target: 'me@desk.local:2222' }])
  assert.deepEqual([row('target:me@desk.local:2222')?.name, row('target:me@desk.local:2222')?.state], ['me@desk.local:2222', 'working'])
  const desk: RemoteMachine = { name: 'desk', target: 'ssh://me@desk.local:2222', machineId: 'm_3', hostname: 'desk.local', user: 'me', arch: 'arm64' }
  machines.push(desk)
  answer({ ok: true, machine: desk, alreadyAdded: false, installedVersion: null })
  await settle()
  assert.deepEqual(
    [row('target:me@desk.local:2222')?.state, row('target:me@desk.local:2222')?.name, row('target:me@desk.local:2222')?.machine, row('target:me@desk.local:2222')?.detail],
    ['added', 'desk', 'desk', 'me@desk.local'],
  )
  assert.equal(requests.at(-1)?.machines.filter((machine) => machine.machine === 'desk').length, 1, 'listed once')

  // The same when it was a terminal that added it: the row is found by how the destination is saved,
  // so it stops waiting, and the list is no longer watched.
  const waiting = harness()
  waiting.send({ action: 'add-target', target: 'me@lab.local:2200' })
  waiting.answer(failure({ kind: 'needs_login', message: 'me@lab.local:2200 wants a login typed by a person', command: "radius machine add 'me@lab.local:2200'" }))
  await waiting.settle()
  assert.equal(waiting.row('target:me@lab.local:2200')?.state, 'needs-terminal')
  assert.equal(waiting.timers[0].stopped, false)
  waiting.machines.push({ name: 'lab', target: 'ssh://me@lab.local:2200', machineId: 'm_4', hostname: 'lab.local', user: 'me', arch: 'arm64' })
  waiting.timers[0].callback()
  assert.deepEqual([waiting.row('target:me@lab.local:2200')?.state, waiting.row('target:me@lab.local:2200')?.machine], ['added', 'lab'])
  assert.equal(waiting.requests.at(-1)?.machines.filter((machine) => machine.machine === 'lab').length, 1, 'listed once')
  assert.equal(waiting.timers[0].stopped, true)
  // A rule for saving that cannot read what was typed leaves it as typed.
  const unreadable = harness({ savedTargetFor: () => { throw new Error('unreadable') } })
  unreadable.send({ action: 'add-target', target: 'me@odd' })
  assert.equal(unreadable.row('target:me@odd')?.state, 'working')

  // Typing the name of a host that is already in the list uses that host's row.
  send({ action: 'add-target', target: 'studio' })
  assert.equal(row('host:studio')?.state, 'working')
  assert.equal(row('target:studio'), undefined)
})

test('a project on another Mac: the folder is checked there, and what is wrong with it is said on the card', async () => {
  const { requests, choice, send, settle, hidden } = harness()
  send({ action: 'add-remote-project', machine: 'mini', folder: '~/missing' })
  assert.deepEqual([requests.at(-1)?.busy, requests.at(-1)?.folderError], [true, ''])
  // Pressed again while it is being checked: one check.
  send({ action: 'add-remote-project', machine: 'mini', folder: '~/missing' })
  await settle()
  assert.deepEqual([requests.at(-1)?.busy, requests.at(-1)?.folderError], [false, 'There is no folder /Users/devrunner/missing on mini.'])
  assert.equal(hidden(), 0, 'the card stays for another try')

  send({ action: 'add-remote-project', machine: 'mini', folder: '~/code/app' })
  assert.deepEqual(await choice, { kind: 'remote', host: 'mini', cwd: '/Users/devrunner/code/app' } satisfies AddProjectChoice)
  assert.equal(hidden(), 1)

  // No folder named: that Mac's home folder. A Mac that cannot be asked says so.
  const home = harness()
  home.send({ action: 'add-remote-project', machine: 'mini', folder: '' })
  assert.deepEqual(await home.choice, { kind: 'remote', host: 'mini', cwd: '/Users/devrunner' })
  const unreachable = harness({ resolveFolder: async () => { throw new Error('Could not reach mini: Operation timed out') } })
  unreachable.send({ action: 'add-remote-project', machine: 'mini', folder: '' })
  await unreachable.settle()
  assert.equal(unreachable.requests.at(-1)?.folderError, 'Could not reach mini: Operation timed out')
})

test('what the card reports is read strictly: anything else is a cancel', () => {
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"choose-local-folder"}'), { action: 'choose-local-folder' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"add-machine","id":"host:studio"}'), { action: 'add-machine', id: 'host:studio' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"add-target","target":" me@host "}'), { action: 'add-target', target: 'me@host' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"add-remote-project","machine":"mini","folder":" ~/app "}'), { action: 'add-remote-project', machine: 'mini', folder: '~/app' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"list-folders","machine":"mini","path":" /Users/dev "}'), { action: 'list-folders', machine: 'mini', path: '/Users/dev' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"list-folders","machine":"mini"}'), { action: 'list-folders', machine: 'mini', path: '' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"list-folders","path":"/"}'), { action: 'cancel' })
  assert.deepEqual(parseAddProjectDialogEvent('{"action":"add-remote-project","machine":"mini"}'), { action: 'add-remote-project', machine: 'mini', folder: '' })
  for (const bad of ['', 'null', '{"action":"add-machine"}', '{"action":"add-target","target":"  "}', '{"action":"add-remote-project","folder":"x"}', '{"action":"launch"}', 'not json']) {
    assert.deepEqual(parseAddProjectDialogEvent(bad), { action: 'cancel' }, bad)
  }
})
