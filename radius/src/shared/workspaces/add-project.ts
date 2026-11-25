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

export interface AddProjectDialogRequest {
  dark: boolean
  source: AddProjectDialogSource
  machines: AddProjectDialogMachine[]
  /** Said in place of the list when it is empty. */
  machinesNote: string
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
      case 'add-remote-project':
        if (text(value.machine)) return { action: 'add-remote-project', machine: text(value.machine), folder: text(value.folder).trim() }
        break
    }
  } catch {
    // Falls through.
  }
  return { action: 'cancel' }
}
