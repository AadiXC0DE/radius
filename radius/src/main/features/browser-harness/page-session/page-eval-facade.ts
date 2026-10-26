/**
 * Builds the source for a read-only page-eval wrapper (Layer B of the
 * two-layer sandbox).
 *
 * When a model writes `tab.playwright.evaluate(() => document.title)`, the
 * familiar page globals (`document`, `window`, `location`, plus every
 * standard JS built-in) must work. But the common accidental *writes* the
 * model reaches for from muscle memory - `document.cookie = ...`,
 * `localStorage.setItem(...)`, `location.href = ...`, assigning undeclared
 * globals - should be neutralised (silently or with a helpful error pointing
 * back at the workbench) so page evaluation stays read-only by default.
 *
 * Shape (mirrors Codex Chrome's page wrapper): the user source runs inside a
 * `with (scope)` block whose `scope` is a Proxy that intercepts every
 * identifier lookup. `window`/`self`/`globalThis`/`document`/`location` resolve
 * to read-only facades; storage globals resolve to `undefined`; every other
 * identifier (standard built-ins, DOM helpers) is forwarded to the real
 * isolated-world global. Functions returned from a facade are wrapped so that
 * (a) their `this` is redirected from the facade Proxy back to the raw object
 * - avoiding "Illegal invocation" - and (b) their static properties (e.g.
 * `Array.from`) are preserved via property forwarding.
 *
 * This is a guardrail, not a jail: it runs in the RadiusBrowserHarness isolated
 * world (separate JS heap, shared DOM), and a determined script could still
 * reach raw page objects (e.g. `el.ownerDocument`). The goal is to stop
 * unintended mutation, not to contain adversarial code - real safety on
 * navigation/clicks/network is enforced by command-gating (Layer C).
 */

export type PageEvalSourceKind = 'function' | 'expression'

export type PageEvalFacadeOptions = {
  /** JSON-serialised positional args for the user function (`'[]'` for expressions). */
  serializedArgs: string
  /** Stringified user function, or a raw expression string. */
  source: string
  /** `function` => `(source)(...args)`; `expression` => `(source)`. */
  sourceKind: PageEvalSourceKind
  /**
   * Record which elements the script reads (see `createPageReadLog`) and
   * return `{ [PAGE_READS_KEY]: summary, value }` instead of the bare value.
   */
  traceReads?: boolean
}

export const PAGE_READS_KEY = '__radiusPageReads'

type PageReadVisibility = 'visible' | 'covered' | 'offscreen' | 'hidden' | 'unverified'

/** What a script read while it ran, as the page saw it when the script finished. */
export type PageReadSummary = {
  viewport: { width: number; height: number; scrollX: number; scrollY: number; documentWidth: number; documentHeight: number }
  /** Distinct elements, other than <html>/<body>, whose content, attributes, box or style the script read. */
  nodes: number
  /** The script read the text or HTML of <body>/<html>: the whole document. */
  wholePage: boolean
  /** Distinct elements per kind of read: text, html, value, attribute, box, style. */
  kinds: Record<string, number>
  queries: Array<{ selector: string; count: number }>
  moreQueries: number
  /** Elements classified (the first ones read); `counts` covers these. */
  counted: number
  counts: Partial<Record<PageReadVisibility, number>>
  matches: Array<{
    text: string
    path: string
    rect: { x: number; y: number; width: number; height: number } | null
    visibility: PageReadVisibility
  }>
}

/**
 * Best-effort rejection of dynamic `import()` in page eval. Dynamic import in
 * an isolated-world `Runtime.evaluate` script generally fails anyway; this
 * gives a clear, early error instead. Matches a standalone `import` keyword
 * followed by `(`, ignoring property accesses like `foo.import(`.
 */
const DYNAMIC_IMPORT_PATTERN = /(^|[^\w$.])import\s*\(/

// Keep the page-side facade as normal TypeScript so ESLint can inspect it.
// The generated CDP expression still owns the small `with(scope)` envelope
// because `with` is invalid in this ES module but required for global lookup
// interception inside the evaluated page script.
const READONLY_SCOPE_FACTORY_SOURCE = `(${createReadonlyPageEvalScope.toString()})`
const PAGE_READ_LOG_FACTORY_SOURCE = `(${createPageReadLog.toString()})`

export function buildReadonlyPageEvalSource(options: PageEvalFacadeOptions): string {
  if (DYNAMIC_IMPORT_PATTERN.test(options.source)) {
    throw new Error(
      'Dynamic import() is not allowed inside tab.playwright.evaluate (read-only page eval).',
    )
  }
  const invocation = options.sourceKind === 'function'
    ? `(${options.source})(...__radiusArgs)`
    : `(${options.source})`
  if (!options.traceReads) {
    return `(async () => {
    const __name = (target) => target;
    const { __radiusScope } = (${READONLY_SCOPE_FACTORY_SOURCE})();
    const __radiusArgs = ${options.serializedArgs};
    return await (async function () {
      with (__radiusScope) {
        return await ${invocation};
      }
    })();
  })()`
  }
  // The read log is live only while the script runs, and its summary rides
  // back on the script's own reply. A top-level value that JSON would not
  // carry faithfully inside an object (NaN, ±Infinity, -0, bigint, …) is
  // returned bare, exactly as without tracing, and goes unsummarised.
  return `(async () => {
    const __name = (target) => target;
    const { __radiusScope } = (${READONLY_SCOPE_FACTORY_SOURCE})();
    const __radiusArgs = ${options.serializedArgs};
    const __radiusReads = (${PAGE_READ_LOG_FACTORY_SOURCE})();
    let __radiusValue;
    try {
      __radiusValue = await (async function () {
        with (__radiusScope) {
          return await ${invocation};
        }
      })();
    } finally {
      __radiusReads.stop();
    }
    const __radiusType = typeof __radiusValue;
    const __radiusFaithful = __radiusType === 'number'
      ? Number.isFinite(__radiusValue) && !Object.is(__radiusValue, -0)
      : __radiusType !== 'bigint' && __radiusType !== 'symbol' && __radiusType !== 'function';
    if (!__radiusFaithful) return __radiusValue;
    return { ${PAGE_READS_KEY}: __radiusReads.summary(), value: __radiusValue };
  })()`
}

/**
 * Records which elements a page script reads, for people reviewing the run.
 *
 * The script runs in the RadiusBrowserHarness isolated world, which has its
 * own copies of the DOM prototypes. Wrapping the read accessors there
 * (`innerText`, `textContent`, `innerHTML`, `value`, `getAttribute`,
 * `getBoundingClientRect`, `getComputedStyle`, `querySelector*`) sees every
 * read however the script is written, and the page's own JavaScript — which
 * uses the main world's prototypes — cannot observe it. The wrappers are
 * installed when this is called and removed by `stop()`, so nothing outside
 * the script's lifetime pays for them.
 *
 * Not seen: reads through reflected properties (`el.href`, `el.id`,
 * `el.className`) and tree traversal that never touches content.
 */
function createPageReadLog(): { stop: () => void; summary: () => PageReadSummary | null } {
  const MAX_NODES = 20_000
  const MAX_QUERIES = 20
  const COUNT_LIMIT = 200
  const LIST_LIMIT = 12
  type Visibility = 'visible' | 'covered' | 'offscreen' | 'hidden' | 'unverified'

  const touched = new Map<Element, Set<string>>()
  const kindCounts: Record<string, number> = {}
  let wholePage = false
  let untracked = 0
  const queries: Array<{ selector: string; count: number }> = []
  let moreQueries = 0
  const restores: Array<() => void> = []
  let stopped = false
  let nested = 0
  // Evaluations overlap in the same isolated world. Unlink stopped wrappers
  // from the restoration chain instead of restoring another evaluation's
  // already-stopped wrapper as though it were the original prototype.
  const wrapperKey = Symbol.for('radius.browser.read-wrapper')
  type WrapperState = { previous: PropertyDescriptor; active: () => boolean }
  const install = (owner: object, name: string, previous: PropertyDescriptor, next: PropertyDescriptor) => {
    const wrapped = (next.get ?? next.value) as (...args: unknown[]) => unknown
    Object.defineProperty(wrapped, wrapperKey, { value: { previous, active: () => !stopped } satisfies WrapperState })
    Object.defineProperty(owner, name, next)
    restores.push(() => {
      const current = Object.getOwnPropertyDescriptor(owner, name)
      if ((current?.get ?? current?.value) !== wrapped) return
      let original = previous
      for (;;) {
        const fn = original.get ?? original.value
        const state = typeof fn === 'function' ? Reflect.get(fn, wrapperKey) as WrapperState | undefined : undefined
        if (!state || state.active()) break
        original = state.previous
      }
      Object.defineProperty(owner, name, original)
    })
  }

  function note(node: unknown, kind: string): void {
    try {
      const candidate = node as Node | null
      if (!candidate) return
      const el = candidate.nodeType === 1
        ? candidate as Element
        : candidate.nodeType === 9
          ? (candidate as Document).documentElement
          : candidate.parentElement
      if (!el) return
      let kinds = touched.get(el)
      if (!kinds) {
        if (touched.size >= MAX_NODES) {
          untracked += 1
          return
        }
        kinds = new Set()
        touched.set(el, kinds)
      }
      if (kinds.has(kind)) return
      kinds.add(kind)
      kindCounts[kind] = (kindCounts[kind] ?? 0) + 1
      if ((kind === 'text' || kind === 'html') && (el === document.body || el === document.documentElement)) wholePage = true
    } catch {
      // reviewer context only
    }
  }

  function noteQuery(selector: unknown, result: unknown): void {
    try {
      if (queries.length >= MAX_QUERIES) {
        moreQueries += 1
        return
      }
      const count = result === null || result === undefined
        ? 0
        : typeof (result as { length?: unknown }).length === 'number'
          ? (result as { length: number }).length
          : 1
      queries.push({ selector: String(selector).slice(0, 120), count })
    } catch {
      // reviewer context only
    }
  }

  function wrapGetter(proto: object | undefined, name: string, kind: string): void {
    if (!proto) return
    const descriptor = Object.getOwnPropertyDescriptor(proto, name)
    if (!descriptor || typeof descriptor.get !== 'function' || !descriptor.configurable) return
    const original = descriptor.get
    install(proto, name, descriptor, {
      ...descriptor,
      get(this: unknown) {
        if (!stopped) note(this, kind)
        return original.call(this)
      },
    })
  }

  function wrapMethod(owner: object | undefined, name: string, after: (self: unknown, args: unknown[], result: unknown) => void): void {
    if (!owner) return
    const descriptor = Object.getOwnPropertyDescriptor(owner, name)
    if (!descriptor || typeof descriptor.value !== 'function' || !descriptor.configurable) return
    const original = descriptor.value as (...args: unknown[]) => unknown
    install(owner, name, descriptor, {
      ...descriptor,
      value: function (this: unknown, ...args: unknown[]) {
        // An implementation that reaches another wrapped method on its way
        // (a DOM written in JavaScript does) is one read, not two.
        nested += 1
        let result: unknown
        try {
          result = original.apply(this, args)
        } finally {
          nested -= 1
        }
        if (!stopped && nested === 0) after(this, args, result)
        return result
      },
    })
  }

  const view = globalThis
  const protoOf = (name: string): object | undefined => {
    const constructor: unknown = Reflect.get(view, name)
    return typeof constructor === 'function' ? constructor.prototype as object : undefined
  }
  try {
    wrapGetter(protoOf('HTMLElement'), 'innerText', 'text')
    wrapGetter(protoOf('HTMLElement'), 'outerText', 'text')
    wrapGetter(protoOf('Node'), 'textContent', 'text')
    wrapGetter(protoOf('Node'), 'nodeValue', 'text')
    wrapGetter(protoOf('CharacterData'), 'data', 'text')
    wrapGetter(protoOf('Element'), 'innerHTML', 'html')
    wrapGetter(protoOf('Element'), 'outerHTML', 'html')
    for (const field of ['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement']) {
      wrapGetter(protoOf(field), 'value', 'value')
    }
    wrapMethod(protoOf('Element'), 'getAttribute', (self) => note(self, 'attribute'))
    wrapMethod(protoOf('Element'), 'getBoundingClientRect', (self) => note(self, 'box'))
    wrapMethod(protoOf('Element'), 'getClientRects', (self) => note(self, 'box'))
    wrapMethod(view, 'getComputedStyle', (_self, args) => note(args[0], 'style'))
    for (const owner of ['Document', 'Element', 'DocumentFragment']) {
      wrapMethod(protoOf(owner), 'querySelector', (_self, args, result) => noteQuery(args[0], result))
      wrapMethod(protoOf(owner), 'querySelectorAll', (_self, args, result) => noteQuery(args[0], result))
    }
    wrapMethod(protoOf('Document'), 'getElementById', (_self, args, result) => noteQuery(`#${String(args[0])}`, result))
  } catch {
    // A page with unusual prototypes just goes untraced.
  }

  function stop(): void {
    stopped = true
    while (restores.length > 0) {
      try {
        restores.pop()?.()
      } catch {
        // keep restoring the rest
      }
    }
  }

  function previewOf(el: Element): string {
    const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */)
    let text = ''
    for (let visited = 0; visited < 60 && text.length < 80 && walker.nextNode(); visited += 1) {
      const piece = (walker.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim()
      if (piece) text += (text ? ' ' : '') + piece
    }
    return text.length > 80 ? `${text.slice(0, 80)}...` : text
  }

  function pathOf(el: Element): string {
    const tag = el.tagName.toLowerCase()
    if (el.id) return `${tag}#${el.id}`
    const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : []
    return classes.length ? `${tag}.${classes.join('.')}` : tag
  }

  // A hit test costs ~0.2 ms on a large document where the box and style
  // lookups cost microseconds, so only the listed elements get one: beyond
  // those, an element in the viewport counts as visible without the check.
  function visibilityOf(el: Element, rect: DOMRect, hitTest: boolean): Visibility {
    if (rect.width <= 0 && rect.height <= 0) return 'hidden'
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return 'hidden'
    const vw = innerWidth
    const vh = innerHeight
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= vh || rect.left >= vw) return 'offscreen'
    if (!hitTest) return 'unverified'
    const x = Math.min(vw - 1, Math.max(0, rect.left + rect.width / 2))
    const y = Math.min(vh - 1, Math.max(0, rect.top + rect.height / 2))
    const hit = document.elementFromPoint(x, y)
    if (!hit) return 'covered'
    return hit === el || el.contains(hit) || hit.contains(el) ? 'visible' : 'covered'
  }

  // Call after stop(): the geometry below must not log itself.
  function summary(): PageReadSummary | null {
    try {
      if (touched.size === 0 && queries.length === 0) return null
      const root = document.documentElement
      const counts: Partial<Record<Visibility, number>> = {}
      const matches: PageReadSummary['matches'] = []
      let counted = 0
      for (const el of touched.keys()) {
        if (el === root || el === document.body) continue
        if (counted >= COUNT_LIMIT) break
        counted += 1
        const rect = el.getBoundingClientRect()
        const visibility = visibilityOf(el, rect, matches.length < LIST_LIMIT)
        counts[visibility] = (counts[visibility] ?? 0) + 1
        if (matches.length >= LIST_LIMIT) continue
        matches.push({
          text: previewOf(el),
          path: pathOf(el),
          rect: rect.width > 0 || rect.height > 0
            ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            : null,
          visibility,
        })
      }
      return {
        viewport: {
          width: innerWidth,
          height: innerHeight,
          scrollX: Math.round(scrollX),
          scrollY: Math.round(scrollY),
          documentWidth: root ? root.scrollWidth : 0,
          documentHeight: root ? root.scrollHeight : 0,
        },
        nodes: touched.size + untracked - (touched.has(root) ? 1 : 0) - (document.body && touched.has(document.body) ? 1 : 0),
        wholePage,
        kinds: kindCounts,
        queries,
        moreQueries,
        counted,
        counts,
        matches,
      }
    } catch {
      return null
    }
  }

  return { stop, summary }
}

function createReadonlyPageEvalScope(): { __radiusScope: object } {
  type Callable = (...args: unknown[]) => unknown

  const __radiusRawWindow = globalThis
  const __radiusRawDocument = __radiusRawWindow.document
  const __radiusRawLocation = __radiusRawWindow.location

  const __radiusFnCache = new WeakMap<Callable, Callable>()
  function __radiusWrapFn(fn: Callable): Callable {
    const cached = __radiusFnCache.get(fn)
    if (cached) return cached
    const wrapped = new Proxy(fn, {
      apply(target, thisArg, args) {
        let receiver = thisArg
        if (thisArg === __radiusScope || thisArg === __radiusWindow || thisArg === undefined || thisArg === null) {
          receiver = __radiusRawWindow
        } else if (thisArg === __radiusDocument) {
          receiver = __radiusRawDocument
        } else if (thisArg === __radiusLocation) {
          receiver = __radiusRawLocation
        }
        return Reflect.apply(target, receiver, args)
      },
      construct(target, args, newTarget) {
        return Reflect.construct(target, args, newTarget === wrapped ? target : newTarget)
      },
    })
    __radiusFnCache.set(fn, wrapped)
    return wrapped
  }

  function __radiusDenyNav(method: string): Callable {
    return function __radiusBlockedLocationMethod() {
      throw new Error('location.' + method + '() is blocked inside tab.playwright.evaluate (read-only page eval). Navigate with tab.goto(...) or tab.reload() from the workbench instead.')
    }
  }
  const __radiusLocation = Object.freeze({
    get href() { return __radiusRawLocation.href },
    get origin() { return __radiusRawLocation.origin },
    get protocol() { return __radiusRawLocation.protocol },
    get host() { return __radiusRawLocation.host },
    get hostname() { return __radiusRawLocation.hostname },
    get port() { return __radiusRawLocation.port },
    get pathname() { return __radiusRawLocation.pathname },
    get search() { return __radiusRawLocation.search },
    get hash() { return __radiusRawLocation.hash },
    toString() { return String(__radiusRawLocation) },
    assign: __radiusDenyNav('assign'),
    replace: __radiusDenyNav('replace'),
    reload: __radiusDenyNav('reload'),
  })

  const __radiusIdentityWindow = new Set(['window', 'self', 'globalThis', 'frames', 'top', 'parent'])
  const __radiusBlockedKeys = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore', 'openDatabase'])
  function __radiusResolve(prop: string | symbol): unknown {
    if (typeof prop === 'string') {
      if (__radiusIdentityWindow.has(prop)) return __radiusWindow
      if (prop === 'document') return __radiusDocument
      if (prop === 'location') return __radiusLocation
      if (__radiusBlockedKeys.has(prop)) return undefined
    }
    const value = Reflect.get(__radiusRawWindow, prop)
    return typeof value === 'function' ? __radiusWrapFn(value as Callable) : value
  }

  const __radiusDocument = new Proxy(__radiusRawDocument, {
    get(_target, prop) {
      if (prop === 'cookie') return ''
      if (prop === 'defaultView') return __radiusWindow
      const value = Reflect.get(__radiusRawDocument, prop)
      return typeof value === 'function' ? __radiusWrapFn(value as Callable) : value
    },
    set(_target, prop) {
      if (prop === 'cookie') return true
      throw new Error('Writing document.' + String(prop) + ' is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
    defineProperty() { return false },
    deleteProperty() { return false },
  })

  const __radiusWindow = new Proxy(__radiusRawWindow, {
    get(_target, prop) { return __radiusResolve(prop) },
    set(_target, prop) {
      throw new Error('Writing window.' + String(prop) + ' is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
    has(_target, prop) { return Reflect.has(__radiusRawWindow, prop) },
    defineProperty() { return false },
    deleteProperty() { return false },
  })

  const __radiusUnscopables = { __radiusArgs: true }
  const __radiusScope = new Proxy(Object.create(null), {
    has() { return true },
    get(_target, prop) {
      if (prop === Symbol.unscopables) return __radiusUnscopables
      return __radiusResolve(prop)
    },
    set(_target, prop) {
      throw new Error('Assignment to undeclared global "' + String(prop) + '" is blocked inside tab.playwright.evaluate (read-only page eval). Use const/let, or return the value to the workbench.')
    },
    deleteProperty(_target, prop) {
      throw new Error('Deleting global "' + String(prop) + '" is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
  })

  return { __radiusScope }
}
