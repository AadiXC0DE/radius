export function setRefMapValue<Key, Element extends HTMLElement>(
  map: Map<Key, Element>,
  key: Key,
  element: Element | null,
) {
  if (element) {
    map.set(key, element)
  } else {
    map.delete(key)
  }
}
