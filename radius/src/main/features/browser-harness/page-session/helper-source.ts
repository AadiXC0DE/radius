export const RADIUS_WORLD_NAME = 'RadiusBrowserHarness'
export const RADIUS_HELPER_KEY = '__radiusBrowserHarness'

const browserPageHelperFactory = () => {
  type LocatorDescriptor = {
    kind: 'css' | 'text' | 'role' | 'label' | 'placeholder' | 'testid' | 'alttext' | 'title' | 'ref'
    value: string
    valuePattern?: string
    exact?: boolean
    name?: string
    namePattern?: string
    hasText?: string
    index?: number
    frameSelectors?: string[]
    base?: LocatorDescriptor
    checked?: boolean
    pressed?: boolean
    expanded?: boolean
    selected?: boolean
    disabled?: boolean
    level?: number
    visible?: boolean
    has?: LocatorDescriptor
    /** getByRole only: also match elements hidden for ARIA (Playwright's includeHidden). */
    includeHidden?: boolean
  }

  type TextMatcher = {
    kind: 'text' | 'regex'
    value?: string
    source?: string
    flags?: string
  }

  const sensitivePattern = /(password|passcode|token|secret|api[-_ ]?key|otp|auth|credential|session|cookie|csrf)/i
  const clean = (value: unknown, limit = 10_000) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
  const escapeCss = (value: string) => {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
    return value.replace(/["\\]/g, '\\$&')
  }
  // Lowercase + strip combining diacritics + collapse whitespace, so getByRole/
  // getByText name matching is accent-insensitive ("Café" matches "cafe") and
  // the agent does not need a regex for international names.
  const foldText = (value: string) => clean(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const matchesText = (actual: string, expected: string, exact?: boolean) => {
    const normalizedActual = foldText(actual)
    const normalizedExpected = foldText(expected)
    return exact ? normalizedActual === normalizedExpected : normalizedActual.includes(normalizedExpected)
  }
  const matchesPattern = (actual: string, pattern: string) => {
    try {
      return new RegExp(pattern, 'i').test(clean(actual))
    } catch {
      return matchesText(actual, pattern)
    }
  }
  const matchesMatcher = (actual: string, matcher: TextMatcher): boolean => {
    const normalized = clean(actual)
    if (matcher.kind === 'regex') {
      try {
        return new RegExp(matcher.source || '', matcher.flags || 'i').test(normalized)
      } catch {
        return normalized.toLowerCase().includes(clean(matcher.source).toLowerCase())
      }
    }
    return normalized.toLowerCase().includes(clean(matcher.value).toLowerCase())
  }
  const renderedTextFor = (node: Element) => clean((node as HTMLElement).innerText || node.textContent || '')
  // --- Playwright-parity visibility (ported from the injected selector engine:
  // gt / Rr / W / Lr). Handles checkVisibility(), display:contents recursion,
  // visible text nodes, and collapsed <details>. This backs both
  // resolveActionTarget's visible-match disambiguation (fewer false strict-mode
  // violations) and performLocatorPrep's actionability gate. ---
  const tagNameOf = (node: Element) => (typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '')
  const computedStyleOf = (node: Element) => {
    const view = node.ownerDocument && node.ownerDocument.defaultView
    return view ? view.getComputedStyle(node) : null
  }
  const textNodeHasBox = (node: Node) => {
    const doc = node.ownerDocument
    if (!doc) return false
    const range = doc.createRange()
    range.selectNode(node)
    const rect = range.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const passesStyleVisibility = (node: Element, style: CSSStyleDeclaration) => {
    const checkVisibility = (node as Element & { checkVisibility?: () => boolean }).checkVisibility
    if (typeof checkVisibility === 'function') {
      if (!checkVisibility.call(node)) return false
    } else {
      const details = node.closest('details,summary')
      if (details && details !== node && details.nodeName === 'DETAILS' && !(details as HTMLDetailsElement).open) return false
    }
    return style.visibility === 'visible'
  }
  const computeVisible = (node: Element): boolean => {
    const style = computedStyleOf(node)
    if (!style) return true
    if (style.display === 'contents') {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1 && computeVisible(child as Element)) return true
        if (child.nodeType === 3 && textNodeHasBox(child)) return true
      }
      return false
    }
    if (!passesStyleVisibility(node, style)) return false
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const isVisible = (node: Element) => computeVisible(node)
  // Playwright's getByRole default: skip elements the accessibility tree drops
  // (display:none / visibility:hidden / closed <details> / aria-hidden subtree).
  // Deliberately NOT a bounding-box test — a visually-hidden 1px checkbox input
  // is still in the tree and must stay matchable (its label is the surface).
  const isHiddenForAria = (node: Element): boolean => {
    if (node.closest('[aria-hidden="true"]')) return true
    const style = computedStyleOf(node)
    if (!style) return false
    if (style.display === 'none') return true
    return !passesStyleVisibility(node, style)
  }
  // --- Composed-tree geometry (shadow DOM aware) ---
  // `document.elementFromPoint` stops at a shadow host and `Node.contains` does
  // not cross shadow boundaries, so a hit test built on them reports every web
  // component as intercepting its own children (Stencil/Lit "hydrated" hosts
  // were the top interceptors in the Sep 26 2026 benchmark). Walk into open
  // shadow roots for the hit and climb slots/hosts for containment.
  // Realm-safe element check: nodes owned by a same-origin iframe document are
  // instances of THAT window's Element, so `instanceof Element` from the top
  // frame's isolated world is false for them — which turned every in-frame hit
  // into "no element is hit".
  const isElementNode = (value: unknown): value is Element => (
    Boolean(value) && typeof value === 'object' && (value as Node).nodeType === 1
  )
  const composedParentOf = (node: Element): Element | null => {
    const slot = (node as Element & { assignedSlot?: Element | null }).assignedSlot
    if (slot) return slot
    if (node.parentElement) return node.parentElement
    const root = node.getRootNode()
    const host = (root as ShadowRoot & { host?: Element }).host
    return isElementNode(host) ? host : null
  }
  const composedContains = (ancestor: Element, node: Element | null): boolean => {
    let current: Element | null = node
    for (let depth = 0; current && depth < 256; depth += 1) {
      if (current === ancestor) return true
      current = composedParentOf(current)
    }
    return false
  }
  const deepElementFromPoint = (doc: Document, x: number, y: number): Element | null => {
    let root: Document | ShadowRoot = doc
    let hit: Element | null = null
    for (let depth = 0; depth < 32; depth += 1) {
      const candidate = root.elementFromPoint(x, y)
      if (!isElementNode(candidate) || candidate === hit) break
      hit = candidate
      const shadow = (candidate as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
      if (!shadow || typeof shadow.elementFromPoint !== 'function') break
      root = shadow
    }
    return hit
  }
  const viewportSizeOf = (doc: Document) => {
    const view = doc.defaultView
    return {
      width: Math.max(0, (view && view.innerWidth) || doc.documentElement.clientWidth || 0),
      height: Math.max(0, (view && view.innerHeight) || doc.documentElement.clientHeight || 0),
    }
  }
  // Click point = centre of the largest rendered fragment that is inside the
  // viewport (Playwright: content quads ∩ viewport), in the element's own
  // frame coordinates. Null when nothing of the element is on screen. The
  // bounding-box centre is wrong for wrapped inline links (centre falls in the
  // gap between lines) and for partially scrolled elements (centre off screen
  // → "no element is hit").
  const visibleLocalPointFor = (node: Element): { x: number; y: number } | null => {
    const viewport = viewportSizeOf(node.ownerDocument)
    const rects = typeof node.getClientRects === 'function' ? Array.from(node.getClientRects()) : []
    const candidates = rects.length ? rects : [node.getBoundingClientRect()]
    let best: { x: number; y: number; area: number } | null = null
    for (const rect of candidates) {
      const left = Math.max(rect.left, 0)
      const top = Math.max(rect.top, 0)
      const right = Math.min(rect.right, viewport.width)
      const bottom = Math.min(rect.bottom, viewport.height)
      const width = right - left
      const height = bottom - top
      if (width <= 0 || height <= 0) continue
      const area = width * height
      if (!best || area > best.area) best = { x: left + width / 2, y: top + height / 2, area }
    }
    return best ? { x: best.x, y: best.y } : null
  }
  // Native label associations of a control (for/id, wrapping, `labels`), used
  // both for the label-as-pointer-surface fallback and hit acceptance.
  const labelsOf = (node: Element): Element[] => {
    const labels: Element[] = []
    const list = (node as HTMLInputElement).labels
    if (list) labels.push(...Array.from(list))
    const id = node.getAttribute('id')
    if (id) {
      for (const label of Array.from(node.ownerDocument.querySelectorAll(`label[for="${escapeCss(id)}"]`))) {
        if (!labels.includes(label)) labels.push(label)
      }
    }
    const wrapping = node.closest('label')
    if (wrapping && wrapping !== node && !labels.includes(wrapping)) labels.push(wrapping)
    return labels
  }
  // Associated label text for getByLabel matching and form inventories — native
  // <label> associations only (distinct from the full accessible name below).
  const labelTextFor = (node: Element) => {
    const labeled = node as HTMLInputElement
    const labels = labeled.labels
      ? Array.from(labeled.labels).map((label) => clean(label.textContent)).filter(Boolean)
      : []
    const id = node.getAttribute('id')
    if (id) {
      const explicit = document.querySelector(`label[for="${escapeCss(id)}"]`)
      if (explicit) labels.push(clean(explicit.textContent))
    }
    return labels.join(' ')
  }
  // === ARIA role + accessible name (W3C accname), ported from the injected
  // selector engine (Dn/Mr/Fn/k for roles; V and its helpers for names). Powers
  // getByRole(name) / getByText matching. The single omitted tail vs the
  // reference is CSS ::before/::after content routed through attr()/counters —
  // plain string `content` is included; those exotic token cases are not. ===
  type NameContext = {
    includeHidden?: boolean
    visited: Set<Element>
    embeddedInLabel?: { element: Element; hidden: boolean }
    embeddedInLabelledBy?: { element: Element; hidden: boolean }
    embeddedInDescribedBy?: { element: Element; hidden: boolean }
    embeddedInNativeTextAlternative?: { element: Element; hidden: boolean }
    embeddedInTargetElement?: 'self' | 'descendant'
  }
  const parentOrShadowHost = (node: Element): Element | null => {
    if (node.parentElement) return node.parentElement
    const parent = node.parentNode as (Node & { host?: Element }) | null
    if (parent && parent.nodeType === 11 && parent.host) return parent.host
    return null
  }
  const topmostInTree = (node: Element): Element | null => {
    let current: Element = node
    while (current.parentElement) current = current.parentElement
    return parentOrShadowHost(current)
  }
  const closestAcrossShadow = (node: Element | null, selector: string): Element | null => {
    let current = node
    while (current) {
      const found = current.closest(selector)
      if (found) return found
      current = topmostInTree(current)
    }
    return null
  }
  const idRefElements = (node: Element, ids: string | null): Element[] => {
    if (!ids) return []
    const root = node.getRootNode() as ParentNode & { querySelector?: (s: string) => Element | null }
    if (!root || typeof root.querySelector !== 'function') return []
    const result: Element[] = []
    for (const id of ids.split(/\s+/).filter(Boolean)) {
      try {
        const found = root.querySelector('#' + escapeCss(id))
        if (found && !result.includes(found)) result.push(found)
      } catch {
        // invalid id token — skip
      }
    }
    return result
  }
  // Descendants of `root` in accessible-tree order, including elements pulled
  // in via `aria-owns` (which the accname spec treats as children even though
  // they are not DOM descendants). Mirrors Playwright's owned-element walk used
  // when naming a custom combobox/listbox from its selected option.
  const ownedElementsDeep = (root: Element): Element[] => {
    const out: Element[] = []
    const seen = new Set<Element>()
    const walk = (element: Element): void => {
      for (const child of Array.from(element.children)) {
        if (seen.has(child)) continue
        seen.add(child)
        out.push(child)
        walk(child)
      }
      for (const owned of idRefElements(element, element.getAttribute('aria-owns'))) {
        if (seen.has(owned)) continue
        seen.add(owned)
        out.push(owned)
        walk(owned)
      }
    }
    walk(root)
    return out
  }
  const ariaLabelledByElements = (node: Element): Element[] | null => {
    const value = node.getAttribute('aria-labelledby')
    if (value === null) return null
    const elements = idRefElements(node, value)
    return elements.length ? elements : null
  }
  const trimFlat = (value: string) => value.trim()
  const normalizeName = (value: string) => value
    .split(' ')
    .map((part) => part.replace(/\r\n/g, '\n').replace(/[\u200b\u00ad]/g, '').replace(/\s\s*/g, ' '))
    .join(' ')
    .trim()
  const isNotRenderedTag = (node: Element) => ['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE'].includes(tagNameOf(node))
  const isAncestorHiddenForName = (node: Element): boolean => {
    const host = node.parentElement as (Element & { shadowRoot?: ShadowRoot | null }) | null
    if (host && host.shadowRoot && !(node as Element & { assignedSlot?: unknown }).assignedSlot) return true
    const style = computedStyleOf(node)
    if (!style || style.display === 'none' || (node.getAttribute('aria-hidden') || '').toLowerCase() === 'true') return true
    const parent = parentOrShadowHost(node)
    return parent ? isAncestorHiddenForName(parent) : false
  }
  const isHiddenForName = (node: Element): boolean => {
    if (isNotRenderedTag(node)) return true
    const style = computedStyleOf(node)
    const isSlot = node.nodeName === 'SLOT'
    if (style && style.display === 'contents' && !isSlot) {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1 && !isHiddenForName(child as Element)) return false
        if (child.nodeType === 3 && textNodeHasBox(child)) return false
      }
      return true
    }
    const isOption = node.nodeName === 'OPTION' && !!node.closest('select')
    if (!isOption && !isSlot && style && !passesStyleVisibility(node, style)) return true
    return isAncestorHiddenForName(node)
  }
  const VALID_ROLES = new Set(['alert', 'alertdialog', 'application', 'article', 'banner', 'blockquote', 'button', 'caption', 'cell', 'checkbox', 'code', 'columnheader', 'combobox', 'complementary', 'contentinfo', 'definition', 'deletion', 'dialog', 'directory', 'document', 'emphasis', 'feed', 'figure', 'form', 'generic', 'grid', 'gridcell', 'group', 'heading', 'img', 'insertion', 'link', 'list', 'listbox', 'listitem', 'log', 'main', 'mark', 'marquee', 'math', 'meter', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'navigation', 'none', 'note', 'option', 'paragraph', 'presentation', 'progressbar', 'radio', 'radiogroup', 'region', 'row', 'rowgroup', 'rowheader', 'scrollbar', 'search', 'searchbox', 'separator', 'slider', 'spinbutton', 'status', 'strong', 'subscript', 'superscript', 'switch', 'tab', 'table', 'tablist', 'tabpanel', 'term', 'textbox', 'time', 'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem'])
  const NAME_OR_DESCRIPTION_ATTRS: Array<[string, string[] | undefined]> = [
    ['aria-atomic', undefined], ['aria-busy', undefined], ['aria-controls', undefined], ['aria-current', undefined],
    ['aria-describedby', undefined], ['aria-details', undefined], ['aria-dropeffect', undefined], ['aria-flowto', undefined],
    ['aria-grabbed', undefined], ['aria-hidden', undefined], ['aria-keyshortcuts', undefined],
    ['aria-label', ['caption', 'code', 'deletion', 'emphasis', 'generic', 'insertion', 'paragraph', 'presentation', 'strong', 'subscript', 'superscript']],
    ['aria-labelledby', ['caption', 'code', 'deletion', 'emphasis', 'generic', 'insertion', 'paragraph', 'presentation', 'strong', 'subscript', 'superscript']],
    ['aria-live', undefined], ['aria-owns', undefined], ['aria-relevant', undefined], ['aria-roledescription', ['generic']],
  ]
  const hasGlobalAriaAttribute = (node: Element, role: string) => NAME_OR_DESCRIPTION_ATTRS.some(
    ([attr, except]) => !(except && except.includes(role)) && node.hasAttribute(attr),
  )
  const hasTabIndex = (node: Element) => !Number.isNaN(Number(String(node.getAttribute('tabindex'))))
  const isNativelyFocusable = (node: Element) => {
    const tag = tagNameOf(node)
    if (['BUTTON', 'DETAILS', 'SELECT', 'TEXTAREA'].includes(tag)) return true
    if (tag === 'A' || tag === 'AREA') return node.hasAttribute('href')
    if (tag === 'INPUT') return !(node as HTMLInputElement).hidden
    return false
  }
  const isFocusable = (node: Element) => !nativeDisabled(node) && (isNativelyFocusable(node) || hasTabIndex(node))
  const hasPresentationConflict = (node: Element, role: string | null) => hasGlobalAriaAttribute(node, role || '') || isFocusable(node)
  const hasNameAttr = (node: Element) => node.hasAttribute('aria-label') || node.hasAttribute('aria-labelledby')
  const LANDMARK_OR_REGION = 'article:not([role]), aside:not([role]), main:not([role]), nav:not([role]), section:not([role]), [role=article], [role=complementary], [role=main], [role=navigation], [role=region]'
  const INPUT_TYPE_ROLE: Record<string, string> = { button: 'button', checkbox: 'checkbox', image: 'button', number: 'spinbutton', radio: 'radio', range: 'slider', reset: 'button', submit: 'button' }
  const isTh = (node: Element | null) => !!node && tagNameOf(node) === 'TH'
  const isNonEmptyTd = (node: Element | null) => !!node && tagNameOf(node) === 'TD' && (!!(node.textContent || '').trim() || node.children.length > 0)
  const IMPLICIT_ROLE_BY_TAG: Record<string, (node: Element) => string | null> = {
    A: (node) => (node.hasAttribute('href') ? 'link' : null),
    AREA: (node) => (node.hasAttribute('href') ? 'link' : null),
    ARTICLE: () => 'article', ASIDE: () => 'complementary', BLOCKQUOTE: () => 'blockquote', BUTTON: () => 'button',
    CAPTION: () => 'caption', CODE: () => 'code', DATALIST: () => 'listbox', DD: () => 'definition', DEL: () => 'deletion',
    DETAILS: () => 'group', DFN: () => 'term', DIALOG: () => 'dialog', DT: () => 'term', EM: () => 'emphasis',
    FIELDSET: () => 'group', FIGURE: () => 'figure',
    FOOTER: (node) => (closestAcrossShadow(node, LANDMARK_OR_REGION) ? null : 'contentinfo'),
    FORM: (node) => (hasNameAttr(node) ? 'form' : null),
    H1: () => 'heading', H2: () => 'heading', H3: () => 'heading', H4: () => 'heading', H5: () => 'heading', H6: () => 'heading',
    HEADER: (node) => (closestAcrossShadow(node, LANDMARK_OR_REGION) ? null : 'banner'),
    HR: () => 'separator', HTML: () => 'document',
    IMG: (node) => (node.getAttribute('alt') === '' && !node.getAttribute('title') && !hasGlobalAriaAttribute(node, '') && !hasTabIndex(node) ? 'presentation' : 'img'),
    INPUT: (node) => {
      const type = (node as HTMLInputElement).type.toLowerCase()
      if (type === 'search') return node.hasAttribute('list') ? 'combobox' : 'searchbox'
      if (['email', 'tel', 'text', 'url', ''].includes(type)) {
        const list = idRefElements(node, node.getAttribute('list'))[0]
        return list && tagNameOf(list) === 'DATALIST' ? 'combobox' : 'textbox'
      }
      if (type === 'hidden') return null
      if (type === 'file') return 'button'
      return INPUT_TYPE_ROLE[type] || 'textbox'
    },
    INS: () => 'insertion', LI: () => 'listitem', MAIN: () => 'main', MARK: () => 'mark', MATH: () => 'math',
    MENU: () => 'list', METER: () => 'meter', NAV: () => 'navigation', OL: () => 'list', OPTGROUP: () => 'group',
    OPTION: () => 'option', OUTPUT: () => 'status', P: () => 'paragraph', PROGRESS: () => 'progressbar', SEARCH: () => 'search',
    SECTION: (node) => (hasNameAttr(node) ? 'region' : null),
    SELECT: (node) => (node.hasAttribute('multiple') || (node as HTMLSelectElement).size > 1 ? 'listbox' : 'combobox'),
    STRONG: () => 'strong', SUB: () => 'subscript', SUP: () => 'superscript', SVG: () => 'img', TABLE: () => 'table',
    TBODY: () => 'rowgroup',
    TD: (node) => {
      const table = closestAcrossShadow(node, 'table')
      const role = table ? explicitRole(table) : ''
      return role === 'grid' || role === 'treegrid' ? 'gridcell' : 'cell'
    },
    TEXTAREA: () => 'textbox', TFOOT: () => 'rowgroup',
    TH: (node) => {
      const scope = node.getAttribute('scope')
      if (scope === 'col' || scope === 'colgroup') return 'columnheader'
      if (scope === 'row' || scope === 'rowgroup') return 'rowheader'
      const next = node.nextElementSibling
      const prev = node.previousElementSibling
      const row = node.parentElement && tagNameOf(node.parentElement) === 'TR' ? node.parentElement : undefined
      if (!next && !prev) {
        if (row) {
          const table = closestAcrossShadow(row, 'table') as HTMLTableElement | null
          if (table && table.rows.length <= 1) return null
        }
        return 'columnheader'
      }
      return isTh(next) && isTh(prev) ? 'columnheader' : isNonEmptyTd(next) || isNonEmptyTd(prev) ? 'rowheader' : 'columnheader'
    },
    THEAD: () => 'rowgroup', TIME: () => 'time', TR: () => 'row', UL: () => 'list',
  }
  const REQUIRED_CONTEXT: Record<string, string[]> = {
    DD: ['DL', 'DIV'], DIV: ['DL'], DT: ['DL', 'DIV'], LI: ['OL', 'UL'], TBODY: ['TABLE'], TD: ['TR'],
    TFOOT: ['TABLE'], TH: ['TR'], THEAD: ['TABLE'], TR: ['THEAD', 'TBODY', 'TFOOT', 'TABLE'],
  }
  const explicitRole = (node: Element): string | null => (node.getAttribute('role') || '')
    .split(' ').map((token) => token.trim()).find((token) => VALID_ROLES.has(token)) || null
  const implicitRole = (node: Element): string | null => {
    const compute = IMPLICIT_ROLE_BY_TAG[tagNameOf(node)]
    const role = (compute ? compute(node) : null) || ''
    if (!role) return null
    let current: Element | null = node
    while (current) {
      const parent = parentOrShadowHost(current)
      const required = REQUIRED_CONTEXT[tagNameOf(current)]
      if (!required || !parent || !required.includes(tagNameOf(parent))) break
      const parentExplicit = explicitRole(parent)
      if ((parentExplicit === 'none' || parentExplicit === 'presentation') && !hasPresentationConflict(parent, parentExplicit)) return parentExplicit
      current = parent
    }
    return role
  }
  const ariaRole = (node: Element): string => {
    const explicit = explicitRole(node)
    if (!explicit) return implicitRole(node) || ''
    if (explicit === 'none' || explicit === 'presentation') {
      const implicit = implicitRole(node)
      if (hasPresentationConflict(node, implicit)) return implicit || ''
    }
    return explicit
  }
  const roleFor = (node: Element) => ariaRole(node)
  const NAME_FROM_CONTENT_ROLES = new Set(['button', 'cell', 'checkbox', 'columnheader', 'gridcell', 'heading', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'row', 'rowheader', 'switch', 'tab', 'tooltip', 'treeitem'])
  const NAME_FROM_CONTENT_DESCENDANT = new Set(['', 'caption', 'code', 'contentinfo', 'definition', 'deletion', 'emphasis', 'insertion', 'list', 'listitem', 'mark', 'none', 'paragraph', 'presentation', 'region', 'row', 'rowgroup', 'section', 'strong', 'subscript', 'superscript', 'table', 'term', 'time'])
  const allowsNameFromContent = (role: string, asDescendant: boolean) => NAME_FROM_CONTENT_ROLES.has(role) || (asDescendant && NAME_FROM_CONTENT_DESCENDANT.has(role))
  const pseudoElementContent = (node: Element, pseudo: '::before' | '::after') => {
    const view = node.ownerDocument && node.ownerDocument.defaultView
    if (!view) return ''
    const style = view.getComputedStyle(node, pseudo)
    const content = style.content
    if (!content || content === 'none' || content === 'normal') return ''
    if (style.display === 'none' || style.visibility === 'hidden') return ''
    const match = content.match(/^["'](.*)["']$/s)
    return match ? match[1] : ''
  }
  const labelsToName = (labels: ArrayLike<Element>, context: NameContext) => Array.from(labels).map((label) => computeAccessibleName(label, {
    ...context,
    embeddedInLabel: { element: label, hidden: isHiddenForName(label) },
    embeddedInNativeTextAlternative: undefined,
    embeddedInLabelledBy: undefined,
    embeddedInDescribedBy: undefined,
    embeddedInTargetElement: undefined,
  })).filter(Boolean).join(' ')
  const nameFromContents = (node: Element, context: NameContext): string => {
    const parts: string[] = []
    const visit = (child: Node, skipSlotted: boolean) => {
      if (skipSlotted && (child as Element & { assignedSlot?: unknown }).assignedSlot) return
      if (child.nodeType === 1) {
        const style = computedStyleOf(child as Element)
        const display = (style && style.display) || 'inline'
        let name = computeAccessibleName(child as Element, context)
        if (display !== 'inline' || child.nodeName === 'BR') name = ' ' + name + ' '
        parts.push(name)
      } else if (child.nodeType === 3) {
        parts.push(child.textContent || '')
      }
    }
    parts.push(pseudoElementContent(node, '::before'))
    const slot = node as Element & { assignedNodes?: () => Node[] }
    const assigned = node.nodeName === 'SLOT' && typeof slot.assignedNodes === 'function' ? slot.assignedNodes() : []
    if (assigned.length) {
      for (const child of assigned) visit(child, false)
    } else {
      for (let child = node.firstChild; child; child = child.nextSibling) visit(child, true)
      const shadow = (node as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
      if (shadow) for (let child = shadow.firstChild; child; child = child.nextSibling) visit(child, true)
      for (const owned of idRefElements(node, node.getAttribute('aria-owns'))) visit(owned, true)
    }
    parts.push(pseudoElementContent(node, '::after'))
    return parts.join('')
  }
  const computeAccessibleName = (node: Element, context: NameContext): string => {
    if (context.visited.has(node)) return ''
    const descendantContext: NameContext = {
      ...context,
      embeddedInTargetElement: context.embeddedInTargetElement === 'self' ? 'descendant' : context.embeddedInTargetElement,
    }
    if (!context.includeHidden) {
      const embeddedHidden = !!context.embeddedInLabelledBy?.hidden || !!context.embeddedInDescribedBy?.hidden ||
        !!context.embeddedInNativeTextAlternative?.hidden || !!context.embeddedInLabel?.hidden
      if (isNotRenderedTag(node) || (!embeddedHidden && isHiddenForName(node))) {
        context.visited.add(node)
        return ''
      }
    }
    const labelledBy = ariaLabelledByElements(node)
    if (!context.embeddedInLabelledBy) {
      const fromLabelledBy = (labelledBy || []).map((target) => computeAccessibleName(target, {
        ...context,
        embeddedInLabelledBy: { element: target, hidden: isHiddenForName(target) },
        embeddedInDescribedBy: undefined,
        embeddedInTargetElement: undefined,
        embeddedInLabel: undefined,
        embeddedInNativeTextAlternative: undefined,
      })).join(' ')
      if (fromLabelledBy) return fromLabelledBy
    }
    const role = ariaRole(node) || ''
    const tag = tagNameOf(node)
    const input = node as HTMLInputElement
    if (context.embeddedInLabel || context.embeddedInLabelledBy || context.embeddedInTargetElement === 'descendant') {
      const ownLabels = (node as HTMLInputElement).labels
      const isOwnLabel = ownLabels ? Array.from(ownLabels as ArrayLike<Element>).includes(node) : false
      const isOwnLabelledBy = (labelledBy || []).includes(node)
      if (!isOwnLabel && !isOwnLabelledBy) {
        if (role === 'textbox') {
          context.visited.add(node)
          return tag === 'INPUT' || tag === 'TEXTAREA' ? input.value : node.textContent || ''
        }
        if (['combobox', 'listbox'].includes(role)) {
          context.visited.add(node)
          let selected: Element[]
          if (tag === 'SELECT') {
            selected = Array.from((node as HTMLSelectElement).selectedOptions)
            if (!selected.length && (node as HTMLSelectElement).options.length) selected.push((node as HTMLSelectElement).options[0])
          } else {
            const listbox = role === 'combobox'
              ? ownedElementsDeep(node).find((candidate) => ariaRole(candidate) === 'listbox') || null
              : node
            selected = listbox
              ? ownedElementsDeep(listbox).filter((candidate) => (
                ariaRole(candidate) === 'option' && candidate.getAttribute('aria-selected') === 'true'
              ))
              : []
          }
          return !selected.length && tag === 'INPUT' ? input.value : selected.map((option) => computeAccessibleName(option, descendantContext)).join(' ')
        }
        if (['progressbar', 'scrollbar', 'slider', 'spinbutton', 'meter'].includes(role)) {
          context.visited.add(node)
          return node.hasAttribute('aria-valuetext') ? node.getAttribute('aria-valuetext') || ''
            : node.hasAttribute('aria-valuenow') ? node.getAttribute('aria-valuenow') || ''
              : node.getAttribute('value') || ''
        }
        if (role === 'menu') {
          context.visited.add(node)
          return ''
        }
      }
    }
    const ariaLabel = node.getAttribute('aria-label') || ''
    if (trimFlat(ariaLabel)) {
      context.visited.add(node)
      return ariaLabel
    }
    if (!['presentation', 'none'].includes(role)) {
      if (tag === 'INPUT' && ['button', 'submit', 'reset'].includes(input.type)) {
        context.visited.add(node)
        const value = input.value || ''
        return trimFlat(value) ? value : input.type === 'submit' ? 'Submit' : input.type === 'reset' ? 'Reset' : node.getAttribute('title') || ''
      }
      if (tag === 'INPUT' && input.type === 'file') {
        context.visited.add(node)
        const labels = input.labels || []
        return labels.length && !context.embeddedInLabelledBy ? labelsToName(labels, context) : 'Choose File'
      }
      if (tag === 'INPUT' && input.type === 'image') {
        context.visited.add(node)
        const labels = input.labels || []
        if (labels.length && !context.embeddedInLabelledBy) return labelsToName(labels, context)
        const alt = node.getAttribute('alt') || ''
        if (trimFlat(alt)) return alt
        const title = node.getAttribute('title') || ''
        return trimFlat(title) ? title : 'Submit'
      }
      if (!labelledBy && tag === 'BUTTON') {
        context.visited.add(node)
        const labels = (node as HTMLButtonElement).labels || []
        if (labels.length) return labelsToName(labels, context)
      }
      if (!labelledBy && tag === 'OUTPUT') {
        context.visited.add(node)
        const labels = (node as HTMLOutputElement).labels || []
        return labels.length ? labelsToName(labels, context) : node.getAttribute('title') || ''
      }
      if (!labelledBy && (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'INPUT')) {
        context.visited.add(node)
        const labels = input.labels || []
        if (labels.length) return labelsToName(labels, context)
        const usesPlaceholder = (tag === 'INPUT' && ['text', 'password', 'search', 'tel', 'email', 'url'].includes(input.type)) || tag === 'TEXTAREA'
        const placeholder = node.getAttribute('placeholder') || ''
        const title = node.getAttribute('title') || ''
        return !usesPlaceholder || title ? title : placeholder
      }
      if (!labelledBy && tag === 'FIELDSET') {
        context.visited.add(node)
        for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
          if (tagNameOf(child) === 'LEGEND') {
            return computeAccessibleName(child, { ...descendantContext, embeddedInNativeTextAlternative: { element: child, hidden: isHiddenForName(child) } })
          }
        }
        return node.getAttribute('title') || ''
      }
      if (!labelledBy && tag === 'FIGURE') {
        context.visited.add(node)
        for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
          if (tagNameOf(child) === 'FIGCAPTION') {
            return computeAccessibleName(child, { ...descendantContext, embeddedInNativeTextAlternative: { element: child, hidden: isHiddenForName(child) } })
          }
        }
        return node.getAttribute('title') || ''
      }
      if (tag === 'IMG') {
        context.visited.add(node)
        const alt = node.getAttribute('alt') || ''
        return trimFlat(alt) ? alt : node.getAttribute('title') || ''
      }
      if (tag === 'TABLE') {
        context.visited.add(node)
        for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
          if (tagNameOf(child) === 'CAPTION') {
            return computeAccessibleName(child, { ...descendantContext, embeddedInNativeTextAlternative: { element: child, hidden: isHiddenForName(child) } })
          }
        }
        const summary = node.getAttribute('summary') || ''
        if (summary) return summary
      }
      if (tag === 'AREA') {
        context.visited.add(node)
        const alt = node.getAttribute('alt') || ''
        return trimFlat(alt) ? alt : node.getAttribute('title') || ''
      }
      if (tag === 'SVG' || (node as SVGElement).ownerSVGElement) {
        context.visited.add(node)
        for (let child = node.firstElementChild; child; child = child.nextElementSibling) {
          if (tagNameOf(child) === 'TITLE' && (child as SVGElement).ownerSVGElement) {
            return computeAccessibleName(child, { ...descendantContext, embeddedInLabelledBy: { element: child, hidden: isHiddenForName(child) } })
          }
        }
      }
      if ((node as SVGElement).ownerSVGElement && tag === 'A') {
        const xlinkTitle = node.getAttribute('xlink:title') || ''
        if (trimFlat(xlinkTitle)) {
          context.visited.add(node)
          return xlinkTitle
        }
      }
    }
    const summaryNameFromContent = tag === 'SUMMARY' && !['presentation', 'none'].includes(role)
    if (allowsNameFromContent(role, context.embeddedInTargetElement === 'descendant') || summaryNameFromContent ||
      context.embeddedInLabelledBy || context.embeddedInDescribedBy || context.embeddedInLabel || context.embeddedInNativeTextAlternative) {
      context.visited.add(node)
      const fromContent = nameFromContents(node, descendantContext)
      if (context.embeddedInTargetElement === 'self' ? trimFlat(fromContent) : fromContent) return fromContent
    }
    if (!['presentation', 'none'].includes(role) || tag === 'IFRAME') {
      context.visited.add(node)
      const title = node.getAttribute('title') || ''
      if (trimFlat(title)) return title
    }
    context.visited.add(node)
    return ''
  }
  const accessibleNameFor = (node: Element) => normalizeName(computeAccessibleName(node, {
    includeHidden: false,
    visited: new Set<Element>(),
    embeddedInTargetElement: 'self',
  }))
  // Accessible description (W3C accdescription, ported from the injected engine's
  // `ae`): aria-describedby targets' names → aria-description → title.
  const accessibleDescriptionFor = (node: Element): string => {
    const describedBy = idRefElements(node, node.getAttribute('aria-describedby'))
    if (describedBy.length) {
      return normalizeName(describedBy.map((target) => computeAccessibleName(target, {
        includeHidden: false,
        visited: new Set<Element>(),
        embeddedInDescribedBy: { element: target, hidden: isHiddenForName(target) },
      })).join(' '))
    }
    if (node.hasAttribute('aria-description')) return normalizeName(node.getAttribute('aria-description') || '')
    return normalizeName(node.getAttribute('title') || '')
  }
  // --- Playwright-parity element state (ported from the injected engine: enabled
  // Ee/Yn/Xn, readonly Jn, checked, and the elementState facade). Powers accurate
  // not-enabled / not-editable / not-checked actionability errors. ---
  const ARIA_DISABLED_ROLES = new Set([
    'application', 'button', 'composite', 'gridcell', 'group', 'input', 'link', 'menuitem',
    'scrollbar', 'separator', 'tab', 'checkbox', 'columnheader', 'combobox', 'grid', 'listbox',
    'menu', 'menubar', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'radiogroup',
    'row', 'rowheader', 'searchbox', 'select', 'slider', 'spinbutton', 'switch', 'tablist',
    'textbox', 'toolbar', 'tree', 'treegrid', 'treeitem',
  ])
  const ARIA_READONLY_ROLES = new Set([
    'checkbox', 'combobox', 'grid', 'gridcell', 'listbox', 'radiogroup', 'slider',
    'spinbutton', 'textbox', 'columnheader', 'rowheader', 'searchbox', 'switch',
  ])
  const CHECKABLE_ROLES = new Set([
    'checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem',
  ])
  const nativeDisabled = (node: Element) => {
    if (!['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'OPTGROUP'].includes(tagNameOf(node))) return false
    if (node.hasAttribute('disabled')) return true
    if (tagNameOf(node) === 'OPTION' && node.closest('optgroup[disabled]')) return true
    const fieldset = node.closest('fieldset[disabled]')
    if (fieldset) {
      const legend = fieldset.querySelector(':scope > legend')
      if (!legend || !legend.contains(node)) return true
    }
    return false
  }
  const ariaDisabled = (node: Element | null, force = false): boolean => {
    if (!node) return false
    if (force || ARIA_DISABLED_ROLES.has(roleFor(node))) {
      const value = (node.getAttribute('aria-disabled') || '').toLowerCase()
      if (value === 'true') return true
      if (value === 'false') return false
      return ariaDisabled(node.parentElement, true)
    }
    return false
  }
  const isDisabled = (node: Element) => nativeDisabled(node) || ariaDisabled(node)
  const isReadonly = (node: Element): boolean | 'error' => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tagNameOf(node))) return node.hasAttribute('readonly')
    if (ARIA_READONLY_ROLES.has(roleFor(node))) return node.getAttribute('aria-readonly') === 'true'
    if ((node as HTMLElement).isContentEditable) return false
    // Fall back to the attribute: isContentEditable is unreliable outside a real
    // browser, and contenteditable="" / "true" / "plaintext-only" are editable.
    const contentEditable = node.getAttribute('contenteditable')
    if (contentEditable !== null && contentEditable.toLowerCase() !== 'false') return false
    return 'error'
  }
  const checkedState = (node: Element): boolean | 'mixed' | 'error' => {
    if (tagNameOf(node) === 'INPUT') {
      const type = (node as HTMLInputElement).type
      if (type === 'checkbox' || type === 'radio') return (node as HTMLInputElement).checked
    }
    if (CHECKABLE_ROLES.has(roleFor(node))) {
      const aria = node.getAttribute('aria-checked')
      if (aria === 'true') return true
      if (aria === 'mixed') return 'mixed'
      return false
    }
    return 'error'
  }
  // --- ARIA state predicates (ported from the injected engine: jt/Vt/zt/Qt). ---
  const SELECTABLE_ROLES = new Set(['gridcell', 'option', 'row', 'tab', 'rowheader', 'columnheader', 'treeitem'])
  const EXPANDABLE_ROLES = new Set(['application', 'button', 'checkbox', 'combobox', 'gridcell', 'link', 'listbox', 'menuitem', 'row', 'rowheader', 'tab', 'treeitem', 'columnheader', 'menuitemcheckbox', 'menuitemradio', 'switch'])
  const LEVEL_ROLES = new Set(['heading', 'listitem', 'row', 'treeitem'])
  const selectedState = (node: Element): boolean => {
    if (tagNameOf(node) === 'OPTION') return (node as HTMLOptionElement).selected
    if (SELECTABLE_ROLES.has(roleFor(node))) return node.getAttribute('aria-selected') === 'true'
    return false
  }
  const pressedState = (node: Element): boolean | 'mixed' => {
    if (roleFor(node) === 'button') {
      const aria = node.getAttribute('aria-pressed')
      if (aria === 'true') return true
      if (aria === 'mixed') return 'mixed'
    }
    return false
  }
  const expandedState = (node: Element): boolean | undefined => {
    if (tagNameOf(node) === 'DETAILS') return (node as HTMLDetailsElement).open
    if (EXPANDABLE_ROLES.has(roleFor(node))) {
      const aria = node.getAttribute('aria-expanded')
      return aria === null ? undefined : aria === 'true'
    }
    return undefined
  }
  const levelFor = (node: Element): number => {
    const tagLevel = ({ H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 } as Record<string, number>)[tagNameOf(node)]
    if (tagLevel) return tagLevel
    if (LEVEL_ROLES.has(roleFor(node))) {
      const raw = node.getAttribute('aria-level')
      const parsed = raw === null ? Number.NaN : Number(raw)
      if (Number.isInteger(parsed) && parsed >= 1) return parsed
    }
    return 0
  }
  const retargetForState = (node: Element, followLabel: boolean): Element => {
    if (followLabel && tagNameOf(node) === 'LABEL') {
      const control = (node as HTMLLabelElement).control
      if (control) return control
    }
    return node
  }
  type ElementStateName = 'visible' | 'hidden' | 'enabled' | 'disabled' | 'editable' | 'connected' | 'checked' | 'unchecked' | 'selected' | 'pressed' | 'expanded'
  const elementState = (node: Element, state: ElementStateName): { matches: boolean; received: string } => {
    const target = retargetForState(node, !(state === 'visible' || state === 'hidden'))
    if (!target.isConnected) {
      return state === 'hidden' ? { matches: true, received: 'hidden' } : { matches: false, received: 'error:notconnected' }
    }
    if (state === 'connected') return { matches: true, received: 'connected' }
    if (state === 'visible' || state === 'hidden') {
      const visible = isVisible(target)
      return { matches: state === 'visible' ? visible : !visible, received: visible ? 'visible' : 'hidden' }
    }
    if (state === 'enabled' || state === 'disabled') {
      const disabled = isDisabled(target)
      return { matches: state === 'disabled' ? disabled : !disabled, received: disabled ? 'disabled' : 'enabled' }
    }
    if (state === 'editable') {
      const disabled = isDisabled(target)
      const readonly = isReadonly(target)
      // 'error' means the node has no editable surface at all (not an input /
      // textarea / select / [contenteditable] / aria-readonly role).
      const blocked = readonly === 'error' ? true : readonly
      return { matches: !disabled && !blocked, received: disabled ? 'disabled' : blocked ? 'readOnly' : 'editable' }
    }
    if (state === 'selected') {
      const selected = selectedState(target)
      return { matches: selected, received: selected ? 'selected' : 'unselected' }
    }
    if (state === 'pressed') {
      const pressed = pressedState(target)
      return { matches: pressed === true, received: pressed === 'mixed' ? 'mixed' : pressed ? 'pressed' : 'unpressed' }
    }
    if (state === 'expanded') {
      const expanded = expandedState(target)
      return { matches: expanded === true, received: expanded === true ? 'expanded' : 'collapsed' }
    }
    const checked = checkedState(target)
    const isChecked = checked === true
    return { matches: (state === 'checked') === isChecked, received: isChecked ? 'checked' : 'unchecked' }
  }
  // Applies the getByRole state filters with Playwright's strict semantics: the
  // raw state must equal the requested value, so an element without the relevant
  // aria attribute (state undefined, or 'mixed'/'error') matches neither true nor
  // false.
  const roleStateMatches = (node: Element, descriptor: LocatorDescriptor): boolean => {
    if (descriptor.checked !== undefined && checkedState(node) !== descriptor.checked) return false
    if (descriptor.pressed !== undefined && pressedState(node) !== descriptor.pressed) return false
    if (descriptor.expanded !== undefined && expandedState(node) !== descriptor.expanded) return false
    if (descriptor.selected !== undefined && selectedState(node) !== descriptor.selected) return false
    if (descriptor.disabled !== undefined && isDisabled(node) !== descriptor.disabled) return false
    if (descriptor.level !== undefined && levelFor(node) !== descriptor.level) return false
    return true
  }
  const queryAllDeep = (scope: ParentNode, selector: string): Element[] => {
    const nodes: Element[] = []
    const visit = (root: ParentNode) => {
      const matches = Array.from(root.querySelectorAll(selector))
      nodes.push(...matches)
      for (const node of Array.from(root.querySelectorAll('*'))) {
        const shadowRoot = (node as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
        if (shadowRoot) visit(shadowRoot)
      }
    }
    visit(scope)
    return nodes
  }
  const allElementsDeep = (scope: ParentNode): Element[] => {
    const nodes: Element[] = []
    const visit = (root: ParentNode) => {
      for (const node of Array.from(root.querySelectorAll('*'))) {
        nodes.push(node)
        const shadowRoot = (node as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
        if (shadowRoot) visit(shadowRoot)
      }
    }
    visit(scope)
    return nodes
  }
  const resolveFrameScopes = (scope: ParentNode, frameSelectors: string[]): ParentNode[] => {
    let scopes: ParentNode[] = [scope]
    for (const frameSelector of frameSelectors) {
      const nextScopes: ParentNode[] = []
      for (const frameScope of scopes) {
        const frames = queryAllDeep(frameScope, frameSelector).filter((node) => (
          node instanceof HTMLIFrameElement || node instanceof HTMLFrameElement
        ))
        for (const frame of frames) {
          let frameDocument: Document | null = null
          try {
            const frameWindow = (frame as HTMLIFrameElement | HTMLFrameElement).contentWindow
            frameDocument = (frame as HTMLIFrameElement | HTMLFrameElement).contentDocument || frameWindow?.document || null
          } catch {
            frameDocument = null
          }
          if (frameDocument) nextScopes.push(frameDocument)
        }
      }
      scopes = nextScopes
      if (scopes.length === 0) break
    }
    return scopes
  }
  const cssPathFor = (node: Element) => {
    if (node.id) return `#${escapeCss(node.id)}`
    const parts: string[] = []
    let current: Element | null = node
    while (current && isElementNode(current)) {
      const tag = current.tagName.toLowerCase()
      if (tag === 'html') {
        parts.unshift('html')
        break
      }
      const parent = current.parentElement
      if (!parent) {
        parts.unshift(tag)
        break
      }
      const siblings = Array.from(parent.children as HTMLCollectionOf<Element>).filter((sibling) => sibling.tagName === current?.tagName)
      const index = siblings.indexOf(current) + 1
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${index})` : tag)
      current = parent
    }
    return parts.join(' > ')
  }
  const nodeIdFor = (node: Element) => {
    const path = cssPathFor(node)
    return path ? `css:${path}` : ''
  }
  const selectorFor = (node: Element) => {
    const tag = node.tagName.toLowerCase()
    const id = node.getAttribute('id')
    if (id) return `#${escapeCss(id)}`
    const name = node.getAttribute('name')
    if (name) return `${tag}[name="${escapeCss(name)}"]`
    const type = node.getAttribute('type')
    if (type) return `${tag}[type="${escapeCss(type)}"]`
    return tag
  }
  const boxFor = (node: Element) => {
    const rect = node.getBoundingClientRect()
    let frameOffsetX = 0
    let frameOffsetY = 0
    let currentWindow: Window | null = node.ownerDocument?.defaultView || null
    // Walk same-origin ancestor frames to accumulate their offsets. Accessing
    // `frameElement` across an origin boundary throws a SecurityError, which is
    // exactly the cross-origin (OOPIF) case: stop walking and leave the box in
    // frame-local coordinates — the CDP layer translates those to top-level.
    try {
      while (currentWindow?.frameElement) {
        const frameRect = currentWindow.frameElement.getBoundingClientRect()
        frameOffsetX += frameRect.x
        frameOffsetY += frameRect.y
        currentWindow = currentWindow.frameElement.ownerDocument?.defaultView || null
      }
    } catch {
      // Cross-origin ancestor: keep the frame-local box.
    }
    return {
      x: rect.x + frameOffsetX,
      y: rect.y + frameOffsetY,
      width: rect.width,
      height: rect.height,
    }
  }
  const visibleRect = (node: Element) => {
    if (!isVisible(node)) return null
    const box = boxFor(node)
    if (box.y + box.height < 0 || box.x + box.width < 0 || box.y > window.innerHeight || box.x > window.innerWidth) return null
    return {
      x: Math.round(box.x * 10) / 10,
      y: Math.round(box.y * 10) / 10,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
    }
  }
  const scrollNodeIntoViewIfNeeded = (node: Element) => {
    const element = node as HTMLElement
    const before = element.getBoundingClientRect()
    // Measure against the element's OWN window: a node inside a same-origin
    // iframe has frame-local rects, and comparing those with the top viewport
    // said "in view" for a frame sitting 1800 px below the fold.
    const ownDocument = element.ownerDocument
    const ownWindow = ownDocument.defaultView
    const viewportWidth = Math.max(0, (ownWindow && ownWindow.innerWidth) || ownDocument.documentElement.clientWidth || 0)
    const viewportHeight = Math.max(0, (ownWindow && ownWindow.innerHeight) || ownDocument.documentElement.clientHeight || 0)
    let needsScroll = before.top < 0 ||
      before.left < 0 ||
      before.bottom > viewportHeight ||
      before.right > viewportWidth
    // Walk the same-origin frame chain: any ancestor frame element that is
    // itself out of its window's view needs the scroll too (scrollIntoView
    // propagates through same-origin frames).
    try {
      let frameWindow: Window | null = ownWindow
      while (!needsScroll && frameWindow?.frameElement) {
        const frameRect = frameWindow.frameElement.getBoundingClientRect()
        const parentWindow = frameWindow.frameElement.ownerDocument?.defaultView || null
        const parentWidth = Math.max(0, (parentWindow && parentWindow.innerWidth) || 0)
        const parentHeight = Math.max(0, (parentWindow && parentWindow.innerHeight) || 0)
        if (frameRect.bottom <= 0 || frameRect.right <= 0 || frameRect.top >= parentHeight || frameRect.left >= parentWidth) needsScroll = true
        frameWindow = parentWindow
      }
    } catch {
      // Cross-origin ancestor: the CDP layer scrolls the frame owner.
    }
    if (needsScroll && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' })
    }
    return {
      scrolled: needsScroll,
      ...boxFor(element),
    }
  }
  const resolve = (scope: ParentNode, descriptor: LocatorDescriptor): Element[] => {
    if (descriptor.frameSelectors?.length) {
      return resolveFrameScopes(scope, descriptor.frameSelectors).flatMap((frameScope) => resolve(frameScope, {
        ...descriptor,
        frameSelectors: undefined,
      }))
    }

    if (descriptor.base) {
      return resolve(scope, descriptor.base).flatMap((base) => resolve(base, { ...descriptor, base: undefined }))
    }

    let nodes: Element[] = []
    switch (descriptor.kind) {
      case 'css':
        nodes = queryAllDeep(scope, descriptor.value)
        break
      case 'ref': {
        const target = axNodeForRef(descriptor.value)
        nodes = target && (scope === document || scope === target || scope.contains(target)) ? [target] : []
        break
      }
      case 'text':
        nodes = allElementsDeep(scope)
          .filter((node) => isVisible(node))
          .filter((node) => {
            const text = renderedTextFor(node)
            return descriptor.valuePattern
              ? matchesPattern(text, descriptor.valuePattern)
              : matchesText(text, descriptor.value, descriptor.exact)
          })
          .sort((left, right) => {
            const leftTextLength = renderedTextFor(left).length
            const rightTextLength = renderedTextFor(right).length
            if (leftTextLength !== rightTextLength) return leftTextLength - rightTextLength
            const leftBox = boxFor(left)
            const rightBox = boxFor(right)
            return (leftBox.width * leftBox.height) - (rightBox.width * rightBox.height)
          })
        break
      case 'role':
        nodes = allElementsDeep(scope).filter((node) => {
          if (roleFor(node).toLowerCase() !== descriptor.value.toLowerCase()) return false
          if (descriptor.includeHidden !== true && isHiddenForAria(node)) return false
          if (!roleStateMatches(node, descriptor)) return false
          if (descriptor.namePattern) return matchesPattern(accessibleNameFor(node), descriptor.namePattern)
          return descriptor.name ? matchesText(accessibleNameFor(node), descriptor.name, descriptor.exact) : true
        })
        break
      case 'label':
        nodes = queryAllDeep(scope, 'input, textarea, select').filter((node) => (
          descriptor.valuePattern
            ? matchesPattern(labelTextFor(node), descriptor.valuePattern)
            : matchesText(labelTextFor(node), descriptor.value, descriptor.exact)
        ))
        break
      case 'placeholder':
        nodes = queryAllDeep(scope, 'input, textarea').filter((node) => (
          descriptor.valuePattern
            ? matchesPattern((node as HTMLInputElement).placeholder || '', descriptor.valuePattern)
            : matchesText((node as HTMLInputElement).placeholder || '', descriptor.value, descriptor.exact)
        ))
        break
      case 'testid':
        nodes = queryAllDeep(scope, `[data-testid="${escapeCss(descriptor.value)}"], [data-test-id="${escapeCss(descriptor.value)}"], [data-test="${escapeCss(descriptor.value)}"]`)
        break
      case 'alttext':
        nodes = queryAllDeep(scope, 'img[alt], area[alt], input[type="image"][alt], [role="img"][alt]').filter((node) => {
          const alt = node.getAttribute('alt') || ''
          return descriptor.valuePattern
            ? matchesPattern(alt, descriptor.valuePattern)
            : matchesText(alt, descriptor.value, descriptor.exact)
        })
        break
      case 'title':
        nodes = queryAllDeep(scope, '[title]').filter((node) => {
          const title = node.getAttribute('title') || ''
          return descriptor.valuePattern
            ? matchesPattern(title, descriptor.valuePattern)
            : matchesText(title, descriptor.value, descriptor.exact)
        })
        break
      default:
        nodes = []
    }

    if (descriptor.hasText) {
      nodes = nodes.filter((node) => matchesText(node.textContent || '', descriptor.hasText || '', descriptor.exact))
    }
    if (descriptor.visible === true) {
      nodes = nodes.filter((node) => isVisible(node))
    } else if (descriptor.visible === false) {
      nodes = nodes.filter((node) => !isVisible(node))
    }
    if (descriptor.has) {
      const sub = descriptor.has
      nodes = nodes.filter((node) => resolve(node, sub).length > 0)
    }

    if (typeof descriptor.index === 'number') {
      const index = descriptor.index < 0 ? nodes.length + descriptor.index : descriptor.index
      return nodes[index] ? [nodes[index]] : []
    }
    return nodes
  }
  // Visible interactive surface used by both the observation snapshot and the
  // no-match candidate suggester.
  const INTERACTIVE_SELECTOR = [
    'a[href]', 'button', 'input', 'textarea', 'select', 'summary', '[contenteditable="true"]',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
    '[role="tab"]', '[role="textbox"]', '[role="searchbox"]', '[role="combobox"]', '[role="listbox"]',
    '[role="option"]', '[role="menu"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[role="slider"]', '[aria-haspopup]', '[aria-controls]',
  ].join(',')
  // When a locator matches nothing, suggest the closest visible interactive
  // elements so the caller can retarget instead of re-guessing. Scores by role
  // match (for getByRole) and accessible-name/text similarity to what the
  // locator was looking for. CSS/testid selectors are precise — a fuzzy
  // suggestion there would be noise — so they get no candidates.
  const suggestCandidates = (descriptor: LocatorDescriptor): Array<{ role: string; name: string; cssPath: string; elementHtml: string }> => {
    if (descriptor.kind === 'css' || descriptor.kind === 'testid' || descriptor.kind === 'ref') return []
    const wantedRole = descriptor.kind === 'role' ? clean(descriptor.value).toLowerCase() : ''
    const wantedText = clean(descriptor.kind === 'role' ? (descriptor.name || '') : (descriptor.value || ''))
    if (!wantedRole && !wantedText) return []
    const wantedTokens = wantedText.toLowerCase().split(/\s+/).filter(Boolean)
    const similarity = (actual: string): number => {
      const a = clean(actual).toLowerCase()
      const w = wantedText.toLowerCase()
      if (!w || !a) return 0
      if (a === w) return 1
      if (a.includes(w) || w.includes(a)) return 0.8
      if (!wantedTokens.length) return 0
      const actualTokens = new Set(a.split(/\s+/).filter(Boolean))
      let shared = 0
      for (const token of wantedTokens) if (actualTokens.has(token)) shared += 1
      return (shared / wantedTokens.length) * 0.6
    }
    // Accessibility skip-links ("Skip to main content") are visible and often
    // the closest link by similarity, but they are never the intended target —
    // suggesting them is noise (observed in the held-out eval).
    const SKIP_LINK = /^\s*skip\s+(to|navigation|past|main|content)\b/i
    const scored = collectVisible(INTERACTIVE_SELECTOR, 200, (node) => node).map((node) => {
      const role = roleFor(node)
      const name = accessibleNameFor(node) || renderedTextFor(node)
      let score = 0
      if (wantedRole && role.toLowerCase() === wantedRole) score += 1
      if (wantedText) score += similarity(name) * 2
      return { node, role, name: clean(name, 120), score }
    }).filter((candidate) => candidate.score >= 0.4 && !SKIP_LINK.test(candidate.name))
      .sort((left, right) => right.score - left.score)
      .slice(0, 5)
    return scored.map((candidate) => ({
      role: candidate.role,
      name: candidate.name,
      cssPath: cssPathFor(candidate.node),
      elementHtml: elementStartTagFor(candidate.node),
    }))
  }
  const resolveActionTarget = (descriptor: LocatorDescriptor) => {
    const nodes = resolve(document, descriptor)
    if (nodes.length === 0) {
      // A ref that resolves to nothing is almost always stale: the page (or
      // the element) changed since the tree that minted it. Say so, and say
      // what to do, instead of the generic "element not found".
      if (descriptor.kind === 'ref') {
        return {
          ok: false,
          error: 'element not found: ref ' + normalizeAxRef(descriptor.value) + ' is not in the current accessibility tree (the page changed since the tab.ax.get() that produced it). Call tab.ax.get() again and use a fresh ref.',
          matchCount: 0,
          candidates: [],
        }
      }
      return { ok: false, error: 'element not found', matchCount: 0, candidates: suggestCandidates(descriptor) }
    }
    if (nodes.length === 1) return { ok: true, node: nodes[0], matchCount: 1, visibleMatchCount: isVisible(nodes[0]) ? 1 : 0 }

    const visibleNodes = nodes.filter((node) => isVisible(node))
    if (visibleNodes.length === 1) {
      return {
        ok: true,
        node: visibleNodes[0],
        matchCount: nodes.length,
        visibleMatchCount: 1,
      }
    }
    if (visibleNodes.length > 1) {
      return {
        ok: false,
        error: `strict mode violation: locator matched ${nodes.length} elements (${visibleNodes.length} visible); use first(), nth(), or a more specific locator.`,
        matchCount: nodes.length,
        visibleMatchCount: visibleNodes.length,
      }
    }
    return {
      ok: true,
      node: nodes[0],
      matchCount: nodes.length,
      visibleMatchCount: 0,
    }
  }
  const pointForBox = (box: { x: number; y: number; width: number; height: number }) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  })
  const sameBox = (
    left: { x: number; y: number; width: number; height: number },
    right: { x: number; y: number; width: number; height: number },
  ) => left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height
  const waitForAnimationFrame = () => new Promise<void>((resolvePromise) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolvePromise())
      return
    }
    window.setTimeout(resolvePromise, 0)
  })
  const waitForStableBox = async (node: Element) => {
    let previous = boxFor(node)
    let stableCount = 0
    for (let index = 0; index < 10; index += 1) {
      await waitForAnimationFrame()
      const next = boxFor(node)
      if (sameBox(previous, next)) {
        stableCount += 1
        previous = next
        if (stableCount >= 2) break
        continue
      }
      stableCount = 0
      previous = next
    }
    return previous
  }
  const elementStartTagFor = (node: Element) => {
    const outer = node.outerHTML || ''
    const index = outer.indexOf('>')
    return index >= 0 ? outer.slice(0, index + 1) : outer.slice(0, 500)
  }
  // Labels/classes that mark a control as "close this overlay" so an obstructed
  // click can point the caller straight at the dismiss affordance.
  const OVERLAY_DISMISS_LABEL = /(^|\b)(close|dismiss|no thanks|not now|maybe later|skip|reject|decline|got it|accept|agree|allow all)(\b|$)/i
  const CLOSE_GLYPH = /^[×✕✖xX]$/
  const CLICKABLE_SELECTOR = 'a[href], button, [role="button"], [role="link"], label, input, select, textarea, [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], [onclick], [tabindex]'
  // Walk up to the nearest positioned / dialog ancestor so the dismiss search is
  // scoped to the covering surface, not the whole document.
  const overlayContainerFor = (element: Element): Element => {
    let current: Element | null = element
    for (let depth = 0; depth < 8 && current; depth += 1) {
      const style = computedStyleOf(current)
      const position = style ? style.position : ''
      const role = (current.getAttribute('role') || '').toLowerCase()
      if (role === 'dialog' || role === 'alertdialog' || position === 'fixed' || position === 'absolute' || position === 'sticky') return current
      current = current.parentElement
    }
    return element
  }
  // A real dismissable overlay (modal/banner/popup) vs an element that merely
  // covers the target as part of the page content (a control's visual layer, a
  // link's inner span). Only the former should be "dismissed".
  const isDismissableOverlay = (container: Element): boolean => {
    const role = (container.getAttribute('role') || '').toLowerCase()
    if (role === 'dialog' || role === 'alertdialog') return true
    const style = computedStyleOf(container)
    const position = style ? style.position : ''
    if (position !== 'fixed' && position !== 'absolute' && position !== 'sticky') return false
    const rect = container.getBoundingClientRect()
    const viewport = Math.max(1, (window.innerWidth || 0) * (window.innerHeight || 0))
    return (rect.width * rect.height) >= viewport * 0.12
  }
  // Nearest clickable element at/above the intercepting node — for the cover-
  // element case where the thing on top IS interactive (e.g. a radio's styled
  // inner span, a nav link's text span), so clicking it directly works. Also
  // treats an element that is visibly clickable without being semantic — a
  // pointer cursor, an onclick handler, or an e-learning player's visual layer
  // (Articulate Storyline draws slide objects above aria-hidden a11y proxies)
  // — as click-through-able.
  const hasPointerCursor = (node: Element): boolean => {
    const style = computedStyleOf(node)
    return Boolean(style && style.cursor === 'pointer')
  }
  const isVisualClickLayer = (node: Element): boolean => (
    node.hasAttribute('onclick') || /(^|\s)(cursor-hover|slide-object)(\s|$)/.test(typeof node.className === 'string' ? node.className : '')
  )
  const clickableElementFor = (element: Element): Element | null => {
    let current: Element | null = element
    for (let depth = 0; depth < 5 && current; depth += 1) {
      if (typeof current.matches === 'function' && current.matches(CLICKABLE_SELECTOR)) return current
      if (isVisualClickLayer(current)) return current
      if (hasPointerCursor(current)) {
        // `cursor: pointer` is inherited: climb to the outermost contiguous
        // pointer element, which is the control, not a decorative child — but
        // never past a real control (a <button> inside a pointer-styled card
        // is the target, not the card).
        let root: Element = current
        for (let up = 0; up < 5 && root.parentElement && hasPointerCursor(root.parentElement); up += 1) {
          if (typeof root.matches === 'function' && root.matches(CLICKABLE_SELECTOR)) break
          root = root.parentElement
        }
        return root
      }
      current = current.parentElement
    }
    return null
  }
  const dismissControlWithin = (root: Element): Element | null => {
    const candidates = Array.from(root.querySelectorAll(
      'button, [role="button"], a[href], [aria-label], [title], [data-dismiss], [data-testid*="close" i], [class*="close" i], [class*="dismiss" i]',
    )).slice(0, 300)
    for (const candidate of candidates) {
      if (!isVisible(candidate)) continue
      const className = typeof candidate.className === 'string' ? candidate.className : ''
      const label = [
        candidate.getAttribute('aria-label'),
        candidate.getAttribute('title'),
        candidate.getAttribute('data-testid'),
        className,
      ].filter(Boolean).join(' ')
      const text = (candidate.textContent || '').trim()
      if (OVERLAY_DISMISS_LABEL.test(label) || CLOSE_GLYPH.test(text)) return candidate
    }
    return null
  }
  // Structured description of the element intercepting a click plus the right
  // recovery so the caller acts in one step instead of blindly retrying the
  // blocked target. `recovery.kind`:
  //  - 'dismiss'     true overlay with a close control → click it, then retry
  //  - 'clickThrough' the intercepting element is itself interactive (covers
  //                   the target as a visual layer) → click it directly
  //  - 'force'       overlay/cover with no actionable handle → retry { force }
  //  - 'frame'       the intercepting element is an iframe laid over the page
  //                  → act inside it with frameLocator (or close the widget)
  const describeHitTarget = (target: Element) => {
    const overlay = overlayContainerFor(target)
    const dismiss = isDismissableOverlay(overlay) ? dismissControlWithin(overlay) : null
    let recovery: { kind: string; cssPath?: string; elementHtml?: string; frameSrc?: string }
    if (dismiss) {
      // A dismissable dialog with a close control wins even when the hit lands
      // on an iframe inside it: closing the dialog is the way out.
      recovery = { kind: 'dismiss', cssPath: cssPathFor(dismiss), elementHtml: elementStartTagFor(dismiss) }
    } else if (target.tagName === 'IFRAME') {
      // A third-party widget iframe laid over the page (DNS-connect flows,
      // chat/support widgets, checkout hosts): the controls live inside it.
      recovery = { kind: 'frame', cssPath: cssPathFor(target), elementHtml: elementStartTagFor(target), frameSrc: target.getAttribute('src') || '' }
    } else {
      const clickable = clickableElementFor(target)
      recovery = clickable
        ? { kind: 'clickThrough', cssPath: cssPathFor(clickable), elementHtml: elementStartTagFor(clickable) }
        : { kind: 'force' }
    }
    return {
      cssPath: cssPathFor(target),
      elementHtml: elementStartTagFor(target),
      role: roleFor(target),
      name: accessibleNameFor(target).slice(0, 120),
      recovery,
    }
  }
  // --- Hit acceptance (what counts as "the click reaches the target") ---
  // Goes as far as the Codex Chrome plugin's AX click: the hit may be the
  // target, anything inside it (composed tree), an ancestor (pointer-events:
  // none targets), the target's label or anything inside it (a styled radio
  // span next to a visually-hidden input), a label's control, or any element
  // that shares the target's nearest interactive owner (an SVG path or heading
  // inside the same button/link/card). Anything else is a real cover.
  const HIT_OWNER_SELECTOR = `${INTERACTIVE_SELECTOR}, label, [onclick], [tabindex]`
  const closestHitOwner = (node: Element): Element | null => {
    let current: Element | null = node
    for (let depth = 0; current && depth < 64; depth += 1) {
      if (typeof current.matches === 'function' && current.matches(HIT_OWNER_SELECTOR)) return current
      current = composedParentOf(current)
    }
    return null
  }
  const hitAccepted = (target: Element, hit: Element): boolean => {
    if (hit === target || composedContains(target, hit) || composedContains(hit, target)) return true
    for (const label of labelsOf(target)) {
      if (label === hit || composedContains(label, hit)) return true
    }
    if (tagNameOf(target) === 'LABEL') {
      const control = (target as HTMLLabelElement).control
      if (control && (control === hit || composedContains(control, hit))) return true
    }
    const targetOwner = closestHitOwner(target)
    const hitOwner = closestHitOwner(hit)
    return Boolean(targetOwner && hitOwner && targetOwner === hitOwner)
  }
  // Pointer surfaces to try for an action, in order: the element, then (for
  // native check controls, whose input is routinely visually hidden behind a
  // styled label) its labels.
  const pointerCandidatesFor = (node: Element): Element[] => {
    const candidates = [node]
    if (tagNameOf(node) === 'INPUT') {
      const type = (node as HTMLInputElement).type
      if (type === 'checkbox' || type === 'radio') {
        for (const label of labelsOf(node)) if (!candidates.includes(label)) candidates.push(label)
      }
    }
    return candidates
  }
  // Top-level offset of an element's frame chain (same-origin frames only;
  // OOPIF offsets are added by the CDP layer).
  const frameOffsetFor = (node: Element) => {
    const box = boxFor(node)
    const rect = node.getBoundingClientRect()
    return { x: box.x - rect.x, y: box.y - rect.y }
  }
  // Why a target is hidden, when a collapsed container explains it: the
  // control that reveals it (aria-controls trigger or closed <details>), so the
  // caller opens the parent instead of polling a hidden element.
  const describeHiddenTarget = (node: Element) => {
    const doc = node.ownerDocument
    let current: Element | null = node
    for (let depth = 0; current && depth < 48; depth += 1) {
      if (tagNameOf(current) === 'DETAILS' && !(current as HTMLDetailsElement).open) {
        const summary = current.querySelector('summary') ?? current
        return { reason: 'closed-details', recovery: { kind: 'expand', cssPath: cssPathFor(summary), elementHtml: elementStartTagFor(summary) } }
      }
      const id = current.getAttribute('id')
      if (id) {
        const trigger = Array.from(doc.querySelectorAll('[aria-controls]')).find((candidate) => (
          (candidate.getAttribute('aria-controls') || '').split(/\s+/).includes(id) && isVisible(candidate)
        ))
        if (trigger) {
          return { reason: 'collapsed', recovery: { kind: 'expand', cssPath: cssPathFor(trigger), elementHtml: elementStartTagFor(trigger) } }
        }
      }
      current = composedParentOf(current)
    }
    return null
  }
  // Finds a pointer point for `node`: the first surface with an on-screen
  // fragment whose deep hit test is accepted. Retries alternate scroll
  // alignments before giving up (a sticky header/footer may clear the point at
  // another scroll position). Returns the top-level point plus the surface box.
  const resolvePointerPoint = (
    node: Element,
    surfaces: Element[],
    checkHit: boolean,
  ): { ok: true; point: { x: number; y: number }; box: { x: number; y: number; width: number; height: number } } | { ok: false; error: string; hitTarget: ReturnType<typeof describeHitTarget> | null } => {
    let lastError = 'element is outside the viewport'
    let lastHit: Element | null = null
    const attempt = () => {
      for (const surface of surfaces) {
        const local = visibleLocalPointFor(surface)
        if (!local) continue
        const offset = frameOffsetFor(surface)
        const point = { x: local.x + offset.x, y: local.y + offset.y }
        if (!checkHit) return { ok: true as const, point, box: boxFor(surface) }
        const hit = deepElementFromPoint(surface.ownerDocument, local.x, local.y)
        if (!hit) {
          lastError = 'element does not receive pointer events at the click point; no element is hit'
          lastHit = null
          continue
        }
        if (hitAccepted(node, hit) || (surface !== node && hitAccepted(surface, hit))) {
          return { ok: true as const, point, box: boxFor(surface) }
        }
        lastError = `element does not receive pointer events at the click point; ${elementStartTagFor(hit).slice(0, 160)} intercepts the click`
        lastHit = hit
      }
      return null
    }
    let found = attempt()
    if (!found) {
      const scrollable = node as HTMLElement
      for (const block of ['start', 'end', 'center'] as const) {
        if (typeof scrollable.scrollIntoView === 'function') {
          scrollable.scrollIntoView({ block, inline: 'center', behavior: 'auto' })
        }
        found = attempt()
        if (found) break
      }
    }
    if (found) return found
    return { ok: false as const, error: lastError, hitTarget: lastHit ? describeHitTarget(lastHit) : null }
  }
  type PrepOptions = {
    focus?: boolean
    force?: boolean
    requireEnabled?: boolean
    checkHitTarget?: boolean
    waitForStable?: boolean
    /**
     * What `{ force: true }` does when the pointer path is blocked (covered,
     * hidden, off screen): act on the element programmatically instead of
     * dispatching a real click onto whatever covers it. 'click' →
     * element.click() on the nearest interactive owner, 'focus' → focus() the
     * element (text input), 'none' → fall back to the centre point.
     */
    forceDispatch?: 'click' | 'focus' | 'none'
  }
  const performLocatorPrep = async (descriptor: LocatorDescriptor, options: PrepOptions = {}) => {
    const target = resolveActionTarget(descriptor)
    if (target.ok !== true) return target
    const node = target.node
    if (!node) return { ok: false, error: 'element not found', matchCount: 0 }
    scrollNodeIntoViewIfNeeded(node)
    let box = options.waitForStable ? await waitForStableBox(node) : boxFor(node)
    const metadata = {
      matchCount: target.matchCount,
      visibleMatchCount: target.visibleMatchCount,
      box,
      nodeId: nodeIdFor(node),
    }
    const describeNode = () => ({
      nodeId: nodeIdFor(node),
      role: roleFor(node),
      name: accessibleNameFor(node).slice(0, 200),
      elementHtml: elementStartTagFor(node),
      matchCount: target.matchCount,
      visibleMatchCount: target.visibleMatchCount,
    })
    // Pointer surfaces: the element, then its labels for native check controls.
    const candidates = pointerCandidatesFor(node)
    const visibleSurfaces = candidates.filter((candidate) => isVisible(candidate))
    if (!options.force && visibleSurfaces.length === 0) {
      const hiddenTarget = describeHiddenTarget(node)
      return { ok: false, error: 'element is not visible', ...(hiddenTarget ? { hiddenTarget } : {}), ...metadata }
    }
    const surface = visibleSurfaces[0] ?? node
    if (surface !== node) box = options.waitForStable ? await waitForStableBox(surface) : boxFor(surface)
    if (!options.force && (box.width <= 0 || box.height <= 0)) {
      return { ok: false, error: 'element does not have a clickable bounding box', ...metadata, box }
    }
    if (!options.force && options.requireEnabled && isDisabled(node)) return { ok: false, error: 'element is not enabled', ...metadata }
    const surfaces = visibleSurfaces.length ? visibleSurfaces : [node]
    // The hit test runs even under force: a forced click on a reachable target
    // is a normal pointer click, and only a blocked one falls back to the
    // in-page dispatch below.
    const resolved = resolvePointerPoint(node, surfaces, options.checkHitTarget === true)
    if (resolved.ok !== true) {
      if (!options.force) {
        return { ok: false, error: resolved.error, ...(resolved.hitTarget ? { hitTarget: resolved.hitTarget } : {}), ...metadata }
      }
      // Forced and the pointer path is blocked: act on the element itself. A
      // real click at the point would land on the cover, never on the target.
      const owner = closestHitOwner(node) ?? node
      if (options.forceDispatch === 'click') {
        const clickable = owner as HTMLElement
        if (typeof clickable.focus === 'function') clickable.focus()
        if (typeof clickable.click === 'function') clickable.click()
        return { ok: true, dispatched: true, ...describeNode(), box, point: pointForBox(box) }
      }
      if (options.forceDispatch === 'focus') {
        const focusable = node as HTMLElement
        if (typeof focusable.focus === 'function') focusable.focus()
        return { ok: true, dispatched: true, ...describeNode(), box, point: pointForBox(box) }
      }
    }
    const point = resolved.ok === true ? resolved.point : pointForBox(box)
    const surfaceBox = resolved.ok === true ? resolved.box : box
    const focusable = node as Element & { focus?: () => void }
    if (options.focus && typeof focusable.focus === 'function') focusable.focus()
    return {
      ok: true,
      ...describeNode(),
      box: surfaceBox,
      point,
    }
  }
  // Inlined, byte-equivalent copy of page-session/settle-loop.ts. This factory
  // ships via Function.prototype.toString(), so it cannot import that module;
  // settle-loop.test.ts asserts behavioural parity to prevent drift.
  const sleepInPage = (ms: number) => new Promise<void>((resolvePromise) => {
    window.setTimeout(resolvePromise, ms > 0 ? ms : 0)
  })
  const isFatalPrepError = (result: { ok?: boolean; error?: unknown; matchCount?: number } | null | undefined) => {
    if (!result || typeof result !== 'object') return true
    if (result.ok === true) return false
    if (result.matchCount === 0) return true
    const error = typeof result.error === 'string' ? result.error : ''
    if (error.indexOf('strict mode violation') === 0) return true
    if (error.indexOf('element not found') === 0) return true
    if (error === 'element is not attached to the DOM') return true
    return false
  }
  const runSettleLoop = async (options: {
    probe: () => Promise<Record<string, unknown>> | Record<string, unknown>
    timeoutMs: number
    pollMs: number
    now: () => number
    wait: (ms: number) => Promise<void>
    hiddenGraceMs?: number
  }): Promise<Record<string, unknown>> => {
    const { probe, timeoutMs, pollMs, now, wait } = options
    const hiddenGraceMs = typeof options.hiddenGraceMs === 'number' && options.hiddenGraceMs > 0 ? options.hiddenGraceMs : 0
    const startedAt = now()
    let last = await probe()
    if (last && last.ok === true) return last
    if (isFatalPrepError(last)) return last
    const budget = timeoutMs > 0 ? timeoutMs : 0
    if (budget <= 0) return last
    const deadline = startedAt + budget
    while (now() < deadline) {
      await wait(pollMs > 0 ? pollMs : 0)
      last = await probe()
      if (last && last.ok === true) return last
      if (isFatalPrepError(last)) return last
      // A target still hidden after the grace almost never appears by waiting
      // longer (eval data Sep 26–29 2026: no successful action waited between
      // 2.5 s and 5 s for visibility): give up with the reveal hint instead of
      // burning the rest of the budget.
      if (hiddenGraceMs > 0 && typeof last.error === 'string' && last.error.indexOf('element is not visible') === 0 && now() - startedAt >= hiddenGraceMs) {
        return { ...last, ok: false, error: `Timed out after ${now() - startedAt}ms waiting for element to be actionable: ${last.error}` }
      }
    }
    const cause = last && typeof last.error === 'string' ? last.error : 'element not actionable'
    return { ...last, ok: false, error: `Timed out after ${budget}ms waiting for element to be actionable: ${cause}` }
  }
  // 2.5 s: above every visibility wait a successful action took in the full-budget
  // eval runs (max 2.4 s, 15 of 3,248 actions >1.5 s), well below the 5 s default.
  const HIDDEN_TARGET_GRACE_MS = 2_500
  const performLocatorActionable = (
    descriptor: LocatorDescriptor,
    options: PrepOptions,
    settle: { timeoutMs: number; pollMs: number },
  ) => runSettleLoop({
    probe: () => performLocatorPrep(descriptor, options) as Promise<Record<string, unknown>>,
    timeoutMs: settle.timeoutMs,
    pollMs: settle.pollMs,
    now: () => Date.now(),
    wait: sleepInPage,
    hiddenGraceMs: HIDDEN_TARGET_GRACE_MS,
  })
  const selectModernControlOption = (controlMatcher: TextMatcher, optionMatcher: TextMatcher) => {
    const clickNode = (node: Element) => {
      const element = node as HTMLElement
      if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' })
      element.click()
    }
    const controlSelector = [
      'select',
      '[role="combobox"]',
      '[role="listbox"]',
      '[role="menu"]',
      '[aria-haspopup]',
      '[aria-controls]',
      'button',
      'input',
      '[role="button"]',
    ].join(',')
    const controls = Array.from(document.querySelectorAll(controlSelector))
      .filter((node) => node instanceof Element && isVisible(node))
      .filter((node) => matchesMatcher(accessibleNameFor(node), controlMatcher) || matchesMatcher(node.textContent || '', controlMatcher))
    const control = controls[0] as HTMLElement | undefined
    if (!control) {
      return { ok: false, error: 'control not found' }
    }
    const controlRole = roleFor(control)
    if (control.tagName.toLowerCase() === 'select') {
      const select = control as HTMLSelectElement
      const option = Array.from(select.options).find((candidate) => (
        matchesMatcher(candidate.textContent || candidate.label || '', optionMatcher) ||
        matchesMatcher(candidate.value || '', optionMatcher)
      ))
      if (!option) {
        return { ok: false, error: 'option not found', controlNodeId: nodeIdFor(control), controlRole }
      }
      if (option.disabled || (option.parentElement instanceof HTMLOptGroupElement && option.parentElement.disabled)) {
        return { ok: false, error: 'option is disabled', controlNodeId: nodeIdFor(control), controlRole }
      }
      option.selected = true
      select.value = option.value
      select.dispatchEvent(new Event('input', { bubbles: true }))
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return {
        ok: true,
          mode: 'native-select',
          controlNodeId: nodeIdFor(control),
          controlRole,
          controlElementHtml: elementStartTagFor(control),
          optionText: clean(option.textContent || option.label || ''),
        }
    }
    clickNode(control)
    return new Promise((resolvePromise) => {
      setTimeout(() => {
        const scopes: ParentNode[] = [document]
        const controlledId = control.getAttribute('aria-controls')
        if (controlledId) {
          const controlled = document.getElementById(controlledId)
          if (controlled) scopes.unshift(controlled)
        }
        if (control.parentElement) scopes.push(control.parentElement)
        const optionSelector = [
          '[role="option"]',
          '[role="menuitem"]',
          '[role="menuitemcheckbox"]',
          '[role="menuitemradio"]',
          '[data-radix-collection-item]',
          '[data-value]',
          'li',
          'button',
        ].join(',')
        const seen = new Set<Element>()
        const options: Element[] = []
        for (const scope of scopes) {
          for (const node of Array.from(scope.querySelectorAll(optionSelector))) {
            if (!(node instanceof Element) || node === control || seen.has(node) || !isVisible(node)) continue
            seen.add(node)
            options.push(node)
          }
        }
        const option = options.find((candidate) => (
          matchesMatcher(accessibleNameFor(candidate), optionMatcher) ||
          matchesMatcher(candidate.textContent || '', optionMatcher) ||
          matchesMatcher(candidate.getAttribute('data-value') || '', optionMatcher)
        )) as HTMLElement | undefined
        if (!option) {
          resolvePromise({ ok: false, error: 'option not found', controlNodeId: nodeIdFor(control), controlRole })
          return
        }
        clickNode(option)
        option.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }))
        option.dispatchEvent(new Event('change', { bubbles: true }))
        resolvePromise({
          ok: true,
          mode: controlRole === 'menu' ? 'menu' : 'custom-control',
          controlNodeId: nodeIdFor(control),
          controlRole,
          controlElementHtml: elementStartTagFor(control),
          optionNodeId: nodeIdFor(option),
          optionElementHtml: elementStartTagFor(option),
          optionText: clean(option.textContent || accessibleNameFor(option), 160),
        })
      }, 80)
    })
  }
  const performLocatorAction = async (
    descriptor: LocatorDescriptor,
    action: string,
    payload: Record<string, unknown> = {},
  ) => {
    const nodes = resolve(document, descriptor)
    const first = nodes[0] as HTMLElement | undefined
    switch (action) {
      case 'count':
        return nodes.length
      case 'allTextContents':
        return nodes.map((node) => node.textContent || '')
      case 'innerText':
        return first ? clean(first.innerText || first.textContent || '') : null
      case 'textContent':
        return first ? first.textContent || '' : null
      case 'getAttribute':
        return first ? first.getAttribute(String(payload.name || '')) : null
      case 'isVisible':
        return first ? isVisible(first) : false
      case 'isHidden':
        return first ? !isVisible(first) : true
      case 'isEnabled':
        return first ? !isDisabled(first) : false
      case 'isDisabled':
        return first ? isDisabled(first) : false
      case 'isEditable':
        return first ? elementState(first, 'editable').matches : false
      case 'inputValue': {
        if (!first) return null
        const field = first as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        return typeof field.value === 'string' ? field.value : null
      }
      case 'innerHTML':
        return first ? first.innerHTML : null
      case 'blur':
        if (!first || typeof (first as HTMLElement).blur !== 'function') return false
        ;(first as HTMLElement).blur()
        return true
      case 'selectText': {
        if (!first) return false
        const field = first as HTMLInputElement | HTMLTextAreaElement
        if (typeof field.select === 'function') { field.focus(); field.select(); return true }
        const selection = window.getSelection()
        if (!selection) return false
        const range = document.createRange()
        range.selectNodeContents(first)
        selection.removeAllRanges()
        selection.addRange(range)
        return true
      }
      case 'dispatchEvent': {
        if (!first) return false
        const type = String(payload.type || '')
        if (!type) return false
        const init = payload.init && typeof payload.init === 'object' ? payload.init as Record<string, unknown> : {}
        const eventInit = { bubbles: true, cancelable: true, composed: true, ...init }
        let event: Event
        if (/^(click|dblclick|mouse|pointer|contextmenu)/.test(type)) event = new MouseEvent(type, eventInit)
        else if (/^key/.test(type)) event = new KeyboardEvent(type, eventInit)
        else if (/^(input|change)$/.test(type)) event = new Event(type, eventInit)
        else if (typeof CustomEvent === 'function' && 'detail' in init) event = new CustomEvent(type, eventInit)
        else event = new Event(type, eventInit)
        return first.dispatchEvent(event)
      }
      case 'isFocused': {
        if (!first) return false
        let active: Element | null = document.activeElement
        while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement
        return active === first
      }
      case 'isInViewport': {
        if (!first) return false
        const ratio = typeof payload.ratio === 'number' ? payload.ratio : 0
        const rect = first.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return false
        const vw = window.innerWidth || document.documentElement.clientWidth
        const vh = window.innerHeight || document.documentElement.clientHeight
        const ix = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0))
        const iy = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0))
        const visibleRatio = (ix * iy) / (rect.width * rect.height)
        return ratio > 0 ? visibleRatio >= ratio : visibleRatio > 0
      }
      case 'computedStyle':
        return first ? getComputedStyle(first).getPropertyValue(String(payload.name || '')) : null
      case 'ariaRole':
        return first ? roleFor(first) || null : null
      case 'selectedValues': {
        if (!first) return null
        const select = first as HTMLSelectElement
        if (select.tagName === 'SELECT') return Array.from(select.selectedOptions).map((option) => option.value)
        const value = (first as HTMLInputElement).value
        return typeof value === 'string' ? [value] : null
      }
      case 'ariaSnapshot': {
        if (!first) return null
        const snapshot = axSnapshot({ root: axRefFor(first), mode: 'full', maxChars: Number(payload.maxChars) || 8_000 })
        return snapshot.text
      }
      case 'allInnerTexts':
        return nodes.map((node) => clean((node as HTMLElement).innerText || node.textContent || ''))
      case 'focus':
        if (!first || typeof first.focus !== 'function') return false
        scrollNodeIntoViewIfNeeded(first)
        first.focus()
        return true
      case 'scrollIntoViewIfNeeded':
        if (!first) return false
        return scrollNodeIntoViewIfNeeded(first)
      case 'boundingBox':
        if (!first) return null
        return scrollNodeIntoViewIfNeeded(first)
      case 'clickPrep':
      case 'dblclickPrep':
        return performLocatorActionable(descriptor, {
          checkHitTarget: true,
          focus: action === 'clickPrep' || action === 'dblclickPrep',
          force: payload.force === true,
          requireEnabled: true,
          waitForStable: true,
          forceDispatch: 'click',
        }, {
          timeoutMs: Number(payload.settleTimeoutMs) || 0,
          pollMs: 100,
        })
      case 'hoverPrep':
        return performLocatorActionable(descriptor, {
          checkHitTarget: true,
          focus: false,
          force: payload.force === true,
          requireEnabled: false,
          waitForStable: true,
          forceDispatch: 'none',
        }, {
          timeoutMs: Number(payload.settleTimeoutMs) || 0,
          pollMs: 100,
        })
      case 'checkedStateInfo': {
        if (!first) return { ok: false, error: 'element not found', matchCount: 0 }
        const control = retargetForState(first, true)
        const state = checkedState(control)
        const isRadio = (tagNameOf(control) === 'INPUT' && (control as HTMLInputElement).type === 'radio') || roleFor(control) === 'radio'
        return {
          ok: true,
          state: state === true ? 'checked' : state === false ? 'unchecked' : state === 'mixed' ? 'mixed' : 'error',
          isRadio,
          matchCount: nodes.length,
        }
      }
      // Why a frame-scoped locator matched nothing: frames whose document is
      // still the initial about:blank / loading (`pending`) or already lives in
      // another process (`opaque`) will resolve later, so the caller retries
      // instead of treating the miss as final.
      case 'frameScopeState': {
        const frameSelectors = Array.isArray(payload.frameSelectors) ? payload.frameSelectors.map(String) : []
        let scopes: ParentNode[] = [document]
        let frames = 0
        let pending = 0
        let opaque = 0
        for (const frameSelector of frameSelectors) {
          const nextScopes: ParentNode[] = []
          for (const frameScope of scopes) {
            for (const frame of queryAllDeep(frameScope, frameSelector)) {
              if (tagNameOf(frame) !== 'IFRAME' && tagNameOf(frame) !== 'FRAME') continue
              frames += 1
              let frameDocument: Document | null = null
              try {
                frameDocument = (frame as HTMLIFrameElement).contentDocument
              } catch {
                frameDocument = null
              }
              if (!frameDocument) {
                opaque += 1
                continue
              }
              const src = frame.getAttribute('src') || ''
              const placeholder = frameDocument.URL === 'about:blank' && src !== '' && !/^about:blank/.test(src)
              if (frameDocument.readyState === 'loading' || placeholder) pending += 1
              else nextScopes.push(frameDocument)
            }
          }
          scopes = nextScopes
          if (scopes.length === 0) break
        }
        return { frames, pending, opaque }
      }
      case 'describeTarget': {
        if (!first) return { ok: false, error: 'element not found', matchCount: 0 }
        const box = boxFor(first)
        return {
          ok: true,
          nodeId: nodeIdFor(first),
          role: roleFor(first),
          name: accessibleNameFor(first).slice(0, 200),
          elementHtml: elementStartTagFor(first),
          matchCount: nodes.length,
          visibleMatchCount: isVisible(first) ? 1 : 0,
          box,
          point: pointForBox(box),
        }
      }
      case 'fillPrep': {
        const prepared = await performLocatorActionable(descriptor, {
          checkHitTarget: true,
          focus: true,
          force: payload.force === true,
          requireEnabled: true,
          waitForStable: true,
          forceDispatch: 'focus',
        }, {
          timeoutMs: Number(payload.settleTimeoutMs) || 0,
          pollMs: 100,
        })
        if (!prepared || prepared.ok !== true) return prepared
        const target = resolveActionTarget(descriptor)
        const node = target.ok === true ? target.node : null
        if (!node) return { ok: false, error: 'element not found', matchCount: 0 }
        const editable = elementState(node, 'editable')
        if (!editable.matches) {
          return { ok: false, error: editable.received === 'disabled' ? 'element is not enabled' : 'element is not editable' }
        }
        return prepared
      }
      case 'dragAndDrop': {
        if (!first) return { ok: false, error: 'source not found' }
        const targetDescriptor = payload.targetDescriptor as LocatorDescriptor
        const target = targetDescriptor ? resolve(document, targetDescriptor)[0] as HTMLElement | undefined : undefined
        if (!target) return { ok: false, error: 'target not found' }
        const sourceBox = scrollNodeIntoViewIfNeeded(first)
        const targetBox = scrollNodeIntoViewIfNeeded(target)
        const dataTransfer = new DataTransfer()
        const eventInit = {
          bubbles: true,
          cancelable: true,
          view: window,
          dataTransfer,
          clientX: sourceBox.x + sourceBox.width / 2,
          clientY: sourceBox.y + sourceBox.height / 2,
        }
        first.dispatchEvent(new DragEvent('dragstart', eventInit))
        target.dispatchEvent(new DragEvent('dragenter', {
          ...eventInit,
          clientX: targetBox.x + targetBox.width / 2,
          clientY: targetBox.y + targetBox.height / 2,
        }))
        target.dispatchEvent(new DragEvent('dragover', {
          ...eventInit,
          clientX: targetBox.x + targetBox.width / 2,
          clientY: targetBox.y + targetBox.height / 2,
        }))
        const dropped = target.dispatchEvent(new DragEvent('drop', {
          ...eventInit,
          clientX: targetBox.x + targetBox.width / 2,
          clientY: targetBox.y + targetBox.height / 2,
        }))
        first.dispatchEvent(new DragEvent('dragend', {
          ...eventInit,
          clientX: targetBox.x + targetBox.width / 2,
          clientY: targetBox.y + targetBox.height / 2,
        }))
        return {
          ok: true,
          mode: 'synthetic',
          dropDefaultPrevented: !dropped,
          sourceBox,
          targetBox,
        }
      }
      case 'fill':
      case 'clear':
      case 'replaceText': {
        if (!first) return { ok: false, error: 'element not found', matchCount: 0 }
        const editable = elementState(first, 'editable')
        if (!editable.matches) {
          return { ok: false, error: editable.received === 'disabled' ? 'element is not enabled' : 'element is not editable' }
        }
        const value = action === 'clear' ? '' : String(payload.value ?? '')
        scrollNodeIntoViewIfNeeded(first)
        first.focus()
        if ('value' in first) {
          ;(first as HTMLInputElement).value = value
          first.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: value ? 'insertText' : 'deleteContentBackward', data: value }))
          first.dispatchEvent(new Event('change', { bubbles: true }))
          return performLocatorPrep(descriptor)
        }
        const selection = window.getSelection()
        if (selection) {
          const range = document.createRange()
          range.selectNodeContents(first)
          selection.removeAllRanges()
          selection.addRange(range)
        }
        first.dispatchEvent(new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: value ? 'insertText' : 'deleteContentBackward',
          data: value,
        }))
        first.textContent = value
        first.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          inputType: value ? 'insertText' : 'deleteContentBackward',
          data: value,
        }))
        first.dispatchEvent(new Event('change', { bubbles: true }))
        return performLocatorPrep(descriptor)
      }
      case 'selectOption': {
        if (!first || first.tagName.toLowerCase() !== 'select') return false
        const select = first as HTMLSelectElement
        const value = String(payload.value ?? '')
        const target = Array.from(select.options).find((option) => option.value === value)
        if (target && (target.disabled || (target.parentElement instanceof HTMLOptGroupElement && target.parentElement.disabled))) {
          return { ok: false, error: 'option is disabled' }
        }
        select.value = value
        select.dispatchEvent(new Event('input', { bubbles: true }))
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return performLocatorPrep(descriptor)
      }
      case 'evaluate': {
        if (!first) return null
        const source = String(payload.source || '')
        const args = Array.isArray(payload.args) ? payload.args : []
        const fn = (0, eval)(`(${source})`) as (node: Element, ...callArgs: unknown[]) => unknown
        return fn(first, ...args)
      }
      case 'evaluateAll': {
        const source = String(payload.source || '')
        const args = Array.isArray(payload.args) ? payload.args : []
        const fn = (0, eval)(`(${source})`) as (elements: Element[], ...callArgs: unknown[]) => unknown
        return fn(nodes as Element[], ...args)
      }
      case 'isChecked': {
        if (!first) return null
        const ariaChecked = first.getAttribute('aria-checked')
        if (ariaChecked !== null) return ariaChecked === 'true'
        return Boolean((first as HTMLInputElement).checked)
      }
      default:
        throw new Error(`Unsupported locator action: ${action}`)
    }
  }
  const resolveDomNodeRect = (nodeId: string) => {
    if (!nodeId.startsWith('css:')) return null
    const selector = nodeId.slice(4)
    const node = document.querySelector(selector)
    if (!node || !(node instanceof Element) || !isVisible(node)) return null
    return boxFor(node)
  }
  const scrollDomNode = (nodeId: string, deltaX: number, deltaY: number) => {
    if (!nodeId.startsWith('css:')) return false
    const selector = nodeId.slice(4)
    const node = document.querySelector(selector)
    if (!node || !(node instanceof Element)) return false
    let target: Element | null = node
    while (target) {
      const htmlTarget = target as HTMLElement
      if (typeof htmlTarget.scrollBy === 'function') {
        const canScrollY = htmlTarget.scrollHeight > htmlTarget.clientHeight
        const canScrollX = htmlTarget.scrollWidth > htmlTarget.clientWidth
        if (canScrollY || canScrollX || target === document.documentElement || target === document.body) {
          htmlTarget.scrollBy({ left: deltaX, top: deltaY, behavior: 'auto' })
          return true
        }
      }
      target = target.parentElement
    }
    window.scrollBy({ left: deltaX, top: deltaY, behavior: 'auto' })
    return true
  }
  const valueSummaryFor = (node: Element) => {
    const tag = node.tagName.toLowerCase()
    const type = clean(node.getAttribute('type')).toLowerCase()
    const maybeSensitive = [
      node.id,
      node.getAttribute('name'),
      node.getAttribute('autocomplete'),
      node.getAttribute('aria-label'),
      node.getAttribute('placeholder'),
    ].some((value) => sensitivePattern.test(String(value || '')))
    const sensitive = type === 'password' || type === 'hidden' || maybeSensitive
    if (tag === 'select') {
      const select = node as HTMLSelectElement
      const selected = Array.from(select.selectedOptions || [])
        .map((option) => clean(option.textContent || option.label || '', 120))
        .filter(Boolean)
      return { selectedText: selected.slice(0, 5), selectedCount: selected.length }
    }
    if (tag === 'input' || tag === 'textarea') {
      const value = String((node as HTMLInputElement | HTMLTextAreaElement).value || '')
      if (sensitive) return value ? { redacted: true, charCount: value.length } : { empty: true }
      return { empty: value.length === 0, charCount: value.length }
    }
    if ((node as HTMLElement).isContentEditable) {
      const value = clean((node as HTMLElement).innerText || node.textContent || '', 400)
      return { empty: value.length === 0, charCount: value.length }
    }
    return undefined
  }
  const optionSummaryFor = (node: Element) => {
    const tag = node.tagName.toLowerCase()
    const options: Array<Record<string, unknown>> = []
    if (tag === 'select') {
      const select = node as HTMLSelectElement
      for (const option of Array.from(select.options || []).slice(0, 40)) {
        options.push({
          text: clean(option.textContent || option.label || '', 120),
          selected: Boolean(option.selected),
          disabled: Boolean(option.disabled),
        })
      }
      return options
    }
    const scopes: Element[] = [node]
    const controlledId = node.getAttribute('aria-controls')
    if (controlledId) {
      const controlled = document.getElementById(controlledId)
      if (controlled) scopes.push(controlled)
    }
    if (['listbox', 'menu'].includes(roleFor(node))) scopes.push(node)
    const seen = new Set<Element>()
    for (const scope of scopes) {
      for (const option of Array.from(scope.querySelectorAll('[role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], option')).slice(0, 60)) {
        if (!(option instanceof Element) || seen.has(option) || !visibleRect(option)) continue
        seen.add(option)
        options.push({
          node_id: nodeIdFor(option),
          role: roleFor(option),
          text: clean((option as HTMLElement).innerText || option.textContent || accessibleNameFor(option), 120),
          selected: option.getAttribute('aria-selected') === 'true' || (option as HTMLOptionElement).selected === true,
          disabled: option.getAttribute('aria-disabled') === 'true' || (option as HTMLOptionElement).disabled === true,
        })
        if (options.length >= 30) break
      }
      if (options.length >= 30) break
    }
    return options
  }
  const controlFromNode = (node: Element, rect: { x: number; y: number; width: number; height: number }) => {
    const tag = node.tagName.toLowerCase()
    const role = roleFor(node)
    const ariaExpanded = node.getAttribute('aria-expanded')
    const ariaSelected = node.getAttribute('aria-selected')
    const ariaChecked = node.getAttribute('aria-checked')
    const ariaPressed = node.getAttribute('aria-pressed')
    const disabled = (node as HTMLInputElement).disabled === true ||
      node.getAttribute('disabled') !== null ||
      node.getAttribute('aria-disabled') === 'true'
    const options = optionSummaryFor(node)
    return {
      node_id: nodeIdFor(node),
      ref: axRefFor(node),
      role,
      tag,
      type: clean(node.getAttribute('type') || tag),
      name: accessibleNameFor(node),
      text: clean((node as HTMLElement).innerText || node.textContent || '', 240),
      label: labelTextFor(node),
      href: tag === 'a' ? (node as HTMLAnchorElement).href || '' : undefined,
      rect,
      disabled,
      expanded: ariaExpanded === null ? null : ariaExpanded === 'true',
      selected: ariaSelected === null ? null : ariaSelected === 'true',
      checked: ariaChecked === null ? ((node as HTMLInputElement).checked === undefined ? null : Boolean((node as HTMLInputElement).checked)) : ariaChecked === 'true',
      pressed: ariaPressed === null ? null : ariaPressed === 'true',
      required: (node as HTMLInputElement).required === true || node.getAttribute('aria-required') === 'true',
      controls: clean(node.getAttribute('aria-controls') || ''),
      haspopup: clean(node.getAttribute('aria-haspopup') || ''),
      valueSummary: valueSummaryFor(node),
      options: options.length ? options : undefined,
    }
  }
  const collectVisible = <T>(selector: string, limit: number, mapNode: (node: Element, rect: { x: number; y: number; width: number; height: number }) => T) => {
    const values: T[] = []
    for (const node of queryAllDeep(document, selector)) {
      const rect = visibleRect(node)
      if (!rect) continue
      values.push(mapNode(node, rect))
      if (values.length >= limit) break
    }
    return values
  }
  // === Accessibility tree snapshot with short element refs =================
  // The model-facing observation: an indented role tree in Playwright
  // aria-snapshot style ("- link \"Docs\" [ref=e4]:" / "  - /url: ..."), built
  // from the same role/name computation the locator engine uses. Interactive and
  // landmark elements carry a short `[ref=eN]` handle that `tab.ax.*` actions and
  // `{ kind: 'ref' }` locators resolve back to the live element, so the model
  // never copies CSS paths. Refs are stable for the document's lifetime (WeakMap
  // keyed by element) and survive re-snapshots.
  const axRefByNode = new WeakMap<Element, string>()
  const axNodeByRef = new Map<string, WeakRef<Element>>()
  let axRefCounter = 0
  const axRefFor = (node: Element): string => {
    const existing = axRefByNode.get(node)
    if (existing) return existing
    axRefCounter += 1
    const ref = `e${axRefCounter}`
    axRefByNode.set(node, ref)
    axNodeByRef.set(ref, new WeakRef(node))
    return ref
  }
  const normalizeAxRef = (ref: unknown): string => {
    if (typeof ref === 'number' && Number.isFinite(ref)) return `e${Math.trunc(ref)}`
    if (ref && typeof ref === 'object' && typeof (ref as { ref?: unknown }).ref === 'string') return normalizeAxRef((ref as { ref: string }).ref)
    return clean(ref, 32).replace(/^\[?ref=/, '').replace(/\]$/, '')
  }
  const axNodeForRef = (ref: unknown): Element | null => {
    const weak = axNodeByRef.get(normalizeAxRef(ref))
    const node = weak ? weak.deref() : undefined
    return node && node.isConnected ? node : null
  }
  const AX_INTERACTIVE_ROLES = new Set([
    'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option', 'checkbox', 'radio',
    'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'slider', 'spinbutton',
    'treeitem', 'scrollbar',
  ])
  const AX_CONTAINER_REF_ROLES = new Set([
    'dialog', 'alertdialog', 'navigation', 'main', 'banner', 'contentinfo', 'complementary', 'region',
    'form', 'search', 'table', 'grid', 'list', 'tablist', 'tabpanel', 'menu', 'tree', 'article',
    'row', 'rowgroup', 'listitem',
  ])
  const AX_SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'title'])
  const AX_CONTENT_NAME_CONTAINERS = new Set([
    'row', 'cell', 'gridcell', 'columnheader', 'rowheader', 'rowgroup', 'table', 'grid', 'treegrid',
    'list', 'listitem', 'group', 'region', 'article', 'tabpanel', 'menu', 'menubar', 'toolbar',
    'tree', 'directory', 'feed', 'figure', 'term', 'definition',
  ])
  const isAxInteractive = (node: Element, role: string): boolean => {
    if (AX_INTERACTIVE_ROLES.has(role)) return true
    try {
      if (node.matches(INTERACTIVE_SELECTOR)) return true
    } catch {
      // Invalid selector contexts (e.g. SVG-only documents) fall through.
    }
    if ((node as HTMLElement).isContentEditable) return true
    const tabindex = node.getAttribute('tabindex')
    return tabindex !== null && Number(tabindex) >= 0
  }
  const axStateAttrs = (node: Element, role: string): string[] => {
    const attrs: string[] = []
    if (role === 'heading') {
      const level = levelFor(node)
      if (level) attrs.push(`level=${level}`)
    }
    const checked = checkedState(node)
    if (checked === true) attrs.push('checked')
    else if (checked === 'mixed') attrs.push('checked=mixed')
    if (isDisabled(node)) attrs.push('disabled')
    if (expandedState(node) === true) attrs.push('expanded')
    if (pressedState(node) === true) attrs.push('pressed')
    if (selectedState(node) === true) attrs.push('selected')
    if ((node as HTMLInputElement).required === true || node.getAttribute('aria-required') === 'true') attrs.push('required')
    if (isReadonly(node) === true) attrs.push('readonly')
    const inputType = node.tagName.toLowerCase() === 'input' ? clean(node.getAttribute('type') || 'text').toLowerCase() : ''
    const valueless = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'hidden'])
    const summary = valueless.has(inputType) ? undefined : valueSummaryFor(node) as Record<string, unknown> | undefined
    if (summary) {
      if (Array.isArray(summary.selectedText) && summary.selectedText.length) {
        attrs.push(`value="${String(summary.selectedText.join(', ')).replace(/"/g, '\\"').slice(0, 120)}"`)
      } else if (summary.redacted === true) {
        attrs.push('value=redacted')
      } else if (summary.empty === true) {
        attrs.push('empty')
      } else if (typeof summary.charCount === 'number' && summary.charCount > 0) {
        attrs.push(`value=${summary.charCount} chars`)
      }
    }
    return attrs
  }
  const axChildNodes = (node: Element): Node[] => {
    if (node.tagName.toLowerCase() === 'slot' && typeof (node as HTMLSlotElement).assignedNodes === 'function') {
      const assigned = (node as HTMLSlotElement).assignedNodes({ flatten: true })
      if (assigned.length) return assigned
    }
    const shadowRoot = (node as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
    if (shadowRoot) return Array.from(shadowRoot.childNodes)
    return Array.from(node.childNodes)
  }
  // Last full tree per document (the helper lives for one document), keyed by
  // root ref so a scoped snapshot never diffs against a whole-page one. Lets
  // `mode: 'auto'` return only what changed since the previous snapshot — the
  // same first-full-then-diff behaviour the Codex Chrome plugin uses instead of
  // re-sending the whole tree after every action.
  const axLastLines = new Map<string, string[]>()
  const axIndentOf = (line: string) => line.length - line.replace(/^ */, '').length
  const axAncestorsOf = (lines: string[], index: number): string[] => {
    const out: string[] = []
    let indent = axIndentOf(lines[index])
    for (let i = index - 1; i >= 0 && indent > 0; i -= 1) {
      const current = axIndentOf(lines[i])
      if (current < indent) {
        out.unshift(lines[i])
        indent = current
      }
    }
    return out
  }
  const axDiff = (previous: string[], current: string[]): { text: string; added: number; removed: number } | null => {
    const count = (arr: string[]) => {
      const map = new Map<string, number>()
      for (const line of arr) map.set(line, (map.get(line) || 0) + 1)
      return map
    }
    const prevCount = count(previous)
    const currCount = count(current)
    const addedIdx: number[] = []
    const removedIdx: number[] = []
    const seenCurr = new Map<string, number>()
    current.forEach((line, i) => {
      const seen = (seenCurr.get(line) || 0) + 1
      seenCurr.set(line, seen)
      if (seen > (prevCount.get(line) || 0)) addedIdx.push(i)
    })
    const seenPrev = new Map<string, number>()
    previous.forEach((line, i) => {
      const seen = (seenPrev.get(line) || 0) + 1
      seenPrev.set(line, seen)
      if (seen > (currCount.get(line) || 0)) removedIdx.push(i)
    })
    if (!addedIdx.length && !removedIdx.length) return { text: '', added: 0, removed: 0 }
    const out: string[] = []
    const emitted = new Set<string>()
    const pushWithContext = (lines: string[], index: number, marker: string) => {
      for (const ancestor of axAncestorsOf(lines, index)) {
        const key = `  ${ancestor}`
        if (!emitted.has(key) && !emitted.has(`+ ${ancestor}`) && !emitted.has(`- ${ancestor}`)) {
          out.push(key)
          emitted.add(key)
        }
      }
      const line = `${marker} ${lines[index]}`
      if (!emitted.has(line)) {
        out.push(line)
        emitted.add(line)
      }
    }
    for (const i of removedIdx) pushWithContext(previous, i, '-')
    for (const i of addedIdx) pushWithContext(current, i, '+')
    return { text: out.join('\n'), added: addedIdx.length, removed: removedIdx.length }
  }
  // `updateBaseline: false` renders the tree without making it the reference
  // for the next diff: observations taken on behalf of someone other than the
  // agent (eval evidence captures) must not move the agent's baseline.
  const axSnapshot = (options: { maxChars?: number; root?: unknown; mode?: 'full' | 'diff' | 'auto'; updateBaseline?: boolean } = {}) => {
    const maxChars = Math.max(500, Math.min(Number(options.maxChars) || 16_000, 60_000))
    const mode = options.mode === 'diff' || options.mode === 'auto' ? options.mode : 'full'
    const rootNode = options.root !== undefined && options.root !== null && options.root !== '' ? axNodeForRef(options.root) : null
    if (options.root && !rootNode) {
      return { text: `- [ref ${normalizeAxRef(options.root)} is stale or removed; call tab.ax.get() for a fresh tree]`, truncated: false, nodeCount: 0, refCount: 0, lineCount: 1, maxChars, mode: 'full' as const, changed: null }
    }
    const diffKey = rootNode ? axRefFor(rootNode) : '*'
    const start: Element | null = rootNode || document.body || document.documentElement
    const lines: string[] = []
    const refs = new Set<string>()
    let nodeCount = 0
    let hardCap = false
    const MAX_NODES = 5_000
    const quote = (value: string, limit = 120) => `"${clean(value, limit).replace(/"/g, '\\"')}"`
    const emitLine = (depth: number, line: string) => {
      lines.push(`${'  '.repeat(depth)}${line}`)
      return lines.length - 1
    }
    const visit = (
      node: Element,
      depth: number,
      run: { parts: string[]; depth: number } | null = null,
      flushParent: () => void = () => undefined,
    ): void => {
      if (hardCap) return
      const tag = node.tagName.toLowerCase()
      if (AX_SKIP_TAGS.has(tag)) return
      if (node.getAttribute('aria-hidden') === 'true') return
      const style = computedStyleOf(node)
      if (style && !passesStyleVisibility(node, style)) return
      nodeCount += 1
      if (nodeCount > MAX_NODES) {
        hardCap = true
        return
      }
      const box = node.getBoundingClientRect()
      const hasBox = box.width > 0 && box.height > 0
      const role = roleFor(node)
      const wrapper = !role || role === 'generic' || role === 'none' || role === 'presentation'
      const interactive = hasBox && isAxInteractive(node, role)
      const explicitName = node.hasAttribute('aria-label') || node.hasAttribute('aria-labelledby') || node.hasAttribute('title')
      // Containers that take their name from content (rows, cells, lists, regions)
      // would repeat their whole text as a name; show only explicit labels there.
      const contentNamedContainer = AX_CONTENT_NAME_CONTAINERS.has(role) && !explicitName
      const name = !contentNamedContainer && ((hasBox && (!wrapper || interactive)) || (wrapper && node.hasAttribute('aria-label'))) ? accessibleNameFor(node) : ''
      const emits = hasBox && (!wrapper || interactive || Boolean(name))
      let lineIndex = -1
      if (emits) {
        flushParent()
        const shownRole = wrapper ? 'generic' : role
        const attrs = axStateAttrs(node, role)
        let ref = ''
        if (interactive || AX_CONTAINER_REF_ROLES.has(role) || tag === 'iframe') {
          ref = axRefFor(node)
          refs.add(ref)
        }
        const parts = [`- ${shownRole}`]
        if (name) parts.push(quote(name))
        for (const attr of attrs) parts.push(`[${attr}]`)
        if (ref) parts.push(`[ref=${ref}]`)
        lineIndex = emitLine(depth, parts.join(' '))
        const childDepth = depth + 1
        if (tag === 'a' && (node as HTMLAnchorElement).href) {
          emitLine(childDepth, `- /url: ${clean((node as HTMLAnchorElement).href, 160)}`)
        }
        if (tag === 'iframe') {
          let frameBody: Element | null = null
          try {
            frameBody = (node as HTMLIFrameElement).contentDocument?.body || null
          } catch {
            frameBody = null
          }
          if (frameBody) visit(frameBody, childDepth)
          else emitLine(childDepth, '- [cross-origin frame: use tab.playwright.frameLocator(...)]')
        }
      }
      const childDepth = emits ? depth + 1 : depth
      // Text inside a <label> that labels a control is already the control's name.
      const labelsControl = tag === 'label' && Boolean((node as HTMLLabelElement).control)
      const ownRun = emits ? { parts: [] as string[], depth: childDepth } : run
      const flush = (target: { parts: string[]; depth: number } | null) => {
        if (!target || !target.parts.length) return
        const text = clean(target.parts.join(' '), 300)
        target.parts.length = 0
        if (!text) return
        // Roles named from content already show this text in their name.
        if (emits && name && allowsNameFromContent(role, false) && name.includes(text)) return
        emitLine(target.depth, `- text: ${text}`)
      }
      let emittedChildren = 0
      const MAX_CHILDREN = 60
      for (const child of axChildNodes(node)) {
        if (hardCap) break
        if (child.nodeType === 3) {
          const text = clean(child.textContent || '', 200)
          if (!text || !hasBox || labelsControl) continue
          // Roles that take their name from content already show the text.
          if (emits && name && allowsNameFromContent(role, false) && name.includes(text)) continue
          if (ownRun) ownRun.parts.push(text)
          continue
        }
        if (child.nodeType !== 1) continue
        const before = lines.length
        const beforeRunLen = ownRun ? ownRun.parts.length : 0
        visit(child as Element, childDepth, ownRun, () => flush(ownRun))
        if (lines.length > before) {
          emittedChildren += 1
          if (emittedChildren >= MAX_CHILDREN) {
            const remaining = axChildNodes(node).filter((n) => n.nodeType === 1).length - emittedChildren
            if (remaining > 0) {
              const scope = lineIndex >= 0 ? lines[lineIndex].match(/\[ref=(e\d+)\]/)?.[1] : undefined
              emitLine(childDepth, `- [${remaining} more children omitted${scope ? `; tab.ax.get({ root: "${scope}" })` : ''}]`)
            }
            break
          }
        } else if (ownRun && ownRun.parts.length === beforeRunLen) {
          // nothing rendered for this child
        }
      }
      if (emits) flush(ownRun)
      if (lineIndex >= 0) {
        const prefix = `${'  '.repeat(depth + 1)}- text: `
        if (lines.length === lineIndex + 2 && lines[lineIndex + 1].startsWith(prefix)) {
          // Single text child collapses onto the element line: "- paragraph: Hello".
          const text = lines[lineIndex + 1].slice(prefix.length)
          lines.length = lineIndex + 1
          lines[lineIndex] = `${lines[lineIndex]}: ${text}`
        } else if (lines.length > lineIndex + 1 && lines[lineIndex + 1].startsWith(`${'  '.repeat(depth + 1)}- `)) {
          lines[lineIndex] = `${lines[lineIndex]}:`
        }
      }
    }
    if (start) visit(start, 0)
    const previous = axLastLines.get(diffKey)
    if (options.updateBaseline !== false) axLastLines.set(diffKey, lines)
    if (mode !== 'full' && previous) {
      const diff = axDiff(previous, lines)
      if (diff && diff.added === 0 && diff.removed === 0) {
        return { text: '- [no accessibility-tree changes since the previous snapshot; call tab.ax.get({ mode: "full" }) to re-read it]', truncated: false, nodeCount, refCount: refs.size, lineCount: lines.length, maxChars, mode: 'diff' as const, changed: 0 }
      }
      const fullChars = lines.reduce((sum, line) => sum + line.length + 1, 0)
      // A diff that is nearly the whole tree is worse than the tree itself.
      if (diff && diff.text.length < Math.min(maxChars, fullChars) * 0.6) {
        const header = `- [changes since the previous snapshot: +${diff.added} -${diff.removed} lines; unchanged ancestors shown for context; tab.ax.get({ mode: "full" }) re-reads the whole tree]`
        let body = diff.text
        let truncatedDiff = false
        if (header.length + 1 + body.length > maxChars) {
          body = body.slice(0, Math.max(0, maxChars - header.length - 80))
          body = body.slice(0, body.lastIndexOf('\n'))
          truncatedDiff = true
        }
        return {
          text: `${header}\n${body}${truncatedDiff ? '\n- [diff truncated; call tab.ax.get({ mode: "full", maxChars: ' + Math.min(60_000, maxChars * 2) + ' })]' : ''}`,
          truncated: truncatedDiff,
          nodeCount,
          refCount: refs.size,
          lineCount: lines.length,
          maxChars,
          mode: 'diff' as const,
          changed: diff.added + diff.removed,
        }
      }
    }
    let text = ''
    let kept = 0
    for (const line of lines) {
      if (text.length + line.length + 1 > maxChars) break
      text += (text ? '\n' : '') + line
      kept += 1
    }
    const omitted = lines.length - kept
    const truncated = omitted > 0 || hardCap
    if (truncated) {
      const rootHint = rootNode ? '' : ' or tab.ax.get({ root: "eN" }) to expand one region'
      text += `${text ? '\n' : ''}- [truncated: ${omitted} more lines${hardCap ? ', node cap reached' : ''}; call tab.ax.get({ maxChars: ${Math.min(60_000, maxChars * 2)} })${rootHint}]`
    }
    return { text, truncated, nodeCount, refCount: refs.size, lineCount: lines.length, maxChars, mode: 'full' as const, changed: null }
  }
  const observe = (maxTextChars = 4_000, axMaxChars = 16_000, observeOptions: { preserveAxBaseline?: boolean } = {}) => {
    const textLimit = Math.max(0, Math.min(Number(maxTextChars) || 4_000, 20_000))
    const controls = collectVisible(INTERACTIVE_SELECTOR, 160, controlFromNode)
    const links = controls.filter((control) => control.role === 'link' || control.tag === 'a').slice(0, 80).map((control) => ({
      node_id: control.node_id,
      text: control.text || control.name,
      href: control.href || '',
      role: control.role,
      rect: control.rect,
    }))
    const buttons = controls.filter((control) => control.role === 'button' || control.tag === 'button').slice(0, 80).map((control) => ({
      node_id: control.node_id,
      text: control.text || control.name,
      type: control.type,
      role: control.role,
      label: control.label,
      aria: control.name,
      name: control.name,
      placeholder: '',
      rect: control.rect,
      disabled: control.disabled,
      expanded: control.expanded,
    }))
    const inputs = controls.filter((control) => ['input', 'textarea'].includes(control.tag)).slice(0, 80).map((control) => ({
      node_id: control.node_id,
      tag: control.tag,
      type: control.type,
      role: control.role,
      label: control.label,
      aria: control.name,
      name: control.name,
      placeholder: '',
      rect: control.rect,
      required: control.required,
      disabled: control.disabled,
      valueSummary: control.valueSummary,
    }))
    const selects = controls.filter((control) => control.tag === 'select').slice(0, 40).map((control) => ({
      node_id: control.node_id,
      tag: 'select',
      role: control.role,
      label: control.label,
      aria: control.name,
      name: control.name,
      rect: control.rect,
      required: control.required,
      disabled: control.disabled,
      expanded: control.expanded,
      options: control.options,
      valueSummary: control.valueSummary,
    }))
    const headings = collectVisible('h1,h2,h3,h4,h5,h6,[role="heading"]', 32, (node, rect) => ({
      node_id: nodeIdFor(node),
      role: roleFor(node) || 'heading',
      level: Number(node.getAttribute('aria-level') || node.tagName.slice(1)) || null,
      text: clean((node as HTMLElement).innerText || node.textContent || '', 240),
      rect,
    }))
    const surfaceSummary = (node: Element, rect: { x: number; y: number; width: number; height: number }) => ({
      node_id: nodeIdFor(node),
      ref: axRefFor(node),
      role: roleFor(node),
      tag: node.tagName.toLowerCase(),
      name: accessibleNameFor(node),
      text: clean((node as HTMLElement).innerText || node.textContent || '', 500),
      rect,
      expanded: node.getAttribute('aria-expanded') === 'true'
        ? true
        : node.getAttribute('aria-expanded') === 'false'
          ? false
          : null,
    })
    const dialogs = collectVisible('[role="dialog"],[role="alertdialog"],[aria-modal="true"]', 20, surfaceSummary)
    const popovers = collectVisible('[popover],[role="listbox"],[role="menu"],[data-radix-popper-content-wrapper],[data-state="open"],[data-headlessui-state~="open"]', 40, surfaceSummary)
    const toasts = collectVisible('[role="status"],[role="alert"],[aria-live],[data-sonner-toast],[data-toast],.toast', 30, surfaceSummary)
    const active = document.activeElement && document.activeElement instanceof Element
      ? controlFromNode(document.activeElement, visibleRect(document.activeElement) || { x: 0, y: 0, width: 0, height: 0 })
      : null
    return {
      url: location.href,
      title: document.title,
      viewport: viewport(),
      text: clean(document.body?.innerText || '', textLimit),
      ax: axSnapshot({ maxChars: axMaxChars, updateBaseline: observeOptions && observeOptions.preserveAxBaseline ? false : true }),
      activeElement: active,
      focusedElement: active,
      headings,
      controls,
      links,
      buttons,
      inputs,
      selects,
      dialogs,
      popovers,
      toasts,
    }
  }
  // Lean page snapshot for the post-action delta and `observe({ compact: true })`.
  // A small fraction of the full observation: top visible controls (id/role/name/
  // rect only — no duplicated link/button/input subsets, no page-text dump),
  // focus, and any open dialogs. Lets the agent skip the full-observation
  // monolith after most actions.
  const compactObserve = () => {
    const controls = collectVisible(INTERACTIVE_SELECTOR, 40, (node, rect) => ({
      node_id: nodeIdFor(node),
      ref: axRefFor(node),
      role: roleFor(node),
      name: clean(accessibleNameFor(node) || (node as HTMLElement).innerText || node.textContent || '', 80),
      rect,
    }))
    const activeEl = document.activeElement
    const focused = activeEl instanceof Element && activeEl !== document.body
      ? { node_id: nodeIdFor(activeEl), ref: axRefFor(activeEl), role: roleFor(activeEl), name: clean(accessibleNameFor(activeEl), 80) }
      : null
    const dialogs = collectVisible('[role="dialog"],[role="alertdialog"],[aria-modal="true"]', 5, (node, rect) => ({
      node_id: nodeIdFor(node),
      ref: axRefFor(node),
      role: roleFor(node),
      name: clean(accessibleNameFor(node), 80),
      rect,
    }))
    return {
      url: location.href,
      title: document.title,
      focused,
      controlCount: controls.length,
      controls,
      dialogs,
    }
  }
  // Visible links matching text and/or href substrings, returned with locators —
  // replaces the agent's hand-rolled `querySelectorAll('a')` + map/filter scrape.
  const findLinks = (query: { text?: string; href?: string } = {}, limit = 50) => {
    const wantText = query && query.text ? foldText(query.text) : ''
    const wantHref = query && query.href ? clean(query.href).toLowerCase() : ''
    const out: Array<Record<string, unknown>> = []
    for (const node of collectVisible('a[href]', 300, (anchor) => anchor)) {
      const text = clean((node as HTMLElement).innerText || node.textContent || '', 200)
      const href = (node as HTMLAnchorElement).href || node.getAttribute('href') || ''
      if (wantText && !foldText(text).includes(wantText)) continue
      if (wantHref && !href.toLowerCase().includes(wantHref)) continue
      out.push({ text, href, node_id: nodeIdFor(node), cssPath: cssPathFor(node), rect: visibleRect(node) })
      if (out.length >= limit) break
    }
    return out
  }
  // Visible elements whose rendered text contains the query, smallest match
  // first (reuses the getByText resolver), returned with locators — replaces the
  // agent's hand-rolled text scans.
  const searchText = (query: string, limit = 30) => {
    const text = clean(query || '')
    if (!text) return []
    return resolve(document, { kind: 'text', value: text }).slice(0, Math.max(1, limit)).map((node) => ({
      node_id: nodeIdFor(node),
      cssPath: cssPathFor(node),
      role: roleFor(node),
      name: clean(accessibleNameFor(node), 80),
      text: clean(renderedTextFor(node), 160),
      rect: visibleRect(node),
    }))
  }
  // Parse a fetched/arbitrary HTML string into structured data using the page's
  // real DOMParser (which the workbench VM lacks). Returns title/links/text so
  // agents stop regex-scraping fetched HTML.
  const parseHtml = (html: string) => {
    const ParserCtor = window.DOMParser
    if (typeof ParserCtor !== 'function') return { error: 'DOMParser unavailable in this context' }
    let doc: Document
    try {
      doc = new ParserCtor().parseFromString(String(html ?? ''), 'text/html')
    } catch {
      return { error: 'failed to parse HTML' }
    }
    const links = Array.from(doc.querySelectorAll('a[href]')).slice(0, 100).map((anchor) => ({
      text: clean(anchor.textContent || '', 160),
      href: anchor.getAttribute('href') || '',
    }))
    const titleEl = doc.querySelector('title')
    return {
      title: clean(titleEl ? titleEl.textContent || '' : '', 200),
      links,
      text: clean((doc.body || doc.documentElement)?.textContent || '', 5_000),
    }
  }
  const viewport = () => ({
    width: Math.max(0, Number(window.innerWidth) || 0),
    height: Math.max(0, Number(window.innerHeight) || 0),
    deviceScaleFactor: Math.max(1, Number(window.devicePixelRatio) || 1),
    scrollX: Math.max(0, Number(window.scrollX) || 0),
    scrollY: Math.max(0, Number(window.scrollY) || 0),
  })
  const inspectPage = (options: { includeText?: boolean; maxTextChars?: number } = {}) => {
    const textLimit = Math.max(0, Math.min(Number(options.maxTextChars) || 2_000, 20_000))
    const textOf = (node: Element | null | undefined, limit = 2_000) => clean(
      (node as HTMLElement | null | undefined)?.innerText || node?.textContent || '',
      limit,
    )
    const controlSummary = (node: Element) => {
      const tag = node.tagName.toLowerCase()
      const type = (node.getAttribute('type') || tag).toLowerCase()
      if (tag === 'input' && type === 'hidden') return null
      const select = tag === 'select' ? node as HTMLSelectElement : null
      return {
        tag,
        type,
        id: node.getAttribute('id') || '',
        name: node.getAttribute('name') || '',
        label: labelTextFor(node),
        placeholder: node.getAttribute('placeholder') || '',
        ariaLabel: node.getAttribute('aria-label') || '',
        required: (node as HTMLInputElement).required === true,
        disabled: (node as HTMLInputElement).disabled === true,
        selector: selectorFor(node),
        ...(select ? { options: Array.from(select.options).map((option) => textOf(option, 500)) } : {}),
      }
    }
    const buttonSummary = (node: Element) => ({
      tag: node.tagName.toLowerCase(),
      type: (node.getAttribute('type') || (node.tagName.toLowerCase() === 'button' ? 'submit' : '')).toLowerCase(),
      text: node.tagName.toLowerCase() === 'input'
        ? clean(node.getAttribute('value') || node.getAttribute('aria-label') || '')
        : textOf(node),
      id: node.getAttribute('id') || '',
      name: node.getAttribute('name') || '',
      disabled: (node as HTMLInputElement).disabled === true,
      inForm: !!node.closest('form'),
      selector: selectorFor(node),
    })
    const statusNode = document.querySelector('[role="status"], #status, .status, output, [aria-live]')
    const forms = Array.from(document.querySelectorAll('form')).map((form) => ({
      id: form.getAttribute('id') || '',
      name: form.getAttribute('name') || '',
      method: (form.getAttribute('method') || 'get').toLowerCase(),
      action: (form as HTMLFormElement).action || location.href,
      controls: Array.from(form.querySelectorAll('input, select, textarea, button'))
        .map((node) => controlSummary(node))
        .filter(Boolean),
    }))
    const result = {
      url: location.href,
      title: document.title,
      viewport: viewport(),
      headings: Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6')).map((heading) => ({
        level: Number(heading.tagName.slice(1)) || 0,
        text: textOf(heading),
      })),
      links: Array.from(document.querySelectorAll('a[href]'))
        .filter((link) => isVisible(link))
        .map((link) => ({
          text: textOf(link),
          href: (link as HTMLAnchorElement).href,
        })),
      forms,
      buttons: Array.from(document.querySelectorAll('button,input[type="button"],input[type="submit"],input[type="reset"]'))
        .filter((button) => isVisible(button))
        .map((button) => buttonSummary(button)),
      statusText: textOf(statusNode),
    }
    return options.includeText === true
      ? {
        ...result,
        textExcerpt: clean(document.body?.innerText || '', textLimit),
      }
      : result
  }

  return {
    inspectPage,
    observe,
    axSnapshot,
    compactObserve,
    findLinks,
    searchText,
    parseHtml,
    performLocatorAction,
    performLocatorPrep,
    resolveDomNodeRect,
    scrollDomNode,
    selectModernControlOption,
    viewport,
    // Exposed for the settle-loop drift-guard test (see settle-loop.test.ts);
    // not part of the runtime callHelper surface.
    _settleInternals: { isFatalPrepError, runSettleLoop },
    // Exposed for the jsdom semantics tests (see playwright-semantics.test.ts);
    // not part of the runtime callHelper surface.
    _hitTargetInternals: { describeHitTarget, clickableElementFor },
    _semanticsInternals: { isVisible, isDisabled, isReadonly, checkedState, elementState, roleFor, accessibleNameFor, accessibleDescriptionFor, selectedState, pressedState, expandedState, levelFor },
    // Exposed for the obstruction-hint test (see locator-actions.test.ts); the
    // hit-test itself needs a layout engine, but the dismiss-control detection
    // is layout-independent and unit-testable.
    _obstructionInternals: {
      describeHitTarget,
      overlayContainerFor,
      dismissControlWithin,
      hitAccepted,
      deepElementFromPoint,
      visibleLocalPointFor,
      describeHiddenTarget,
      isHiddenForAria,
      composedContains,
    },
    // Exposed for the no-match candidate-suggestion test (see locator-actions.test.ts).
    _resolveInternals: { suggestCandidates },
    // Exposed for the accessibility-tree snapshot test (see ax-snapshot.test.ts).
    _axInternals: { axSnapshot, axNodeForRef, axRefFor, resolve },
  }
}

export { browserPageHelperFactory }

export const HELPER_FACTORY_SOURCE = `(${browserPageHelperFactory.toString()})`
export const HELPER_INSTALL_SOURCE = `
(() => {
  const root = globalThis;
  if (!root.${RADIUS_HELPER_KEY}) {
    root.${RADIUS_HELPER_KEY} = (${browserPageHelperFactory.toString()})();
  }
})()
`
