import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { writeUtf8FileSync } from './encoding/safe-utf8.ts'

const BRANCH_NAME_MARKUP_TOKEN = '{{BRANCH_NAME_MARKUP}}'
const BRANCH_NAME_CLIP_PATH = 'M16 174H373C402.823 174 427 149.823 427 120V50H16V174Z'
const BRANCH_NAME_CLIP_LEFT_X = 16
const BRANCH_NAME_CLIP_RIGHT_X = 427
const BRANCH_NAME_FONT_SIZE = 114
const BRANCH_NAME_START_X = 62
const BRANCH_NAME_BASELINE_Y = 150
const TICKER_EDGE_PADDING = 24
export const DEVELOPMENT_DOCK_ICON_FRAME_INTERVAL_MS = 30

type BuildDevelopmentDockIconSvgOptions = {
  frameOffsetX?: number
  includeHoverAnimation?: boolean
}

export function getCurrentGitBranchName(cwd: string): string | null {
  try {
    const branchName = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()

    if (!branchName || branchName === 'HEAD') return null
    return branchName
  } catch {
    return null
  }
}

export function formatBranchLabel(branchName: string): string {
  return branchName.replace(/^refs\/heads\//, '').trim()
}

export function buildDevelopmentDockIconSvg(
  templateSvg: string,
  branchName: string,
  options: BuildDevelopmentDockIconSvgOptions = {},
): string {
  const label = formatBranchLabel(branchName)
  const escapedLabel = escapeSvgText(label || 'branch')
  const estimatedTextWidth = estimateBranchNameTextWidth(label)
  const branchNameMarkup = buildBranchNameMarkup(
    escapedLabel,
    estimatedTextWidth,
    options,
  )

  if (!templateSvg.includes(BRANCH_NAME_MARKUP_TOKEN)) {
    throw new Error('Sol dev icon template is missing the branch name placeholder')
  }

  return templateSvg.replace(BRANCH_NAME_MARKUP_TOKEN, branchNameMarkup)
}

export function createDevelopmentDockIconPath(appPath: string, tempPath: string): string {
  const baseIconPath = join(appPath, 'resources/build/icons/sol-dev.png')
  const templateIconPath = join(appPath, 'resources/build/icons/sol-dev-template.svg')
  const branchName = getCurrentGitBranchName(appPath)
  if (!branchName) return baseIconPath

  try {
    const outputDir = join(tempPath, 'solbrowser-dev-icon')
    mkdirSync(outputDir, { recursive: true })

    const safeBranchName = branchName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'branch'
    const svgPath = join(outputDir, `sol-dev-${safeBranchName}.svg`)
    const pngPath = join(outputDir, `sol-dev-${safeBranchName}.png`)
    const templateSvg = readFileSync(templateIconPath, 'utf8')
    const svg = buildDevelopmentDockIconSvg(templateSvg, branchName, {
      includeHoverAnimation: false,
    })

    writeUtf8FileSync(svgPath, svg)
    execFileSync('sips', ['-s', 'format', 'png', svgPath, '--out', pngPath], {
      stdio: ['ignore', 'ignore', 'ignore'],
    })

    return pngPath
  } catch {
    return baseIconPath
  }
}

export function createDevelopmentDockIconFramePaths(appPath: string, tempPath: string): string[] {
  const baseIconPath = join(appPath, 'resources/build/icons/sol-dev.png')
  const templateIconPath = join(appPath, 'resources/build/icons/sol-dev-template.svg')
  const branchName = getCurrentGitBranchName(appPath)
  if (!branchName) return [baseIconPath]

  try {
    const outputDir = join(tempPath, 'solbrowser-dev-icon')
    mkdirSync(outputDir, { recursive: true })

    const safeBranchName = branchName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'branch'
    const templateSvg = readFileSync(templateIconPath, 'utf8')
    const frameOffsets = buildDockIconFrameOffsets(estimateBranchNameTextWidth(branchName))

    return frameOffsets.map((frameOffsetX, frameIndex) => {
      const frameName = frameIndex.toString().padStart(2, '0')
      const svgPath = join(outputDir, `sol-dev-${safeBranchName}-${frameName}.svg`)
      const pngPath = join(outputDir, `sol-dev-${safeBranchName}-${frameName}.png`)
      const svg = buildDevelopmentDockIconSvg(templateSvg, branchName, {
        frameOffsetX,
        includeHoverAnimation: false,
      })

      writeUtf8FileSync(svgPath, svg)
      execFileSync('sips', ['-s', 'format', 'png', svgPath, '--out', pngPath], {
        stdio: ['ignore', 'ignore', 'ignore'],
      })

      return pngPath
    })
  } catch {
    return [baseIconPath]
  }
}

export function buildDockIconFrameOffsets(estimatedTextWidth: number): number[] {
  const rightOffset = getTickerRightOffset()
  const leftOffset = getTickerLeftOffset(estimatedTextWidth)
  const travelDistance = Math.abs(leftOffset) + rightOffset
  const frameCount = Math.max(96, Math.min(180, Math.ceil(travelDistance / 10)))
  const leftExitFrameCount = Math.max(2, Math.round(frameCount * Math.abs(leftOffset) / travelDistance))
  const rightEntryFrameCount = Math.max(2, frameCount - leftExitFrameCount)

  const leftExitOffsets = Array.from({ length: leftExitFrameCount }, (_value, frameIndex) => {
    const progress = frameIndex / (leftExitFrameCount - 1)
    const offset = Math.round(leftOffset * progress)
    return Object.is(offset, -0) ? 0 : offset
  })
  const rightEntryOffsets = Array.from({ length: rightEntryFrameCount }, (_value, frameIndex) => {
    const progress = frameIndex / (rightEntryFrameCount - 1)
    const offset = Math.round(rightOffset + (0 - rightOffset) * progress)
    return Object.is(offset, -0) ? 0 : offset
  })

  return [...leftExitOffsets, ...rightEntryOffsets]
}

function buildBranchNameMarkup(
  escapedLabel: string,
  estimatedTextWidth: number,
  options: BuildDevelopmentDockIconSvgOptions,
): string {
  const includeHoverAnimation = options.includeHoverAnimation ?? true
  const frameOffsetX = Math.round(options.frameOffsetX ?? 0)
  const transformAttribute = options.frameOffsetX !== undefined && frameOffsetX !== 0 ? ` transform="translate(${frameOffsetX} 0)"` : ''
  const hoverAnimationMarkup = includeHoverAnimation
    ? buildBranchNameHoverAnimationMarkup(estimatedTextWidth)
    : ''

  return `${hoverAnimationMarkup}
<clipPath id="sol-dev-branch-clip" clipPathUnits="userSpaceOnUse">
  <path d="${BRANCH_NAME_CLIP_PATH}"/>
</clipPath>
<g clip-path="url(#sol-dev-branch-clip)">
  <g id="sol-dev-branch-track"${transformAttribute}>
    <text x="${BRANCH_NAME_START_X}" y="${BRANCH_NAME_BASELINE_Y}" fill="white" font-family="system-ui" font-size="${BRANCH_NAME_FONT_SIZE}" font-weight="700" xml:space="preserve" style="white-space: pre;">${escapedLabel}</text>
  </g>
</g>`
}

function buildBranchNameHoverAnimationMarkup(estimatedTextWidth: number): string {
  const rightOffset = getTickerRightOffset()
  const leftOffset = getTickerLeftOffset(estimatedTextWidth)
  const travelDistance = Math.abs(leftOffset) + rightOffset
  const leftExitPercent = Math.round(Math.abs(leftOffset) / travelDistance * 100)
  const animationDuration = Math.max(10, Math.min(26, travelDistance / 96))

  return `<style>
  #sol-dev-branch-track {
    transform: translateX(0);
  }

  svg:hover #sol-dev-branch-track {
    animation: sol-dev-branch-marquee ${animationDuration.toFixed(2)}s linear infinite;
  }

  @keyframes sol-dev-branch-marquee {
    0% { transform: translateX(0); }
    ${leftExitPercent}% { transform: translateX(${leftOffset}px); }
    ${leftExitPercent + 0.001}% { transform: translateX(${rightOffset}px); }
    100% { transform: translateX(0); }
  }

  @media (prefers-reduced-motion: reduce) {
    svg:hover #sol-dev-branch-track {
      animation: none;
    }
  }
</style>`
}

function getTickerRightOffset(): number {
  return Math.ceil(BRANCH_NAME_CLIP_RIGHT_X - BRANCH_NAME_START_X + TICKER_EDGE_PADDING)
}

function getTickerLeftOffset(estimatedTextWidth: number): number {
  return Math.floor(BRANCH_NAME_CLIP_LEFT_X - BRANCH_NAME_START_X - estimatedTextWidth - TICKER_EDGE_PADDING)
}

function estimateBranchNameTextWidth(label: string): number {
  return Math.max(1, label.length) * BRANCH_NAME_FONT_SIZE * 0.58
}

function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
