import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'

import type { MentionContextDescriptor } from '@inspector/contracts'

function selectedSkillMentions(
  mentionContexts: readonly MentionContextDescriptor[] | undefined,
): MentionContextDescriptor[] {
  return (mentionContexts ?? []).filter((mention) => mention.kind === 'skill')
}

function selectedSkillName(mention: MentionContextDescriptor): string {
  return (mention.commandId || mention.id || mention.label || 'skill').trim().replace(/^\/+/, '')
}

export function selectedSkillDirectories(
  mentionContexts: readonly MentionContextDescriptor[] | undefined,
): string[] {
  const directories = selectedSkillMentions(mentionContexts).flatMap((mention) => {
    const skillPath = mention.path.trim()
    if (!isAbsolute(skillPath) || !skillPath.endsWith('SKILL.md')) return []
    return [dirname(skillPath)]
  })
  return Array.from(new Set(directories))
}

export async function buildSelectedSkillPrompt(
  mentionContexts: readonly MentionContextDescriptor[] | undefined,
): Promise<string | undefined> {
  const selected = selectedSkillMentions(mentionContexts)
  if (selected.length === 0) return undefined

  const sections = await Promise.all(selected.map(async (mention) => {
    const skillPath = mention.path.trim()
    const name = selectedSkillName(mention)
    if (!isAbsolute(skillPath) || !skillPath.endsWith('SKILL.md')) {
      throw new Error(`Selected skill path was not resolved: ${name}`)
    }
    const content = await readFile(skillPath, 'utf8')
    return [`## /${name}`, `Source: ${skillPath}`, '', content.trim()].join('\n')
  }))

  return [
    '[Selected Skill Context]',
    'Follow each selected skill for this turn. Resolve relative references from its source directory.',
    '',
    sections.join('\n\n'),
  ].join('\n')
}
