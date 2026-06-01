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
 * This is a guardrail, not a jail: it runs in the SolBrowserHarness isolated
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
    ? `(${options.source})(...__solArgs)`
    : `(${options.source})`
  return `(async () => {
    const __name = (target) => target;
    const { __solScope } = (${READONLY_SCOPE_FACTORY_SOURCE})();
    const __solArgs = ${options.serializedArgs};
    return await (async function () {
      with (__solScope) {
        return await ${invocation};
      }
    })();
  })()`
}

function createReadonlyPageEvalScope(): { __solScope: object } {
  type Callable = (...args: unknown[]) => unknown

  const __solRawWindow = globalThis
  const __solRawDocument = __solRawWindow.document
  const __solRawLocation = __solRawWindow.location

  const __solFnCache = new WeakMap<Callable, Callable>()
  function __solWrapFn(fn: Callable): Callable {
    const cached = __solFnCache.get(fn)
    if (cached) return cached
    const wrapped = new Proxy(fn, {
      apply(target, thisArg, args) {
        let receiver = thisArg
        if (thisArg === __solScope || thisArg === __solWindow || thisArg === undefined || thisArg === null) {
          receiver = __solRawWindow
        } else if (thisArg === __solDocument) {
          receiver = __solRawDocument
        } else if (thisArg === __solLocation) {
          receiver = __solRawLocation
        }
        return Reflect.apply(target, receiver, args)
      },
      construct(target, args, newTarget) {
        return Reflect.construct(target, args, newTarget === wrapped ? target : newTarget)
      },
    })
    __solFnCache.set(fn, wrapped)
    return wrapped
  }

  function __solDenyNav(method: string): Callable {
    return function __solBlockedLocationMethod() {
      throw new Error('location.' + method + '() is blocked inside tab.playwright.evaluate (read-only page eval). Navigate with tab.goto(...) or tab.reload() from the workbench instead.')
    }
  }
  const __solLocation = Object.freeze({
    get href() { return __solRawLocation.href },
    get origin() { return __solRawLocation.origin },
    get protocol() { return __solRawLocation.protocol },
    get host() { return __solRawLocation.host },
    get hostname() { return __solRawLocation.hostname },
    get port() { return __solRawLocation.port },
    get pathname() { return __solRawLocation.pathname },
    get search() { return __solRawLocation.search },
    get hash() { return __solRawLocation.hash },
    toString() { return String(__solRawLocation) },
    assign: __solDenyNav('assign'),
    replace: __solDenyNav('replace'),
    reload: __solDenyNav('reload'),
  })

  const __solIdentityWindow = new Set(['window', 'self', 'globalThis', 'frames', 'top', 'parent'])
  const __solBlockedKeys = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore', 'openDatabase'])
  function __solResolve(prop: string | symbol): unknown {
    if (typeof prop === 'string') {
      if (__solIdentityWindow.has(prop)) return __solWindow
      if (prop === 'document') return __solDocument
      if (prop === 'location') return __solLocation
      if (__solBlockedKeys.has(prop)) return undefined
    }
    const value = Reflect.get(__solRawWindow, prop)
    return typeof value === 'function' ? __solWrapFn(value as Callable) : value
  }

  const __solDocument = new Proxy(__solRawDocument, {
    get(_target, prop) {
      if (prop === 'cookie') return ''
      if (prop === 'defaultView') return __solWindow
      const value = Reflect.get(__solRawDocument, prop)
      return typeof value === 'function' ? __solWrapFn(value as Callable) : value
    },
    set(_target, prop) {
      if (prop === 'cookie') return true
      throw new Error('Writing document.' + String(prop) + ' is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
    defineProperty() { return false },
    deleteProperty() { return false },
  })

  const __solWindow = new Proxy(__solRawWindow, {
    get(_target, prop) { return __solResolve(prop) },
    set(_target, prop) {
      throw new Error('Writing window.' + String(prop) + ' is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
    has(_target, prop) { return Reflect.has(__solRawWindow, prop) },
    defineProperty() { return false },
    deleteProperty() { return false },
  })

  const __solUnscopables = { __solArgs: true }
  const __solScope = new Proxy(Object.create(null), {
    has() { return true },
    get(_target, prop) {
      if (prop === Symbol.unscopables) return __solUnscopables
      return __solResolve(prop)
    },
    set(_target, prop) {
      throw new Error('Assignment to undeclared global "' + String(prop) + '" is blocked inside tab.playwright.evaluate (read-only page eval). Use const/let, or return the value to the workbench.')
    },
    deleteProperty(_target, prop) {
      throw new Error('Deleting global "' + String(prop) + '" is blocked inside tab.playwright.evaluate (read-only page eval).')
    },
  })

  return { __solScope }
}
