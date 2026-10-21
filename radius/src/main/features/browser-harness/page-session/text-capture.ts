import type { TextComparison } from '../text-comparison.ts'

export type ElementText = { innerText: string | null; textContent: string | null }

// This literal is shared by the injected helper and evidence collector. Keep it
// self-contained so bundlers cannot inject closure helpers into page code.
export const ELEMENT_TEXT_READER_SOURCE = `(node) => {
  const innerText = node.innerText;
  return { innerText: typeof innerText === 'string' ? innerText : null, textContent: node.textContent };
}`
export const readElementText = new Function(`return (${ELEMENT_TEXT_READER_SOURCE})`)() as (node: Element) => ElementText

export type SourceCell = { text: string; header: boolean; scope: string; rowSpan: number; colSpan: number; explicitHeaders?: boolean; placement?: LocatorSource['placement'] }
export type SourceTable = { caption: string; rows: SourceCell[][]; rowGroups?: Array<{ id: number; kind: string }> }
export type LocatorSource = {
  version: 1
  identity?: { documentToken: string; ref: string }
  comparison?: TextComparison
  url: string
  capturedAt: string
  text: string
  tables: SourceTable[]
  context: string
  notes: string[]
  complete: boolean
  rect: { x: number; y: number; width: number; height: number }
  viewport: { width: number; height: number }
  placement: 'outside viewport' | 'intersects viewport' | 'hidden'
}

// A self-contained page function, intentionally stored as source: bundlers must
// not inject closure helpers into the function sent to the isolated page world.
export const LOCATOR_SOURCE_SCRIPT = `(node) => {
  const doc = node.ownerDocument;
  const win = doc.defaultView;
  const texts = (${ELEMENT_TEXT_READER_SOURCE})(node);
  const rawText = texts.textContent || '';
  const rect = node.getBoundingClientRect();
  const viewport = { width: win.innerWidth, height: win.innerHeight };
  const placement = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return 'hidden';
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = win.getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return 'hidden';
    }
    return box.bottom <= 0 || box.right <= 0 || box.top >= viewport.height || box.left >= viewport.width ? 'outside viewport' : 'intersects viewport';
  };
  let complete = true;
  let remaining = 50000;
  let remainingCells = 500;
  const text = (value) => {
    const original = String(value || '').replace(/\\s+/g, ' ').trim();
    const result = original.slice(0, Math.min(remaining, 30000));
    if (result.length !== original.length) complete = false;
    remaining -= result.length;
    return result;
  };
  const closest = node.closest('table');
  const tables = closest ? [closest] : Array.from(node.querySelectorAll('table'));
  if (tables.length > 6) complete = false;
  const captured = tables.slice(0, 6).map((table) => {
    const rows = Array.from(table.rows);
    const groups = Array.from(table.children);
    const rowGroups = rows.slice(0, 100).map((row) => ({ id: groups.indexOf(row.parentElement), kind: row.parentElement.tagName.toLowerCase() }));
    if (rows.length > 100) complete = false;
    return { caption: text(table.caption?.textContent), rowGroups, rows: rows.slice(0, 100).map((row) => {
      const cells = Array.from(row.cells);
      if (cells.length > 50) complete = false;
      if (cells.length > remainingCells) complete = false;
      const selected = cells.slice(0, Math.min(50, remainingCells));
      remainingCells -= selected.length;
      return selected.map((cell) => ({ text: text(cell.textContent), header: cell.tagName === 'TH', scope: cell.getAttribute('scope') || '', rowSpan: cell.rowSpan, colSpan: cell.colSpan, ...(cell.hasAttribute('headers') ? { explicitHeaders: true } : {}), placement: placement(cell) }));
    }) };
  });
  const scope = closest ? (closest.closest('[role="tabpanel"],section,article') || closest.parentElement) : node;
  const noteNodes = Array.from(scope?.querySelectorAll('p,li,[role="note"]') || []).filter((el) => !el.closest('table'));
  if (noteNodes.length > 30) complete = false;
  const notes = noteNodes.slice(0, 30).map((el) => text(el.textContent)).filter(Boolean);
  const context = text(scope?.textContent);
  const capturedText = text(rawText);
  return { ...texts, evidence: { version: 1, url: doc.URL, capturedAt: new Date().toISOString(), text: capturedText, tables: captured, context, notes, complete,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, viewport,
    placement: placement(node)
  } };
}`

export type LocatorTextCapture = ElementText & { evidence?: LocatorSource }
export const captureLocatorSource = new Function(`return (${LOCATOR_SOURCE_SCRIPT})`)() as (node: Element) => LocatorTextCapture
