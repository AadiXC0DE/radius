export const SPACE_THEME_UPDATED_EVENT = 'browser-shell:space-theme-updated'

export const PROFILE_LIST_CHANNEL = 'browser-shell:profiles:list'
export const PROFILE_CURRENT_CHANNEL = 'browser-shell:profiles:current'
export const PROFILE_CURRENT_SYNC_CHANNEL = 'browser-shell:profiles:current-sync'
export const PROFILE_CREATE_CHANNEL = 'browser-shell:profiles:create'
export const PROFILE_IMPORT_CHANNEL = 'browser-shell:profiles:import'
export const PROFILE_IMPORT_BROWSER_CHANNEL = 'browser-shell:profiles:import-browser'
export const PROFILE_IMPORT_BROWSER_DISCOVER_CHANNEL = 'browser-shell:profiles:import-browser:discover'
export const PROFILE_IMPORT_BROWSER_RUN_CHANNEL = 'browser-shell:profiles:import-browser:run'
export const PROFILE_IMPORT_BROWSER_PROGRESS_EVENT = 'browser-shell:profiles:import-browser:progress'
export const PROFILE_OPEN_WINDOW_CHANNEL = 'browser-shell:profiles:open-window'
export const PROFILE_SWITCH_SPACE_CHANNEL = 'browser-shell:profiles:switch-space'
export const PROFILE_PICK_DIRECTORY_CHANNEL = 'browser-shell:profiles:pick-directory'
export const PROFILE_PICK_BROWSER_DIRECTORY_CHANNEL = 'browser-shell:profiles:pick-browser-directory'
export const PROFILE_CONSUME_IMPORTED_TABS_CHANNEL = 'browser-shell:profiles:consume-imported-tabs'
export const PROFILE_SET_COLOR_CHANNEL = 'browser-shell:profiles:set-color'
export const PROFILE_SHOW_SWITCHER_MENU_CHANNEL = 'browser-shell:profiles:show-switcher-menu'

/**
 * Push event the main process emits to all browser windows whenever the
 * persisted profile registry changes (rename, color change, default flip,
 * delete). The renderer listens to this so chrome theming and profile lists
 * stay in sync after the macOS native settings panel mutates a profile.
 */
export const PROFILES_UPDATED_EVENT = 'browser-shell:profiles:updated'
