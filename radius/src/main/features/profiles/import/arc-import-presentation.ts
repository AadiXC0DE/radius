// SPDX-License-Identifier: Apache-2.0
// Adapted from Ardia apps/browser/src/state/import/arcTheme.ts,
// Copyright 2026 Mantra Patel, Apache-2.0, commit
// 7680d16979b3df05ea568933516e5fe4bfdcd540 (see Ardia NOTICE).
// Radius adaptation: pure mapping to the existing Space look/icon contract,
// with explicit diagnostics for unsupported rendering semantics. No engine code.
import type { ProfileExtractorWarning } from '@inspector/profile-extractor'
import { parseSpaceLook, type SpaceLook } from '@shared/profiles/space-look'
import { parseSpaceIcon } from '@shared/profiles/spaces'

type Json = Record<string, unknown>
type Color = { r: number; g: number; b: number; a: number }
type Look = { colors: Color[]; intensity: number; grain: number; texture: string; basic: boolean; style?: string }
export interface ArcImportPresentationMapping {
  look?: SpaceLook
  icon?: string
  warnings: ProfileExtractorWarning[]
}
const obj = (v: unknown): Json | undefined => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Json : undefined
const payload = (v: unknown): unknown => obj(v)?._0
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const unit = (v: number): number => Math.max(0, Math.min(1, v))
const isMode = (v: unknown): v is 'light' | 'dark' => v === 'light' || v === 'dark'
const rgb = (value: unknown): Color | undefined => {
  const c = obj(value), r = num(c?.red), g = num(c?.green), b = num(c?.blue)
  return r === undefined || g === undefined || b === undefined ? undefined : { r, g, b, a: num(c?.alpha) ?? 1 }
}
const hex = (c: Color): string => '#' + [c.r, c.g, c.b].map(n => Math.round(unit(n) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
function readLook(background: unknown): Look | undefined {
  const kind = obj(payload(obj(obj(background)?.style)?.color))
  const gradient = obj(payload(kind?.blendedGradient)), single = obj(payload(kind?.blendedSingleColor)), basic = obj(payload(kind?.basicColor))
  const config = gradient ?? single ?? basic
  if (!config) return undefined
  let colors: Color[]
  if (gradient) {
    const base = (Array.isArray(gradient.baseColors) ? gradient.baseColors.slice(0, 2) : []).map(rgb).filter((c): c is Color => !!c)
    const overlays = (Array.isArray(gradient.overlayColors) ? gradient.overlayColors.slice(0, 2) : []).map(rgb).filter((c): c is Color => !!c)
    const third = overlays[1]
    const first = base[0]
    colors = third && first ? [...(base.length === 1 ? [first, first] : base), third] : base
  } else { const c = rgb(config.color); colors = c ? [c] : [] }
  if (!colors.length) return undefined
  const modifiers = obj(config.modifiers)
  return { colors, intensity: num(modifiers?.intensityFactor) ?? 1, grain: basic ? 0 : num(modifiers?.noiseFactor) ?? 0,
    texture: typeof modifiers?.overlay === 'string' ? modifiers.overlay : 'grain', basic: !!basic,
    ...(typeof config.translucencyStyle === 'string' ? { style: config.translucencyStyle } : {}) }
}

/** Caller gates this on appearance/preferences consent and applies the returned patch. */
export function mapArcImportPresentation(presentation: unknown, options: { appearance?: 'light' | 'dark' } = {}): ArcImportPresentationMapping {
  const result: ArcImportPresentationMapping = { warnings: [] }
  const warn = (code: string, message: string): void => { result.warnings.push({ code: `arc_${code}`, message, browser: 'arc', surface: 'preferences', recoverable: true }) }
  const source = obj(presentation)
  if (!source || source.format !== 'arc-presentation-v1') { warn('unsupported_presentation', 'Expected arc-presentation-v1 metadata; no appearance applied.'); return result }
  if (source.emoji !== undefined) {
    const icon = parseSpaceIcon(source.emoji)
    if (icon !== null) result.icon = icon
    else warn('unsupported_icon', 'Arc emoji does not fit the Radius single-grapheme icon contract.')
  }
  if (result.icon === undefined && source.icon !== undefined) {
    const symbol = typeof source.icon === 'string' ? source.icon.startsWith('symbol:') ? source.icon : `symbol:${source.icon}` : source.icon
    const icon = parseSpaceIcon(symbol)
    if (icon !== null) { result.icon = icon; warn('symbol_unverified', 'Arc symbol name retained; availability in the installed macOS symbol set is not verified.') }
    else warn('unsupported_icon', 'Arc icon is not a supported Radius symbol or emoji.')
  }
  const theme = obj(source.theme), background = obj(theme?.background)
  const single = readLook(payload(background?.single)), based = obj(background?.appearanceBased)
  const light = single ?? readLook(based?.light), dark = single ? undefined : readLook(based?.dark)
  const appearance = obj(theme?.windowAppearance)
  const forced = payload(appearance?.single), modes = obj(appearance?.appearanceBased)
  const mode = isMode(forced) ? forced : isMode(modes?.light) && modes.light === modes?.dark ? modes.light : undefined
  if (theme?.windowAppearance !== undefined && !isMode(forced) && !(isMode(modes?.light) && isMode(modes?.dark))) warn('window_appearance_unsupported', 'Arc window appearance is unsupported; Radius will inherit its appearance where possible.')
  let selected = mode === 'dark' ? dark ?? light : mode === 'light' ? light ?? dark : options.appearance === 'dark' ? dark ?? light : light ?? dark
  let targetMode: SpaceLook['appearance'] = mode ?? (light && dark ? 'inherit' : isMode(selected?.style) ? selected.style : 'inherit')
  if (light && dark && !mode) warn('appearance_variants_unsupported', `Radius stores one palette per Space; ${options.appearance ?? 'light'} palette selected, both Arc variants remain in source metadata.`)
  if (source.theme !== undefined && !selected) warn('theme_mapping_unsupported', 'Arc theme background is unsupported; using available source RGB palette only.')
  if (!selected) {
    const candidates = Array.isArray(source.colors) && source.colors.length ? source.colors : typeof source.color === 'string' ? [source.color] : []
    const colors = candidates.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 3)
    if (colors.length) {
      if (candidates.length > 3) warn('palette_truncated', 'Radius Space looks support at most three colors; later colors remain in source metadata.')
      selected = { colors: colors.map(c => ({ r: parseInt(c.slice(1, 3), 16) / 255, g: parseInt(c.slice(3, 5), 16) / 255, b: parseInt(c.slice(5, 7), 16) / 255, a: 1 })), intensity: 1, grain: 0, texture: 'grain', basic: true }
      targetMode = mode ?? 'inherit'
    } else if (source.color !== undefined || source.colors !== undefined) warn('invalid_palette', 'Arc palette has no valid RGB hex colors.')
  }
  if (!selected) return result
  if (selected.colors.some(c => c.a !== 1 || [c.r, c.g, c.b].some(n => n < 0 || n > 1))) warn('color_range_approximated', 'Radius stores opaque sRGB hex colors; alpha and extended-range components were clamped.')
  if (selected.intensity !== 1) warn('theme_intensity_unsupported', 'Arc intensity has no exact Radius Space setting; preserved only in source metadata.')
  if (selected.texture !== 'grain') warn('theme_texture_unsupported', `Arc texture ${selected.texture} has no Radius equivalent; grain used.`)
  if (selected.grain !== unit(selected.grain)) warn('theme_grain_clamped', 'Arc noise was clamped to the Radius 0–1 grain range.')
  if (!selected.basic || selected.colors.length > 1) warn('theme_rendering_approximated', 'Arc blended gradients/translucency use a different renderer; colors, grain and mode mapped with deterministic Radius stop positions, not pixel-identical rendering.')
  const positions = selected.colors.length === 1 ? [[0.38, 0.25]] : [[0.2, 0.2], [0.8, 0.8], [0.8, 0.2]]
  const look: SpaceLook = { appearance: targetMode, colors: selected.colors.map((c, i) => ({ hex: hex(c), x: positions[i]?.[0] ?? 0.38, y: positions[i]?.[1] ?? 0.25 })),
    glass: !selected.basic, transparency: selected.basic ? 0 : 1, grain: unit(selected.grain), shiftWithTabs: false, takeSiteColor: false, drawings: 'none' }
  const valid = parseSpaceLook(look)
  if (valid) result.look = valid
  else warn('invalid_mapped_look', 'Mapped Arc appearance was rejected by the Radius Space validator.')
  return result
}
