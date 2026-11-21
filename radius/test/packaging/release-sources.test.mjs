import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import YAML from 'yaml'

// Release Kit applies `app.sources` with this matcher when it decides whether a
// push to nightly starts a release, so the test uses the same one.
import { sourceMatcher } from '../../../release-kit/src/lib/workflows/source-globs.ts'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const repoRoot = path.resolve(radiusRoot, '..')
const read = (...segments) => readFileSync(path.join(radiusRoot, ...segments), 'utf8')
const recipe = YAML.parse(read('.release-kit/config.yml'))
const isSource = sourceMatcher({ include: recipe.app.sources.include, exclude: recipe.app.sources.exclude || [] })

// Repository-relative form of a path written relative to a file in radius/.
function fromRepoRoot(fromDir, reference) {
  return path.relative(repoRoot, path.resolve(fromDir, reference)).split(path.sep).join('/')
}

// A file that would sit at a referenced location: the path itself when it names
// a file, otherwise a source file below it. Globs are cut at their first
// wildcard.
function probe(reference) {
  const literal = reference.split(/[*{]/)[0]
  if (literal !== reference || !path.extname(reference)) return `${literal.replace(/\/+$/, '')}/index.ts`
  return reference
}

function assertCovered(references, origin) {
  assert.ok(references.length > 0, `${origin}: expected at least one path outside radius/`)
  const missing = [...new Set(references)].filter((reference) => !isSource(probe(reference))).sort()
  assert.deepEqual(
    missing,
    [],
    `${origin} reads paths that radius/.release-kit/config.yml does not list under app.sources.include, ` +
      'so a change to them would not release a nightly build',
  )
}

function outsideRadius(references) {
  return references.filter((reference) => reference && !reference.startsWith('..') && !reference.startsWith('radius/'))
}

test('the release sources are declared the way Release Kit reads them', () => {
  assert.equal(recipe.app.root, 'radius')
  for (const list of [recipe.app.sources.include, recipe.app.sources.exclude]) {
    assert.ok(Array.isArray(list) && list.length > 0)
    for (const glob of list) {
      assert.equal(typeof glob, 'string')
      assert.doesNotMatch(glob, /^[!/]|(^|\/)\.\.(\/|$)/, `${glob} must be a glob from the repository root`)
    }
  }
})

test('files packaged from outside radius/ are release sources', () => {
  const builder = YAML.parse(read('electron-builder.yml'))
  const references = outsideRadius(
    builder.extraResources
      .map((resource) => (typeof resource === 'string' ? resource : resource.from))
      .filter((from) => from.startsWith('../'))
      .map((from) => fromRepoRoot(radiusRoot, from)),
  )
  assertCovered(references, 'electron-builder.yml extraResources')
})

test('workspace packages the app depends on are release sources', () => {
  const directoryByName = new Map()
  for (const parent of ['packages', 'release-kit/packages']) {
    for (const entry of readdirSync(path.join(repoRoot, parent), { withFileTypes: true })) {
      const manifest = path.join(repoRoot, parent, entry.name, 'package.json')
      if (!entry.isDirectory() || !existsSync(manifest)) continue
      directoryByName.set(JSON.parse(readFileSync(manifest, 'utf8')).name, `${parent}/${entry.name}`)
    }
  }
  const workspaceDependencies = (manifest) =>
    Object.entries({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies })
      .filter(([, range]) => String(range).startsWith('workspace:'))
      .map(([name]) => name)

  const reached = new Set()
  const queue = workspaceDependencies(JSON.parse(read('package.json')))
  while (queue.length) {
    const name = queue.pop()
    if (reached.has(name)) continue
    reached.add(name)
    const directory = directoryByName.get(name)
    assert.ok(directory, `workspace dependency ${name} was not found under packages/ or release-kit/packages/`)
    const manifest = JSON.parse(readFileSync(path.join(repoRoot, directory, 'package.json'), 'utf8'))
    // A dependency's own dev dependencies do not reach the app.
    queue.push(...workspaceDependencies({ dependencies: manifest.dependencies, optionalDependencies: manifest.optionalDependencies }))
  }
  assertCovered([...reached].map((name) => directoryByName.get(name)), 'radius/package.json workspace dependencies')
})

test('TypeScript paths outside radius/ are release sources', () => {
  for (const file of ['tsconfig.node.json', 'tsconfig.web.json']) {
    // The tsconfig files carry comments, which YAML reads and JSON does not.
    const config = YAML.parse(read(file))
    const references = [
      ...(config.include || []),
      ...Object.values(config.compilerOptions?.paths || {}).flat(),
    ]
      .filter((reference) => reference.startsWith('../'))
      .map((reference) => fromRepoRoot(radiusRoot, reference))
      // Only paths that exist can be built from; stale entries are not sources.
      .filter((reference) => existsSync(path.join(repoRoot, reference.split(/[*{]/)[0])))
    assertCovered(outsideRadius(references), file)
  }
})

test('Vite aliases outside radius/ are release sources', () => {
  const roots = { packagesDir: 'packages', releaseKitPackagesDir: 'release-kit/packages' }
  const aliases = read('build/radius-vite-aliases.ts')
  const references = [...aliases.matchAll(/resolve\(input\.(packagesDir|releaseKitPackagesDir),\s*'([^']+)'\)/g)]
    .map(([, root, target]) => `${roots[root]}/${target}`)
  assertCovered(references, 'build/radius-vite-aliases.ts')
})

test('stylesheet sources outside radius/ are release sources', () => {
  const references = []
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(entryPath)
      else if (entry.name.endsWith('.css')) {
        for (const [, reference] of readFileSync(entryPath, 'utf8').matchAll(/@(?:source|import)\s+['"](\.\.\/[^'"]+)['"]/g)) {
          references.push(fromRepoRoot(directory, reference))
        }
      }
    }
  }
  visit(path.join(radiusRoot, 'src'))
  assertCovered(outsideRadius(references), 'stylesheets under src/')
})

test('files that never reach the app are not release sources', () => {
  for (const file of [
    'radius/test/packaging/release-sources.test.mjs',
    'radius/docs/architecture.md',
    'radius/specs/tabs.md',
    'radius/src/main/app.test.ts',
    'radius/src/renderer/features/chat/__tests__/fixture.json',
    'packages/chat-core/src/reducer.test.ts',
    'packages/contracts/test/contracts.ts',
    'release-kit/packages/cli/test/builder.test.mjs',
    'release-kit/src/lib/release-automation.ts',
    'release-kit/test/candidates.test.ts',
    'tools/agent-harness/src/run.ts',
    'website/src/app/page.tsx',
    'docs/changelog.md',
    'buildbarn/config.jsonnet',
    'scripts/electron-lanes.mjs',
    '.github/workflows/radius-rampart.yml',
    '.agents/skills/example/SKILL.md',
    'AGENTS.md',
  ]) {
    assert.equal(isSource(file), false, `${file} should not start a nightly release`)
  }
})

test('files the app is built from are release sources', () => {
  for (const file of [
    'radius/package.json',
    'radius/.release-kit/config.yml',
    'radius/electron-builder.yml',
    'radius/src/main/index.ts',
    'radius/native/macos-settings/src/settings.mm',
    'radius/scripts/build-mac.sh',
    'radius/assets/default-skills/example/SKILL.md',
    'radius/resources/agent-binaries.yaml',
    'packages/chat-ui/src/index.ts',
    'packages/brand/src/fonts/dm-sans/dm-sans-400.ttf',
    'release-kit/packages/desktop-updates/src/electron.ts',
    'release-kit/packages/cli/src/builder/cli.mjs',
    'website/public/stamps/nux/home/stamp.png',
    'patches/signal-exit@4.1.0.patch',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'package.json',
    '.npmrc',
    'Makefile',
  ]) {
    assert.equal(isSource(file), true, `${file} should start a nightly release`)
  }
})
