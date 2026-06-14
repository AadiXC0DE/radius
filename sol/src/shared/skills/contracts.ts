export const SKILLS_LOAD_CHANNEL = 'browser-shell:skills:load'
export const SKILLS_GET_CHANNEL = 'browser-shell:skills:get'
/**
 * Push channel: main process notifies every renderer that the on-disk
 * skills registry has changed (skill enabled / disabled, skills-dir
 * mutation). The renderer-side skillsStore subscribes via
 * `window.browserShell.skills.onChanged()` and calls `refresh()` so its
 * cache invalidates without polling.
 */
export const SKILLS_CHANGED_CHANNEL = 'browser-shell:skills:changed'

export type BrowserShellSkillSource =
  | 'sol-user'
  | 'sol-bundled'
  | 'codex'
  | 'inspector'

export interface BrowserShellSkillConfig {
  id: string
  name: string
  description: string
  enabled: boolean
  path: string
  source?: BrowserShellSkillSource
  readOnly?: boolean
  author?: string
  version?: string
  hidden?: boolean
  system?: boolean
  toolsets?: string[]
  tools?: string[]
}

export interface BrowserShellSkillsLoadResponse {
  success: boolean
  skills?: BrowserShellSkillConfig[]
  error?: string
}

export interface BrowserShellSkillsGetResponse {
  success: boolean
  skill?: BrowserShellSkillConfig
  content?: string
  error?: string
}
