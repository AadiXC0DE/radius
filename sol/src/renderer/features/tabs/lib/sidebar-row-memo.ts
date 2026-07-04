// Equality over the flat derived-state objects the sidebar row components
// build from (item, state). Values are primitives, references, or readonly
// arrays compared element-wise. Both sides must come from the same derive
// function, so the key sets are identical by construction.
export function sidebarRowDerivedStateEqual<T extends Record<string, unknown>>(
  left: T,
  right: T,
): boolean {
  for (const key of Object.keys(left)) {
    const leftValue = left[key]
    const rightValue = right[key]
    if (leftValue === rightValue) continue
    if (!Array.isArray(leftValue) || !Array.isArray(rightValue)) return false
    if (leftValue.length !== rightValue.length) return false
    for (let index = 0; index < leftValue.length; index++) {
      if (leftValue[index] !== rightValue[index]) return false
    }
  }
  return true
}
