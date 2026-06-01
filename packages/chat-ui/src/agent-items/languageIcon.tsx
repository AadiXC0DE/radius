import React from 'react'
import type { ComponentType } from 'react'
import { FileJson } from 'lucide-react'

type LanguageIconProps = {
  className?: string
  size?: string | number
  fontSize?: string | number
}

// Seti font icon component for images
// We must avoid setting width/height style if size prop is not provided, 
// to allow className (e.g. size-3.5) to control dimensions.
const createSetiIcon = (char: string, baseScale: number = 1.5): ComponentType<LanguageIconProps> =>
  ({ className, size, fontSize: fontSizeOverride }) => {
    // If size is provided (e.g. via LanguageIcon wrapper), use it to scale fontSize
    // Otherwise default to scaling up inherited font size
    let fontSize: string | number = fontSizeOverride ?? `${baseScale}em`
    
    if (fontSizeOverride !== undefined) {
      fontSize = fontSizeOverride
    } else if (typeof size === 'number') {
      fontSize = size * baseScale
    } else if (typeof size === 'string') {
      const val = parseFloat(size)
      if (!isNaN(val)) {
         // Append unit if present in original, scaling the value
         fontSize = size.replace(String(val), String(val * baseScale))
      }
    }

    const style: React.CSSProperties = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'seti',
      fontSize: fontSize,
      lineHeight: 1,
      fontStyle: 'normal', // Ensure italics don't mess up icon
    }

    // Only apply width/height if size is explicitly provided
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

const SetiImageIcon = createSetiIcon('\uE04C', 1.5)
const SetiVideoIcon = createSetiIcon('\uE09B', 1.5)
const SetiAudioIcon = createSetiIcon('\uE005', 1.5)
const SetiFontIcon = createSetiIcon('\uE033', 1.5)
const SetiDefaultIcon = createSetiIcon('\uE023', 1.5)
const SetiZipIcon = createSetiIcon('\uE0A9', 1.5)
const SetiWordIcon = createSetiIcon('\uE0A3', 1.5)
const SetiExcelIcon = createSetiIcon('\uE0A4', 1.5)
const SetiPdfIcon = createSetiIcon('\uE06D', 1.5)
const SetiMarkdownIcon = createSetiIcon('\uE060', 1.5)

// Wrapper for lucide icons to match devicon interface
const JsonIcon: ComponentType<LanguageIconProps> = ({ className, size }) => (
  <FileJson className={className} size={size} />
)

// Import devicon components dynamically
import JavascriptOriginalIcon from '@devicon/react/javascript/original'
import TypescriptOriginalIcon from '@devicon/react/typescript/original'
import ReactOriginalIcon from '@devicon/react/react/original'
import PythonOriginalIcon from '@devicon/react/python/original'
import JavaOriginalIcon from '@devicon/react/java/original'
import CplusplusOriginalIcon from '@devicon/react/cplusplus/original'
import CsharpOriginalIcon from '@devicon/react/csharp/original'
import GoOriginalIcon from '@devicon/react/go/original'
import RustOriginalIcon from '@devicon/react/rust/original'
import RubyOriginalIcon from '@devicon/react/ruby/original'
import PhpOriginalIcon from '@devicon/react/php/original'
import SwiftOriginalIcon from '@devicon/react/swift/original'
import KotlinOriginalIcon from '@devicon/react/kotlin/original'
import DartOriginalIcon from '@devicon/react/dart/original'
import ScalaOriginalIcon from '@devicon/react/scala/original'
import Html5OriginalIcon from '@devicon/react/html5/original'
import Css3OriginalIcon from '@devicon/react/css3/original'
import SassOriginalIcon from '@devicon/react/sass/original'
import LessOriginalIcon from '@devicon/react/less/plain-wordmark'
// Using lucide FileJson instead of devicon for better recognition
import VuejsOriginalIcon from '@devicon/react/vuejs/original'
import AngularOriginalIcon from '@devicon/react/angularjs/original'
import NodejsOriginalIcon from '@devicon/react/nodejs/original'
import DockerOriginalIcon from '@devicon/react/docker/original'
import GitOriginalIcon from '@devicon/react/git/original'
import BashOriginalIcon from '@devicon/react/bash/original'
import YamlOriginalIcon from '@devicon/react/yaml/original'
import XmlOriginalIcon from '@devicon/react/xml/original'
import LuaOriginalIcon from '@devicon/react/lua/original'
import PerlOriginalIcon from '@devicon/react/perl/original'
import ROriginalIcon from '@devicon/react/r/original'
import MatlabOriginalIcon from '@devicon/react/matlab/original'
import SqlOriginalIcon from '@devicon/react/mysql/original'
import PostgresqlOriginalIcon from '@devicon/react/postgresql/original'

type LanguageIconMap = Record<string, ComponentType<LanguageIconProps>>

const languageIconMap: LanguageIconMap = {
  javascript: JavascriptOriginalIcon,
  js: JavascriptOriginalIcon,
  cjs: JavascriptOriginalIcon,
  jsx: ReactOriginalIcon,
  typescript: TypescriptOriginalIcon,
  ts: TypescriptOriginalIcon,
  tsx: ReactOriginalIcon,
  python: PythonOriginalIcon,
  py: PythonOriginalIcon,
  java: JavaOriginalIcon,
  cpp: CplusplusOriginalIcon,
  cxx: CplusplusOriginalIcon,
  c: CplusplusOriginalIcon,
  csharp: CsharpOriginalIcon,
  cs: CsharpOriginalIcon,
  go: GoOriginalIcon,
  rust: RustOriginalIcon,
  rs: RustOriginalIcon,
  ruby: RubyOriginalIcon,
  rb: RubyOriginalIcon,
  php: PhpOriginalIcon,
  swift: SwiftOriginalIcon,
  kotlin: KotlinOriginalIcon,
  kt: KotlinOriginalIcon,
  dart: DartOriginalIcon,
  scala: ScalaOriginalIcon,
  html: Html5OriginalIcon,
  htm: Html5OriginalIcon,
  xhtml: Html5OriginalIcon,
  css: Css3OriginalIcon,
  sass: SassOriginalIcon,
  scss: SassOriginalIcon,
  less: LessOriginalIcon,
  json: JsonIcon,
  // Images
  png: SetiImageIcon,
  jpg: SetiImageIcon,
  jpeg: SetiImageIcon,
  gif: SetiImageIcon,
  webp: SetiImageIcon,
  ico: SetiImageIcon,
  svg: XmlOriginalIcon, // SVG has its own icon in devicon, but we could use Seti if preferred
  avif: SetiImageIcon,
  pxm: SetiImageIcon,
  svgx: SetiImageIcon,
  tiff: SetiImageIcon,
  
  // Video
  mov: SetiVideoIcon,
  ogv: SetiVideoIcon,
  webm: SetiVideoIcon,
  avi: SetiVideoIcon,
  mpg: SetiVideoIcon,
  mp4: SetiVideoIcon,
  
  // Audio
  mp3: SetiAudioIcon,
  ogg: SetiAudioIcon,
  wav: SetiAudioIcon,
  flac: SetiAudioIcon,
  
  // Fonts
  eot: SetiFontIcon,
  ttf: SetiFontIcon,
  woff: SetiFontIcon,
  woff2: SetiFontIcon,
  otf: SetiFontIcon,
  
  // Documents
  txt: SetiDefaultIcon,
  doc: SetiWordIcon,
  docx: SetiWordIcon,
  pdf: SetiPdfIcon,
  xls: SetiExcelIcon,
  xlsx: SetiExcelIcon,
  csv: SetiExcelIcon,
  
  // Archives
  zip: SetiZipIcon,
  jar: SetiZipIcon,
  wgt: SetiZipIcon,
  
  markdown: SetiMarkdownIcon,
  md: SetiMarkdownIcon,
  mdx: SetiMarkdownIcon,
  vue: VuejsOriginalIcon,
  vuejs: VuejsOriginalIcon,
  angular: AngularOriginalIcon,
  angularjs: AngularOriginalIcon,
  nodejs: NodejsOriginalIcon,
  node: NodejsOriginalIcon,
  docker: DockerOriginalIcon,
  dockerfile: DockerOriginalIcon,
  git: GitOriginalIcon,
  bash: BashOriginalIcon,
  sh: BashOriginalIcon,
  shell: BashOriginalIcon,
  zsh: BashOriginalIcon,
  yaml: YamlOriginalIcon,
  yml: YamlOriginalIcon,
  xml: XmlOriginalIcon,
  lua: LuaOriginalIcon,
  perl: PerlOriginalIcon,
  pl: PerlOriginalIcon,
  r: ROriginalIcon,
  matlab: MatlabOriginalIcon,
  sql: SqlOriginalIcon,
  mysql: SqlOriginalIcon,
  postgresql: PostgresqlOriginalIcon,
  postgres: PostgresqlOriginalIcon,
}

/**
 * Detects the programming language from a file path
 */
export function detectLanguageFromPath(path?: string): string | undefined {
  if (!path) return undefined
  const lower = path.toLowerCase()
  
  // Extract file extension
  const lastDot = lower.lastIndexOf('.')
  if (lastDot === -1) return undefined
  
  const extension = lower.substring(lastDot + 1)
  
  // Handle special cases
  if (lower.endsWith('.tsx')) return 'tsx'
  if (lower.endsWith('.jsx')) return 'jsx'
  if (lower.endsWith('.dockerfile')) return 'docker'
  if (lower.includes('dockerfile')) return 'docker'
  
  // Handle special file names (extract filename from path)
  const fileName = lower.split(/[/\\]/).pop() || ''
  if (fileName === 'gemfile' || fileName === 'gemfile.lock') return 'ruby'
  
  return extension
}

/**
 * Gets the appropriate devicon component for a file path
 * Returns undefined if no matching icon is found
 */
export function getLanguageIconComponent(
  path?: string
): ComponentType<LanguageIconProps> | undefined {
  const language = detectLanguageFromPath(path)
  if (!language) return undefined
  
  return languageIconMap[language]
}

/**
 * Renders a language icon for a file path
 * Falls back to a default icon if no match is found
 */
export function LanguageIcon({ 
  path, 
  className = '',
  size = '1em',
  fallback = '📄'
}: { 
  path?: string
  className?: string
  size?: string | number
  fallback?: string
}) {
  const IconComponent = getLanguageIconComponent(path)
  
  if (IconComponent) {
    return <IconComponent className={className} size={size} />
  }
  
  return <span className={className}>{fallback}</span>
}

/**
 * Gets icon metadata (component and color class) for a file path
 * Useful for components that need to render icons with custom styling
 */
export function getLanguageIconData(path?: string): {
  component: ComponentType<LanguageIconProps> | null
  fallback: string
  colorClass: string
} {
  const IconComponent = getLanguageIconComponent(path)
  const language = detectLanguageFromPath(path)
  
  // Default fallback
  const fallback = '📄'
  
  // Color classes based on language families
  let colorClass = 'text-neutral-400 dark:text-neutral-500'
  
  if (!language) {
    return { component: SetiDefaultIcon, fallback, colorClass: 'text-neutral-400 dark:text-neutral-500' }
  }
  
  // Set color classes based on language families
  if (['javascript', 'js', 'cjs', 'jsx', 'typescript', 'ts', 'tsx', 'react', 'nodejs', 'node'].includes(language)) {
    colorClass = 'text-blue-400 dark:text-blue-400'
  } else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'avif', 'pxm', 'svgx', 'tiff'].includes(language)) {
    colorClass = 'text-[#a074c4] dark:text-[#a074c4]' // Seti image icon color
  } else if (['mov', 'ogv', 'webm', 'avi', 'mpg', 'mp4'].includes(language)) {
    colorClass = 'text-[#f55385] dark:text-[#f55385]' // Seti video icon color
  } else if (['mp3', 'ogg', 'wav', 'flac'].includes(language)) {
    colorClass = 'text-[#a074c4] dark:text-[#a074c4]' // Seti audio icon color
  } else if (['eot', 'ttf', 'woff', 'woff2', 'otf'].includes(language)) {
    colorClass = 'text-[#cc3e44] dark:text-[#cc3e44]' // Seti font icon color
  } else if (['txt'].includes(language)) {
    colorClass = 'text-[#519aba] dark:text-[#519aba]' // Seti info icon color
  } else if (['doc', 'docx'].includes(language)) {
    colorClass = 'text-[#519aba] dark:text-[#519aba]' // Seti word icon color
  } else if (['pdf'].includes(language)) {
    colorClass = 'text-[#cc3e44] dark:text-[#cc3e44]' // Seti pdf icon color
  } else if (['xls', 'xlsx', 'csv'].includes(language)) {
    colorClass = 'text-[#8dc149] dark:text-[#8dc149]' // Seti excel/csv icon color
  } else if (['zip', 'jar', 'wgt'].includes(language)) {
    colorClass = 'text-[#cc3e44] dark:text-[#cc3e44]' // Seti zip icon color
  } else if (['python', 'py'].includes(language)) {
    colorClass = 'text-yellow-400 dark:text-yellow-400'
  } else if (['html', 'htm', 'xhtml'].includes(language)) {
    colorClass = 'text-orange-400 dark:text-orange-400'
  } else if (['css', 'sass', 'scss', 'less'].includes(language)) {
    colorClass = 'text-blue-400 dark:text-blue-400'
  } else if (['json'].includes(language)) {
    colorClass = 'text-yellow-400 dark:text-yellow-400'
  } else if (['markdown', 'md', 'mdx'].includes(language)) {
    colorClass = 'text-[#498ba7] dark:text-[#519aba]'
  } else if (['java'].includes(language)) {
    colorClass = 'text-red-400 dark:text-red-400'
  } else if (['rust', 'rs'].includes(language)) {
    colorClass = 'text-orange-500 dark:text-orange-500'
  } else if (['go'].includes(language)) {
    colorClass = 'text-cyan-400 dark:text-cyan-400'
  } else if (['ruby', 'rb'].includes(language)) {
    colorClass = 'text-red-500 dark:text-red-500'
  } else if (['vue', 'vuejs'].includes(language)) {
    colorClass = 'text-green-400 dark:text-green-400'
  } else if (['docker', 'dockerfile'].includes(language)) {
    colorClass = 'text-blue-400 dark:text-blue-400'
  }
  
  return {
    component: IconComponent || SetiDefaultIcon,
    fallback,
    colorClass,
  }
}

// --- Seti icon lookup for source control panel ---

const SETI_BLUE    = 'text-[#498ba7] dark:text-[#519aba]'
const SETI_GREEN   = 'text-[#7fae42] dark:text-[#8dc149]'
const SETI_ORANGE  = 'text-[#cc6d2e] dark:text-[#e37933]'
const SETI_PINK    = 'text-[#dd4b78] dark:text-[#f55385]'
const SETI_PURPLE  = 'text-[#9068b0] dark:text-[#a074c4]'
const SETI_RED     = 'text-[#b8383d] dark:text-[#cc3e44]'
const SETI_YELLOW  = 'text-[#b7b73b] dark:text-[#cbcb41]'
const SETI_GREY    = 'text-[#627379] dark:text-[#6d8086]'
const SETI_WHITE   = 'text-[#bfc2c1] dark:text-[#d4d7d6]'

type SetiEntry = { glyph: string; color: string }

const setiExtensionMap: Record<string, SetiEntry> = {
  // Languages
  js:     { glyph: '\uE051', color: SETI_YELLOW },
  cjs:    { glyph: '\uE051', color: SETI_YELLOW },
  mjs:    { glyph: '\uE051', color: SETI_YELLOW },
  ts:     { glyph: '\uE099', color: SETI_BLUE },
  tsx:    { glyph: '\uE07D', color: SETI_BLUE },
  jsx:    { glyph: '\uE07D', color: SETI_BLUE },
  py:     { glyph: '\uE07B', color: SETI_BLUE },
  rb:     { glyph: '\uE081', color: SETI_RED },
  go:     { glyph: '\uE039', color: SETI_BLUE },
  rs:     { glyph: '\uE082', color: SETI_GREY },
  java:   { glyph: '\uE050', color: SETI_RED },
  c:      { glyph: '\uE00C', color: SETI_BLUE },
  h:      { glyph: '\uE00C', color: SETI_PURPLE },
  cpp:    { glyph: '\uE01A', color: SETI_BLUE },
  cxx:    { glyph: '\uE01A', color: SETI_BLUE },
  cc:     { glyph: '\uE01A', color: SETI_BLUE },
  hpp:    { glyph: '\uE01A', color: SETI_PURPLE },
  cs:     { glyph: '\uE00B', color: SETI_BLUE },
  swift:  { glyph: '\uE092', color: SETI_ORANGE },
  dart:   { glyph: '\uE021', color: SETI_BLUE },
  kt:     { glyph: '\uE058', color: SETI_ORANGE },
  kts:    { glyph: '\uE058', color: SETI_ORANGE },
  scala:  { glyph: '\uE086', color: SETI_RED },
  php:    { glyph: '\uE070', color: SETI_PURPLE },
  lua:    { glyph: '\uE05E', color: SETI_BLUE },
  pl:     { glyph: '\uE06E', color: SETI_BLUE },
  r:      { glyph: '\uE001', color: SETI_BLUE },
  ex:     { glyph: '\uE028', color: SETI_PURPLE },
  exs:    { glyph: '\uE029', color: SETI_PURPLE },
  erl:    { glyph: '\uE028', color: SETI_RED },
  hs:     { glyph: '\uE044', color: SETI_PURPLE },
  clj:    { glyph: '\uE013', color: SETI_GREEN },
  cljs:   { glyph: '\uE013', color: SETI_GREEN },

  // Web
  html:   { glyph: '\uE048', color: SETI_ORANGE },
  htm:    { glyph: '\uE048', color: SETI_ORANGE },
  xhtml:  { glyph: '\uE048', color: SETI_ORANGE },
  css:    { glyph: '\uE01D', color: SETI_BLUE },
  scss:   { glyph: '\uE084', color: SETI_PINK },
  sass:   { glyph: '\uE084', color: SETI_PINK },
  less:   { glyph: '\uE01D', color: SETI_BLUE },
  vue:    { glyph: '\uE09D', color: SETI_GREEN },
  svelte: { glyph: '\uE090', color: SETI_RED },

  // Data
  json:   { glyph: '\uE055', color: SETI_YELLOW },
  jsonc:  { glyph: '\uE055', color: SETI_YELLOW },
  yaml:   { glyph: '\uE0A7', color: SETI_PURPLE },
  yml:    { glyph: '\uE0A7', color: SETI_PURPLE },
  xml:    { glyph: '\uE0A5', color: SETI_ORANGE },
  sql:    { glyph: '\uE022', color: SETI_PINK },
  graphql:{ glyph: '\uE03E', color: SETI_PINK },
  gql:    { glyph: '\uE03E', color: SETI_PINK },
  md:     { glyph: '\uE060', color: SETI_BLUE },
  mdx:    { glyph: '\uE060', color: SETI_BLUE },
  txt:    { glyph: '\uE04D', color: SETI_WHITE },
  csv:    { glyph: '\uE01E', color: SETI_GREEN },

  // Config
  toml:   { glyph: '\uE019', color: SETI_GREY },
  ini:    { glyph: '\uE019', color: SETI_GREY },
  cfg:    { glyph: '\uE019', color: SETI_GREY },
  conf:   { glyph: '\uE019', color: SETI_GREY },
  env:    { glyph: '\uE019', color: SETI_GREY },
  editorconfig: { glyph: '\uE026', color: SETI_GREY },
  gitignore:    { glyph: '\uE034', color: SETI_GREY },
  gitattributes:{ glyph: '\uE034', color: SETI_GREY },
  eslintrc:     { glyph: '\uE02C', color: SETI_PURPLE },
  prettierrc:   { glyph: '\uE019', color: SETI_BLUE },
  babelrc:      { glyph: '\uE006', color: SETI_YELLOW },
  lock:         { glyph: '\uE05D', color: SETI_GREY },

  // Shell
  sh:     { glyph: '\uE089', color: SETI_GREY },
  bash:   { glyph: '\uE089', color: SETI_GREY },
  zsh:    { glyph: '\uE089', color: SETI_GREY },
  fish:   { glyph: '\uE089', color: SETI_GREY },
  ps1:    { glyph: '\uE074', color: SETI_BLUE },
  psm1:   { glyph: '\uE074', color: SETI_BLUE },
  bat:    { glyph: '\uE089', color: SETI_GREY },
  cmd:    { glyph: '\uE089', color: SETI_GREY },

  // Media - Images
  png:    { glyph: '\uE04C', color: SETI_PURPLE },
  jpg:    { glyph: '\uE04C', color: SETI_PURPLE },
  jpeg:   { glyph: '\uE04C', color: SETI_PURPLE },
  gif:    { glyph: '\uE04C', color: SETI_PURPLE },
  webp:   { glyph: '\uE04C', color: SETI_PURPLE },
  ico:    { glyph: '\uE04C', color: SETI_PURPLE },
  avif:   { glyph: '\uE04C', color: SETI_PURPLE },
  bmp:    { glyph: '\uE04C', color: SETI_PURPLE },
  tiff:   { glyph: '\uE04C', color: SETI_PURPLE },
  pxm:    { glyph: '\uE04C', color: SETI_PURPLE },
  svg:    { glyph: '\uE091', color: SETI_PURPLE },
  svgx:   { glyph: '\uE091', color: SETI_PURPLE },

  // Media - Video
  mp4:    { glyph: '\uE09B', color: SETI_PINK },
  mov:    { glyph: '\uE09B', color: SETI_PINK },
  avi:    { glyph: '\uE09B', color: SETI_PINK },
  webm:   { glyph: '\uE09B', color: SETI_PINK },
  mkv:    { glyph: '\uE09B', color: SETI_PINK },
  ogv:    { glyph: '\uE09B', color: SETI_PINK },
  mpg:    { glyph: '\uE09B', color: SETI_PINK },

  // Media - Audio
  mp3:    { glyph: '\uE005', color: SETI_PURPLE },
  wav:    { glyph: '\uE005', color: SETI_PURPLE },
  ogg:    { glyph: '\uE005', color: SETI_PURPLE },
  flac:   { glyph: '\uE005', color: SETI_PURPLE },
  aac:    { glyph: '\uE005', color: SETI_PURPLE },
  m4a:    { glyph: '\uE005', color: SETI_PURPLE },

  // Fonts
  ttf:    { glyph: '\uE033', color: SETI_RED },
  otf:    { glyph: '\uE033', color: SETI_RED },
  woff:   { glyph: '\uE033', color: SETI_RED },
  woff2:  { glyph: '\uE033', color: SETI_RED },
  eot:    { glyph: '\uE033', color: SETI_RED },

  // Documents
  pdf:    { glyph: '\uE06D', color: SETI_RED },
  doc:    { glyph: '\uE0A3', color: SETI_BLUE },
  docx:   { glyph: '\uE0A3', color: SETI_BLUE },
  xls:    { glyph: '\uE0A4', color: SETI_GREEN },
  xlsx:   { glyph: '\uE0A4', color: SETI_GREEN },

  // Archives
  zip:    { glyph: '\uE0A9', color: SETI_RED },
  tar:    { glyph: '\uE0A9', color: SETI_RED },
  gz:     { glyph: '\uE0A9', color: SETI_RED },
  jar:    { glyph: '\uE0A9', color: SETI_RED },
  wgt:    { glyph: '\uE0A9', color: SETI_RED },
}

const setiFilenameMap: Record<string, SetiEntry> = {
  'readme':       { glyph: '\uE04D', color: SETI_BLUE },
  'readme.md':    { glyph: '\uE04D', color: SETI_BLUE },
  'readme.txt':   { glyph: '\uE04D', color: SETI_BLUE },
  'changelog':    { glyph: '\uE012', color: SETI_BLUE },
  'changelog.md': { glyph: '\uE012', color: SETI_BLUE },
  'license':      { glyph: '\uE05A', color: SETI_YELLOW },
  'license.md':   { glyph: '\uE05A', color: SETI_YELLOW },
  'license.txt':  { glyph: '\uE05A', color: SETI_YELLOW },
  'licence':      { glyph: '\uE05A', color: SETI_YELLOW },
  'licence.md':   { glyph: '\uE05A', color: SETI_YELLOW },
  'dockerfile':   { glyph: '\uE025', color: SETI_BLUE },
  'docker-compose.yml': { glyph: '\uE025', color: SETI_BLUE },
  'docker-compose.yaml': { glyph: '\uE025', color: SETI_BLUE },
  'makefile':     { glyph: '\uE05F', color: SETI_ORANGE },
  'gemfile':      { glyph: '\uE081', color: SETI_RED },
  'rakefile':     { glyph: '\uE081', color: SETI_RED },
  'gruntfile.js': { glyph: '\uE03F', color: SETI_ORANGE },
  'gulpfile.js':  { glyph: '\uE040', color: SETI_ORANGE },
  'package.json': { glyph: '\uE055', color: SETI_YELLOW },
  'tsconfig.json':{ glyph: '\uE097', color: SETI_BLUE },
  '.gitignore':   { glyph: '\uE034', color: SETI_GREY },
  '.gitattributes': { glyph: '\uE034', color: SETI_GREY },
  '.eslintrc':    { glyph: '\uE02C', color: SETI_PURPLE },
  '.eslintrc.js': { glyph: '\uE02C', color: SETI_PURPLE },
  '.eslintrc.json': { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.js':  { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.mjs': { glyph: '\uE02C', color: SETI_PURPLE },
  'eslint.config.ts':  { glyph: '\uE02C', color: SETI_PURPLE },
  '.babelrc':     { glyph: '\uE006', color: SETI_YELLOW },
  'babel.config.js': { glyph: '\uE006', color: SETI_YELLOW },
  'webpack.config.js': { glyph: '\uE0A0', color: SETI_BLUE },
  'webpack.config.ts': { glyph: '\uE0A0', color: SETI_BLUE },
  'vite.config.js':  { glyph: '\uE09C', color: SETI_YELLOW },
  'vite.config.ts':  { glyph: '\uE09C', color: SETI_YELLOW },
  'vite.config.mts': { glyph: '\uE09C', color: SETI_YELLOW },
  '.env':         { glyph: '\uE019', color: SETI_GREY },
  '.env.local':   { glyph: '\uE019', color: SETI_GREY },
  '.env.production': { glyph: '\uE019', color: SETI_GREY },
  '.env.development': { glyph: '\uE019', color: SETI_GREY },
  '.prettierrc':  { glyph: '\uE019', color: SETI_BLUE },
  '.editorconfig':{ glyph: '\uE026', color: SETI_GREY },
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

/**
 * Returns a Seti font icon component and its exact Seti color class for any file path.
 * Always returns a component (never null) — falls back to the default Seti file icon.
 */
export function getSetiIconData(path?: string): {
  component: ComponentType<LanguageIconProps>
  colorClass: string
} {
  const defaultResult = { component: getOrCreateSetiIcon('\uE023'), colorClass: SETI_WHITE }

  if (!path) return defaultResult

  const lower = path.toLowerCase()
  const fileName = lower.split(/[/\\]/).pop() || ''

  // Special filenames first
  const filenameEntry = setiFilenameMap[fileName]
  if (filenameEntry) {
    return { component: getOrCreateSetiIcon(filenameEntry.glyph), colorClass: filenameEntry.color }
  }

  // Extension lookup
  const lastDot = fileName.lastIndexOf('.')
  if (lastDot !== -1) {
    const ext = fileName.substring(lastDot + 1)
    const extEntry = setiExtensionMap[ext]
    if (extEntry) {
      return { component: getOrCreateSetiIcon(extEntry.glyph), colorClass: extEntry.color }
    }
  }

  return defaultResult
}
