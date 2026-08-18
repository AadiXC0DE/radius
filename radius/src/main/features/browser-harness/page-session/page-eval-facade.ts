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

export function buildReadonlyPageEvalSource(options: PageEvalFacadeOptions): string {
  if (DYNAMIC_IMPORT_PATTERN.test(options.source)) {
    throw new Error(
      'Dynamic import() is not allowed inside tab.playwright.evaluate (read-only page eval).',
    )
  }
  const invocation = options.sourceKind === 'function'
    ? `(${options.source})(...__radiusArgs)`
    : `(${options.source})`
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
