import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { validateReleasePackaging } from '../../scripts/lint-release-packaging.mjs'

test('release packaging lint accepts production icons and packaged runtime dependencies', () => {
  const fixture = createFixture({
    packageJson: {
      name: 'fixture-app',
      version: '1.0.0',
      type: 'module',
      dependencies: {
        '@earendil-works/pi-coding-agent': '1.0.0',
        'node-pty': '1.0.0',
        'sharp': '0.34.5',
      },
      optionalDependencies: {
        '@img/sharp-darwin-arm64': '0.34.5',
        '@img/sharp-darwin-x64': '0.34.5',
        '@img/sharp-libvips-darwin-arm64': '1.2.4',
        '@img/sharp-libvips-darwin-x64': '1.2.4',
      },
      devDependencies: {},
    },
    builderConfig: [
      'files:',
      '  - out/**',
      '  - node_modules/**',
      'asarUnpack:',
      "  - 'node_modules/@earendil-works/pi-coding-agent/**'",
      "  - 'node_modules/@img/sharp-darwin-arm64/**'",
      "  - 'node_modules/@img/sharp-darwin-x64/**'",
      "  - 'node_modules/@img/sharp-libvips-darwin-arm64/**'",
      "  - 'node_modules/@img/sharp-libvips-darwin-x64/**'",
      "  - 'node_modules/node-pty/**'",
      'mac:',
      '  icon: resources/build/icons/sol-prod.icns',
      'dmg:',
      '  icon: resources/build/icons/sol-prod.icns',
      '',
    ].join('\n'),
    mainSource: [
      "import '@earendil-works/pi-coding-agent'",
      "import 'node-pty'",
      "import 'sharp'",
      "import { app } from 'electron'",
      "import { readFile } from 'node:fs/promises'",
      '',
    ].join('\n'),
    iconName: 'sol-prod.icns',
  })

  const result = validateReleasePackaging(fixture)

  assert.deepEqual(result.errors, [])
  assert.equal(result.usedBuildOutput, true)
})

test('release packaging lint rejects dev icons, unpacked SDKs, excluded runtime deps, and devDependency-only runtime deps', () => {
  const fixture = createFixture({
    packageJson: {
      name: 'fixture-app',
      version: '1.0.0',
      type: 'module',
      dependencies: {},
      devDependencies: {
        '@earendil-works/pi-coding-agent': '1.0.0',
      },
    },
    builderConfig: [
      'files:',
      '  - out/**',
      '  - node_modules/**',
      "  - '!node_modules/@earendil-works/pi-coding-agent/**'",
      'asarUnpack:',
      "  - 'node_modules/node-pty/**'",
      'mac:',
      '  icon: resources/build/icons/sol-dev.icns',
      'dmg:',
      '  icon: resources/build/icons/sol-dev.icns',
      '',
    ].join('\n'),
    mainSource: "import '@earendil-works/pi-coding-agent'\n",
    iconName: 'sol-dev.icns',
  })

  const result = validateReleasePackaging(fixture)
  const message = result.errors.join('\n')

  assert.match(message, /must not use the development icon/)
  assert.match(message, /Move it to dependencies/)
  assert.match(message, /excluded by electron-builder files pattern/)
  assert.match(message, /asarUnpack must include node_modules\/@earendil-works\/pi-coding-agent/)
})

test('release packaging lint rejects sharp without macOS runtime packages and unpack rules', () => {
  const fixture = createFixture({
    packageJson: {
      name: 'fixture-app',
      version: '1.0.0',
      type: 'module',
      dependencies: {
        'sharp': '0.34.5',
      },
      optionalDependencies: {},
      devDependencies: {},
    },
    builderConfig: [
      'files:',
      '  - out/**',
      '  - node_modules/**',
      'asarUnpack:',
      'mac:',
      '  icon: resources/build/icons/sol-prod.icns',
      'dmg:',
      '  icon: resources/build/icons/sol-prod.icns',
      '',
    ].join('\n'),
    mainSource: "import 'sharp'\n",
    iconName: 'sol-prod.icns',
  })

  const result = validateReleasePackaging(fixture)
  const message = result.errors.join('\n')

  assert.match(message, /optionalDependency @img\/sharp-darwin-arm64/)
  assert.match(message, /optionalDependency @img\/sharp-libvips-darwin-arm64/)
  assert.match(message, /asarUnpack must include node_modules\/@img\/sharp-darwin-arm64/)
  assert.match(message, /asarUnpack must include node_modules\/@img\/sharp-libvips-darwin-arm64/)
})

function createFixture({ packageJson, builderConfig, mainSource, iconName }) {
  const root = mkdtempSync(path.join(tmpdir(), 'sol-release-packaging-lint-'))

  mkdirSync(path.join(root, 'out/main'), { recursive: true })
  mkdirSync(path.join(root, 'resources/build/icons'), { recursive: true })

  writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`)
  writeFileSync(path.join(root, 'electron-builder.yml'), builderConfig)
  writeFileSync(path.join(root, 'out/main/main.js'), mainSource)
  writeFileSync(path.join(root, 'resources/build/icons', iconName), 'icon')

  return root
}
