import type { CSSProperties } from 'react'

export const DIFF_THEME = { dark: 'github-dark', light: 'github-light' } as const

const DIFF_HEADER_CSS = /* css */ `
[data-diffs-header='custom'] {
  position: sticky;
  top: 0;
  z-index: 3;
  display: block;
  background-color: var(--diffs-bg);
}

[data-diffs-header='custom'] slot[name='header-custom'] {
  display: block;
}

[data-code] {
  box-sizing: border-box;
  scrollbar-width: none;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

[data-code]::-webkit-scrollbar {
  width: 0;
  height: 0;
}
`

export const DIFF_STYLE = {
  '--diffs-font-family': "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  '--diffs-font-size': '12px',
  '--diffs-line-height': '22px',
  '--diffs-tab-size': '2',
  '--diffs-header-font-family': "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', 'Liberation Sans', Arial, sans-serif",
  '--diffs-font-features': 'normal',
  '--diffs-min-number-column-width': '3ch',
  '--diffs-light': '#1A1C1F',
  '--diffs-light-bg': '#FFFFFF',
  '--diffs-dark': '#FFFFFF',
  '--diffs-dark-bg': '#181818',
  '--diffs-fg-number-override': 'rgb(107, 114, 128)',
  '--diffs-addition-color-override': '#0EA54F',
  '--diffs-deletion-color-override': '#D93036',
  '--diffs-modified-color-override': '#339CFF',
  '--diffs-bg-context-override': '#F7F7F8',
  '--diffs-bg-hover-override': '#F2F3F5',
  '--diffs-bg-addition-override': '#EAF7ED',
  '--diffs-bg-addition-number-override': '#DFF1E5',
  '--diffs-bg-addition-hover-override': '#DDF2E5',
  '--diffs-bg-addition-emphasis-override': 'rgba(14, 165, 79, 0.12)',
  '--diffs-bg-deletion-override': '#FBE9E8',
  '--diffs-bg-deletion-number-override': '#F7DAD8',
  '--diffs-bg-deletion-hover-override': '#F6D6D4',
  '--diffs-bg-deletion-emphasis-override': 'rgba(217, 48, 54, 0.12)',
  '--diffs-selection-color-override': '#339CFF',
  '--diffs-bg-selection-override': 'rgba(51, 156, 255, 0.18)',
  '--diffs-bg-selection-number-override': 'rgba(51, 156, 255, 0.32)',
  '--diffs-gap-inline': '8px',
  '--diffs-gap-block': '8px',
  fontWeight: 400,
  fontSynthesisWeight: 'none',
} as CSSProperties

export const DIFF_OPTIONS = {
  diffStyle: 'unified',
  diffIndicators: 'bars',
  hunkSeparators: 'line-info',
  expansionLineCount: 80,
  collapsedContextThreshold: 3,
  lineDiffType: 'word-alt',
  overflow: 'scroll',
  disableBackground: false,
  themeType: 'system',
  theme: DIFF_THEME,
  unsafeCSS: DIFF_HEADER_CSS,
} as const
