/**
 * Scripts that read a page from inside the page.
 *
 * `buildPageReadScript` walks the live DOM of the page's main content and
 * returns markdown, so the page's HTML never crosses a process boundary and
 * nothing has to parse it afterwards. `buildPageFingerprintScript` does the
 * same walk and returns only a hash of the result, so a caller holding an
 * earlier read can tell whether it is still what the page would give now,
 * without the content being sent again.
 *
 * Both are plain script source: they are evaluated in the page with
 * `executeJavaScript`, so they must not reference anything outside
 * themselves. Keep them free of backticks and `${`.
 */

import type { LinkStyle } from './content-fetch-models'

export const PAGE_READ_RESULT_VERSION = 1

/** Markdown longer than this is cut. The chat prompt keeps far less. */
export const DEFAULT_PAGE_READ_MAX_CHARS = 200_000

/** How long a read waits for a document that is still being parsed. */
export const DEFAULT_PAGE_READ_WAIT_FOR_DOM_MS = 3_000

export interface PageReadParams {
  /**
   * Content containers a site rule names, tried in order. CSS selectors, or
   * the `//tag` and `//*[@attr='value']` XPath forms the scraping rules use.
   * The first match with enough text wins, however small a part of the page
   * it is: a rule can target a single card on purpose.
   */
  selectors: readonly string[]
  /**
   * Generic landmarks (`main`, `article`, ...) tried after `selectors`. A
   * landmark is only taken when it holds a real share of the page's text;
   * the first `article` on a front page is one teaser, not the content.
   * Without a match the whole body is read.
   */
  landmarkSelectors: readonly string[]
  linkStyle: LinkStyle
  maxChars: number
  waitForDomMs: number
}

/** The parameters that decide what a read contains. */
export type PageReadShape = Omit<PageReadParams, 'waitForDomMs'>

export interface PageReadResult {
  version: typeof PAGE_READ_RESULT_VERSION
  /** The document's own URL, which can differ from the tab's last known one. */
  url: string
  title: string
  /** `document.readyState` when the DOM was read. */
  readyState: string
  markdown: string
  /** True when the markdown was cut at `maxChars`. */
  truncated: boolean
  matchedSelector?: string
  /**
   * Hash of the title and markdown. A later fingerprint probe with the same
   * parameters returns the same value exactly when a read would return the
   * same content.
   */
  fingerprint: string
}

export interface PageFingerprintResult {
  version: typeof PAGE_READ_RESULT_VERSION
  url: string
  readyState: string
  fingerprint: string
}

const PAGE_READ_FUNCTION = String.raw`async function (params) {
  var MIN_SELECTOR_CHARS = 100;
  var MIN_LANDMARK_SHARE = 0.25;
  var DROP = { script: 1, style: 1, noscript: 1, svg: 1, canvas: 1, template: 1, iframe: 1, object: 1, video: 1, audio: 1, head: 1 };
  var INLINE = { a: 1, b: 1, strong: 1, i: 1, em: 1, code: 1, span: 1, small: 1, sub: 1, sup: 1, mark: 1, br: 1, wbr: 1, time: 1, cite: 1, q: 1, kbd: 1, samp: 1, 'var': 1, ins: 1, del: 1, s: 1, u: 1, img: 1, abbr: 1, dfn: 1, bdi: 1, bdo: 1, data: 1, big: 1, tt: 1, strike: 1, font: 1, nobr: 1, label: 1 };
  var HEADING = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };
  var CHROME_TAG = { nav: 1, aside: 1 };
  var CHROME_ROLE = { navigation: 1, banner: 1, contentinfo: 1, complementary: 1, search: 1 };
  var SECTIONING = 'article, section, main, [role=main], [role=article]';
  if (document.readyState === 'loading' && params.waitForDomMs > 0) {
    await new Promise(function (resolve) {
      var timer = setTimeout(resolve, params.waitForDomMs);
      document.addEventListener('DOMContentLoaded', function () { clearTimeout(timer); resolve(); }, { once: true });
    });
  }

  var result = {
    version: 1,
    url: String(location.href),
    title: String(document.title || ''),
    readyState: String(document.readyState),
    markdown: '',
    truncated: false,
    fingerprint: ''
  };
  // The fingerprint is taken from what was read, so anything that changes a
  // read (text, what is shown, shadow content, a link) changes it too.
  function finish(markdown) {
    var text = result.title + '\n' + markdown;
    var hash = 2166136261;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    result.fingerprint = text.length + ':' + (hash >>> 0).toString(16);
    if (params.fingerprintOnly) {
      return { version: 1, url: result.url, readyState: result.readyState, fingerprint: result.fingerprint };
    }
    result.markdown = markdown;
    return result;
  }
  if (!document.body) return finish('');

  function tagOf(node) { return node.nodeType === 1 ? String(node.localName || '').toLowerCase() : ''; }
  function isText(node) { return node.nodeType === 3; }
  // Menus, site headers and footers, and sidebars: on screen, but not what
  // the page is about. A header or footer inside an article belongs to it.
  function isPageChrome(node, tag) {
    if (CHROME_TAG[tag] === 1) return true;
    var role = node.getAttribute('role');
    if (role && CHROME_ROLE[role] === 1) return true;
    if (tag !== 'header' && tag !== 'footer') return false;
    var parent = node.parentElement;
    return !(parent && parent.closest(SECTIONING));
  }
  // Collapsed menus, closed dialogs and the like are in the DOM but are not
  // on the page the user is looking at.
  function notRendered(node, tag) {
    if (INLINE[tag] === 1 || typeof node.checkVisibility !== 'function') return false;
    if (node.checkVisibility()) return false;
    // A display: contents wrapper has no box of its own, yet its children are
    // on the page.
    return getComputedStyle(node).display !== 'contents';
  }
  function skipped(node) {
    if (node.nodeType !== 1) return !isText(node);
    var tag = tagOf(node);
    if (DROP[tag] === 1 || node.hasAttribute('hidden')) return true;
    return isPageChrome(node, tag) || notRendered(node, tag);
  }
  // Children as rendered: a shadow host shows its shadow tree, and a slot
  // shows the nodes assigned to it.
  function childrenOf(node) {
    if (node.nodeType !== 1) return [];
    if (node.shadowRoot) return node.shadowRoot.childNodes;
    if (tagOf(node) === 'slot' && typeof node.assignedNodes === 'function') {
      var assigned = node.assignedNodes({ flatten: true });
      if (assigned.length > 0) return assigned;
    }
    return node.childNodes;
  }
  function isInlineNode(node) { return isText(node) || INLINE[tagOf(node)] === 1; }

  function textLength(element) {
    var text = element.innerText;
    if (typeof text !== 'string') text = element.textContent || '';
    return text.trim().length;
  }
  function find(selector) {
    try {
      if (selector.indexOf('//') === 0) {
        return document.evaluate(selector, document, null, 9, null).singleNodeValue;
      }
      return document.querySelector(selector);
    } catch (error) {
      return null;
    }
  }

  var target = null;
  var best = null;
  for (var s = 0; s < params.selectors.length; s += 1) {
    var found = find(params.selectors[s]);
    if (!found || found.nodeType !== 1) continue;
    var length = textLength(found);
    if (length >= MIN_SELECTOR_CHARS) {
      target = found;
      result.matchedSelector = params.selectors[s];
      break;
    }
    if (!best || length > best.length) best = { element: found, selector: params.selectors[s], length: length };
  }
  var bodyLength = target ? 0 : textLength(document.body);
  for (var m = 0; !target && m < params.landmarkSelectors.length; m += 1) {
    var landmark = find(params.landmarkSelectors[m]);
    if (!landmark || landmark.nodeType !== 1) continue;
    var landmarkLength = textLength(landmark);
    if (landmarkLength >= MIN_SELECTOR_CHARS && landmarkLength >= bodyLength * MIN_LANDMARK_SHARE) {
      target = landmark;
      result.matchedSelector = params.landmarkSelectors[m];
    } else if (!best || landmarkLength > best.length) {
      best = { element: landmark, selector: params.landmarkSelectors[m], length: landmarkLength };
    }
  }
  // A container with almost no text is only the answer when the page has
  // almost no text either, such as a page that is a single widget.
  if (!target && best && bodyLength < MIN_SELECTOR_CHARS) {
    target = best.element;
    result.matchedSelector = best.selector;
  }
  if (!target) target = document.body;

  var state = { out: [], used: 0, refs: [], listDepth: 0, codeDepth: 0, full: false };
  // The budget is spent where text is produced, so it also stops the walk
  // inside one very large list, table or paragraph.
  function spend(text) {
    var remaining = params.maxChars - state.used;
    // One text node can be larger than the whole budget (a log in a <pre>).
    if (text.length > remaining) text = text.slice(0, Math.max(remaining, 0));
    state.used += text.length;
    if (state.used >= params.maxChars) state.full = true;
    return text;
  }
  function push(st, text) {
    st.out.push(text);
  }
  function appendBlock(st, text) {
    if (!text.trim()) return;
    if (st.out.length > 0) {
      var tail = st.out[st.out.length - 1];
      if (tail.charAt(tail.length - 1) !== '\n') push(st, '\n');
      push(st, '\n');
    }
    push(st, text.replace(/\s+$/, ''));
  }
  function refIndex(url, title) {
    for (var r = 0; r < state.refs.length; r += 1) {
      if (state.refs[r].url === url) return state.refs[r].index;
    }
    state.refs.push({ index: state.refs.length + 1, url: url, title: title });
    return state.refs.length;
  }
  function titleSuffix(node) {
    var title = node.getAttribute('title');
    return title ? ' "' + title.replace(/"/g, '\\"') + '"' : '';
  }
  function linkTarget(node) {
    var raw = (node.getAttribute('href') || '').trim();
    if (!raw || /^(javascript|data|blob|vbscript):/i.test(raw)) return '';
    var resolved = typeof node.href === 'string' ? node.href : '';
    return resolved || raw;
  }
  function inlineChildren(node) {
    var children = childrenOf(node);
    var text = '';
    for (var c = 0; c < children.length && !state.full; c += 1) text += inlineString(children[c]);
    return text;
  }
  function inlineString(node) {
    if (isText(node)) {
      var value = node.nodeValue || '';
      return spend(state.codeDepth > 0 ? value : value.replace(/\s+/g, ' '));
    }
    if (skipped(node)) return '';
    switch (tagOf(node)) {
      case 'br': return state.codeDepth > 0 ? '\n' : '  \n';
      case 'wbr': return '';
      case 'strong': case 'b': return '**' + inlineChildren(node) + '**';
      case 'em': case 'i': return '*' + inlineChildren(node) + '*';
      case 'code':
        if (state.codeDepth > 0) return inlineChildren(node);
        return String.fromCharCode(96) + inlineChildren(node) + String.fromCharCode(96);
      case 'kbd': case 'samp': case 'var':
        return String.fromCharCode(96) + inlineChildren(node) + String.fromCharCode(96);
      case 'del': case 's': return '~~' + inlineChildren(node) + '~~';
      case 'a': {
        var href = linkTarget(node);
        var label = inlineChildren(node).trim();
        if (params.linkStyle === 'text') return label;
        if (!label) label = href;
        if (!href) return label;
        if (params.linkStyle === 'reference') {
          return '[' + label + '][' + refIndex(href, node.getAttribute('title') || undefined) + ']';
        }
        return '[' + label + '](' + href + titleSuffix(node) + ')';
      }
      // The address of an image tells a reader nothing; its description can.
      case 'img': return node.getAttribute('alt') || '';
      default: return inlineChildren(node);
    }
  }

  // Blocks that are re-indented as a whole (quotes, list items) render into
  // their own buffer first.
  function renderInto(node) {
    var scratch = { out: [] };
    blocksOf(node, scratch);
    return scratch.out.join('').trim();
  }
  function renderTable(node) {
    var rows = [];
    var header = null;
    function cellsOf(row) {
      var cells = [];
      var children = childrenOf(row);
      for (var c = 0; c < children.length && !state.full; c += 1) {
        var tag = tagOf(children[c]);
        if (tag !== 'td' && tag !== 'th') continue;
        cells.push(inlineChildren(children[c]).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim());
      }
      return cells;
    }
    function hasHeaderCell(row) {
      var children = childrenOf(row);
      for (var c = 0; c < children.length; c += 1) if (tagOf(children[c]) === 'th') return true;
      return false;
    }
    function visitRow(row, isHeader) {
      var cells = cellsOf(row);
      if (cells.length === 0) return;
      if (isHeader && !header) header = cells; else rows.push(cells);
    }
    function visit(parent, inHead) {
      var children = childrenOf(parent);
      for (var c = 0; c < children.length && !state.full; c += 1) {
        var child = children[c];
        var tag = tagOf(child);
        if (!tag || skipped(child)) continue;
        if (tag === 'thead') visit(child, true);
        else if (tag === 'tr') visitRow(child, inHead || (!header && hasHeaderCell(child)));
        else visit(child, false);
      }
    }
    visit(node, false);
    if (!header && rows.length === 0) return '';
    var head = header || rows.shift() || [];
    if (head.length === 0) return '';
    var lines = ['| ' + head.join(' | ') + ' |', '| ' + head.map(function () { return '---'; }).join(' | ') + ' |'];
    for (var r = 0; r < rows.length; r += 1) {
      var row = rows[r].slice();
      while (row.length < head.length) row.push('');
      lines.push('| ' + row.join(' | ') + ' |');
    }
    return lines.join('\n');
  }

  function renderBlock(node, st) {
    if (state.full) return;
    if (isText(node)) {
      var text = node.nodeValue || '';
      if (text.trim()) push(st, spend(text.replace(/\s+/g, ' ')));
      return;
    }
    if (skipped(node)) return;
    var tag = tagOf(node);
    if (HEADING[tag]) {
      var heading = inlineChildren(node).trim();
      if (heading) appendBlock(st, '#'.repeat(HEADING[tag]) + ' ' + heading);
      return;
    }
    switch (tag) {
      case 'pre': {
        var code = node.querySelector ? node.querySelector('code') : null;
        var classes = ((code && code.getAttribute('class')) || node.getAttribute('class') || '').trim();
        var language = /(?:^|\s)(?:lang|language)-([\w-]+)/.exec(classes);
        var fence = String.fromCharCode(96, 96, 96);
        state.codeDepth += 1;
        var body = inlineChildren(node).replace(/\n+$/, '');
        state.codeDepth -= 1;
        appendBlock(st, fence + (language ? language[1] : '') + '\n' + body + '\n' + fence);
        return;
      }
      case 'blockquote': {
        var quoted = renderInto(node).split('\n').map(function (line) { return ('> ' + line).replace(/\s+$/, ''); }).join('\n');
        if (quoted.trim()) appendBlock(st, quoted);
        return;
      }
      case 'hr':
        appendBlock(st, '---');
        return;
      case 'ul':
      case 'ol': {
        var indent = '  '.repeat(state.listDepth);
        state.listDepth += 1;
        var lines = [];
        var count = 0;
        var items = childrenOf(node);
        for (var c = 0; c < items.length && !state.full; c += 1) {
          if (tagOf(items[c]) !== 'li' || skipped(items[c])) continue;
          var item = renderInto(items[c]);
          if (!item) continue;
          count += 1;
          var marker = tag === 'ol' ? count + '.' : '-';
          var continuation = ' '.repeat(marker.length + 1);
          var parts = item.split('\n');
          lines.push(indent + marker + ' ' + parts[0]);
          for (var p = 1; p < parts.length; p += 1) {
            if (parts[p] === '') lines.push('');
            else if (/^\s/.test(parts[p])) lines.push(indent + parts[p]);
            else lines.push(indent + continuation + parts[p]);
          }
        }
        state.listDepth -= 1;
        if (lines.length) appendBlock(st, lines.join('\n'));
        return;
      }
      case 'table': {
        var table = renderTable(node);
        if (table) appendBlock(st, table);
        return;
      }
      case 'input': case 'textarea': case 'select':
        return;
      default:
        break;
    }
    var children = childrenOf(node);
    var allInline = true;
    for (var k = 0; k < children.length; k += 1) {
      if (!isInlineNode(children[k]) && !skipped(children[k])) { allInline = false; break; }
    }
    if (allInline) {
      var inline = inlineChildren(node).trim();
      if (inline) appendBlock(st, inline);
    } else {
      blocksOf(node, st);
    }
  }
  function blocksOf(node, st) {
    var children = childrenOf(node);
    var buffer = '';
    for (var c = 0; c < children.length; c += 1) {
      if (state.full) break;
      var child = children[c];
      // A comment or a dropped element inside a sentence does not end it.
      if (skipped(child)) continue;
      if (isInlineNode(child)) {
        buffer += inlineString(child);
      } else {
        if (buffer.trim()) appendBlock(st, buffer.trim());
        buffer = '';
        renderBlock(child, st);
      }
    }
    if (buffer.trim()) appendBlock(st, buffer.trim());
  }

  blocksOf(target, state);
  if (params.linkStyle === 'reference' && state.refs.length > 0) {
    appendBlock(state, state.refs.map(function (ref) {
      return '[' + ref.index + ']: ' + ref.url + (ref.title ? ' "' + ref.title + '"' : '');
    }).join('\n'));
  }
  var markdown = state.out.join('').trim().split('\n').map(function (line) {
    return line.replace(/[\t\f\v ]+$/, '');
  }).join('\n').replace(/\n{3,}/g, '\n\n');
  if (markdown.length > params.maxChars) {
    markdown = markdown.slice(0, params.maxChars);
    result.truncated = true;
  } else if (state.full) {
    result.truncated = true;
  }
  return finish(markdown);
}`

export function buildPageReadScript(params: PageReadParams): string {
  return `(${PAGE_READ_FUNCTION})(${JSON.stringify(params)})`
}

/**
 * The same read as `buildPageReadScript` with these parameters, returning
 * only its fingerprint. It does not wait for a document that is still
 * loading: the question is what the page holds now.
 */
export function buildPageFingerprintScript(shape: PageReadShape): string {
  return `(${PAGE_READ_FUNCTION})(${JSON.stringify({ ...shape, waitForDomMs: 0, fingerprintOnly: true })})`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parsePageReadResult(value: unknown): PageReadResult | null {
  if (!isRecord(value) || value.version !== PAGE_READ_RESULT_VERSION) return null
  if (typeof value.url !== 'string' || typeof value.markdown !== 'string') return null
  if (typeof value.fingerprint !== 'string' || typeof value.readyState !== 'string') return null
  return {
    version: PAGE_READ_RESULT_VERSION,
    url: value.url,
    title: typeof value.title === 'string' ? value.title : '',
    readyState: value.readyState,
    markdown: value.markdown,
    truncated: value.truncated === true,
    ...(typeof value.matchedSelector === 'string' ? { matchedSelector: value.matchedSelector } : {}),
    fingerprint: value.fingerprint,
  }
}

export function parsePageFingerprintResult(value: unknown): PageFingerprintResult | null {
  if (!isRecord(value) || value.version !== PAGE_READ_RESULT_VERSION) return null
  if (typeof value.url !== 'string' || typeof value.fingerprint !== 'string') return null
  return {
    version: PAGE_READ_RESULT_VERSION,
    url: value.url,
    readyState: typeof value.readyState === 'string' ? value.readyState : '',
    fingerprint: value.fingerprint,
  }
}
