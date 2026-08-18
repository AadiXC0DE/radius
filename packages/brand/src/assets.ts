export const RADIUS_BRAND_ASSET_PACKAGE_ROOT = "@inspector/brand/assets";

export type RadiusBrandAssetFormat = "svg" | "png" | "directory";
export type RadiusBrandAssetIntent = "production" | "reference" | "library-home";
export type RadiusBrandAssetCategory =
  | "app-icon"
  | "logo"
  | "brand-reference"
  | "imagery-reference"
  | "brand-in-action-reference"
  | "imagery"
  | "material"
  | "ornament";

export interface RadiusBrandAsset {
  id: string;
  title: string;
  category: RadiusBrandAssetCategory;
  intent: RadiusBrandAssetIntent;
  format: RadiusBrandAssetFormat;
  packagePath: string;
  sourcePath: string;
  description: string;
  use: readonly string[];
  avoid: readonly string[];
  tags: readonly string[];
  figmaNodeId?: string;
}

export const radiusBrandIconAssets = {
  appIconPng: {
    id: "icon.app.png",
    title: "Radius App Icon PNG",
    category: "app-icon",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/icons/app-icon.png`,
    sourcePath: "packages/brand/src/assets/icons/app-icon.png",
    description:
      "1024px production source PNG for the Radius Browser desktop app icon, using the logomark on a Sky-to-Dark gradient field.",
    use: [
      "desktop app identity",
      "Dock and taskbar contexts",
      "installers",
      "app stores",
      "release notes",
      "Chromium-owned ContentView browserLogo surfaces",
    ],
    avoid: ["Do not use as a logo replacement, page ornament, button icon, loading state, or general marketing lockup."],
    tags: ["app-icon", "desktop", "launcher", "dock", "taskbar", "production"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandLogoAssets = {
  logomarkSvg: {
    id: "logo.logomark.svg",
    title: "Logomark SVG",
    category: "logo",
    intent: "production",
    format: "svg",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/logomark.svg`,
    sourcePath: "packages/brand/src/assets/logos/logomark.svg",
    figmaNodeId: "2:4082",
    description: "Code-friendly vector logomark. Uses currentColor so product code can color it with CSS.",
    use: ["favicons", "small product marks", "brand-owned UI details", "masking and single-color logo placement"],
    avoid: ["Do not stretch, rotate, add effects, crop the rings, or use as a repeated pattern."],
    tags: ["logo", "mark", "svg", "currentColor", "production"],
  },
  logomarkPng: {
    id: "logo.logomark.png",
    title: "Logomark PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/logomark.png`,
    sourcePath: "packages/brand/src/assets/logos/logomark.png",
    figmaNodeId: "2:4082",
    description: "Exact Figma PNG export of the primary Radius logomark for preview and non-vector contexts.",
    use: ["previews", "docs", "non-vector contexts", "agent visual references"],
    avoid: ["Prefer the SVG in product UI when color, scale, or crisp rendering matter."],
    tags: ["logo", "mark", "png", "preview"],
  },
  logomarkOnWhitePng: {
    id: "logo.logomarkOnWhite.png",
    title: "Logomark on White PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/logomark-on-white.png`,
    sourcePath: "packages/brand/src/assets/logos/logomark-on-white.png",
    description: "White Radius logomark raster export prepared for white-backed or masked brand compositions.",
    use: ["raster-only placements", "white-backed brand compositions", "docs", "visual references"],
    avoid: ["Prefer the SVG when product code needs dynamic color, masking, or crisp scaling."],
    tags: ["logo", "mark", "png", "white", "production"],
  },
  secondaryLogoPng: {
    id: "logo.secondary.png",
    title: "Secondary Logo PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/secondary-logo.png`,
    sourcePath: "packages/brand/src/assets/logos/secondary-logo.png",
    figmaNodeId: "2:1845",
    description: "Circular alternate logo expression for square, seal, sticker, and social-style placements.",
    use: ["social avatars", "badges", "stickers", "round or square placements"],
    avoid: ["Do not use below 150px or where the ring text becomes unreadable."],
    tags: ["logo", "secondary", "social", "badge", "png"],
  },
  roundLogoOnWhitePng: {
    id: "logo.roundOnWhite.png",
    title: "Round Logo on White PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/round-logo-on-white.png`,
    sourcePath: "packages/brand/src/assets/logos/round-logo-on-white.png",
    description: "White circular Radius Browser logo raster export prepared for white-backed square placements.",
    use: ["social avatars", "press kit previews", "badges", "round or square raster-only placements"],
    avoid: ["Do not use below 150px or where the ring text becomes unreadable."],
    tags: ["logo", "secondary", "round", "social", "badge", "png", "white", "production"],
  },
  secondaryLogoDotSvg: {
    id: "logo.secondaryDot.svg",
    title: "Secondary Dot Logo SVG",
    category: "logo",
    intent: "production",
    format: "svg",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/secondary-logo-dot.svg`,
    sourcePath: "packages/brand/src/assets/logos/secondary-logo-dot.svg",
    figmaNodeId: "2:3184",
    description:
      "Code-friendly vector export of the dotted alternate secondary logo from the brandbook logo suite.",
    use: ["social avatars", "stickers", "campaign marks", "brand-owned square placements"],
    avoid: ["Do not use below 180px or where the rotated RADIUS labels and dots become decorative noise."],
    tags: ["logo", "secondary", "dot", "social", "badge", "svg", "currentColor", "production"],
  },
  secondaryLogoDotPng: {
    id: "logo.secondaryDot.png",
    title: "Secondary Dot Logo PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/secondary-logo-dot.png`,
    sourcePath: "packages/brand/src/assets/logos/secondary-logo-dot.png",
    figmaNodeId: "2:3184",
    description: "Exact Figma PNG preview of the dotted alternate secondary logo.",
    use: ["previews", "docs", "non-vector contexts", "agent visual references"],
    avoid: ["Prefer the SVG when scale, crispness, or color control matter."],
    tags: ["logo", "secondary", "dot", "png", "preview"],
  },
  wordmarkSvg: {
    id: "logo.wordmark.svg",
    title: "Wordmark SVG",
    category: "logo",
    intent: "production",
    format: "svg",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/wordmark.svg`,
    sourcePath: "packages/brand/src/assets/logos/wordmark.svg",
    figmaNodeId: "2:1818",
    description:
      "Self-contained Figma-derived SVG wordmark with embedded DM Mono Medium data for exact importable rendering.",
    use: ["press kits", "partner pages", "low-context banners", "marketing headers", "brand-owned layouts"],
    avoid: ["Do not use as default browser chrome or recreate the letterforms with live product text."],
    tags: ["logo", "wordmark", "svg", "embedded-font", "production"],
  },
  wordmarkPng: {
    id: "logo.wordmark.png",
    title: "Wordmark PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/wordmark.png`,
    sourcePath: "packages/brand/src/assets/logos/wordmark.png",
    figmaNodeId: "2:1818",
    description: "Exact Figma PNG preview of the Radius Browser wordmark.",
    use: ["previews", "docs", "non-vector contexts", "agent visual references"],
    avoid: ["Prefer the SVG when scale, crispness, or color control matter."],
    tags: ["logo", "wordmark", "png", "preview"],
  },
  wordmarkDarkmodePng: {
    id: "logo.wordmarkDarkmode.png",
    title: "Wordmark Dark Mode PNG",
    category: "logo",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/logos/wordmark-darkmode.png`,
    sourcePath: "packages/brand/src/assets/logos/wordmark-darkmode.png",
    description: "White Radius Browser wordmark raster export for dark-mode and reversed logo placements.",
    use: ["dark-mode headers", "press kit previews", "partner pages", "raster-only reversed lockups"],
    avoid: ["Prefer the SVG when scale, crispness, or color control matter."],
    tags: ["logo", "wordmark", "png", "dark-mode", "reversed", "white", "production"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandImageryReferenceAssets = {
  intro: {
    id: "reference.imagery.intro",
    title: "Imagery Mood Reference",
    category: "imagery-reference",
    intent: "reference",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/references/imagery/intro.png`,
    sourcePath: "packages/brand/src/assets/references/imagery/intro.png",
    description: "Brandbook slide showing the open, warm, nostalgic landscape imagery direction.",
    use: ["agent context", "image generation taste calibration", "creative review", "mood reference"],
    avoid: ["Treat as reference material, not as final production website imagery."],
    tags: ["imagery", "reference", "landscape", "warm", "nostalgic", "brandbook"],
  },
  generation: {
    id: "reference.imagery.generation",
    title: "Imagery Generation Reference",
    category: "imagery-reference",
    intent: "reference",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/references/imagery/generation.png`,
    sourcePath: "packages/brand/src/assets/references/imagery/generation.png",
    description: "Brandbook slide with image-generation prompt structure and example composition.",
    use: ["image generation prompts", "agent context", "creative review", "prompt calibration"],
    avoid: ["Do not generate cold-start imagery when an approved visual reference can anchor the same direction."],
    tags: ["imagery", "reference", "generation", "prompt", "brandbook"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandInActionReferenceAssets = {
  poster: {
    id: "reference.brandInAction.poster",
    title: "Brand In Action Poster Reference",
    category: "brand-in-action-reference",
    intent: "reference",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/references/brand-in-action/poster.png`,
    sourcePath: "packages/brand/src/assets/references/brand-in-action/poster.png",
    description: "Poster and website-scale composition reference with image-led layout and restrained type.",
    use: ["website hero direction", "poster-style brand moments", "agent context", "layout taste calibration"],
    avoid: ["Do not copy as a template for dense product UI."],
    tags: ["brand-in-action", "poster", "website", "reference", "brandbook"],
  },
  social: {
    id: "reference.brandInAction.social",
    title: "Brand In Action Social Reference",
    category: "brand-in-action-reference",
    intent: "reference",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/references/brand-in-action/social.png`,
    sourcePath: "packages/brand/src/assets/references/brand-in-action/social.png",
    description: "Social and profile-style composition reference with mark, short line, and negative space.",
    use: ["social profile direction", "campaign cards", "agent context", "brand lockup calibration"],
    avoid: ["Do not use the circular logo so small that the ring text becomes decorative noise."],
    tags: ["brand-in-action", "social", "profile", "reference", "brandbook"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandOrnamentAssets = {
  waxStamp: {
    id: "ornament.waxStamp",
    title: "Radius Wax Stamp",
    category: "ornament",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/ornaments/wax-stamp.png`,
    sourcePath: "packages/brand/src/assets/ornaments/wax-stamp.png",
    description:
      "Tactile wax-stamp ornament with the Radius secondary mark, used for premium physical-feeling brand moments.",
    use: ["campaign cards", "launch moments", "editorial brand layouts", "packaging-like compositions"],
    avoid: ["Do not use as a logo replacement, app icon, button icon, loading state, or dense product UI decoration."],
    tags: ["ornament", "stamp", "wax", "tactile", "premium", "brand"],
  },
  postcardFront: {
    id: "ornament.postcardFront",
    title: "Radius Postcard Front",
    category: "ornament",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/ornaments/postcard-front.png`,
    sourcePath: "packages/brand/src/assets/ornaments/postcard-front.png",
    description:
      "Postcard front ornament using the logomark as an image-bearing graphic field on warm paper.",
    use: ["website editorial sections", "onboarding art", "campaign scenes", "brand-in-action compositions"],
    avoid: ["Do not place over dense UI, crop away the logomark structure, or treat as a generic content card."],
    tags: ["ornament", "postcard", "front", "logomark", "paper", "imagery"],
  },
  postcardBack: {
    id: "ornament.postcardBack",
    title: "Radius Postcard Back",
    category: "ornament",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/ornaments/postcard-back.png`,
    sourcePath: "packages/brand/src/assets/ornaments/postcard-back.png",
    description:
      "Postcard back ornament with warm paper, divided postcard structure, and subtle Radius atmosphere.",
    use: ["message cards", "empty state artwork", "campaign scenes", "editorial brand storytelling"],
    avoid: ["Do not use as a functional form background or put small body text over textured areas without contrast checks."],
    tags: ["ornament", "postcard", "back", "paper", "message", "editorial"],
  },
  vintageLetter: {
    id: "ornament.vintageLetter",
    title: "Vintage Letter",
    category: "ornament",
    intent: "production",
    format: "png",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/ornaments/vintage-letter.png`,
    sourcePath: "packages/brand/src/assets/ornaments/vintage-letter.png",
    description:
      "Vintage letter/envelope ornament for quiet, archival, tactile brand compositions.",
    use: ["editorial layouts", "announcement visuals", "onboarding art", "brand storytelling scenes"],
    avoid: ["Do not use behind browser chrome, controls, dense copy, or interactive content that requires crisp readability."],
    tags: ["ornament", "letter", "envelope", "paper", "archive", "tactile"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandLibraryHomes = {
  approvedImagery: {
    id: "library.imagery.approved",
    title: "Approved Production Imagery",
    category: "imagery",
    intent: "library-home",
    format: "directory",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/imagery`,
    sourcePath: "packages/brand/src/assets/imagery",
    description: "Home for approved, production-ready brand imagery once selected or generated.",
    use: ["website imagery", "onboarding visuals", "brand-owned editorial product moments"],
    avoid: ["Do not add unreviewed generated images here; keep rough references under references/."],
    tags: ["imagery", "production", "library-home"],
  },
  materials: {
    id: "library.materials",
    title: "Brand Materials",
    category: "material",
    intent: "library-home",
    format: "directory",
    packagePath: `${RADIUS_BRAND_ASSET_PACKAGE_ROOT}/materials`,
    sourcePath: "packages/brand/src/assets/materials",
    description: "Home for reusable material assets such as texture maps, masks, and cardboard/frosted-glass references.",
    use: ["brand-owned editorial surfaces", "website treatments", "approved texture assets"],
    avoid: ["Do not use material assets behind dense browser chrome or user-theme-owned surfaces."],
    tags: ["materials", "textures", "production", "library-home"],
  },
} as const satisfies Record<string, RadiusBrandAsset>;

export const radiusBrandAssetCollections = [
  {
    id: "app-icons",
    title: "App Icons",
    description: "Production app icon source assets for OS, installer, and release surfaces.",
    assets: Object.values(radiusBrandIconAssets),
  },
  {
    id: "logos",
    title: "Logo Suite",
    description: "Production logo assets for code, docs, marketing, and low-context brand placements.",
    assets: Object.values(radiusBrandLogoAssets),
  },
  {
    id: "imagery-references",
    title: "Imagery References",
    description: "Brandbook exports for the Radius imagery mood, generation prompts, and visual taste calibration.",
    assets: Object.values(radiusBrandImageryReferenceAssets),
  },
  {
    id: "brand-in-action-references",
    title: "Brand In Action References",
    description: "Brandbook exports that show how the logo, imagery, type, and palette combine in real compositions.",
    assets: Object.values(radiusBrandInActionReferenceAssets),
  },
  {
    id: "ornaments",
    title: "Brand Ornaments",
    description: "Production ephemera and tactile decorative assets for brand-owned editorial surfaces.",
    assets: Object.values(radiusBrandOrnamentAssets),
  },
  {
    id: "library-homes",
    title: "Future Production Asset Homes",
    description: "Stable homes for approved imagery and material assets as the brand system grows.",
    assets: Object.values(radiusBrandLibraryHomes),
  },
] as const;

export const radiusBrandAssetLibrary = {
  packageRoot: RADIUS_BRAND_ASSET_PACKAGE_ROOT,
  icons: radiusBrandIconAssets,
  logos: radiusBrandLogoAssets,
  ornaments: radiusBrandOrnamentAssets,
  references: {
    imagery: radiusBrandImageryReferenceAssets,
    brandInAction: radiusBrandInActionReferenceAssets,
  },
  homes: radiusBrandLibraryHomes,
  collections: radiusBrandAssetCollections,
} as const;

export type RadiusBrandAssetLibrary = typeof radiusBrandAssetLibrary;
