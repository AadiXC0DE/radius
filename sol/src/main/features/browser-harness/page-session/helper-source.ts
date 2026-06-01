export const SOL_WORLD_NAME = 'SolBrowserHarness'
export const SOL_HELPER_KEY = '__solBrowserHarness'

const browserPageHelperFactory = () => {
  type LocatorDescriptor = {
    kind: 'css' | 'text' | 'role' | 'label' | 'placeholder' | 'testid'
    value: string
    valuePattern?: string
    exact?: boolean
    name?: string
    namePattern?: string
    hasText?: string
    index?: number
    frameSelectors?: string[]
    base?: LocatorDescriptor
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
  const matchesText = (actual: string, expected: string, exact?: boolean) => {
    const normalizedActual = clean(actual).toLowerCase()
    const normalizedExpected = clean(expected).toLowerCase()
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
  const isVisible = (node: Element) => {
    const nativeCheckVisibility = (node as Element & { checkVisibility?: () => boolean }).checkVisibility
    if (typeof nativeCheckVisibility === 'function' && !nativeCheckVisibility.call(node)) return false
    const rect = node.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return false
    const style = window.getComputedStyle(node)
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
  }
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
  const textFromIds = (ids: string | null) => clean(String(ids || '').split(/\s+/).map((id) => {
    if (!id) return ''
    return document.getElementById(id)?.textContent || ''
  }).filter(Boolean).join(' '))
  const inputValueForAccessibleName = (node: Element) => {
    if (!(node instanceof HTMLInputElement)) return ''
    const type = (node.getAttribute('type') || '').toLowerCase()
    return ['button', 'submit', 'reset'].includes(type) ? node.value : ''
  }
  const accessibleNameFor = (node: Element) => clean(
    node.getAttribute('aria-label') ||
    textFromIds(node.getAttribute('aria-labelledby')) ||
    node.getAttribute('title') ||
    labelTextFor(node) ||
    (node as HTMLInputElement).placeholder ||
    node.textContent ||
    inputValueForAccessibleName(node) ||
    '',
  )
  const implicitRoleFor = (node: Element) => {
    const tag = node.tagName.toLowerCase()
    const type = (node.getAttribute('type') || '').toLowerCase()
    if (tag === 'a' && node.hasAttribute('href')) return 'link'
    if (tag === 'button' || ['button', 'submit', 'reset'].includes(type)) return 'button'
    if (tag === 'select') return 'combobox'
    if (tag === 'textarea') return 'textbox'
    if (tag === 'input') {
      if (type === 'checkbox') return 'checkbox'
      if (type === 'radio') return 'radio'
      if (type === 'range') return 'slider'
      if (type === 'search') return 'searchbox'
      return 'textbox'
    }
    if (/^h[1-6]$/.test(tag)) return 'heading'
    return ''
  }
  const roleFor = (node: Element) => node.getAttribute('role') || implicitRoleFor(node)
  const isDisabled = (node: Element) => {
    if (node.getAttribute('aria-disabled') === 'true') return true
    if ('disabled' in node && Boolean((node as HTMLInputElement).disabled)) return true
    const disabledFieldset = node.closest('fieldset[disabled]')
    if (!disabledFieldset) return false
    const firstLegend = disabledFieldset.querySelector('legend')
    return !(firstLegend && firstLegend.contains(node))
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
    while (current && current instanceof Element) {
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
    while (currentWindow?.frameElement) {
      const frameRect = currentWindow.frameElement.getBoundingClientRect()
      frameOffsetX += frameRect.x
      frameOffsetY += frameRect.y
      currentWindow = currentWindow.frameElement.ownerDocument?.defaultView || null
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
    const viewportWidth = Math.max(0, window.innerWidth || document.documentElement.clientWidth || 0)
    const viewportHeight = Math.max(0, window.innerHeight || document.documentElement.clientHeight || 0)
    const needsScroll = before.top < 0 ||
      before.left < 0 ||
      before.bottom > viewportHeight ||
      before.right > viewportWidth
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
      default:
        nodes = []
    }

    if (descriptor.hasText) {
      nodes = nodes.filter((node) => matchesText(node.textContent || '', descriptor.hasText || '', descriptor.exact))
    }

    if (typeof descriptor.index === 'number') {
      const index = descriptor.index < 0 ? nodes.length + descriptor.index : descriptor.index
      return nodes[index] ? [nodes[index]] : []
    }
    return nodes
  }
  const resolveActionTarget = (descriptor: LocatorDescriptor) => {
    const nodes = resolve(document, descriptor)
    if (nodes.length === 0) return { ok: false, error: 'element not found', matchCount: 0 }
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
  const hitTargetErrorFor = (node: Element) => {
    const rect = node.getBoundingClientRect()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    const target = node.ownerDocument.elementFromPoint(x, y)
    if (!(target instanceof Element)) return 'element does not receive pointer events at the click point; no element is hit'
    if (target === node || node.contains(target) || target.contains(node)) return null
    return `element does not receive pointer events at the click point; ${elementStartTagFor(target).slice(0, 160)} intercepts the click`
  }
  const performLocatorPrep = async (
    descriptor: LocatorDescriptor,
    options: { focus?: boolean; force?: boolean; requireEnabled?: boolean; checkHitTarget?: boolean; waitForStable?: boolean } = {},
  ) => {
    const target = resolveActionTarget(descriptor)
    if (target.ok !== true) return target
    const node = target.node
    scrollNodeIntoViewIfNeeded(node)
    const box = options.waitForStable ? await waitForStableBox(node) : boxFor(node)
    const metadata = {
      matchCount: target.matchCount,
      visibleMatchCount: target.visibleMatchCount,
      box,
      nodeId: nodeIdFor(node),
    }
    if (!options.force && !isVisible(node)) return { ok: false, error: 'element is not visible', ...metadata }
    if (box.width <= 0 || box.height <= 0) return { ok: false, error: 'element does not have a clickable bounding box', ...metadata }
    if (!options.force && options.requireEnabled && isDisabled(node)) return { ok: false, error: 'element is not enabled', ...metadata }
    if (!options.force && options.checkHitTarget) {
      const hitTargetError = hitTargetErrorFor(node)
      if (hitTargetError) return { ok: false, error: hitTargetError, ...metadata }
    }
    const focusable = node as Element & { focus?: () => void }
    if (options.focus && typeof focusable.focus === 'function') focusable.focus()
    return {
      ok: true,
      nodeId: nodeIdFor(node),
      role: roleFor(node),
      name: accessibleNameFor(node).slice(0, 200),
      elementHtml: elementStartTagFor(node),
      matchCount: target.matchCount,
      visibleMatchCount: target.visibleMatchCount,
      box,
      point: pointForBox(box),
    }
  }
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
      case 'isEnabled':
        return first ? !isDisabled(first) : false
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
        return performLocatorPrep(descriptor, {
          checkHitTarget: true,
          focus: action === 'clickPrep' || action === 'dblclickPrep',
          force: payload.force === true,
          requireEnabled: true,
          waitForStable: true,
        })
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
      case 'fill': {
        if (!first) return false
        const value = String(payload.value ?? '')
        if ('value' in first) {
          scrollNodeIntoViewIfNeeded(first)
          first.focus()
          ;(first as HTMLInputElement).value = value
          first.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
          first.dispatchEvent(new Event('change', { bubbles: true }))
          return performLocatorPrep(descriptor)
        }
        return false
      }
      case 'selectOption': {
        if (!first || first.tagName.toLowerCase() !== 'select') return false
        const select = first as HTMLSelectElement
        const value = String(payload.value ?? '')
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
      case 'check':
      case 'uncheck': {
        if (!first) return false
        const want = action === 'check'
        const ariaChecked = first.getAttribute('aria-checked')
        const current = ariaChecked !== null ? ariaChecked === 'true' : Boolean((first as HTMLInputElement).checked)
        if (current === want) return performLocatorPrep(descriptor)
        scrollNodeIntoViewIfNeeded(first)
        if (typeof first.focus === 'function') first.focus()
        first.click()
        return performLocatorPrep(descriptor)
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
  const observe = (maxTextChars = 4_000) => {
    const textLimit = Math.max(0, Math.min(Number(maxTextChars) || 4_000, 20_000))
    const controlSelector = [
      'a[href]',
      'button',
      'input',
      'textarea',
      'select',
      'summary',
      '[contenteditable="true"]',
      '[role="button"]',
      '[role="link"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="tab"]',
      '[role="textbox"]',
      '[role="searchbox"]',
      '[role="combobox"]',
      '[role="listbox"]',
      '[role="option"]',
      '[role="menu"]',
      '[role="menuitem"]',
      '[role="menuitemcheckbox"]',
      '[role="menuitemradio"]',
      '[role="slider"]',
      '[aria-haspopup]',
      '[aria-controls]',
    ].join(',')
    const controls = collectVisible(controlSelector, 160, controlFromNode)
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
    performLocatorAction,
    performLocatorPrep,
    resolveDomNodeRect,
    scrollDomNode,
    selectModernControlOption,
    viewport,
  }
}

export const HELPER_FACTORY_SOURCE = `(${browserPageHelperFactory.toString()})`
export const HELPER_INSTALL_SOURCE = `
(() => {
  const root = globalThis;
  if (!root.${SOL_HELPER_KEY}) {
    root.${SOL_HELPER_KEY} = (${browserPageHelperFactory.toString()})();
  }
})()
`
