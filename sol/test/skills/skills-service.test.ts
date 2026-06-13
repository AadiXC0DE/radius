import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  getDefaultSkillPaths,
  getSkill,
  invalidateSkillsCache,
  loadEnabledSkillPaths,
  loadEnabledSkills,
} from '../../src/main/lib/skills/skills-service.ts'

async function withTempSkills(fn: (paths: {
  root: string
  inspectorDir: string
  codexSkillsDir: string
}) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'browser-shell-skills-'))
  const inspectorDir = join(root, '.inspector')
  const codexSkillsDir = join(root, '.codex', 'skills')
  const prevInspector = process.env.BROWSER_SHELL_INSPECTOR_DIR
  const prevCodexSkills = process.env.BROWSER_SHELL_CODEX_SKILLS_DIR
  process.env.BROWSER_SHELL_INSPECTOR_DIR = inspectorDir
  process.env.BROWSER_SHELL_CODEX_SKILLS_DIR = codexSkillsDir
  try {
    await fn({ root, inspectorDir, codexSkillsDir })
  } finally {
    if (prevInspector === undefined) delete process.env.BROWSER_SHELL_INSPECTOR_DIR
    else process.env.BROWSER_SHELL_INSPECTOR_DIR = prevInspector
    if (prevCodexSkills === undefined) delete process.env.BROWSER_SHELL_CODEX_SKILLS_DIR
    else process.env.BROWSER_SHELL_CODEX_SKILLS_DIR = prevCodexSkills
    invalidateSkillsCache()
    await rm(root, { recursive: true, force: true })
  }
}

async function writeSkillInSkillsDir(
  skillsDir: string,
  id: string,
  body = 'Use this skill.',
  description = `${id} description`,
): Promise<void> {
  const skillDir = join(skillsDir, id)
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), [
    '---',
    `name: ${id}`,
    `description: ${description}`,
    'author: Inspector',
    '---',
    body,
    '',
  ].join('\n'), 'utf8')
}

async function writeSkill(
  inspectorDir: string,
  id: string,
  body = 'Use this skill.',
  description?: string,
): Promise<void> {
  await writeSkillInSkillsDir(join(inspectorDir, 'skills'), id, body, description)
}

test('browser-shell skills service loads enabled skill metadata', async () => {
  await withTempSkills(async ({ codexSkillsDir }) => {
    await writeSkillInSkillsDir(codexSkillsDir, 'web-design')

    const result = await loadEnabledSkills()

    assert.equal(result.success, true)
    assert.equal(result.skills?.length, 1)
    assert.equal(result.skills?.[0]?.id, 'web-design')
    assert.equal(result.skills?.[0]?.description, 'web-design description')
  })
})

test('browser-shell skills service falls back to Inspector skills and prefers Codex duplicates', async () => {
  await withTempSkills(async ({ codexSkillsDir, inspectorDir }) => {
    await writeSkillInSkillsDir(codexSkillsDir, 'codex-skill')
    await writeSkill(inspectorDir, 'inspector-skill')
    await writeSkill(inspectorDir, 'shared-skill', 'Inspector duplicate.', 'inspector duplicate description')
    await writeSkillInSkillsDir(codexSkillsDir, 'shared-skill', 'Codex duplicate.', 'codex duplicate description')

    const result = await loadEnabledSkills()

    assert.equal(result.success, true)
    assert.deepEqual(
      result.skills?.map((skill: { id: string }) => skill.id),
      ['codex-skill', 'inspector-skill', 'shared-skill'],
    )
    assert.equal(
      result.skills?.find((skill: { id: string }) => skill.id === 'shared-skill')?.description,
      'codex duplicate description',
    )
    const full = await getSkill('shared-skill')
    assert.equal(full.success, true)
    assert.match(full.content ?? '', /Codex duplicate\./)
  })
})

test('browser-shell skills service caches the resolved registry until invalidated', async () => {
  await withTempSkills(async ({ codexSkillsDir }) => {
    await writeSkillInSkillsDir(codexSkillsDir, 'first-skill')

    const initial = await loadEnabledSkills()
    assert.deepEqual(initial.skills?.map((skill: { id: string }) => skill.id), ['first-skill'])

    await writeSkillInSkillsDir(codexSkillsDir, 'second-skill')
    const cached = await loadEnabledSkills()
    assert.deepEqual(cached.skills?.map((skill: { id: string }) => skill.id), ['first-skill'])

    invalidateSkillsCache()
    const refreshed = await loadEnabledSkills()
    assert.deepEqual(
      refreshed.skills?.map((skill: { id: string }) => skill.id),
      ['first-skill', 'second-skill'],
    )
  })
})

test('browser-shell skills service hides disabled skills', async () => {
  await withTempSkills(async ({ inspectorDir }) => {
    await writeSkill(inspectorDir, 'enabled-skill')
    await writeSkill(inspectorDir, 'disabled-skill')
    await mkdir(inspectorDir, { recursive: true })
    await writeFile(join(inspectorDir, 'skills-state.json'), JSON.stringify({
      enabled: { 'disabled-skill': false },
    }), 'utf8')

    const result = await loadEnabledSkills()

    assert.equal(result.success, true)
    assert.deepEqual(result.skills?.map((skill: { id: string }) => skill.id), ['enabled-skill'])
  })
})

test('browser-shell skills service exposes enabled SKILL.md paths for Pi', async () => {
  await withTempSkills(async ({ codexSkillsDir, inspectorDir }) => {
    await writeSkillInSkillsDir(codexSkillsDir, 'codex-skill')
    await writeSkill(inspectorDir, 'disabled-skill')
    await mkdir(inspectorDir, { recursive: true })
    await writeFile(join(inspectorDir, 'skills-state.json'), JSON.stringify({
      enabled: { 'disabled-skill': false },
    }), 'utf8')

    const paths = await loadEnabledSkillPaths()
    const captchaSkillPath = paths.find((path) =>
      path.endsWith(join('assets', 'default-skills', 'captcha-solver', 'SKILL.md'))
    )
    const githubSkillPath = paths.find((path) =>
      path.endsWith(join('assets', 'default-skills', 'github', 'SKILL.md'))
    )

    assert.equal(paths[0], join(codexSkillsDir, 'codex-skill', 'SKILL.md'))
    assert.ok(captchaSkillPath)
    assert.equal(paths.filter((path) => path === captchaSkillPath).length, 1)
    assert.ok(githubSkillPath)
    assert.equal(paths.filter((path) => path === githubSkillPath).length, 1)
  })
})

test('browser-shell skills service exposes the bundled captcha solver skill for Pi', async () => {
  await withTempSkills(async () => {
    const defaultPaths = getDefaultSkillPaths()
    const captchaSkillPath = defaultPaths.find((path) =>
      path.endsWith(join('assets', 'default-skills', 'captcha-solver', 'SKILL.md'))
    )

    assert.ok(captchaSkillPath)
    const content = await readFile(captchaSkillPath, 'utf8')
    assert.match(content, /name: captcha-solver/)
    assert.match(content, /Use the `captcha` global in REPL/)
    assert.match(content, /verify you are human/)
  })
})

test('browser-shell skills service exposes the bundled figma cookie skill for Pi', async () => {
  await withTempSkills(async () => {
    const defaultPaths = getDefaultSkillPaths()
    const figmaSkillPath = defaultPaths.find((path) =>
      path.endsWith(join('assets', 'default-skills', 'figma', 'SKILL.md'))
    )

    assert.ok(figmaSkillPath)
    const content = await readFile(figmaSkillPath, 'utf8')
    assert.match(content, /name: figma/)
    assert.match(content, /figmaApi/)
    assert.match(content, /multiplayer WebSocket/)

    // The skill is a router that defers detail to references (progressive disclosure).
    const refDir = join(figmaSkillPath.replace(/SKILL\.md$/, ''), 'references')
    for (const ref of ['cookie-endpoints.md', 'dev-mode-read.md', 'design-to-code.md', 'writes.md']) {
      assert.match(content, new RegExp(`references/${ref.replace('.', '\\.')}`))
      await readFile(join(refDir, ref), 'utf8') // throws if the referenced file is missing
    }
  })
})

test('browser-shell skills service exposes the bundled github skill for Pi', async () => {
  await withTempSkills(async () => {
    const defaultPaths = getDefaultSkillPaths()
    const githubSkillPath = defaultPaths.find((path) =>
      path.endsWith(join('assets', 'default-skills', 'github', 'SKILL.md'))
    )

    assert.ok(githubSkillPath)
    const content = await readFile(githubSkillPath, 'utf8')
    assert.match(content, /name: github/)
    assert.match(content, /gh pr diff/)
    assert.match(content, /references\/url-cookbook\.md/)
    assert.match(content, /Never run `gh auth token`/)

    const githubSkillDir = dirname(githubSkillPath)
    const prReviewReference = await readFile(
      join(githubSkillDir, 'references', 'pr-review.md'),
      'utf8',
    )
    const actionsDebuggingReference = await readFile(
      join(githubSkillDir, 'references', 'actions-debugging.md'),
      'utf8',
    )
    const urlCookbookReference = await readFile(
      join(githubSkillDir, 'references', 'url-cookbook.md'),
      'utf8',
    )

    assert.match(prReviewReference, /Reviewing a Pull Request/)
    assert.match(actionsDebuggingReference, /Debugging GitHub Actions/)
    assert.match(urlCookbookReference, /GitHub URL Cookbook/)
  })
})

test('browser-shell skills service returns full content for a skill', async () => {
  await withTempSkills(async ({ inspectorDir }) => {
    await writeSkill(inspectorDir, 'full-skill', 'Full skill instructions.')

    const result = await getSkill('full-skill')

    assert.equal(result.success, true)
    assert.match(result.content ?? '', /Full skill instructions\./)
    assert.equal(result.skill?.author, 'Inspector')
  })
})
