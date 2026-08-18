import { BROWSER_SHELL_MENTION_PATHS } from './browser-shell-mention-paths.ts'

type SkillCommandLike = {
  id: string
  name?: string
  description?: string
  author?: string
  content?: string
  isSkill?: boolean
}

export function buildSkillMentionContent(skill: SkillCommandLike): { type: 'mention'; attrs: Record<string, string> } {
  return {
    type: 'mention',
    attrs: {
      id: skill.id,
      label: skill.id,
      mentionSuggestionChar: '/',
      path: BROWSER_SHELL_MENTION_PATHS.skill,
      commandId: skill.id,
    },
  }
}
