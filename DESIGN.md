# Radius Browser Design System

This is the agent-facing source of truth for applying the Radius Browser brand in this repository.

Use `@inspector/brand` before inventing colors, type, logo placement, image prompts, or brand language.

## Where The Brand Lives

- `packages/brand/src/tokens.ts`: structured brandbook content for TypeScript, product code, and agents.
- `packages/brand/src/assets.ts`: typed asset catalog for logos, references, imagery homes, and material homes.
- `packages/brand/src/css/base.css`: shared CSS custom properties, semantic roles, type utilities, texture utilities, and logo mask helpers.
- `packages/brand/src/css/website.css`: website variable mapping.
- `packages/brand/src/css/radius.css`: narrow Radius brand accent aliases that do not override user-customizable browser surfaces.
- `packages/brand/src/assets/logos`: logo implementation assets and Figma PNG previews.
- `packages/brand/src/assets/references`: brandbook slide exports for imagery and brand-in-action context.
- `packages/brand/src/assets/imagery`: approved production imagery.
- `packages/brand/src/assets/materials`: approved reusable texture, mask, and material assets.
- `packages/brand/src/fonts`: shared font files.

Consumers should import the package instead of duplicating brand decisions:

```ts
import { radiusBrand } from "@inspector/brand";
```

```css
@import "@inspector/brand/css/base.css";
```

## Brand Essence

Radius should feel like an open and warm place to be: sun-drenched fields, skies from dawn to dusk, calm familiarity, and a product surface that reduces context shift instead of adding noise.

The system balances organic warmth with precise software utility. Product surfaces should stay clear, restrained, and useful; brand moments can be more editorial, tactile, and cinematic.

The brandbook's emotional register is specific: hot summer day, heat mirage, remembered childhood summer, nostalgic, tender, open, familiar, and home-like. Agents should use that as taste guidance when choosing imagery, writing short copy, or composing brand-owned surfaces.

## Color

The brand palette is:

| Token | Hex | Role |
| --- | --- | --- |
| White | `#FFFFFF` | Inverse marks, high-contrast dark surfaces, product chrome |
| Cream | `#FCFCF3` | Primary warm paper surface |
| Deep Night | `#191915` | Default text on light colors, deepest dark surface |
| Dirt | `#1E1D19` | Near-black earth tone |
| Charcoal | `#22201A` | Primary dark logo and structural UI tone |
| Forest | `#5F5B3E` | Grounding secondary color |
| Sand | `#C0AA88` | Warm support color and tactile texture |
| Sky | `#456D9A` | Primary accent, used as a highlight |

Sky is the primary accent, not the main product color. Use it to draw attention to active states, focus rings, selected items, and small brand highlights. Default to Deep Night text on light shades and White text on darker shades. Text over brand colors should meet WCAG AAA contrast wherever practical.

### Color Combinations

| Pairing | Use | Watchouts |
| --- | --- | --- |
| Cream / Deep Night | Default brand-owned light foundation for website sections, onboarding, editorial pages, and warm empty states | Do not push onto user-customizable browser chrome |
| White / Charcoal | Neutral product-adjacent surfaces, docs, cards, and dense UI where Cream reads too tinted | Add warmth through imagery, Sand, or Forest so it does not become generic SaaS white |
| Charcoal / White | Inverse brand moments, logo lockups, high-contrast hero/footer areas, and dark editorial sections | Do not add glossy effects or heavy shadows to the logo |
| Forest / Cream | Grounded secondary panels, pull quotes, and earth-toned brand moments | Validate contrast before using body copy |
| Sand / Deep Night | Tactile editorial surfaces, cardboard-inspired treatments, and warm dividers | Avoid large uninterrupted Sand fields without image or structure |
| Sky Accent | Small accents, active states, highlights, and short large labels after contrast checks | Do not use Sky as a dominant surface or normal body-text background |

## Typography

The brandbook defines these type roles:

| Role | Family | Weight | Size | Line height | Brandbook tracking | Code tracking |
| --- | --- | --- | --- | --- | --- | --- |
| H1 | Atelia | Regular | 80pt | 120% | -1 | 0 |
| H2 | DM Sans | Light | 60pt | 120% | -2 | 0 |
| H3 | DM Sans | Semibold | 40pt | 140% | -2 | 0 |
| Body | DM Sans | Regular | 24pt | 140% | -2 | 0 |
| Caption | DM Mono | Regular | 20pt | 140% | +4 | 0 |

Use DM Sans for product UI. Reserve Atelia for large display moments where the brand needs to speak. Use DM Mono only for metadata, small labels, annotations, and technical precision.

The Figma source uses tighter display tracking and wider caption tracking in static layouts. Code should keep letter spacing at `0` for robust product layouts unless a surface is explicitly brand-owned and text fit has been checked across mobile and desktop.

CSS exposes both sets of tracking tokens. Use `--radius-type-*-letter-spacing` for product-safe defaults and `--radius-type-*-brandbook-letter-spacing` only for brand-owned static/editorial layouts. The helper classes `.radius-type-*-brandbook-tracking` and the container attribute `data-radius-tracking="brandbook"` opt the standard type classes into the Figma values.

`@inspector/brand` includes the brand fonts from the supplied bundle: Atelia, DM Sans, and DM Mono. Keep new font additions scoped to weights the brandbook uses unless a product need calls for more. DM Mono Medium is included specifically for the Figma-derived wordmark.

## Logos

The logomark evokes a hot-summer heat mirage and a sun. It is the default brand mark when the brand is already known.

The desktop app icon uses the Radius logomark on a Sky-to-Dark gradient field. The source asset lives at `@inspector/brand/assets/icons/app-icon.png`; generated Electron build resources live in `radius/resources/build/icon.icns`, `radius/resources/build/icon.ico`, and `radius/resources/build/icon.png`; Radius renderer copies live at `radius/src/renderer/assets/brand/app-icon.png` and `radius/src/renderer/assets/brand/contentview-browser-logo.png`.

Use the app icon for operating-system surfaces, installers, app stores, release notes, Dock/taskbar contexts, high-level product identity, and the `ContentView` `browserLogo` value shown inside Chromium-owned browser pages. Pass the ContentView logo as an inline `data:` URL, not as a bundled renderer asset URL, because `chrome://` pages cannot reliably load the renderer's `file:` or Vite asset URL. Do not use it as a normal in-product logo replacement, page ornament, button icon, loading state, or general marketing lockup.

When Chrome-owned settings pages render their default product-logo resource (`chrome://theme/current-channel-logo`), Radius should replace only that product-logo image with the inline app icon. Do not broadly reskin Chrome settings surfaces; keep the replacement limited to the product-logo slot.

Use the plain logomark for Radius-owned internal page favicons, including `radius://chat` and `radius://editing-events`. This keeps tab favicons crisp and logo-like while Chromium-owned pages such as `chrome://downloads` can use the fuller app-icon treatment.

- Logomark minimum size: `32px`.
- Logomark clearspace: `1x` on all sides, where `x` is 50% of the mark width and height.
- Secondary logo minimum size: `150px`.
- Secondary logo clearspace: `1x`, where `x` is 50% of the center logomark.
- Secondary dot logo minimum size: `180px`.
- Secondary dot logo clearspace: `1x`, where `x` is 50% of the center logomark.
- Wordmark minimum size: `24px`.
- Wordmark clearspace: `1x`, where `x` is 50% of the logomark inside the wordmark.

The importable wordmark lives at `@inspector/brand/assets/logos/wordmark.svg`. It is derived from Figma node `2:1818` and embeds DM Mono Medium so it can render as a standalone SVG asset without relying on a consuming page's font loading.

The dotted alternate secondary logo lives at `@inspector/brand/assets/logos/secondary-logo-dot.svg`. It is derived from Figma node `2:3184` and uses `currentColor`, so brand-owned code can apply approved logo colorways without redrawing the mark.

Use the primary dark mark on light surfaces. Use the white mark on dark or earth-toned surfaces when contrast is accessible. Approved color layouts in the brandbook include white marks on Charcoal/Dirt, Sky `#456D9A`, Sand `#C0AA88`, and Olive `#8B855D` fields. Do not stretch, redraw, rotate, add effects to, or recompose the logo outside approved configurations.

### Logo Suite

| Asset | Use When | Avoid |
| --- | --- | --- |
| Logomark | Default brand mark when the Radius Browser name is already known | Do not use as the only identifier in low-context third-party placements |
| Secondary circular logo | Social avatars, seals, badges, stickers, and constrained square/round contexts | Do not use below `150px` or when ring text becomes decorative noise |
| Secondary dot logo | Larger social marks, stickers, campaign cards, and square brand-owned compositions | Do not use below `180px` or where the dots and rotated RADIUS labels become noise |
| Wordmark | Press kits, partner pages, banners, and low-context marketing placements | Do not make it the default in product chrome |
| Inverse versions | Charcoal, Dirt, earth-toned fields, dark imagery, and dark editorial sections | Do not place on busy or low-contrast image areas |

Logo misuse rules:

- Do not stretch, squeeze, rotate, redraw, or recompose any logo.
- Do not crop the heat-mirage rings or let page edges cut through the mark.
- Do not add shadows, gradients, outlines, glows, bevels, or glass effects to primary logo artwork.
- Do not recolor logos outside the brand palette unless the surface is explicitly user-theme-owned.
- Do not place dark marks on dark imagery or white marks on pale imagery without a contrast-protecting field.
- Do not use the secondary circular logo so small that its ring text is unreadable.
- Do not use the dotted secondary logo so small that the dots and rotated RADIUS labels become noise.
- Do not use the logomark as a generic bullet, loading spinner, or repeated wallpaper pattern.

## Imagery

Imagery should show open landscapes, sun-drenched fields, and skies that make the product feel like home. The mood is warm and familiar, with tones ranging from dawn to dusk. Images should make Radius feel like an open, warm place to be, not an abstract technology layer.

Prefer fields, horizon lines, open skies, trees and woods, coastlines, bridges, paths, and quiet natural spaces when they preserve openness and warmth. Use real, readable subjects and emotional weather: sunlight through trees, haze over grass, early morning mist, late-day glow, soft dusk, and familiar outdoor stillness.

Avoid cold corporate cityscapes, cramped interiors, abstract stock atmospheres, generic SaaS gradients, overly polished tourism images, harsh midday contrast, neon tech lighting, and imagery that feels anonymous instead of familiar.

The imagery aesthetic DNA is: 35mm film, Kodak Portra 400, fine grain, warm muted tones, soft natural light, gentle haze, slightly lifted shadows, subtle halation, editorial composition, painterly atmosphere, nostalgia, tenderness, and the warmth of a remembered childhood summer.

Generation prompt:

```text
A [shot type] of [subject/scene] at [time of day], [specific details - what's in the frame], [light behaviour]. Shot on 35mm film, Kodak Portra 400, fine grain, warm muted tones, soft natural light, gentle haze, slightly lifted shadows, subtle halation. Editorial composition, painterly atmosphere, nostalgic and tender mood, evoking the warmth of a remembered childhood summer.
```

When generating new imagery, use an approved existing image as visual reference whenever possible. Generate at the final aspect ratio and resolution for the use case.

Reference exports live in `packages/brand/src/assets/references` and are cataloged in `radiusBrandAssetLibrary`:

- `imagery/intro.png`: brand imagery mood and landscape direction.
- `imagery/generation.png`: generation prompt and example composition.
- `brand-in-action/poster.png`: poster/website-scale brand composition.
- `brand-in-action/social.png`: social/profile style composition.

These are taste references, not production website assets. For production imagery, use an approved image reference from the brandbook or asset library and generate at the final aspect ratio and resolution. Avoid cold-start generation when an approved reference can anchor the same aesthetic DNA.

## Brand Toolkit

### Logomark Containers

The organic form of the Radius logomark can become an image container for brand-owned editorial layouts. Instead of placing every image in a standard rectangle, imagery can sit inside the shape of the mark to tie the image directly back to the brand system.

Use this treatment only when the logomark is large enough for the contained image to read clearly. It works best as a supporting element within a layout, not as the focal point, and should be used sparingly so it retains impact.

### Logomark Graphic

The logomark can also be scaled up as a purely graphic device to add visual texture and depth to a layout. As a solid filled shape, it brings weight and presence and can anchor a composition or frame content.

As an outline, it becomes more restrained, adding structure without competing with other page elements. Solid and outline treatments can work on light and dark backgrounds, but they should stay within the brand color palette and should not become wallpaper, filler, or a repeated pattern.

Cardboard texture is for tactile editorial warmth, packaging-like surfaces, and brand-in-action compositions. Keep it subtle and avoid dense UI or low-contrast text on top.

Frosted glass can use the logomark shape, but only when image content behind it makes the effect legible. Do not use the frosted treatment on plain flat backgrounds.

### Ornaments

Brand ornaments are tactile ephemera for brand-owned storytelling. They include a wax stamp, postcard front, postcard back, and vintage letter in `@inspector/brand/assets/ornaments`.

Use them when a layout should feel physical, warm, personal, and remembered: launch moments, onboarding art, campaign cards, editorial website sections, announcement visuals, and brand storytelling scenes. Keep ornaments large enough to read as objects and pair them with restrained type, warm paper surfaces, and the approved imagery mood.

Use the wax stamp for premium, celebratory, or packaging-like moments. Use the postcard assets for travel, correspondence, onboarding, announcement, and campaign compositions. Use the vintage letter when a surface should feel archival, quiet, personal, and physical.

Do not use ornaments as replacement logos, app icons, buttons, status indicators, loading states, dense UI decoration, or backgrounds for small text. Do not scatter multiple ornaments as filler; one strong object is usually enough. Do not push ornament treatments onto user-customizable Radius surfaces.

## Brand In Action

The later brandbook slides show how the system behaves when composed:

- Poster-like hero compositions with a large image field, restrained type, and the logo as a quiet anchor.
- Social/profile lockups that pair the mark with short confident lines and plenty of negative space.
- Website moments that lead with imagery and a literal product promise rather than a decorative SaaS layout.
- Brand-owned cards or panels that use Cream, Sand, Forest, and Deep Night with Sky as a small point of attention.

Example lines from the brandbook include `One window. Every task.`, `One Window. Infinite Workflows.`, and `Built for everyone. Made for you.` Keep these lines short and declarative.

## Product Guidance

For Radius browser UI, keep the experience quiet, clear, and work-focused. Users can customize their browser theme, so the brand must not overwrite the surfaces they expect to own. Do not broadly remap chrome, panes, address bars, tabs, text roles, or borders to the brand palette.

Brand influence inside Radius should be opt-in and narrow:

- Use brand tokens for Radius-owned marketing, onboarding, empty states, release notes, illustrations, and editorial/internal pages.
- Use Sky only when no user/profile/theme accent exists.
- Preserve existing `--profile-color`, `--profile-loader-color`, `--theme-*`, `--pane-*`, `--address-bar-*`, and chrome variables unless a feature is explicitly brand-owned.
- Keep browser chrome neutral white/glass in the default theme; reserve Cream for brand-owned page/canvas moments.
- Prefer additive variables like `--radius-browser-brand-accent` over rewriting product theme variables.

The product should feel warm without becoming decorative, and customized themes should continue to feel like the user's browser.

For the website, allow more editorial rhythm: larger display type, image-led sections, warm paper surfaces, Sand/Forest support, and crisp Sky accents. Avoid generic blue SaaS styling.

For shared UI packages, expose brand variables and semantic roles. Do not bake one-off hex values into components when an existing `--radius-*` token fits.

## Voice

Use short, plain, confident lines:

- One window. Every task.
- One window. All workflows.
- One Window. Infinite Workflows.
- Radius Browser is everything you need, in one place.
- A browser to eliminate context shift.
- Built for everyone. Made for you.

Brand copy should feel like product truth, not campaign noise.

## Agent Rules

- Check `@inspector/brand` before inventing colors, typography, logo rules, imagery prompts, or voice.
- Keep Sky as an accent.
- Respect Radius user theme customization; do not overwrite browser chrome surfaces, panes, text roles, or borders with brand values.
- Use Cream and Deep Night as the default warm light-mode foundation only for brand-owned pages and editorial surfaces.
- Use the logo suite intentionally: logomark by default, wordmark for low-context placements, secondary logo for circular/social contexts.
- Preserve the brandbook's original type tracking in documentation, but keep product CSS letter spacing at `0` unless a brand-owned layout has been verified.
- Use DM Sans for product UI.
- Reserve Atelia for display moments.
- Use DM Mono for labels, metadata, and technical context.
- Keep product surfaces functional and scannable.
- Use the imagery prompt for new brand visuals and prefer an approved visual reference.
- Preserve contrast and legibility over aesthetic fidelity.
