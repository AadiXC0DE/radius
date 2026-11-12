import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getRadiusSkillsDir, stripSkillFrontmatter } from '@main/lib/skills/skills-service.ts'

export const RADIUS_BROWSER_USE_SKILL_ID = 'radius-browser-harness'
export const RADIUS_BROWSER_SKILL_INLINE_ENV = 'RADIUS_BROWSER_SKILL_INLINE'

// With RADIUS_BROWSER_SKILL_INLINE=1 the manual itself goes into the developer
// instructions, so it is in context from the first token. By default the agent
// gets a pointer and spends its first tool call (often two) reading the file;
// on fleet-250-1111-gpt61sol-900s-r1 every task opened with that read. The
// flag exists to compare the two delivery modes on the same build
// (`fleet submit --harness-env RADIUS_BROWSER_SKILL_INLINE=1`).
function inlineBrowserUseSkillManual(path: string): string | null {
  if (process.env[RADIUS_BROWSER_SKILL_INLINE_ENV] !== '1') return null
  try {
    const manual = stripSkillFrontmatter(readFileSync(path, 'utf8')).trim()
    if (!manual) return null
    return `The Radius browser operating manual follows. It documents the browser tools, the browser_run workbench, and saved browser workflows; it is complete here, so do not read ${path} again.\n\n${manual}`
  } catch {
    return null
  }
}

// What an agent is told about the browser-use operating manual. Pi receives
// the skill through its native skillPaths surface; harnesses whose skill discovery does not
// include Radius's seeded skills (codex, claude-code, cursor) get the manual's concrete path in
// their developer instructions instead, so a plain file read reaches it — or, with the inline
// flag, the manual's text. Main-process only — must not be imported from the pi
// runtime-extension bundle.
export function radiusBrowserUseSkillInstruction(): string | null {
  const path = join(getRadiusSkillsDir(), RADIUS_BROWSER_USE_SKILL_ID, 'SKILL.md')
  if (!existsSync(path)) return null
  return inlineBrowserUseSkillManual(path)
    ?? `Before the first browser action in a session, read the Radius browser operating manual at ${path} — it documents the browser tools, the browser_run workbench, and saved browser workflows.`
}
