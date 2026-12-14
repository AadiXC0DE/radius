// Compile-time contract between the host preload object and `window.browserShell`.
// Checked by `pnpm typecheck:browser-shell-contract` (scripts/typecheck-browser-shell-contract.mjs).
//
// Internal pages get a different object from
// src/renderer/features/radius-core-surfaces/browser-shell-shim.ts. Where the two
// surfaces genuinely differ, the namespace is listed in HostOnlyShape and checked
// against its own host type instead of the merged global declaration.
import type { browserShell } from '@preload/lib/browser-shell'
import type { DialogPlaygroundHostApi } from '@shared/dialogs/playground'

type HostPreload = typeof browserShell

type HostOnlyShape = {
  dialogPlayground: DialogPlaygroundHostApi
}

type Declared = Omit<Window['browserShell'], keyof HostOnlyShape> & HostOnlyShape

type IsNever<T> = [T] extends [never] ? true : false

/** Namespaces whose preload value does not match the declaration. */
type Mismatched = {
  [K in keyof HostPreload & keyof Declared]: HostPreload[K] extends Declared[K] ? never : K
}[keyof HostPreload & keyof Declared]

/** Required declared members the preload does not provide. */
type MissingFromPreload = Exclude<
  { [K in keyof Declared]-?: undefined extends Declared[K] ? never : K }[keyof Declared],
  keyof HostPreload
>

/** Preload members (top level, or one level into a namespace) absent from the declaration. */
type Undeclared = {
  [K in keyof HostPreload]: K extends keyof Declared
    ? HostPreload[K] extends (...args: never[]) => unknown
      ? never
      : HostPreload[K] extends object
        ? `${K & string}.${Exclude<keyof HostPreload[K], keyof NonNullable<Declared[K]>> & string}`
        : never
    : K
}[keyof HostPreload]

// On failure the error names the offending keys.
export const noMismatchedNamespaces: IsNever<Mismatched> extends true ? true : Mismatched = true
export const noMissingMembers: IsNever<MissingFromPreload> extends true ? true : MissingFromPreload = true
export const noUndeclaredMembers: IsNever<Undeclared> extends true ? true : Undeclared = true
