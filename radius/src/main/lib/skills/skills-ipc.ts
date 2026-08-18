import { BrowserWindow, ipcMain } from 'electron'

import {
  SKILLS_CHANGED_CHANNEL,
  SKILLS_GET_CHANNEL,
  SKILLS_LOAD_CHANNEL,
} from '@shared/skills/contracts'

import {
  getSkill,
  loadEnabledSkills,
  onSkillsChanged,
} from './skills-service'

function broadcastSkillsChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(SKILLS_CHANGED_CHANNEL)
  }
}

export function registerSkillsHandlers(): void {
  ipcMain.handle(SKILLS_LOAD_CHANNEL, () => loadEnabledSkills())
  ipcMain.handle(SKILLS_GET_CHANNEL, (_event, skillId: string) => getSkill(skillId))
  onSkillsChanged(broadcastSkillsChanged)
}
