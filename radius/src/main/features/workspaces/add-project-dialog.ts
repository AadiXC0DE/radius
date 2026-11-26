import type { AddRemoteMachineResult, RemoteMachine, SshHost } from '@sandbox-technologies/radius-cli/machines'

import type {
  AddProjectDialogChosenFolder,
  AddProjectDialogComputerKind,
  AddProjectDialogEvent,
  AddProjectDialogFolders,
  AddProjectDialogMachine,
  AddProjectDialogRequest,
} from '@shared/workspaces/add-project'
import { guessComputerKind } from '@shared/workspaces/add-project'

/**
 * What the "add a project" card does, apart from drawing itself: the list of
 * the person's Macs and ssh hosts, adding one of them, reading the folders on
 * one so a folder can be chosen there, and checking the folder that is.
 *
 * Choosing a folder does not make the project: the folder is shown on the card,
 * where the project can be named, and Create Project makes it. With a name and
 * no folder the project gets a new folder of Radius's own. The card stays up
 * while the folder picker for this Mac is open, and is still there when the
 * picker is cancelled.
 *
 * Adding a Mac never asks a question here. What ssh needs a person for (a
 * password, a new host key) is shown as the line to run in a terminal, and the
 * list is looked at again every few seconds until that Mac has been added
 * there. Installing Radius on a Mac that has none is a button, not a terminal.
 */

/**
 * Where the project is to be: a folder on this Mac (`path` when it was chosen
 * on the card; without it the card could not be shown and the folder picker is
 * still to come), a Mac and folder for another, a new folder for a project
 * that was only named, or nowhere. `name` is what the person called it, when
 * they did.
 */
export type AddProjectChoice =
  | { kind: 'local'; path?: string; name?: string }
  | { kind: 'remote'; host: string; cwd: string; name?: string }
  | { kind: 'new'; name: string }
  | { kind: 'cancel' }

/** The card itself. `show` is false when it could not be shown. */
export interface AddProjectDialogPresenter {
  show: (request: AddProjectDialogRequest, onEvent: (event: AddProjectDialogEvent) => void) => boolean
  update: (request: AddProjectDialogRequest) => boolean
  hide: () => void
}

export interface AddProjectDialogDependencies {
  /** Macs added to this one. */
  listMachines: () => RemoteMachine[]
  /** Hosts named in the person's ssh config. */
  listSshHosts: () => SshHost[]
  addMachine: (options: { target: string; install?: boolean; onProgress?: (message: string) => void }) => Promise<AddRemoteMachineResult>
  /** The folder a project would work in on an added Mac, or why it cannot be that one. */
  resolveFolder: (machine: string, folder: string) => Promise<{ ok: true; cwd: string } | { ok: false; message: string }>
  /** The folders in a folder on an added Mac, with the folder as it is really named there; an empty path is its home folder. */
  listFolders: (machine: string, path: string) => Promise<{ ok: true; path: string; names: string[] } | { ok: false; message: string }>
  /** The folder picker for this Mac, shown over the card: the folder chosen, or null. Without it the card closes first. */
  pickLocalFolder?: () => Promise<string | null>
  /** What kind of Mac this one is, if that is known now. Never waits. */
  thisMacKind?: () => AddProjectDialogComputerKind | null
  /** What kind of Mac an added one is, if that Mac has said; until then it is guessed from its names. Never waits. */
  machineKind?: (machine: RemoteMachine) => AddProjectDialogComputerKind | null
  /** Asks this Mac and the added ones what kind they are, and calls back each time one has answered. */
  learnComputerKinds?: (machines: RemoteMachine[], onLearned: () => void) => void
  /** A destination as a machine added through it is saved (`host:22` is saved as `ssh://host:22`). */
  savedTargetFor: (target: string) => string
  /** How the `radius` command is written in a line the person copies into a terminal. */
  radiusCommand: () => string
  dark: () => boolean
  /** Which of the two the card opens on; this Mac when not given. */
  initialSource?: () => AddProjectDialogRequest['source']
  /** Replaced in tests. */
  setInterval?: (callback: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}

/** How often the list is looked at again while a Mac is being added from a terminal. */
export const ADD_PROJECT_POLL_MS = 3_000

const NO_HOSTS_NOTE = 'Your ssh config lists no hosts. Type how ssh reaches a Mac below.'

type RowStatus = Pick<AddProjectDialogMachine, 'state' | 'message' | 'command' | 'actionLabel'> & {
  /** The next press of the row's button installs Radius there. */
  install?: boolean
}

function reachedAs(user: string | null, hostname: string | null, aliases: readonly string[] = []): string {
  const where = [user, hostname].filter(Boolean).join('@')
  return where || (aliases.length > 0 ? `also ${aliases.join(', ')}` : '')
}

/** `radius machine add x` as the person can run it: the command spelled the way this Mac has it. */
export function terminalCommand(command: string, radiusCommand: string): string {
  return command.startsWith('radius ') ? `${radiusCommand}${command.slice('radius'.length)}` : command
}

function sentence(text: string): string {
  const trimmed = text.trim()
  return /[.!?:]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

/** What a row says after an add that did not go through, and what its button does next. */
export function statusForFailure(result: Extract<AddRemoteMachineResult, { ok: false }>, radiusCommand: string): RowStatus {
  if (result.installable) {
    return {
      state: 'needs-install',
      message: `${sentence(result.message)} Installing it downloads about 320 MB there.`,
      command: '',
      actionLabel: result.kind === 'incompatible' ? 'Update Radius' : 'Install Radius',
      install: true,
    }
  }
  if (result.command) {
    return {
      state: 'needs-terminal',
      message: `${sentence(result.message)} Run this in a terminal, then come back:`,
      command: terminalCommand(result.command, radiusCommand),
      actionLabel: 'Try Again',
    }
  }
  // Trying again cannot change that it is this Mac, or one that is already here under another name.
  const final = result.kind === 'is_this_machine' || result.kind === 'already_added' || result.kind === 'unsupported_platform'
  return {
    state: 'failed',
    message: [sentence(result.message), result.hint ? sentence(result.hint) : ''].filter(Boolean).join(' '),
    command: '',
    actionLabel: final ? '' : 'Try Again',
  }
}

/**
 * Shows the card and resolves with what the person chose. The card is hidden
 * by the time this resolves. Where the card cannot be shown, the choice is a
 * folder on this Mac, as it was before there was a card.
 */
export function runAddProjectDialog(
  presenter: AddProjectDialogPresenter,
  dependencies: AddProjectDialogDependencies,
  /** Ends it as a cancel: the window that asked is gone. */
  signal?: AbortSignal,
): Promise<AddProjectChoice> {
  const startInterval = dependencies.setInterval ?? ((callback, ms) => setInterval(callback, ms))
  const stopInterval = dependencies.clearInterval ?? ((handle) => clearInterval(handle as NodeJS.Timeout))

  /** What is being said about a row, by its id, on top of what the lists say. */
  const statuses = new Map<string, RowStatus>()
  /** Destinations the person typed, in the order they typed them. */
  const typedTargets: string[] = []
  /** The ssh destination each row adds. */
  const targets = new Map<string, string>()
  let folderError = ''
  let busy = false
  /** What was last read of another Mac's folders. */
  let folders: AddProjectDialogFolders | null = null
  /** Counts the folder readings asked for: only the last one's answer is shown. */
  let listing = 0
  /** What has been read of each folder while the card is up, by Mac and by every path it was asked for or answered as. */
  const read = new Map<string, { path: string; names: string[] }>()
  /** The folder picker for this Mac is open. */
  let picking = false
  /** The folder that has been chosen for the project. */
  let chosen: AddProjectDialogChosenFolder | null = null
  let finished = false
  let poll: unknown = null

  function savedTarget(target: string): string {
    try {
      return dependencies.savedTargetFor(target)
    } catch {
      return target
    }
  }

  function rows(): AddProjectDialogMachine[] {
    targets.clear()
    const machines = safely(dependencies.listMachines, [])
    const hosts = safely(dependencies.listSshHosts, [])
    const byTarget = new Map(machines.map((machine) => [machine.target, machine]))
    const listed: AddProjectDialogMachine[] = []
    const shown = new Set<string>()

    const kindOf = (machine: RemoteMachine, names: ReadonlyArray<string | null>): AddProjectDialogComputerKind =>
      safely(() => dependencies.machineKind?.(machine) ?? null, null) ?? guessComputerKind([machine.hostname, machine.name, ...names])
    const row = (id: string, target: string, name: string, detail: string, names: ReadonlyArray<string | null>): void => {
      targets.set(id, target)
      // Matched the way it is saved, so a Mac added from a terminal is found however its destination was typed.
      const machine = byTarget.get(target) ?? byTarget.get(savedTarget(target))
      if (machine) {
        shown.add(machine.name)
        // It is added: whatever was being said about adding it is over.
        statuses.delete(id)
        listed.push({ id, name: machine.name, kind: kindOf(machine, names), detail: reachedAs(machine.user, machine.hostname) || detail, state: 'added', message: '', command: '', actionLabel: '', machine: machine.name })
        return
      }
      const status = statuses.get(id)
      listed.push({
        id, name, detail,
        kind: guessComputerKind(names),
        state: status?.state ?? 'available',
        message: status?.message ?? '',
        command: status?.command ?? '',
        actionLabel: status ? status.actionLabel : 'Add',
        machine: '',
      })
    }

    for (const host of hosts) row(`host:${host.alias}`, host.alias, host.alias, reachedAs(host.user, host.hostname, host.aliases), [host.hostname, host.alias, ...host.aliases])
    for (const target of typedTargets) {
      if (hosts.some((host) => host.alias === target)) continue
      row(`target:${target}`, target, target, '', [target])
    }
    // Macs added some other way (a typed destination, an Amika rig) come first: they are ready to use.
    const others = machines.filter((machine) => !shown.has(machine.name)).map((machine): AddProjectDialogMachine => ({
      id: `machine:${machine.name}`,
      name: machine.name,
      kind: kindOf(machine, []),
      detail: reachedAs(machine.user, machine.hostname),
      state: 'added',
      message: '',
      command: '',
      actionLabel: '',
      machine: machine.name,
    }))
    return [...others, ...listed]
  }

  function request(): AddProjectDialogRequest {
    const machines = rows()
    return {
      dark: dependencies.dark(),
      thisMacKind: safely(() => dependencies.thisMacKind?.() ?? null, null) ?? 'laptop',
      // Read by the card when it opens only: later it is wherever the person put it.
      source: dependencies.initialSource?.() ?? 'this-mac',
      machines,
      machinesNote: machines.length === 0 ? NO_HOSTS_NOTE : '',
      folders,
      chosen,
      picking,
      folderError,
      busy,
    }
  }

  function refresh(): void {
    if (finished) return
    presenter.update(request())
    // Looked at again only while a terminal may be adding a Mac.
    const waiting = [...statuses.values()].some((status) => status.state === 'needs-terminal')
    if (waiting && poll === null) poll = startInterval(refresh, ADD_PROJECT_POLL_MS)
    if (!waiting && poll !== null) {
      stopInterval(poll)
      poll = null
    }
  }

  return new Promise<AddProjectChoice>((resolve) => {
    const finish = (choice: AddProjectChoice): void => {
      if (finished) return
      finished = true
      if (poll !== null) stopInterval(poll)
      poll = null
      // Also lets go of the card's callback when the card closed itself.
      presenter.hide()
      resolve(choice)
    }

    const add = async (id: string, target: string): Promise<void> => {
      const current = statuses.get(id)
      if (current?.state === 'working') return
      const install = current?.install === true
      statuses.set(id, {
        state: 'working',
        message: install ? `Installing Radius on ${target}…` : '',
        command: '',
        actionLabel: '',
      })
      refresh()
      let result: AddRemoteMachineResult
      try {
        result = await dependencies.addMachine({
          target,
          ...(install ? { install: true } : {}),
          onProgress: (message) => {
            if (finished || statuses.get(id)?.state !== 'working') return
            statuses.set(id, { state: 'working', message: sentence(message), command: '', actionLabel: '' })
            refresh()
          },
        })
      } catch (error) {
        result = { ok: false, kind: 'failed', message: error instanceof Error ? error.message : String(error), hint: null, command: null, installable: false }
      }
      if (finished) return
      if (result.ok) statuses.delete(id)
      else statuses.set(id, statusForFailure(result, dependencies.radiusCommand()))
      refresh()
    }

    const chooseRemoteFolder = async (machine: string, folder: string): Promise<void> => {
      if (busy || picking) return
      busy = true
      folderError = ''
      refresh()
      let resolved: Awaited<ReturnType<AddProjectDialogDependencies['resolveFolder']>>
      try {
        resolved = await dependencies.resolveFolder(machine, folder)
      } catch (error) {
        resolved = { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
      if (finished) return
      busy = false
      if (resolved.ok) chosen = { machine, path: resolved.cwd }
      else folderError = resolved.message
      refresh()
    }

    const createProject = (name: string): void => {
      // Nothing is made while a folder is still being chosen or checked.
      if (busy || picking) return
      const named = name ? { name } : {}
      if (chosen) finish(chosen.machine ? { kind: 'remote', host: chosen.machine, cwd: chosen.path, ...named } : { kind: 'local', path: chosen.path, ...named })
      else if (name) finish({ kind: 'new', name })
    }

    const chooseLocalFolder = async (pick: () => Promise<string | null>): Promise<void> => {
      if (picking || busy) return
      picking = true
      // Said at once: the picker takes a moment to come up, and the button should not look dead meanwhile.
      refresh()
      let path: string | null
      try {
        path = await pick()
      } catch {
        path = null
      }
      picking = false
      if (finished) return
      // Cancelling the picker is not cancelling the card: it is still up, to choose again or another Mac.
      if (path) chosen = { machine: '', path }
      refresh()
    }

    const listFolders = async (machine: string, path: string): Promise<void> => {
      const turn = ++listing
      const shown = folders?.machine === machine ? folders : null
      // A folder that was read before is shown at once, and read again behind it: going back up is not a wait.
      const known = read.get(`${machine}\0${path}`)
      folders = known
        ? { machine, path: known.path, names: known.names, loading: false, error: '' }
        : { machine, path: shown?.path ?? '', names: shown?.names ?? [], loading: true, error: '' }
      folderError = ''
      refresh()
      let listed: Awaited<ReturnType<AddProjectDialogDependencies['listFolders']>>
      try {
        listed = await dependencies.listFolders(machine, path)
      } catch (error) {
        listed = { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
      if (finished) return
      if (listed.ok) {
        const answer = { path: listed.path, names: listed.names }
        read.set(`${machine}\0${path}`, answer)
        read.set(`${machine}\0${listed.path}`, answer)
      } else {
        read.delete(`${machine}\0${path}`)
      }
      // A slower answer to an earlier question is not shown over a later one.
      if (turn !== listing) return
      const same = known && listed.ok && known.path === listed.path
        && known.names.length === listed.names.length && known.names.every((name, index) => name === listed.names[index])
      // Read again and found as it was: nothing to draw again.
      if (same) return
      folders = listed.ok
        ? { machine, path: listed.path, names: listed.names, loading: false, error: '' }
        // What was shown stays, with why the folder asked for is not.
        : { machine, path: (known ? shown?.path : folders?.path) ?? '', names: (known ? shown?.names : folders?.names) ?? [], loading: false, error: listed.message }
      refresh()
    }

    const onEvent = (event: AddProjectDialogEvent): void => {
      if (finished) return
      switch (event.action) {
        case 'cancel':
          finish({ kind: 'cancel' })
          return
        case 'choose-local-folder':
          if (dependencies.pickLocalFolder) void chooseLocalFolder(dependencies.pickLocalFolder)
          else finish({ kind: 'local' })
          return
        case 'list-folders':
          void listFolders(event.machine, event.path)
          return
        case 'add-machine': {
          // Read from the list as it was last shown: an id the card did not get from here adds nothing.
          const target = targets.get(event.id)
          if (target) void add(event.id, target)
          return
        }
        case 'add-target': {
          const target = event.target
          const host = safely(dependencies.listSshHosts, []).find((entry) => entry.alias === target)
          if (!host && !typedTargets.includes(target)) typedTargets.push(target)
          const id = host ? `host:${target}` : `target:${target}`
          targets.set(id, target)
          void add(id, target)
          return
        }
        case 'choose-remote-folder':
          void chooseRemoteFolder(event.machine, event.folder)
          return
        case 'clear-folder':
          if (busy || picking) return
          chosen = null
          folderError = ''
          refresh()
          return
        case 'create-project':
          createProject(event.name)
          return
      }
    }

    signal?.addEventListener('abort', () => finish({ kind: 'cancel' }), { once: true })
    if (signal?.aborted) {
      finish({ kind: 'cancel' })
      return
    }
    // A card that cannot be shown (a window too small for it) leaves what there was before it: the folder picker.
    if (!presenter.show(request(), onEvent)) {
      finish({ kind: 'local' })
      return
    }
    try {
      dependencies.learnComputerKinds?.(safely(dependencies.listMachines, []), refresh)
    } catch {
      // The pictures stay as guessed.
    }
  })
}

function safely<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}
