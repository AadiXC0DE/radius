import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  RADIUS_BROWSER_SKILL_INLINE_ENV,
  radiusBrowserUseSkillInstruction,
} from '../../src/main/lib/browser-use/skill-reference.ts'

function withSkill(content: string | null, inline: string | undefined, run: (skillPath: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'radius-skill-ref-'))
  const skillPath = join(dir, 'radius-browser-harness', 'SKILL.md')
  if (content !== null) {
    mkdirSync(join(dir, 'radius-browser-harness'), { recursive: true })
    writeFileSync(skillPath, content)
  }
  const previous = { dir: process.env.BROWSER_SHELL_RADIUS_SKILLS_DIR, inline: process.env[RADIUS_BROWSER_SKILL_INLINE_ENV] }
  process.env.BROWSER_SHELL_RADIUS_SKILLS_DIR = dir
  if (inline === undefined) delete process.env[RADIUS_BROWSER_SKILL_INLINE_ENV]
  else process.env[RADIUS_BROWSER_SKILL_INLINE_ENV] = inline
  try {
    run(skillPath)
  } finally {
    if (previous.dir === undefined) delete process.env.BROWSER_SHELL_RADIUS_SKILLS_DIR
    else process.env.BROWSER_SHELL_RADIUS_SKILLS_DIR = previous.dir
    if (previous.inline === undefined) delete process.env[RADIUS_BROWSER_SKILL_INLINE_ENV]
    else process.env[RADIUS_BROWSER_SKILL_INLINE_ENV] = previous.inline
    rmSync(dir, { recursive: true, force: true })
  }
}

const SKILL = '---\nname: radius-browser-harness\ndescription: test\n---\n\n## Browser Harness\n- Rule one.\n'

test('by default the agent gets a one-line pointer to the manual', () => {
  withSkill(SKILL, undefined, (skillPath) => {
    const instruction = radiusBrowserUseSkillInstruction()
    assert.equal(instruction, `Before the first browser action in a session, read the Radius browser operating manual at ${skillPath} — it documents the browser tools, the browser_run workbench, and saved browser workflows.`)
  })
})

test('with the inline flag the manual body replaces the pointer, without frontmatter', () => {
  withSkill(SKILL, '1', (skillPath) => {
    const instruction = radiusBrowserUseSkillInstruction() ?? ''
    assert.match(instruction, /## Browser Harness\n- Rule one\./)
    assert.doesNotMatch(instruction, /^---|name: radius-browser-harness/m)
    assert.doesNotMatch(instruction, /Before the first browser action in a session, read/)
    assert.ok(instruction.includes(`do not read ${skillPath} again`))
  })
})

test('any other flag value keeps the pointer', () => {
  withSkill(SKILL, 'true', () => {
    assert.match(radiusBrowserUseSkillInstruction() ?? '', /^Before the first browser action/)
  })
})

test('an empty manual falls back to the pointer, and a missing one to nothing', () => {
  withSkill('---\nname: x\n---\n', '1', () => {
    assert.match(radiusBrowserUseSkillInstruction() ?? '', /^Before the first browser action/)
  })
  withSkill(null, '1', () => {
    assert.equal(radiusBrowserUseSkillInstruction(), null)
  })
})
