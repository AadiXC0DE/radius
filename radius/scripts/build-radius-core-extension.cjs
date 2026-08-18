#!/usr/bin/env node

const {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs')
const path = require('node:path')

const appRoot = path.join(__dirname, '..')
const internalPagesOut = path.join(appRoot, 'out', 'internal-pages')
const extensionOut = path.join(appRoot, 'out', 'radius-core-extension')
const packageJson = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8'))
const radiusCoreSurfacesConfigPath = path.join(
  appRoot,
  'src',
  'shared',
  'radius-core-surfaces',
  'surfaces.json',
)
const radiusCoreSurfacesConfig = JSON.parse(readFileSync(radiusCoreSurfacesConfigPath, 'utf8'))
const radiusCoreCapabilitiesConfigPath = path.join(
  appRoot,
  'src',
  'shared',
  'radius-core-surfaces',
  'capabilities.json',
)
const radiusCoreCapabilitiesConfig = JSON.parse(readFileSync(radiusCoreCapabilitiesConfigPath, 'utf8'))

const RADIUS_CORE_EXTENSION_PUBLIC_KEY = radiusCoreSurfacesConfig.extension.publicKey
const RADIUS_CORE_EXTENSION_NAME = radiusCoreSurfacesConfig.extension.name
const SURFACES = radiusCoreSurfacesConfig.surfaces
const CHANNEL_GROUPS = radiusCoreCapabilitiesConfig.channelGroups
const SURFACE_CAPABILITIES = radiusCoreCapabilitiesConfig.surfaces

const CONTENT_VIEW_INTERNAL_PAGE_META_NAME = 'electron-contentview-page-config'
const THEME_BOOTSTRAP_SCRIPT_NAME = 'radius-core-theme-bootstrap.js'

const radiusCoreBridgeSourceDir = path.join(appRoot, 'src', 'shared', 'radius-core-surfaces', 'bridge')
const RADIUS_CORE_THEME_BOOTSTRAP_SCRIPT = readFileSync(
  path.join(radiusCoreBridgeSourceDir, 'theme-bootstrap.js'),
  'utf8',
).trimEnd()
const RADIUS_CORE_BRIDGE_SCRIPT = readFileSync(
  path.join(radiusCoreBridgeSourceDir, 'contentview-bridge.js'),
  'utf8',
).trimEnd()
const RADIUS_CORE_PRELOAD_BRIDGE_SCRIPT = readFileSync(
  path.join(radiusCoreBridgeSourceDir, 'contentview-preload.js'),
  'utf8',
).trimEnd()

function chromeExtensionVersion(version) {
  const parts = String(version || '0.0.1')
    .split('.')
    .map((part) => part.replace(/\D.*/u, ''))
    .filter(Boolean)
    .slice(0, 4)
  while (parts.length < 3) parts.push('0')
  return parts.join('.')
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

function escapeHtmlAttribute(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

function readSurfaceCapabilities(surface) {
  const capabilities = SURFACE_CAPABILITIES?.[surface.name]
  if (!capabilities) {
    throw new Error(`Missing Radius Core capabilities for surface: ${surface.name}`)
  }
  return capabilities
}

function resolveCapabilityGroups(groupNames, surfaceName, kind) {
  const values = []
  for (const groupName of groupNames ?? []) {
    const group = CHANNEL_GROUPS?.[groupName]
    if (!Array.isArray(group)) {
      throw new Error(`Missing Radius Core ${kind} channel group "${groupName}" for ${surfaceName}`)
    }
    values.push(...group)
  }
  return unique(values)
}

function surfaceOutputPath(surface) {
  return path.join(extensionOut, surface.path)
}

function surfaceOutputDir(surface) {
  return path.dirname(surfaceOutputPath(surface))
}

function surfaceRelativeAssetPath(surface, assetName) {
  return path.posix.relative(
    path.posix.dirname(surface.path.replace(/^\/+/u, '')),
    assetName,
  ) || assetName
}

function bridgeConfigForSurface(surface) {
  const capabilities = readSurfaceCapabilities(surface)
  const surfacePath = `/${surface.path.replace(/^\/+/u, '')}`
  return {
    scheme: 'chrome-extension',
    url: '',
    path: surfacePath,
    pattern: surfacePath,
    params: {},
    query: {},
    allowedEmbedderChannels: resolveCapabilityGroups(
      capabilities.hostChannelGroups,
      surface.name,
      'host',
    ),
    allowedPageChannels: resolveCapabilityGroups(
      capabilities.pageChannelGroups,
      surface.name,
      'page',
    ),
  }
}

function injectRadiusCoreBridge(surface) {
  const indexPath = surfaceOutputPath(surface)
  let html = readFileSync(indexPath, 'utf8')
  if (html.includes('radius-core-contentview-bridge.js')) return

  const bootstrapMarkup = `<script src="${surfaceRelativeAssetPath(
    surface,
    THEME_BOOTSTRAP_SCRIPT_NAME,
  )}"></script>`
  if (!html.includes(THEME_BOOTSTRAP_SCRIPT_NAME)) {
    const firstPaintBoundary = html.search(/<script\s+type="module"|<link\s+rel="stylesheet"|<\/head>/u)
    if (firstPaintBoundary >= 0) {
      html = `${html.slice(0, firstPaintBoundary)}    ${bootstrapMarkup}\n    ${html.slice(firstPaintBoundary)}`
    } else {
      html = `${bootstrapMarkup}\n${html}`
    }
  }

  const bridgeConfig = escapeHtmlAttribute(JSON.stringify(bridgeConfigForSurface(surface)))
  const bridgeMarkup = [
    `<meta name="${CONTENT_VIEW_INTERNAL_PAGE_META_NAME}" content="${bridgeConfig}">`,
    `<script src="${surfaceRelativeAssetPath(surface, 'radius-core-contentview-bridge.js')}"></script>`,
  ].join('\n    ')

  if (html.includes('</head>')) {
    html = html.replace('</head>', `    ${bridgeMarkup}\n  </head>`)
  } else {
    html = `${bridgeMarkup}\n${html}`
  }
  writeFileSync(indexPath, html)
}

function copySurface(surface) {
  const sourceDir = path.join(internalPagesOut, surface.sourcePage)
  const targetDir = surfaceOutputDir(surface)
  if (!existsSync(path.join(sourceDir, 'index.html'))) {
    throw new Error(
      `Missing built internal page for ${surface.sourcePage}; run \`pnpm build:internal-pages\` first.`,
    )
  }
  mkdirSync(path.dirname(targetDir), { recursive: true })
  cpSync(sourceDir, targetDir, {
    recursive: true,
    filter: (source) => path.basename(source) !== '.radius-stamp.json',
  })
}

function writeBootstrapSurface(surface) {
  const targetDir = surfaceOutputDir(surface)
  mkdirSync(targetDir, { recursive: true })
  writeFileSync(
    path.join(targetDir, 'index.html'),
    `<!doctype html>
<html lang="en" data-radius-surface="${surface.name}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="radius-surface" content="${surface.name}" />
    <title>Radius ${surface.title}</title>
  </head>
  <body data-radius-surface="${surface.name}"></body>
</html>
`,
  )
}

function buildSurface(surface) {
  if (surface.sourcePage) {
    copySurface(surface)
  } else {
    writeBootstrapSurface(surface)
  }
  injectRadiusCoreBridge(surface)
}

function main() {
  rmSync(extensionOut, { recursive: true, force: true })
  mkdirSync(extensionOut, { recursive: true })

  for (const surface of SURFACES) {
    buildSurface(surface)
  }

  writeFileSync(
    path.join(extensionOut, THEME_BOOTSTRAP_SCRIPT_NAME),
    `${RADIUS_CORE_THEME_BOOTSTRAP_SCRIPT}\n`,
  )

  writeFileSync(
    path.join(extensionOut, 'radius-core-contentview-bridge.js'),
    `${RADIUS_CORE_BRIDGE_SCRIPT}\n`,
  )

  writeFileSync(
    path.join(extensionOut, 'radius-core-contentview-preload.js'),
    `${RADIUS_CORE_PRELOAD_BRIDGE_SCRIPT}\n`,
  )

  writeJson(path.join(extensionOut, 'manifest.json'), {
    manifest_version: 3,
    name: RADIUS_CORE_EXTENSION_NAME,
    version: chromeExtensionVersion(packageJson.version),
    key: RADIUS_CORE_EXTENSION_PUBLIC_KEY,
    incognito: 'split',
    description: 'Built-in Radius extension surfaces.',
    permissions: ['storage'],
    web_accessible_resources: [{
      resources: [
        'radius-core-theme-bootstrap.js',
        'radius-core-contentview-bridge.js',
        'pages/*/assets/*',
      ],
      matches: ['<all_urls>'],
    }],
  })

  writeJson(path.join(extensionOut, 'radius.json'), {
    schemaVersion: 1,
    extension: {
      kind: 'first-party-radius-core',
    },
    surfaces: Object.fromEntries(SURFACES.map((surface) => [
      surface.name,
      {
        path: surface.path,
        title: surface.title,
        placements: surface.placements,
        restore: surface.restore,
        requiredPermissions: surface.requiredPermissions,
      },
    ])),
    permissions: radiusCoreSurfacesConfig.permissions,
  })

  console.log(`[radius-core-extension] built ${extensionOut}`)
}

try {
  main()
} catch (error) {
  console.error('[radius-core-extension] failed:', error)
  process.exit(1)
}
