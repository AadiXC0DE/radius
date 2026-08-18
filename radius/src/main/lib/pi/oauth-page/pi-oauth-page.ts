import { readFileSync } from 'node:fs'
import path from 'node:path'

const PI_OAUTH_PAGE_TEMPLATE_ASSET_PATH = path.join('auth', 'oauth-page.html')
const PI_OAUTH_PAGE_CSS_ASSET_PATH = path.join('auth', 'oauth-page.css')
const PI_OAUTH_FAVICON_ASSET_PATH = path.join('auth', 'logos', 'logomark.png')
const PI_OAUTH_ROUND_LOGO_ASSET_PATH = path.join('auth', 'logos', 'round-logo-on-white.png')
const PI_OAUTH_HERO_IMAGE_ASSET_PATH = path.join('auth', 'imagery', 'wildflower-trail-cliffs.jpg')
const PI_OAUTH_DM_SANS_FONT_ASSET_PATH = path.join('auth', 'fonts', 'dm-sans', 'dm-sans-400.ttf')
const PI_OAUTH_DM_SANS_BOLD_FONT_ASSET_PATH = path.join('auth', 'fonts', 'dm-sans', 'dm-sans-700.ttf')

const PI_OAUTH_SOURCE_ASSET_FALLBACKS = new Map<string, string[]>([
  [
    PI_OAUTH_FAVICON_ASSET_PATH,
    [path.join('packages', 'brand', 'src', 'assets', 'logos', 'logomark.png')],
  ],
  [
    PI_OAUTH_ROUND_LOGO_ASSET_PATH,
    [path.join('packages', 'brand', 'src', 'assets', 'logos', 'round-logo-on-white.png')],
  ],
  [
    PI_OAUTH_DM_SANS_FONT_ASSET_PATH,
    [path.join('packages', 'brand', 'src', 'fonts', 'dm-sans', 'dm-sans-400.ttf')],
  ],
  [
    PI_OAUTH_DM_SANS_BOLD_FONT_ASSET_PATH,
    [path.join('packages', 'brand', 'src', 'fonts', 'dm-sans', 'dm-sans-700.ttf')],
  ],
])

type PiOAuthPageVariant = 'error' | 'success'

type PiOAuthPageInput = {
  body: string
  heading: string
  title: string
  variant: PiOAuthPageVariant
}

function escapePiOAuthHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function piOAuthAssetPathCandidates(relativePath: string): string[] {
  const electronProcess = process as typeof process & { resourcesPath?: string }
  const assetCandidates = [
    electronProcess.resourcesPath ? path.join(electronProcess.resourcesPath, 'assets', relativePath) : undefined,
    path.join(process.cwd(), 'assets', relativePath),
    path.join(process.cwd(), 'radius', 'assets', relativePath),
  ].filter((candidate): candidate is string => Boolean(candidate))
  const sourceFallbackCandidates = (PI_OAUTH_SOURCE_ASSET_FALLBACKS.get(relativePath) ?? []).flatMap((sourcePath) => [
    path.join(process.cwd(), sourcePath),
    path.join(process.cwd(), '..', sourcePath),
  ])

  return [...assetCandidates, ...sourceFallbackCandidates]
}

function readPiOAuthTextAsset(relativePath: string): string {
  for (const candidate of piOAuthAssetPathCandidates(relativePath)) {
    try {
      return readFileSync(candidate, 'utf8')
    } catch {
      // Try the next runtime asset location.
    }
  }

  return ''
}

function readPiOAuthAssetDataUri(relativePath: string, mimeType: string): string {
  for (const candidate of piOAuthAssetPathCandidates(relativePath)) {
    try {
      return `data:${mimeType};base64,${readFileSync(candidate).toString('base64')}`
    } catch {
      // Try the next runtime asset location.
    }
  }

  return ''
}

function replacePiOAuthTemplateTokens(template: string, tokens: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z0-9]+)\}\}/g, (_match, token: string) => tokens[token] ?? '')
}

function piOAuthFontFaceCss(): string {
  const dmSans = readPiOAuthAssetDataUri(PI_OAUTH_DM_SANS_FONT_ASSET_PATH, 'font/ttf')
  const dmSansBold = readPiOAuthAssetDataUri(PI_OAUTH_DM_SANS_BOLD_FONT_ASSET_PATH, 'font/ttf')
  const rules: string[] = []

  if (dmSans) {
    rules.push(`@font-face {
  font-family: "DM Sans";
  font-style: normal;
  font-weight: 400;
  src: url("${dmSans}") format("truetype");
}`)
  }

  if (dmSansBold) {
    rules.push(`@font-face {
  font-family: "DM Sans";
  font-style: normal;
  font-weight: 700;
  src: url("${dmSansBold}") format("truetype");
}`)
  }

  return rules.join('\n\n')
}

function piOAuthPageCss(): string {
  return replacePiOAuthTemplateTokens(readPiOAuthTextAsset(PI_OAUTH_PAGE_CSS_ASSET_PATH), {})
}

function piOAuthFaviconLinkHtml(): string {
  const image = readPiOAuthAssetDataUri(PI_OAUTH_FAVICON_ASSET_PATH, 'image/png')
  return image ? `<link rel="icon" type="image/png" href="${image}">` : ''
}

function piOAuthHeroImageHtml(): string {
  const image = readPiOAuthAssetDataUri(PI_OAUTH_HERO_IMAGE_ASSET_PATH, 'image/jpeg')
  return image ? `<img class="radius-auth-hero-image" src="${image}" alt="">` : ''
}

function piOAuthRoundLogoHtml(): string {
  const image = readPiOAuthAssetDataUri(PI_OAUTH_ROUND_LOGO_ASSET_PATH, 'image/png')
  return image ? `<img class="radius-auth-round-logo" src="${image}" alt="">` : ''
}

function renderPiOAuthFallbackPageHtml(input: PiOAuthPageInput): string {
  const title = escapePiOAuthHtml(input.title)
  const heading = escapePiOAuthHtml(input.heading)
  const body = escapePiOAuthHtml(input.body)

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${heading}</h1>`,
    `<p>${body}</p>`,
    '</main>',
    '</body>',
    '</html>',
  ].join('')
}

export function renderPiOAuthPageHtml(input: PiOAuthPageInput): string {
  const template = readPiOAuthTextAsset(PI_OAUTH_PAGE_TEMPLATE_ASSET_PATH)
  if (!template) return renderPiOAuthFallbackPageHtml(input)

  return replacePiOAuthTemplateTokens(template, {
    body: escapePiOAuthHtml(input.body),
    faviconLink: piOAuthFaviconLinkHtml(),
    fontFaceCss: piOAuthFontFaceCss(),
    heroImage: piOAuthHeroImageHtml(),
    heading: escapePiOAuthHtml(input.heading),
    pageCss: piOAuthPageCss(),
    roundLogo: piOAuthRoundLogoHtml(),
    title: escapePiOAuthHtml(input.title),
    variant: input.variant,
  })
}

export function renderPiOAuthSuccessHtml(): string {
  return renderPiOAuthPageHtml({
    body: 'Return to Radius to continue.',
    heading: "You're all set.",
    title: "You're all set.",
    variant: 'success',
  })
}

export function renderPiOAuthErrorHtml(providerName: string, message: string): string {
  return renderPiOAuthPageHtml({
    body: message,
    heading: `${providerName} sign-in failed`,
    title: `${providerName} sign-in failed`,
    variant: 'error',
  })
}
