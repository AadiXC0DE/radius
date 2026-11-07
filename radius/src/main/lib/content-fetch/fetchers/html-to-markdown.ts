// Lightweight HTML-to-markdown used by google-docs/sheets/slides
// fetchers. Radius has its own (richer) html2markdown elsewhere; this is
// a smaller dep-free variant ported from electron-dev that the
// fetchers were built against. Keeping it parallel preserves the
// fetcher contracts without disturbing radius's existing pipeline.

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
}

// Built once; every use below is a global `.replace`, which resets lastIndex.
const HEADING_PATTERNS = [1, 2, 3, 4, 5, 6].map((level) => ({
  level,
  pattern: new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi'),
}))
const OL_SENTINEL = '\u0000OLNL\u0000'
const OL_SENTINEL_PATTERN = new RegExp(`${OL_SENTINEL}(\\d+)${OL_SENTINEL}`, 'g')
const EMPHASIS_TAGS = [
  { tagName: 'strong', marker: '**' },
  { tagName: 'b', marker: '**' },
  { tagName: 'em', marker: '*' },
  { tagName: 'i', marker: '*' },
].map(({ tagName, marker }) => ({
  tagName,
  openTagPattern: new RegExp(`<${tagName}\\b[^>]*>`, 'gi'),
  elementPattern: new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, 'gi'),
  replacement: `${marker}$1${marker}`,
}))

function cleanText(value: string): string {
  return decodeEntities(value)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function htmlToMarkdown(html: string, opts: { stripScripts?: boolean } = {}): string {
  let markdown = html

  if (opts.stripScripts ?? true) {
    markdown = markdown
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '')
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '')
  }

  markdown = markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<pre\b[^>]*><code\b[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_match, code: string) => `\n\n\`\`\`\n${decodeEntities(code).trim()}\n\`\`\`\n\n`)
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_match, code: string) => `\n\n\`\`\`\n${decodeEntities(code.replace(/<[^>]+>/g, '')).trim()}\n\`\`\`\n\n`)
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_match, code: string) => `\`${decodeEntities(code.replace(/<[^>]+>/g, '')).trim()}\``)

  for (const { level, pattern } of HEADING_PATTERNS) {
    markdown = markdown.replace(
      pattern,
      (_match, text: string) => `\n\n${'#'.repeat(level)} ${text.replace(/<[^>]+>/g, '').trim()}\n\n`,
    )
  }

  markdown = markdown
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_match, href: string, text: string) => {
      const label = text.replace(/<[^>]+>/g, '').trim()
      return label ? `[${label}](${href})` : href
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<p\b[^>]*>/gi, '')
    .replace(/<\/blockquote>/gi, '\n\n')
    .replace(/<blockquote\b[^>]*>/gi, '\n\n> ')

  // Number direct <li> children of each <ol> before the generic <li> rule
  // converts the rest into bullets. We process innermost <ol> first via a
  // negative-lookahead match, and protect <li> nested inside a <ul> from
  // being numbered by stashing the <ul> behind a sentinel.
  let olGuard = 0
  let prevMarkdown: string
  do {
    prevMarkdown = markdown
    markdown = markdown.replace(
      /<ol\b[^>]*>((?:(?!<ol\b|<\/ol>)[\s\S])*?)<\/ol>/gi,
      (_match, inner: string) => {
        const stash: string[] = []
        const stripped = inner.replace(/<ul\b[^>]*>[\s\S]*?<\/ul>/gi, (chunk) => {
          stash.push(chunk)
          return `${OL_SENTINEL}${stash.length - 1}${OL_SENTINEL}`
        })
        let n = 0
        const numbered = stripped.replace(/<li\b[^>]*>/gi, () => {
          n += 1
          return `\n${n}. `
        })
        const restored = numbered.replace(
          OL_SENTINEL_PATTERN,
          (_m, idx: string) => stash[Number(idx)] ?? '',
        )
        return `\n${restored}\n`
      },
    )
    olGuard += 1
  } while (markdown !== prevMarkdown && olGuard < 32)

  markdown = markdown
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '')
    .replace(/<\/?(ul|ol)\b[^>]*>/gi, '\n')

  for (const { tagName, openTagPattern, elementPattern, replacement } of EMPHASIS_TAGS) {
    markdown = markdown
      .replace(openTagPattern, `<${tagName}>`)
      .replace(elementPattern, replacement)
  }

  markdown = markdown
    .replace(/<[^>]+>/g, '')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')

  return cleanText(markdown)
}
