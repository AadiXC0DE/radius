import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import YAML from 'yaml'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(testDir, '../..')
const require = createRequire(import.meta.url)

function electronBuilderInstalled() {
  try {
    require.resolve('electron-builder')
    return true
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    return false
  }
}

test('packaged app registers supported file viewer associations', () => {
  const builderConfig = YAML.parse(
    readFileSync(path.join(radiusRoot, 'electron-builder.yml'), 'utf8'),
  )
  const associations = builderConfig.fileAssociations ?? []
  const expectedAssociations = [
    { ext: 'pdf', mimeType: 'application/pdf' },
    { ext: 'png', mimeType: 'image/png' },
    { ext: 'mp4', mimeType: 'video/mp4' },
    { ext: 'm4v', mimeType: 'video/x-m4v' },
  ]

  for (const expected of expectedAssociations) {
    const association = associations.find((candidate) => candidate.ext === expected.ext)
    assert.ok(association, `missing packaged file association for .${expected.ext}`)
    assert.equal(association.role, 'Viewer')
    assert.equal(association.mimeType, expected.mimeType)
  }
})

test('macOS configuration declares browser eligibility and file viewer types', () => {
  const config = YAML.parse(readFileSync(path.join(radiusRoot, 'electron-builder.yml'), 'utf8'))
  assertDocumentDeclarations(config.mac.extendInfo)
})

test('generated macOS bundle advertises browser eligibility and file viewer types', {
  // Source-contract CI installs only YAML. Keep its declaration checks above
  // active; exercise the real plist merger when build dependencies are installed.
  skip: electronBuilderInstalled() ? false : 'requires an installed radius workspace (zero-install CI runs source contracts only)',
}, async (context) => {
  const builderRequire = createRequire(require.resolve('electron-builder'))
  // Initialize the public entry point before loading its internal packager modules.
  builderRequire('app-builder-lib')
  const { createMacApp } = builderRequire('app-builder-lib/out/electron/electronMac.js')
  const { MacPackager } = builderRequire('app-builder-lib/out/macPackager.js')
  const { parsePlistFile } = builderRequire('app-builder-lib/out/util/plist.js')
  const config = YAML.parse(readFileSync(path.join(radiusRoot, 'electron-builder.yml'), 'utf8'))
  const output = mkdtempSync(path.join(tmpdir(), 'radius-file-associations-'))
  context.after(() => rmSync(output, { recursive: true, force: true }))
  const contents = path.join(output, 'Electron.app', 'Contents')
  const helperContents = path.join(contents, 'Frameworks', 'Electron Helper.app', 'Contents')
  const fixturePlist = '<?xml version="1.0"?><plist version="1.0"><dict>' +
    '<key>CFBundlePackageType</key><string>APPL</string>' +
    '<key>CFBundleExecutable</key><string>Electron</string>' +
    '<key>CFBundleIconFile</key><string>electron.icns</string>' +
    '</dict></plist>'
  for (const directory of [contents, helperContents]) {
    mkdirSync(path.join(directory, 'MacOS'), { recursive: true })
    mkdirSync(path.join(directory, 'Resources'), { recursive: true })
    writeFileSync(path.join(directory, 'Info.plist'), fixturePlist)
  }
  writeFileSync(path.join(contents, 'MacOS', 'Electron'), '')
  writeFileSync(path.join(helperContents, 'MacOS', 'Electron Helper'), '')

  // Exercise electron-builder's actual plist generation and merge, without
  // downloading Electron or building/signing the application's other resources.
  const packager = {
    config,
    platformSpecificBuildOptions: config.mac,
    fileAssociations: config.fileAssociations,
    appInfo: {
      productName: 'Radius',
      productFilename: 'Radius',
      sanitizedProductName: 'Radius',
      macBundleIdentifier: config.appId,
      version: '1.0.0',
      buildVersion: '1.0.0',
    },
    info: { framework: { distMacOsAppName: 'Electron.app' } },
    getIconPath: async () => null,
    getResource: async () => null,
    applyCommonInfo: MacPackager.prototype.applyCommonInfo,
  }
  await createMacApp(packager, output, null, false)
  const plist = await parsePlistFile(path.join(output, 'Radius.app', 'Contents', 'Info.plist'))
  const schemes = plist.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes)
  for (const scheme of ['http', 'https', 'radius-workos-auth']) {
    assert.ok(schemes.includes(scheme), `missing URL scheme ${scheme}`)
  }
  assertDocumentDeclarations(plist)
  for (const ext of ['pdf', 'png', 'mp4', 'm4v']) {
    const type = plist.CFBundleDocumentTypes.find((type) => type.CFBundleTypeExtensions?.includes(ext))
    assert.ok(type, `existing .${ext} association was lost while merging extendInfo`)
    assert.equal(type.CFBundleTypeRole, 'Viewer')
  }
})

function assertDocumentDeclarations(plist) {
  const expectedTypes = [
    ['public.html', ['html', 'htm'], 'Default'],
    ['public.xhtml', ['xhtml', 'xht'], 'Default'],
    ['public.jpeg', ['jpg', 'jpeg'], 'Alternate'],
    ['com.compuserve.gif', ['gif'], 'Alternate'],
    ['public.svg-image', ['svg'], 'Alternate'],
    ['org.webmproject.webp', ['webp'], 'Alternate'],
    ['public.avif', ['avif'], 'Alternate'],
    ['public.plain-text', ['txt'], 'Alternate'],
    ['org.ietf.mhtml', ['mhtml', 'mht'], 'Alternate'],
    ['org.webmproject.webm', ['webm'], 'Alternate'],
  ]
  for (const [uti, extensions, rank] of expectedTypes) {
    const declarations = plist.CFBundleDocumentTypes.filter((type) => type.LSItemContentTypes?.includes(uti))
    assert.equal(declarations.length, 1, `expected one declaration for ${uti}`)
    assert.equal(declarations[0].CFBundleTypeRole, 'Viewer')
    assert.equal(declarations[0].LSHandlerRank, rank)
    assert.deepEqual(declarations[0].CFBundleTypeExtensions, extensions)
  }
  for (const [uti, extensions, mimeTypes] of [
    ['org.webmproject.webp', ['webp'], ['image/webp']],
    ['org.ietf.mhtml', ['mhtml', 'mht'], ['multipart/related', 'application/x-mimearchive']],
    ['org.webmproject.webm', ['webm'], ['video/webm', 'audio/webm']],
  ]) {
    const type = plist.UTImportedTypeDeclarations.find((type) => type.UTTypeIdentifier === uti)
    assert.ok(type, `missing local type mapping for ${uti}`)
    assert.deepEqual(type.UTTypeTagSpecification['public.filename-extension'], extensions)
    assert.deepEqual(type.UTTypeTagSpecification['public.mime-type'], mimeTypes)
  }
}
