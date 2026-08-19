// Public surface for the shared renderer hooks.
//
// Conventions:
//   - Side-effect hooks (DOM mutation, subscription) return `void`.
//   - State-bearing hooks return either `readonly [value, setter]` or
//     `{ data, action }` objects so callers can destructure with stable
//     names.
//   - Hooks that capture a callback should park it via `useLatestRef`
//     (assigned during render) rather than via a `useEffect` mirror.

export { useColResizeCursor } from './use-col-resize-cursor'
export {
  useAppearance,
  useDarkMode,
  normalizeThemePreference,
  nextThemePreferenceForToggle,
  resolveEffectiveTheme,
  type EffectiveTheme,
} from './use-appearance'
export { useDocumentPasteWithin } from './use-document-paste-within'
export { useDragHandle } from './use-drag-handle'
export { useDragOrClick } from './use-drag-or-click'
export { useLatestRef } from './use-latest-ref'
export { useLayoutDebug } from './use-layout-debug'
export {
  useNativeBoundsCompensation,
  type NativeBoundsCompensation,
} from './use-native-bounds-compensation'
export { useTimedFlag, type TimedFlag } from './use-timed-flag'
export { useUnmountCallback } from './use-unmount-callback'
