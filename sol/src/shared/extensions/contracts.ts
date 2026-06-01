export const EXTENSIONS_LIST_CHANNEL = 'browser-shell:extensions:list'
export const EXTENSIONS_LOAD_CHANNEL = 'browser-shell:extensions:load'
export const EXTENSIONS_REMOVE_CHANNEL = 'browser-shell:extensions:remove'
export const EXTENSIONS_GET_ACTIONS_CHANNEL = 'browser-shell:extensions:get-actions'
export const EXTENSIONS_EXECUTE_ACTION_CHANNEL = 'browser-shell:extensions:execute-action'
export const EXTENSIONS_GET_COMMANDS_CHANNEL = 'browser-shell:extensions:get-commands'
export const EXTENSIONS_EXECUTE_COMMAND_CHANNEL = 'browser-shell:extensions:execute-command'
export const EXTENSIONS_GET_INCOGNITO_ACCESS_CHANNEL = 'browser-shell:extensions:get-incognito-access'
export const EXTENSIONS_SET_INCOGNITO_ACCESS_CHANNEL = 'browser-shell:extensions:set-incognito-access'
export const EXTENSIONS_CHANGED_EVENT = 'browser-shell:extensions:changed'
export const EXTENSIONS_ACTION_UPDATED_EVENT = 'browser-shell:extensions:action-updated'
export const EXTENSIONS_COMMAND_UPDATED_EVENT = 'browser-shell:extensions:command-updated'
export const EXTENSIONS_COMMAND_SHORTCUT_SUSPENSION_CHANGED_EVENT =
  'browser-shell:extensions:command-shortcut-suspension-changed'

export type BrowserShellExtensionRecord = {
  id: string
  manifest: unknown
  name: string
  path: string
  url: string
  version: string
}

export type BrowserShellExtensionLoadRequest = {
  path: string
  allowFileAccess?: boolean
  allowTemporarySession?: boolean
  persist?: boolean
}

export type BrowserShellExtensionRemoveRequest = {
  extensionId: string
}

export type BrowserShellExtensionTabScopedRequest = {
  tabId?: number
}

export type BrowserShellExtensionExecuteActionRequest = BrowserShellExtensionTabScopedRequest & {
  extensionId: string
}

export type BrowserShellExtensionExecuteCommandRequest = BrowserShellExtensionTabScopedRequest & {
  extensionId: string
  commandName: string
}

export type BrowserShellExtensionSetIncognitoAccessRequest = {
  extensionId: string
  enabled: boolean
}
