import React from 'react'
import type { ComponentType } from 'react'

export type LanguageIconProps = {
  className?: string
  color?: string
  size?: string | number
  fontSize?: string | number
}

export const createSetiIcon = (char: string, baseScale: number = 1.5): ComponentType<LanguageIconProps> =>
  ({ className, color, size, fontSize: fontSizeOverride }) => {
    let fontSize: string | number = fontSizeOverride ?? `${baseScale}em`

    if (fontSizeOverride !== undefined) {
      fontSize = fontSizeOverride
    } else if (typeof size === 'number') {
      fontSize = size * baseScale
    } else if (typeof size === 'string') {
      const value = parseFloat(size)
      if (!Number.isNaN(value)) {
        fontSize = size.replace(String(value), String(value * baseScale))
      }
    }

    const style: React.CSSProperties = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'seti',
      fontSize,
      color,
      lineHeight: 1,
      fontStyle: 'normal',
    }

    if (size) {
      style.width = size
      style.height = size
    }

    return (
      <span
        className={className}
        style={style}
      >
        {char}
      </span>
    )
  }

const SETI_BLUE = 'text-[#498ba7] dark:text-[#519aba]'
const SETI_GREEN = 'text-[#7fae42] dark:text-[#8dc149]'
const SETI_ORANGE = 'text-[#cc6d2e] dark:text-[#e37933]'
const SETI_PINK = 'text-[#dd4b78] dark:text-[#f55385]'
const SETI_PURPLE = 'text-[#9068b0] dark:text-[#a074c4]'
const SETI_RED = 'text-[#b8383d] dark:text-[#cc3e44]'
const SETI_YELLOW = 'text-[#b7b73b] dark:text-[#cbcb41]'
const SETI_GREY = 'text-[#627379] dark:text-[#6d8086]'
const SETI_WHITE = 'text-[#bfc2c1] dark:text-[#d4d7d6]'

type SetiEntry = { glyph: string; color: string }

const setiExtensionMap: Record<string, SetiEntry> = {
  js: { glyph: '\uE051', color: SETI_YELLOW },
  cjs: { glyph: '\uE051', color: SETI_YELLOW },
  mjs: { glyph: '\uE051', color: SETI_YELLOW },
  ts: { glyph: '\uE099', color: SETI_BLUE },
  tsx: { glyph: '\uE07D', color: SETI_BLUE },
  jsx: { glyph: '\uE07D', color: SETI_BLUE },
  py: { glyph: '\uE07B', color: SETI_BLUE },
  rb: { glyph: '\uE081', color: SETI_RED },
  go: { glyph: '\uE039', color: SETI_BLUE },
  rs: { glyph: '\uE082', color: SETI_GREY },
  java: { glyph: '\uE050', color: SETI_RED },
  c: { glyph: '\uE00C', color: SETI_BLUE },
  h: { glyph: '\uE00C', color: SETI_PURPLE },
  cpp: { glyph: '\uE01A', color: SETI_BLUE },
  cxx: { glyph: '\uE01A', color: SETI_BLUE },
  cc: { glyph: '\uE01A', color: SETI_BLUE },
  hpp: { glyph: '\uE01A', color: SETI_PURPLE },
  cs: { glyph: '\uE00B', color: SETI_BLUE },
  swift: { glyph: '\uE092', color: SETI_ORANGE },
  dart: { glyph: '\uE021', color: SETI_BLUE },
  kt: { glyph: '\uE058', color: SETI_ORANGE },
  kts: { glyph: '\uE058', color: SETI_ORANGE },
  scala: { glyph: '\uE086', color: SETI_RED },
  php: { glyph: '\uE070', color: SETI_PURPLE },
  lua: { glyph: '\uE05E', color: SETI_BLUE },
  pl: { glyph: '\uE06E', color: SETI_BLUE },
  r: { glyph: '\uE001', color: SETI_BLUE },
  ex: { glyph: '\uE028', color: SETI_PURPLE },
  exs: { glyph: '\uE029', color: SETI_PURPLE },
  erl: { glyph: '\uE028', color: SETI_RED },
  hs: { glyph: '\uE044', color: SETI_PURPLE },
  clj: { glyph: '\uE013', color: SETI_GREEN },
  cljs: { glyph: '\uE013', color: SETI_GREEN },

  html: { glyph: '\uE048', color: SETI_ORANGE },
  htm: { glyph: '\uE048', color: SETI_ORANGE },
  xhtml: { glyph: '\uE048', color: SETI_ORANGE },
  css: { glyph: '\uE01D', color: SETI_BLUE },
  scss: { glyph: '\uE084', color: SETI_PINK },
  sass: { glyph: '\uE084', color: SETI_PINK },
  less: { glyph: '\uE01D', color: SETI_BLUE },
  vue: { glyph: '\uE09D', color: SETI_GREEN },
  svelte: { glyph: '\uE090', color: SETI_RED },

  json: { glyph: '\uE055', color: SETI_YELLOW },
  jsonc: { glyph: '\uE055', color: SETI_YELLOW },
  yaml: { glyph: '\uE0A7', color: SETI_PURPLE },
  yml: { glyph: '\uE0A7', color: SETI_PURPLE },
  xml: { glyph: '\uE0A5', color: SETI_ORANGE },
  sql: { glyph: '\uE022', color: SETI_PINK },
  graphql: { glyph: '\uE03E', color: SETI_PINK },
  gql: { glyph: '\uE03E', color: SETI_PINK },
  md: { glyph: '\uE04D', color: SETI_BLUE },
  mdx: { glyph: '\uE04D', color: SETI_BLUE },
  txt: { glyph: '\uE04D', color: SETI_WHITE },
  csv: { glyph: '\uE01E', color: SETI_GREEN },

  toml: { glyph: '\uE019', color: SETI_GREY },
  ini: { glyph: '\uE019', color: SETI_GREY },
  cfg: { glyph: '\uE019', color: SETI_GREY },
  conf: { glyph: '\uE019', color: SETI_GREY },
  env: { glyph: '\uE019', color: SETI_GREY },
  editorconfig: { glyph: '\uE026', color: SETI_GREY },
  gitignore: { glyph: '\uE034', color: SETI_GREY },
  gitattributes: { glyph: '\uE034', color: SETI_GREY },
  eslintrc: { glyph: '\uE02C', color: SETI_PURPLE },
  prettierrc: { glyph: '\uE019', color: SETI_BLUE },
  babelrc: { glyph: '\uE006', color: SETI_YELLOW },
  lock: { glyph: '\uE05D', color: SETI_GREY },

  sh: { glyph: '\uE089', color: SETI_GREY },
  bash: { glyph: '\uE089', color: SETI_GREY },
  zsh: { glyph: '\uE089', color: SETI_GREY },
  fish: { glyph: '\uE089', color: SETI_GREY },
  ps1: { glyph: '\uE074', color: SETI_BLUE },
  psm1: { glyph: '\uE074', color: SETI_BLUE },
  bat: { glyph: '\uE089', color: SETI_GREY },
  cmd: { glyph: '\uE089', color: SETI_GREY },

  png: { glyph: '\uE04C', color: SETI_PURPLE },
  jpg: { glyph: '\uE04C', color: SETI_PURPLE },
  jpeg: { glyph: '\uE04C', color: SETI_PURPLE },
  gif: { glyph: '\uE04C', color: SETI_PURPLE },
  webp: { glyph: '\uE04C', color: SETI_PURPLE },
  ico: { glyph: '\uE04C', color: SETI_PURPLE },
  avif: { glyph: '\uE04C', color: SETI_PURPLE },
  bmp: { glyph: '\uE04C', color: SETI_PURPLE },
  tiff: { glyph: '\uE04C', color: SETI_PURPLE },
  pxm: { glyph: '\uE04C', color: SETI_PURPLE },
  svg: { glyph: '\uE091', color: SETI_PURPLE },
  svgx: { glyph: '\uE091', color: SETI_PURPLE },

  mp4: { glyph: '\uE09B', color: SETI_PINK },
  mov: { glyph: '\uE09B', color: SETI_PINK },
  avi: { glyph: '\uE09B', color: SETI_PINK },
  webm: { glyph: '\uE09B', color: SETI_PINK },
  mkv: { glyph: '\uE09B', color: SETI_PINK },
  ogv: { glyph: '\uE09B', color: SETI_PINK },
  mpg: { glyph: '\uE09B', color: SETI_PINK },

  mp3: { glyph: '\uE005', color: SETI_PURPLE },
  wav: { glyph: '\uE005', color: SETI_PURPLE },
  ogg: { glyph: '\uE005', color: SETI_PURPLE },
  flac: { glyph: '\uE005', color: SETI_PURPLE },
  aac: { glyph: '\uE005', color: SETI_PURPLE },
  m4a: { glyph: '\uE005', color: SETI_PURPLE },

  ttf: { glyph: '\uE033', color: SETI_RED },
  otf: { glyph: '\uE033', color: SETI_RED },
  woff: { glyph: '\uE033', color: SETI_RED },
  woff2: { glyph: '\uE033', color: SETI_RED },
  eot: { glyph: '\uE033', color: SETI_RED },

  pdf: { glyph: '\uE06D', color: SETI_RED },
  doc: { glyph: '\uE0A3', color: SETI_BLUE },
  docx: { glyph: '\uE0A3', color: SETI_BLUE },
  xls: { glyph: '\uE0A4', color: SETI_GREEN },
  xlsx: { glyph: '\uE0A4', color: SETI_GREEN },

  zip: { glyph: '\uE0A9', color: SETI_RED },
  tar: { glyph: '\uE0A9', color: SETI_RED },
  gz: { glyph: '\uE0A9', color: SETI_RED },
  jar: { glyph: '\uE0A9', color: SETI_RED },
  wgt: { glyph: '\uE0A9', color: SETI_RED },
}

const setiFilenameMap: Record<string, SetiEntry> = {
  readme: { glyph: '\uE04D', color: SETI_BLUE },
  'readme.md': { glyph: '\uE04D', color: SETI_BLUE },
  'readme.txt': { glyph: '\uE04D', color: SETI_BLUE },
  changelog: { glyph: '\uE012', color: SETI_BLUE },
  'changelog.md': { glyph: '\uE012', color: SETI_BLUE },
  license: { glyph: '\uE05A', color: SETI_YELLOW },
  'license.md': { glyph: '\uE05A', color: SETI_YELLOW },
  'license.txt': { glyph: '\uE05A', color: SETI_YELLOW },
  licence: { glyph: '\uE05A', color: SETI_YELLOW },
  'licence.md': { glyph: '\uE05A', color: SETI_YELLOW },
  dockerfile: { glyph: '\uE025', color: SETI_BLUE },
  'docker-compose.yml': { glyph: '\uE025', color: SETI_BLUE },
  'docker-compose.yaml': { glyph: '\uE025', color: SETI_BLUE },
  makefile: { glyph: '\uE05F', color: SETI_ORANGE },
  gemfile: { glyph: '\uE081', color: SETI_RED },
  rakefile: { glyph: '\uE081', color: SETI_RED },
  'gruntfile.js': { glyph: '\uE03F', color: SETI_ORANGE },
  'gulpfile.js': { glyph: '\uE040', color: SETI_ORANGE },
  'package.json': { glyph: '\uE055', color: SETI_YELLOW },
  'tsconfig.json': { glyph: '\uE097', color: SETI_BLUE },
  '.gitignore': { glyph: '\uE034', color: SETI_GREY },
  '.gitattributes': { glyph: '\uE034', color: SETI_GREY },
  '.eslintrc': { glyph: '\uE02C', color: SETI_PURPLE },
  '.eslintrc.js': { glyph: '\uE02C', color: SETI_PURPLE },
  '.eslintrc.json': { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.js': { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.mjs': { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.ts': { glyph: '\uE02C', color: SETI_PURPLE },
  '.babelrc': { glyph: '\uE006', color: SETI_YELLOW },
  'babel.config.js': { glyph: '\uE006', color: SETI_YELLOW },
  'webpack.config.js': { glyph: '\uE0A0', color: SETI_BLUE },
  'webpack.config.ts': { glyph: '\uE0A0', color: SETI_BLUE },
  'vite.config.js': { glyph: '\uE09C', color: SETI_YELLOW },
  'vite.config.ts': { glyph: '\uE09C', color: SETI_YELLOW },
  'vite.config.mts': { glyph: '\uE09C', color: SETI_YELLOW },
  '.env': { glyph: '\uE019', color: SETI_GREY },
  '.env.local': { glyph: '\uE019', color: SETI_GREY },
  '.env.production': { glyph: '\uE019', color: SETI_GREY },
  '.env.development': { glyph: '\uE019', color: SETI_GREY },
  '.prettierrc': { glyph: '\uE019', color: SETI_BLUE },
  '.editorconfig': { glyph: '\uE026', color: SETI_GREY },
}

const setiIconCache = new Map<string, ComponentType<LanguageIconProps>>()

function getOrCreateSetiIcon(glyph: string): ComponentType<LanguageIconProps> {
  let icon = setiIconCache.get(glyph)
  if (!icon) {
    icon = createSetiIcon(glyph, 1.5)
    setiIconCache.set(glyph, icon)
  }
  return icon
}

export function getSetiIconData(path?: string): {
  component: ComponentType<LanguageIconProps>
  colorClass: string
  glyph: string
} {
  const defaultEntry = { glyph: '\uE023', color: SETI_WHITE }
  const defaultResult = {
    component: getOrCreateSetiIcon(defaultEntry.glyph),
    colorClass: defaultEntry.color,
    glyph: defaultEntry.glyph,
  }

  if (!path) return defaultResult

  const lower = path.toLowerCase()
  const fileName = lower.split(/[/\\]/).pop() || ''
  const filenameEntry = setiFilenameMap[fileName]
  if (filenameEntry) {
    return {
      component: getOrCreateSetiIcon(filenameEntry.glyph),
      colorClass: filenameEntry.color,
      glyph: filenameEntry.glyph,
    }
  }

  const lastDot = fileName.lastIndexOf('.')
  if (lastDot !== -1) {
    const extension = fileName.substring(lastDot + 1)
    const extensionEntry = setiExtensionMap[extension]
    if (extensionEntry) {
      return {
        component: getOrCreateSetiIcon(extensionEntry.glyph),
        colorClass: extensionEntry.color,
        glyph: extensionEntry.glyph,
      }
    }
  }

  return defaultResult
}
