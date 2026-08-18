import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { getRadiusSkillsDir } from '@main/lib/skills/skills-service.ts'

export const RADIUS_BROWSER_USE_SKILL_ID = 'radius-browser-harness'

// One ambient sentence pointing an agent at the browser-use operating manual. Pi receives
// the skill through its native skillPaths surface; harnesses whose skill discovery does not
// include Radius's seeded skills (codex, claude-code, cursor) get the manual's concrete path in
// their developer instructions instead, so a plain file read reaches it. Main-process only —
// must not be imported from the pi runtime-extension bundle.
export function radiusBrowserUseSkillInstruction(): string | null {
  const path = join(getRadiusSkillsDir(), RADIUS_BROWSER_USE_SKILL_ID, 'SKILL.md')
  if (!existsSync(path)) return null
  return `Before the first browser action in a session, read the Radius browser operating manual at ${path} — it documents the browser tools, the browser_run workbench, and saved browser workflows.`
}
