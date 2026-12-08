# @inspector/brand

Shared Radius Browser brand primitives for the monorepo.

Use this package when a product, website page, shared component, or agent needs brand decisions:

```ts
import { radiusBrand } from "@inspector/brand";
```

```css
@import "@inspector/brand/css/base.css";
```

Package contents:

- `src/tokens.ts` is the structured brandbook for agents and code.
- `src/assets.ts` is the typed asset catalog for logos, references, imagery homes, and material homes.
- `src/css/base.css` exposes colors, semantic tokens, type roles, texture utilities, and logo masks.
- `src/css/website.css` maps the brand onto the existing website variables.
- `src/css/radius.css` exposes narrow Radius brand accent aliases without overriding user-customizable browser surfaces.
- `src/assets/logos` contains the eight current Figma logo variants, matching PNG previews, and code-friendly primary aliases.
- `src/assets/icons/app-icon.png` is the production Cobalt Enamel app icon, generated from `radius/assets/app-icons/masters/cobalt.svg` in the repository. The previous Icon Composer source remains for historical reference.
- `src/assets/references` contains brandbook slide exports for imagery and brand-in-action context.
- `src/assets/imagery` is the home for approved production imagery as it is selected.
- `src/assets/materials` is the home for reusable texture, mask, and material assets.
- `src/fonts` is the shared font home.

Font note: Atelia, DM Sans, and DM Mono are included from the brand font bundle. Keep additions to the weights the brandbook actually uses unless a product need calls for more.

Use the asset catalog when an agent or product needs to choose the right file:

```ts
import { radiusBrandAssetLibrary } from "@inspector/brand/assets";

const logomark = radiusBrandAssetLibrary.logos.logomarkSvg.packagePath;
```

Use raw asset subpaths when a bundler needs the file itself:

```ts
import logomarkUrl from "@inspector/brand/assets/logos/logomark.svg";
import wordmarkUrl from "@inspector/brand/assets/logos/wordmark.svg";
```
