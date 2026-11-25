/**
 * Adding a project from the sidebar: a folder on this Mac, or a folder on one
 * of the person's other Macs. The card that asks is native
 * (`RadiusNativeAddProjectDialog.swift`); what it shows and reports is here.
 */
export const ADD_PROJECT_CHOOSE_CHANNEL = 'browser-shell:workspaces:choose-project'

/**
 * The folder the project is on this Mac. For a project on another Mac that is
 * the folder standing for it here, and `label` says how to name the project.
 */
export type BrowserShellChooseProjectResponse =
  | { success: true; path: string; label?: string }
  | { success: false; path: null }

export type AddProjectDialogSource = 'this-mac' | 'other-mac'

export type AddProjectDialogMachineState =
  /** One of this Mac's machines: it can be picked for the project. */
  | 'added'
  /** A host from the ssh config that has not been added. */
  | 'available'
  /** Being added, or having Radius installed on it. */
  | 'working'
  /** ssh needs a person: `command` is the line to run in a terminal. */
  | 'needs-terminal'
  /** Radius is missing there, or too old: the button installs it. */
  | 'needs-install'
  | 'failed'

export interface AddProjectDialogMachine {
  id: string
  name: string
  /** How it is reached, for reading: `user@host`. */
  detail: string
  state: AddProjectDialogMachineState
  message: string
  command: string
  /** The row's button; empty for none. */
  actionLabel: string
  /** The machine's name once it is added. */
  machine: string
}

/** The folders in one folder on another Mac, for choosing the project's folder there. */
export interface AddProjectDialogFolders {
  /** The Mac being looked at, by the name it was added under. */
  machine: string
  /** The folder as it is really named there: no links, no `..`. Empty until the first answer. */
  path: string
  /** The folders in it, hidden ones left out. */
  names: string[]
  /** Another folder is being read: `path` and `names` are still the last one's. */
  loading: boolean
  /** Why the folder that was asked for could not be read. */
  error: string
}

export interface AddProjectDialogRequest {
  dark: boolean
  /**
   * What the card opens on: a folder on this Mac, or on the first of the
   * person's other Macs (adding one, when there is none yet).
   */
  source: AddProjectDialogSource
  /** The person's Macs (`added`), and the ssh hosts and typed destinations that could become one. */
  machines: AddProjectDialogMachine[]
  /** Said in place of the list when it is empty. */
  machinesNote: string
  /** What was last read of another Mac's folders; null before anything was asked for. */
  folders: AddProjectDialogFolders | null
  /** Why the folder that was asked for cannot be used. */
  folderError: string
  /** The folder on the other Mac is being checked. */
  busy: boolean
}

export type AddProjectDialogEvent =
  | { action: 'cancel' }
  | { action: 'choose-local-folder' }
  | { action: 'add-machine'; id: string }
  | { action: 'add-target'; target: string }
  /** Read the folders in a folder on an added Mac; an empty path is its home folder. */
  | { action: 'list-folders'; machine: string; path: string }
  | { action: 'add-remote-project'; machine: string; folder: string }

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** What the card said, read from what crossed the bridge; anything unreadable is a cancel. */
export function parseAddProjectDialogEvent(json: string): AddProjectDialogEvent {
  try {
    const value = JSON.parse(json) as Record<string, unknown> | null
    switch (value?.action) {
      case 'choose-local-folder':
        return { action: 'choose-local-folder' }
      case 'add-machine':
        if (text(value.id)) return { action: 'add-machine', id: text(value.id) }
        break
      case 'add-target':
        if (text(value.target).trim()) return { action: 'add-target', target: text(value.target).trim() }
        break
      case 'list-folders':
        if (text(value.machine)) return { action: 'list-folders', machine: text(value.machine), path: text(value.path).trim() }
        break
      case 'add-remote-project':
        if (text(value.machine)) return { action: 'add-remote-project', machine: text(value.machine), folder: text(value.folder).trim() }
        break
    }
  } catch {
    // Falls through.
  }
  return { action: 'cancel' }
}
