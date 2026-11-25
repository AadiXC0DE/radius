/** The wire format emitted by the bundled visualize skill. No DOM or Node dependencies. */
export const VISUALIZATION_START = '\uE200visualize\uE202'
export const VISUALIZATION_END = '\uE201'
export const VISUALIZATION_MAX_BYTES = 1_000_000
export const VISUALIZATION_STATE_MAX_BYTES = 16 * 1024
// Design feedback includes up to twenty 2,000-character notes plus target
// metadata. Give it a separate budget while keeping widget state compact.
export const VISUALIZATION_DESIGN_STATE_MAX_BYTES = 256 * 1024
const VISUALIZATION_CDNS = 'https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com https://fonts.bunny.net'
// Current visualize fragments import pinned chart/widget modules from this
// directory. Keep the grant path-scoped and resource-only: no API requests or
// arbitrary content elsewhere on the host. Charts also load their own styles.
const VISUALIZATION_COMPONENTS = 'https://persistent.oaistatic.com/plugins/visualize/'
export const VISUALIZATION_CSP = [
  "default-src 'none'", `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' ${VISUALIZATION_CDNS} ${VISUALIZATION_COMPONENTS}`,
  `style-src 'unsafe-inline' ${VISUALIZATION_CDNS} ${VISUALIZATION_COMPONENTS}charts/`, `img-src data: blob: ${VISUALIZATION_CDNS}`, `font-src data: ${VISUALIZATION_CDNS}`,
  `media-src data: blob: ${VISUALIZATION_CDNS}`, "connect-src blob: data:", "frame-src 'none'", "worker-src blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ')

export interface VisualizationReference {
  path: string
  mode?: 'wide'
  title?: string
}

export type VisualizationMarkdownPart =
  | { kind: 'markdown'; text: string; key: string }
  | { kind: 'visualization'; reference: VisualizationReference; key: string }
  | { kind: 'pending'; key: string }

export function parseVisualizationReference(value: unknown): VisualizationReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.path !== 'string' || record.path.length > 4096
    || !/^(?:\/|[A-Za-z]:[\\/])/.test(record.path) || /[\u0000-\u001f]/.test(record.path)
    || !/\.html?$/i.test(record.path)) return null
  if (record.mode !== undefined && record.mode !== 'wide') return null
  if (record.title !== undefined && (typeof record.title !== 'string' || record.title.length > 250)) return null
  return { path: record.path, ...(record.mode ? { mode: 'wide' as const } : {}),
    ...(typeof record.title === 'string' ? { title: record.title } : {}) }
}

/** Only standalone markers outside Markdown code fences are executable content. */
export function splitVisualizationMarkdown(text: string, streaming = false): VisualizationMarkdownPart[] {
  // Markers and pending marker prefixes all begin with VISUALIZATION_START[0];
  // without it the whole text is one Markdown part (the common streaming case).
  if (!text.includes(VISUALIZATION_START[0])) return text ? [{ kind: 'markdown', text, key: 'text-0' }] : []
  const parts: VisualizationMarkdownPart[] = []
  let markdown = ''
  let fence: { character: string; length: number } | null = null
  let ordinal = 0
  const flush = () => {
    if (markdown) parts.push({ kind: 'markdown', text: markdown, key: `text-${ordinal}` })
    markdown = ''
  }
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*?)(?:\r?\n)?$/.exec(line)
    if (fenceMatch) {
      const token = fenceMatch[1]
      if (!fence) fence = { character: token[0], length: token.length }
      else if (token[0] === fence.character && token.length >= fence.length && !fenceMatch[2].trim()) fence = null
      markdown += line
      continue
    }
    const candidate = line.trim()
    const eligible = !fence && !/^(?: {4}|\t)/.test(line)
    if (eligible && candidate.startsWith(VISUALIZATION_START) && candidate.endsWith(VISUALIZATION_END)) {
      let reference: VisualizationReference | null = null
      try {
        if (candidate.length <= 8192) reference = parseVisualizationReference(JSON.parse(
          candidate.slice(VISUALIZATION_START.length, -VISUALIZATION_END.length),
        ))
      } catch { /* Malformed markers remain readable Markdown. */ }
      if (reference) {
        flush()
        parts.push({ kind: 'visualization', reference, key: `visualization-${ordinal++}` })
        continue
      }
    }
    if (eligible && streaming && index === lines.length - 1 && !line.endsWith('\n')
      && candidate.length > 0 && (VISUALIZATION_START.startsWith(candidate)
        || (candidate.startsWith(VISUALIZATION_START) && !candidate.includes(VISUALIZATION_END)))) {
      flush()
      parts.push({ kind: 'pending', key: `pending-${ordinal}` })
      continue
    }
    markdown += line
  }
  flush()
  return parts
}

export interface VisualizationIdentity {
  conversationId: string
  sourceId: string
  path: string
}
export interface VisualizationWidgetState { modelContent: unknown; privateContent: unknown }
export interface VisualizationSnapshot {
  artifactId: string
  html: string
  widgetState: VisualizationWidgetState | null
  designState: Record<string, unknown>
}
export interface VisualizationHost {
  conversationId: string
  interactionDurationMs?: number
  /** Keep expansion inside a renderer-owned pane beside native browser views. */
  viewportSelector?: string
  load: (sourceId: string, reference: VisualizationReference) => Promise<VisualizationSnapshot>
  saveWidgetState: (artifactId: string, state: VisualizationWidgetState) => Promise<void>
  saveDesignState: (artifactId: string, state: Record<string, unknown>) => Promise<void>
  openExternal: (href: string) => void | Promise<unknown>
  sendFollowUp: (prompt: string) => void | Promise<unknown>
  /** Production hosts serve previews from an isolated origin, avoiding inherited extension CSP. */
  prepareFrame?: (artifactId: string, document: string) => Promise<string>
  releaseFrame?: (url: string) => void | Promise<void>
}

export function boundedVisualizationJson(value: unknown, maxBytes = VISUALIZATION_STATE_MAX_BYTES): string {
  const json = JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol'
      || (typeof entry === 'number' && !Number.isFinite(entry))) throw new Error('State must contain only JSON values.')
    return entry
  })
  if (!json || new TextEncoder().encode(json).byteLength > maxBytes) {
    throw new Error(`Visualization state must be at most ${maxBytes / 1024} KiB.`)
  }
  return json
}

export function normalizeVisualizationWidgetState(value: unknown): VisualizationWidgetState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Widget state must be an object.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => key !== 'modelContent' && key !== 'privateContent')) {
    throw new Error('Widget state supports modelContent and privateContent only.')
  }
  return JSON.parse(boundedVisualizationJson({ modelContent: input.modelContent ?? null, privateContent: input.privateContent ?? null }))
}

export function visualizationExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const url = new URL(value)
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}
