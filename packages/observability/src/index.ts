/** Shared collection policy. No SDK dependency; usable in Node, Edge and renderers. */
const PRIVATE_FIELD = /^(?:authorization|cookie|set-cookie|password|secret|client[_-]?secret|credentials|token|(?:access|refresh|id)[_-]?token|api[_-]?key|prompt|response|messageContent|messages|args|arguments|result|stdout|stderr|body|requestBody|responseBody|attachments|code|patch|diff|html|content|text)$/i
const URL_FIELD = /^(?:url|href|from|to|pageUrl|tabUrl|referrer|referer)$/i
const FIRST_PARTY_URL_HOST = /^(?:(?:[a-z0-9-]+\.)?radiusbrowser\.com|(?:[a-z0-9-]+\.)?release-kit\.dev)$/i
const MAX_STRING = 1_024
const MAX_NODES = 1_500

function isFirstPartyUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'radius:') return true
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    return FIRST_PARTY_URL_HOST.test(parsed.hostname)
  } catch {
    return false
  }
}

function redactThirdPartyUrls(value: string): string {
  return value.replace(/\bhttps?:\/\/[^\s"'<>)\]]+/gi, (match) =>
    isFirstPartyUrl(match) ? match : '[Filtered URL]')
}

/**
 * Event fields keep the 1,024 default. Attachments are not scrubbed by beforeSend, so
 * their callers redact here with a larger, explicit bound.
 */
export function redactDiagnosticText(value: string, maxLength = MAX_STRING): string {
  return value
    .replace(/(https?:\/\/)[^/@\s]+@/gi, '$1[Filtered]@')
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi, '$1 [Filtered]')
    .replace(/\b(?:sk-[\w-]{8,}|gh[pousr]_[\w]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[Filtered]')
    .replace(/([?&](?:[^=&\s]+)=)[^&#\s]*/g, '$1[Filtered]')
    .replace(/\/(?:Users|home)\/[^/\s]+/g, '/[home]')
    .slice(0, maxLength)
}

export function sanitizeDiagnosticData(value: unknown): unknown {
  let remaining = MAX_NODES
  const seen = new WeakSet<object>()
  const visit = (input: unknown, depth: number): unknown => {
    if (--remaining < 0 || depth > 5) return '[Truncated]'
    if (typeof input === 'string') return redactDiagnosticText(input)
    if (typeof input === 'number') return Number.isFinite(input) ? input : null
    if (typeof input === 'boolean' || input == null) return input
    if (typeof input !== 'object') return undefined
    if (seen.has(input)) return '[Circular]'
    seen.add(input)
    if (input instanceof Error) return safeErrorAttributes(input)
    if (Array.isArray(input)) return input.slice(0, 30).map(item => visit(item, depth + 1))
    const output: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(input).slice(0, 40)) {
      output[key.slice(0, 100)] = PRIVATE_FIELD.test(key) ? '[Filtered]' : visit(entry, depth + 1)
    }
    return output
  }
  return visit(value, 0)
}

/** Codes and classes are useful; arbitrary native error messages can contain paths/content. */
export function safeErrorAttributes(error: unknown): Record<string, string | number> {
  if (!error || typeof error !== 'object') return { errorType: typeof error }
  const source = error as Record<string, unknown>
  const output: Record<string, string | number> = {}
  for (const key of ['name', 'code', 'errno', 'syscall', 'status', 'statusCode']) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value)) output[`error.${key}`] = value
    else if (typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(value)) output[`error.${key}`] = value
  }
  return output
}

type DiagnosticEvent = {
  message?: string
  extra?: Record<string, unknown>
  contexts?: Record<string, unknown>
  breadcrumbs?: Array<{ message?: string; data?: Record<string, unknown> }>
  request?: { url?: string; headers?: Record<string, unknown>; data?: unknown; cookies?: unknown; query_string?: unknown; method?: string }
  user?: { id?: string | number }
  exception?: { values?: Array<{ value?: string; stacktrace?: { frames?: unknown[] } }> }
  tags?: Record<string, unknown>
  spans?: Array<{ description?: string; data?: Record<string, unknown> }>
  threads?: { values?: Array<{ stacktrace?: { frames?: unknown[] } }> }
}

function sanitizeFrames(frames: unknown[] | undefined): unknown[] | undefined {
  return frames?.slice(-80).map(frame => {
    if (!frame || typeof frame !== 'object') return frame
    const { vars: _vars, ...identity } = frame as Record<string, unknown>
    for (const key of ['filename', 'abs_path', 'function', 'module']) {
      if (typeof identity[key] === 'string') identity[key] = redactDiagnosticText(identity[key] as string)
    }
    return identity
  })
}

/** Keep grouping, stacks, debug IDs and trace context; bound user-controlled diagnostic blobs. */
export function sanitizeSentryEvent<T extends DiagnosticEvent>(event: T): T {
  let originalBytes = -1
  try { originalBytes = new TextEncoder().encode(JSON.stringify(event)).length } catch { /* Normalization below handles circular diagnostic data. */ }
  const result = { ...event }
  if (event.threads?.values) result.threads = { ...event.threads, values: event.threads.values.slice(0, 50).map(thread => ({
    ...thread,
    ...(thread.stacktrace ? { stacktrace: { ...thread.stacktrace, frames: sanitizeFrames(thread.stacktrace.frames) } } : {}),
  })) }
  if (event.spans) result.spans = event.spans.slice(0, 300).map(span => ({
    ...span,
    description: typeof span.description === 'string' ? redactDiagnosticText(span.description) : span.description,
    data: sanitizeDiagnosticData(span.data) as Record<string, unknown> | undefined,
  }))
  if (event.message) result.message = redactDiagnosticText(event.message)
  if (event.extra) result.extra = sanitizeDiagnosticData(event.extra) as Record<string, unknown>
  if (event.contexts) result.contexts = sanitizeDiagnosticData(event.contexts) as Record<string, unknown>
  if (event.user) result.user = event.user.id == null ? {} : { id: event.user.id }
  if (event.request) {
    const strippedUrl = event.request.url ? event.request.url.split(/[?#]/)[0] : undefined
    result.request = {
      method: event.request.method,
      url: strippedUrl
        ? (isFirstPartyUrl(strippedUrl) ? redactDiagnosticText(strippedUrl) : '[Filtered URL]')
        : undefined,
    }
  }
  result.breadcrumbs = event.breadcrumbs?.slice(-60).map(crumb => ({
    ...crumb,
    message: crumb.message ? redactDiagnosticText(crumb.message) : undefined,
    data: sanitizeDiagnosticData(crumb.data) as Record<string, unknown> | undefined,
  }))
  if (event.exception?.values) result.exception = {
    ...event.exception,
    values: event.exception.values.slice(-5).map(value => ({
      ...value,
      value: value.value ? redactDiagnosticText(value.value) : undefined,
      ...(value.stacktrace ? { stacktrace: { ...value.stacktrace, frames: sanitizeFrames(value.stacktrace.frames) } } : {}),
    })),
  }
  result.tags = { ...sanitizeDiagnosticData(event.tags) as Record<string, unknown>, 'diagnostics.original_bytes': originalBytes }
  // A second boundary catches large native/source-context frames without dropping the issue.
  if (serializedSize(result) > 200_000) {
    result.extra = { diagnosticPayloadTruncated: true, originalBytes }
    result.breadcrumbs = result.breadcrumbs?.slice(-10)
    result.exception?.values?.forEach(value => {
      if (value.stacktrace?.frames) value.stacktrace.frames = value.stacktrace.frames.map(frame => {
        if (!frame || typeof frame !== 'object') return frame
        const { vars: _vars, pre_context: _pre, post_context: _post, context_line: _line, ...identity } = frame as Record<string, unknown>
        return identity
      })
    })
    result.tags['diagnostics.truncated'] = true
  }
  if (serializedSize(result) > 200_000) {
    // Native threads, unknown fields and large span sets need a final boundary.
    // Retain enough identity for grouping; never send an oversized event.
    const compact: Record<string, unknown> = {}
    const raw = result as Record<string, unknown>
    for (const key of ['event_id', 'type', 'timestamp', 'start_timestamp', 'platform', 'level', 'release', 'environment', 'transaction', 'message', 'fingerprint', 'user', 'tags']) {
      if (raw[key] !== undefined) compact[key] = sanitizeDiagnosticData(raw[key])
    }
    compact.contexts = { trace: sanitizeDiagnosticData(event.contexts?.trace) }
    compact.debug_meta = sanitizeDiagnosticData(raw.debug_meta)
    // Native-only errors may have threads without an exception stack. Keep the
    // crashed thread first when reducing an unusually large native event.
    compact.threads = { values: event.threads?.values?.slice().sort((a, b) =>
      Number((b as Record<string, unknown>).crashed === true) - Number((a as Record<string, unknown>).crashed === true),
    ).slice(0, 5).map(thread => ({
      id: (thread as Record<string, unknown>).id,
      crashed: (thread as Record<string, unknown>).crashed === true,
      stacktrace: { frames: thread.stacktrace?.frames?.slice(-20).map(frame => {
        const source = frame && typeof frame === 'object' ? frame as Record<string, unknown> : {}
        const identity: Record<string, unknown> = {}
        for (const key of ['filename', 'function', 'module', 'lineno', 'colno', 'instruction_addr', 'in_app']) {
          const value = source[key]
          if (typeof value === 'string') identity[key] = redactDiagnosticText(value).slice(0, 128)
          else if (typeof value === 'number' || typeof value === 'boolean') identity[key] = value
        }
        return identity
      }) },
    })) }
    compact.exception = { values: event.exception?.values?.slice(-5).map(exception => ({
      type: sanitizeDiagnosticData((exception as Record<string, unknown>).type),
      value: exception.value ? redactDiagnosticText(exception.value) : undefined,
      stacktrace: { frames: exception.stacktrace?.frames?.slice(-40).map(frame => {
        if (!frame || typeof frame !== 'object') return {}
        const identity: Record<string, unknown> = {}
        for (const key of ['filename', 'abs_path', 'function', 'module', 'lineno', 'colno', 'instruction_addr', 'in_app']) {
          const value = (frame as Record<string, unknown>)[key]
          if (typeof value === 'string') identity[key] = redactDiagnosticText(value).slice(0, 200)
          else if (typeof value === 'number' || typeof value === 'boolean') identity[key] = value
        }
        return identity
      }) },
    })) }
    compact.extra = { diagnosticPayloadTruncated: true, originalBytes }
    compact.tags = { ...result.tags, 'diagnostics.truncated': true }
    if (serializedSize(compact) > 200_000) {
      const minimal: Record<string, unknown> = { event_id: typeof raw.event_id === 'string' ? raw.event_id.slice(0, 32) : undefined, level: 'error', message: 'Diagnostic payload exceeded the collection limit', extra: { diagnosticPayloadTruncated: true, originalBytes } }
      return minimal as T
    }
    return compact as T
  }
  return result
}

function serializedSize(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).length } catch { return Infinity }
}

function sanitizeLogAttributes(attributes: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const sanitized = sanitizeDiagnosticData(attributes) as Record<string, unknown> | undefined
  if (!sanitized || typeof sanitized !== 'object') return sanitized
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(sanitized)) {
    if (URL_FIELD.test(key) && typeof value === 'string') {
      out[key] = isFirstPartyUrl(value) ? value : '[Filtered URL]'
    } else if (typeof value === 'string') {
      out[key] = redactThirdPartyUrls(value)
    } else {
      out[key] = value
    }
  }
  return out
}

export function sanitizeSentryLog<T extends { message: string; attributes?: Record<string, unknown> }>(log: T): T {
  return {
    ...log,
    message: redactThirdPartyUrls(redactDiagnosticText(log.message)),
    attributes: sanitizeLogAttributes(log.attributes),
  }
}

/**
 * Runs when a breadcrumb is recorded, not when an event is sent: the SDK caches
 * the scope on disk for native crash reports, and that copy must not hold raw
 * console arguments (page URLs, prompt requests). Each process needs this hook,
 * because renderer breadcrumbs reach the main scope without passing main's.
 */
export function sanitizeSentryBreadcrumb<T extends { category?: string; message?: string; data?: Record<string, unknown> }>(crumb: T): T {
  const sanitizedData = crumb.data ? sanitizeLogAttributes(crumb.data) : undefined
  return {
    ...crumb,
    ...(typeof crumb.message === 'string' ? { message: redactThirdPartyUrls(redactDiagnosticText(crumb.message)) } : {}),
    ...(sanitizedData ? { data: sanitizedData } : {}),
  }
}

/** Optional SDK wrappers must not prevent, repeat, or change application work. */
export function withOptionalInstrumentation<T>(work: () => Promise<T>, instrument: (run: () => Promise<T>) => Promise<T>): Promise<T> {
  let pending: Promise<T> | undefined
  const once = () => pending ??= Promise.resolve().then(work)
  try {
    // SDK cleanup can reject a different promise after it invoked the work.
    // The application promise below remains authoritative, including rejection.
    void instrument(once).catch(() => {})
  } catch { /* Run even if SDK setup failed before entering its callback. */ }
  return once()
}

export interface TraceCarrier { sentryTrace?: string; baggage?: string }
export function validTraceCarrier(value: TraceCarrier | undefined): { sentryTrace: string | undefined; baggage: string | undefined } {
  return {
    sentryTrace: typeof value?.sentryTrace === 'string' && /^[a-f0-9]{32}-[a-f0-9]{16}(?:-[01])?$/i.test(value.sentryTrace) ? value.sentryTrace : undefined,
    baggage: typeof value?.baggage === 'string' && value.baggage.length <= 2_048 && !/[\r\n]/.test(value.baggage) ? value.baggage : undefined,
  }
}
