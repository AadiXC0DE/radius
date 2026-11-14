import {
  radiusBrandAssetLibrary,
  radiusBrandIconAssets,
  radiusBrandImageryReferenceAssets,
  radiusBrandInActionReferenceAssets,
  radiusBrandLogoAssets,
  radiusBrandOrnamentAssets,
} from "./assets";

export const RADIUS_BRAND_FIGMA_URL =
  "https://www.figma.com/design/EXAMPLE_FIGMA_KEY_1/Sol-Browser?node-id=0-1&p=f&t=example";

export const RADIUS_BRAND_SOURCE_DATE = "2026-05-21";

export const RADIUS_LOGO_FIGMA_URL =
  "https://www.figma.com/design/EXAMPLE_FIGMA_KEY_2/Sol-Web---Product-Design?node-id=1849-19&p=f";

export const RADIUS_LOGO_SOURCE_DATE = "2026-08-22";

export const radiusBrandColors = {
  white: {
    name: "White",
    hex: "#FFFFFF",
    rgb: [255, 255, 255],
    hsl: "0 0% 100%",
    usage: "Pure neutral for inverse marks, high-contrast dark surfaces, and product chrome.",
  },
  cream: {
    name: "Cream",
    hex: "#FCFCF3",
    rgb: [252, 252, 243],
    hsl: "60 60% 97%",
    usage: "Primary paper surface. Use instead of stark white when the experience should feel warm.",
  },
  deepNight: {
    name: "Deep Night",
    hex: "#191915",
    rgb: [25, 25, 21],
    hsl: "60 9% 9%",
    usage: "Default text on lighter shades and the deepest brand surface.",
  },
  dirt: {
    name: "Dirt",
    hex: "#1E1D19",
    rgb: [30, 29, 25],
    hsl: "48 9% 11%",
    usage: "Near-black earth tone for subdued UI surfaces and dark mode depth.",
  },
  charcoal: {
    name: "Charcoal",
    hex: "#22201A",
    rgb: [34, 32, 26],
    hsl: "45 13% 12%",
    usage: "Primary dark logo and structural UI tone.",
  },
  forest: {
    name: "Forest",
    hex: "#5F5B3E",
    rgb: [95, 91, 62],
    hsl: "53 21% 31%",
    usage: "Grounding secondary color for rules, panels, and earth-toned accents.",
  },
  sand: {
    name: "Sand",
    hex: "#C0AA88",
    rgb: [192, 170, 136],
    hsl: "36 31% 64%",
    usage: "Warm support color for texture, editorial surfaces, and soft separators.",
  },
  sky: {
    name: "Sky",
    hex: "#456D9A",
    rgb: [69, 109, 154],
    hsl: "212 38% 44%",
    usage: "Primary accent. Use as a highlight, not the main field color.",
  },
} as const;

export type RadiusBrandColorName = keyof typeof radiusBrandColors;

export const radiusBrandColorCombinations = [
  {
    name: "Cream / Deep Night",
    background: "cream",
    foreground: "deepNight",
    accents: ["sky", "sand", "forest"],
    use:
      "Default brand-owned light foundation for website sections, onboarding, editorial pages, and warm empty states.",
    avoid:
      "Do not push this onto user-customizable browser chrome or surfaces the user's theme owns.",
  },
  {
    name: "White / Charcoal",
    background: "white",
    foreground: "charcoal",
    accents: ["sky", "sand"],
    use:
      "Neutral product-adjacent surfaces, cards, docs, and dense UI where Cream would read too tinted.",
    avoid: "Avoid making the full website feel generic white SaaS; bring warmth through imagery, Sand, or Forest.",
  },
  {
    name: "Charcoal / White",
    background: "charcoal",
    foreground: "white",
    accents: ["sky", "sand"],
    use: "Inverse brand moments, logo lockups, high-contrast hero/footer areas, and dark editorial sections.",
    avoid: "Do not add heavy shadows or glossy effects to the logo on this pairing.",
  },
  {
    name: "Forest / Cream",
    background: "forest",
    foreground: "cream",
    accents: ["sand", "white"],
    use: "Grounded secondary panels, pull quotes, and earth-toned brand moments.",
    avoid: "Avoid low-contrast small text; validate contrast before using body copy.",
  },
  {
    name: "Sand / Deep Night",
    background: "sand",
    foreground: "deepNight",
    accents: ["forest", "sky"],
    use: "Tactile editorial surfaces, cardboard-inspired treatments, and warm dividers.",
    avoid: "Avoid large uninterrupted Sand fields without imagery or structural contrast.",
  },
  {
    name: "Sky Accent",
    background: "sky",
    foreground: "white",
    accents: ["cream", "deepNight"],
    use: "Small accents, active states, highlights, and short large labels after contrast checks.",
    avoid:
      "Do not use Sky as the dominant surface or for normal-size body text backgrounds; it is not the product's main color.",
  },
] as const;

export const radiusBrandTypography = {
  families: {
    display: "Atelia",
    sans: "DM Sans",
    mono: "DM Mono",
  },
  implementationRule:
    "The brandbook uses expressive tracking in static layouts. Product CSS should keep letter spacing at 0 unless the surface is explicitly brand-owned and text-fit has been verified.",
  roles: {
    h1: {
      family: "Atelia",
      weight: 400,
      sizePt: 80,
      lineHeight: "120%",
      brandbookLetterSpacing: -1,
      letterSpacing: 0,
      usage: "Primary page headings and hero moments. The biggest statement on the page.",
    },
    h2: {
      family: "DM Sans",
      weight: 300,
      sizePt: 60,
      lineHeight: "120%",
      brandbookLetterSpacing: -2,
      letterSpacing: 0,
      usage: "Subheadings that soften the hierarchy after the display voice.",
    },
    h3: {
      family: "DM Sans",
      weight: 600,
      sizePt: 40,
      lineHeight: "140%",
      brandbookLetterSpacing: -2,
      letterSpacing: 0,
      usage: "Supporting structure, section labels, and compact editorial headings.",
    },
    body: {
      family: "DM Sans",
      weight: 400,
      sizePt: 24,
      lineHeight: "140%",
      brandbookLetterSpacing: -2,
      letterSpacing: 0,
      usage: "Default long-form text, descriptions, and UI copy.",
    },
    caption: {
      family: "DM Mono",
      weight: 400,
      sizePt: 20,
      lineHeight: "140%",
      brandbookLetterSpacing: 4,
      letterSpacing: 0,
      usage: "Small labels, annotations, and technical precision.",
    },
  },
} as const;

export const radiusBrandLogos = {
  logomark: {
    nodeId: "1849:77",
    asset: radiusBrandLogoAssets.logomarkSvg.packagePath,
    preview: radiusBrandLogoAssets.logomarkPng.packagePath,
    minSizePx: 32,
    clearspace: "1x on all sides, where x is 50% of the logo width and height.",
    description:
      "The primary outline mark: four concentric mirage forms that also read as a sun or radiating field.",
  },
  secondaryLogo: {
    nodeId: "2:1845",
    preview: radiusBrandLogoAssets.secondaryLogoPng.packagePath,
    minSizePx: 150,
    clearspace: "1x on all sides, where x is 50% of the center logomark size.",
    description:
      "Circular alternate expression for placements where the horizontal lockup does not fit.",
  },
  secondaryDotLogo: {
    nodeId: "2:3184",
    asset: radiusBrandLogoAssets.secondaryLogoDotSvg.packagePath,
    preview: radiusBrandLogoAssets.secondaryLogoDotPng.packagePath,
    minSizePx: 180,
    clearspace: "1x on all sides, where x is 50% of the center logomark size.",
    description:
      "Dotted alternate secondary logo with four RADIUS labels around the mark. Use for larger square brand moments that can support the extra detail.",
  },
  wordmark: {
    nodeId: "1860:225",
    asset: radiusBrandLogoAssets.wordmarkSvg.packagePath,
    preview: radiusBrandLogoAssets.wordmarkPng.packagePath,
    minSizePx: 24,
    clearspace: "1x on all sides, where x is 50% of the logomark inside the wordmark.",
    typography: "The approved letterforms are converted to paths in the Figma export; do not recreate them with live text.",
    description:
      "The default title-case Radius lockup for navigation, third-party banners, and marketing surfaces.",
  },
} as const;

export const radiusBrandLogoColorways = [
  {
    name: "Primary dark on light",
    mark: "charcoal",
    markHex: "#22201A",
    backgrounds: ["cream", "white"],
    use: "Default logo treatment on light brand-owned surfaces.",
    sourceNodeIds: ["1849:77", "1860:225"],
  },
  {
    name: "Inverse white on dark",
    mark: "white",
    markHex: "#FFFFFF",
    backgrounds: ["charcoal", "dirt", "deepNight", "dark imagery"],
    use: "Dark editorial sections, dark image fields, and high-contrast footer or hero moments.",
    sourceNodeIds: ["1849:36", "1849:53", "1849:77", "1855:114", "1860:225", "1860:250", "1860:275", "1860:300"],
  },
  {
    name: "White on Sky",
    mark: "white",
    markHex: "#FFFFFF",
    background: "sky",
    backgroundHex: "#456D9A",
    use: "Accent brand panels where Sky is the background and the mark remains high contrast.",
    sourceNodeIds: ["2:2040", "2:2054", "2:2074"],
  },
  {
    name: "White on Sand",
    mark: "white",
    markHex: "#FFFFFF",
    background: "sand",
    backgroundHex: "#C0AA88",
    use: "Warm editorial or material-inspired logo moments after contrast is checked.",
    sourceNodeIds: ["2:2094", "2:2108", "2:2128"],
  },
  {
    name: "White on Olive",
    mark: "white",
    markHex: "#FFFFFF",
    background: "olive",
    backgroundHex: "#8B855D",
    use: "Earth-toned alternate logo fields from the brandbook color pages.",
    sourceNodeIds: ["2:2148", "2:2162", "2:2182"],
  },
] as const;

export const radiusBrandLogoLayouts = [
  {
    name: "Primary outline logomark",
    asset: "logomark",
    sourceNodeId: "1849:77",
    use: "Default compact mark when Radius Browser is already understood from context.",
  },
  {
    name: "Solid logomark",
    asset: "logomarkSolid",
    sourceNodeId: "1849:36",
    use: "Small, high-density, or favicon placements where the outline stroke would lose clarity.",
  },
  {
    name: "Registered logomark",
    asset: "logomarkRegistered",
    sourceNodeId: "1849:53",
    use: "Formal or legal brand placements with enough room for the registered mark.",
  },
  {
    name: "Title-case wordmark",
    asset: "wordmark",
    sourceNodeId: "1860:225",
    use: "Default navigation, marketing, partner, and press lockup.",
  },
  {
    name: "Uppercase wordmark",
    asset: "wordmarkUppercase",
    sourceNodeId: "1855:114",
    use: "Editorial placements that call for the all-caps Radius treatment.",
  },
  {
    name: "Radius Browser wordmark",
    asset: "wordmarkLowercaseBrowser",
    sourceNodeId: "1860:250",
    use: "Low-context placements that need the full product name.",
  },
  {
    name: "Uppercase Radius Browser wordmark",
    asset: "wordmarkUppercaseBrowser",
    sourceNodeId: "1860:275",
    use: "All-caps, low-context placements that need the full product name.",
  },
  {
    name: "Large outline logomark",
    asset: "logomarkOutlineLarge",
    sourceNodeId: "1860:300",
    use: "Large editorial, footer, and background compositions.",
  },
] as const;

export const radiusBrandLogoGuidance = {
  preferredColor: "Use the primary dark mark on light surfaces. Use white on dark or earth-toned surfaces.",
  colorways: radiusBrandLogoColorways,
  layouts: radiusBrandLogoLayouts,
  usageMatrix: [
    {
      asset: "logomark",
      use: "Default brand mark when the Radius Browser name is already known.",
      goodFor: ["product marks", "brand-owned UI details", "marketing graphics", "logo masks"],
      avoid: "Do not use as the only identifier in low-context third-party placements.",
    },
    {
      asset: "logomarkSolid",
      use: "Use the solid mark when the primary outline becomes too fine at small sizes.",
      goodFor: ["favicons", "tiny navigation marks", "high-density displays"],
      avoid: "Do not substitute it for the outline mark in large primary brand placements.",
    },
    {
      asset: "secondaryLogo",
      use: "Circular alternate expression when a seal, social avatar, or constrained square composition is needed.",
      goodFor: ["social profile marks", "badges", "stickers", "round or square placements"],
      avoid: "Do not use below 150px or where the circular text becomes decorative noise.",
    },
    {
      asset: "secondaryDotLogo",
      use: "Dotted alternate secondary logo for larger square brand moments with enough room for the four RADIUS labels.",
      goodFor: ["campaign cards", "large social marks", "stickers", "brand-owned square compositions"],
      avoid: "Do not use below 180px or in dense product UI.",
    },
    {
      asset: "wordmark",
      use: "Use when the logomark alone is not enough to identify the brand.",
      goodFor: ["third-party banners", "press kits", "partner pages", "marketing headers"],
      avoid: "Do not make it the default in product chrome.",
    },
    {
      asset: "inverseVersions",
      use: "Use on Charcoal, Dirt, earth-toned fields, image fields, or dark editorial sections after contrast checks.",
      goodFor: ["hero imagery", "dark footers", "earth-tone panels"],
      avoid: "Do not place on busy or low-contrast image areas.",
    },
  ],
  misuse: [
    "Do not stretch, squeeze, rotate, redraw, or recompose any logo.",
    "Do not crop the heat-mirage rings or let page edges cut through the mark.",
    "Do not alter the approved outline stroke, or add shadows, gradients, glows, bevels, or glass effects to logo artwork.",
    "Do not recolor logos outside the brand palette unless the surface is explicitly user-theme-owned.",
    "Do not place dark marks on dark imagery or white marks on pale imagery without a contrast-protecting field.",
    "Do not use the secondary circular logo so small that its ring text is unreadable.",
    "Do not use the dotted secondary logo so small that the dots and rotated RADIUS labels become noise.",
    "Do not use the logomark as a generic bullet, loading spinner, or repeated wallpaper pattern.",
  ],
} as const;

export const radiusBrand = {
  name: "Radius Browser",
  source: {
    url: RADIUS_BRAND_FIGMA_URL,
    extractedAt: RADIUS_BRAND_SOURCE_DATE,
    page: "Brand Book",
  },
  logoSource: {
    url: RADIUS_LOGO_FIGMA_URL,
    extractedAt: RADIUS_LOGO_SOURCE_DATE,
    page: "Logo assets",
  },
  colors: radiusBrandColors,
  colorGuidance: {
    primaryAccent: "sky",
    defaultTextOnLight: "deepNight",
    defaultTextOnDark: "white",
    accessibility: "Text over brand colors must meet WCAG AAA contrast where practical.",
    summary:
      "Sky is the primary accent and should draw attention without overwhelming the layout. The palette moves from deep earth tones through sand and cream for flexible warm surfaces.",
    combinations: radiusBrandColorCombinations,
  },
  typography: radiusBrandTypography,
  icons: {
    appIcon: {
      asset: radiusBrandIconAssets.appIconPng.packagePath,
      sourcePath: "radius/assets/app-icons/masters/cobalt.svg",
      // Historical source retained for consumers of the original asset catalog.
      composerSource: radiusBrandIconAssets.appIconComposerSource.packagePath,
      sourceSizePx: 1024,
      generatedAppResources: [
        "radius/resources/build/icons/radius-prod.icns",
        "radius/resources/build/icons/radius-prod.png",
        "radius/src/renderer/assets/brand/app-icon.png",
        "website/src/app/(marketing)/icon.png",
      ],
      use:
        "Use for operating-system surfaces, installers, app stores, release notes, Dock/taskbar contexts, and high-level product identity.",
      avoid:
        "Do not use as a normal in-product logo replacement, page ornament, button icon, loading state, or general marketing lockup. For Radius-owned internal page favicons, use the logomark instead.",
    },
  },
  logos: radiusBrandLogos,
  logoGuidance: radiusBrandLogoGuidance,
  imagery: {
    mood:
      "Open landscapes, sun-drenched fields, and skies that make the product feel like home. The mood is warm and familiar, with tones ranging from dawn to dusk; Radius should feel like an open, warm place to be.",
    subjects: [
      "open landscapes",
      "sun-drenched fields",
      "dawn-to-dusk skies",
      "horizon lines",
      "trees and woods",
      "coastlines and water",
      "bridges and paths when they preserve openness",
      "quiet natural spaces",
    ],
    timeRange: [
      "dawn",
      "morning haze",
      "late afternoon glow",
      "golden hour",
      "dusk",
    ],
    selectionCriteria: [
      "The scene feels open and warm, not cramped or closed.",
      "The subject is readable and grounded in a real place.",
      "The light creates familiarity and calm.",
      "The image feels like somewhere a person could be, not just background texture.",
    ],
    avoid: [
      "cold corporate cityscapes",
      "cramped interiors",
      "abstract stock atmosphere",
      "generic SaaS gradients",
      "harsh midday contrast",
      "neon tech lighting",
      "overly polished tourism imagery",
      "anonymous images without emotional specificity",
    ],
    emotionalRegister: [
      "hot summer day",
      "heat mirage",
      "remembered childhood summer",
      "open",
      "warm",
      "familiar",
      "home-like",
      "nostalgic",
      "tender",
    ],
    aestheticDna: [
      "35mm film",
      "Kodak Portra 400",
      "fine grain",
      "warm muted tones",
      "soft natural light",
      "gentle haze",
      "slightly lifted shadows",
      "subtle halation",
      "editorial composition",
      "painterly atmosphere",
    ],
    promptTemplate:
      "A [shot type] of [subject/scene] at [time of day], [specific details - what's in the frame], [light behaviour]. Shot on 35mm film, Kodak Portra 400, fine grain, warm muted tones, soft natural light, gentle haze, slightly lifted shadows, subtle halation. Editorial composition, painterly atmosphere, nostalgic and tender mood, evoking the warmth of a remembered childhood summer.",
    referenceAssets: [
      radiusBrandImageryReferenceAssets.intro.packagePath,
      radiusBrandImageryReferenceAssets.generation.packagePath,
    ],
    generationNotes: [
      "Use an existing approved image as a visual reference whenever generating new images.",
      "Generate at the final aspect ratio and resolution for the target use case.",
      "Prefer real readable subjects over abstract atmosphere.",
      "Avoid cold-start image generation when an approved reference can anchor the same aesthetic DNA.",
    ],
  },
  materials: {
    cardboardTexture: {
      use: "Warm tactile texture for editorial brand moments, packaging-like surfaces, and brand-in-action compositions.",
      avoid: "Keep it subtle. Do not use it behind dense product UI or low-contrast text.",
    },
    frostedGlass: {
      use: "Use the logomark as a frosted-glass shape only when image content behind it makes the effect legible.",
      avoid: "Do not use on plain flat backgrounds; the material needs imagery behind it to translate.",
    },
    logomarkContainer: {
      use:
        "The organic logomark shape can contain imagery so visuals sit within the brand form instead of a standard rectangle.",
      details: [
        "Use for brand-owned editorial layouts, campaign cards, onboarding, website sections, and social compositions.",
        "Make the mark large enough for the image inside to read clearly.",
        "Use as a supporting element within the layout, not the focal point.",
        "Use sparingly so the treatment keeps its impact.",
      ],
      avoid:
        "Do not use as a default image mask, small thumbnail crop, dense UI frame, or repeated layout primitive.",
    },
    logomarkGraphic: {
      use:
        "The logomark can scale up as a pure graphic device to add texture, depth, weight, and structure.",
      details: [
        "Use solid filled versions to create weight and presence, anchor a composition, or frame content.",
        "Use outline versions when the layout needs a more restrained structural layer.",
        "Use on light or dark backgrounds only when the color comes from the brand palette and contrast remains intentional.",
      ],
      avoid:
        "Do not repeat it into wallpaper, use it as filler, or let it compete with primary product content.",
    },
  },
  ornaments: {
    purpose:
      "Brand ornaments are tactile ephemera for brand-owned storytelling. They add warmth, memory, and physicality without becoming product chrome.",
    referenceAssets: [
      radiusBrandOrnamentAssets.waxStamp.packagePath,
      radiusBrandOrnamentAssets.postcardFront.packagePath,
      radiusBrandOrnamentAssets.postcardBack.packagePath,
      radiusBrandOrnamentAssets.vintageLetter.packagePath,
    ],
    usage: [
      "Use the wax stamp for premium, celebratory, or packaging-like moments where a tactile seal makes sense.",
      "Use the postcard front/back for travel, correspondence, onboarding, announcement, and campaign compositions.",
      "Use the vintage letter when the surface should feel archival, personal, quiet, and physical.",
      "Keep ornaments large enough to read as objects, not tiny decoration.",
      "Pair them with restrained type, warm paper surfaces, and the approved imagery mood.",
    ],
    avoid: [
      "Do not use ornaments as replacement logos, app icons, buttons, or status indicators.",
      "Do not place them behind dense browser chrome, forms, code, tables, or small body text.",
      "Do not scatter multiple ornaments as filler; one strong object is usually enough.",
      "Do not push ornament treatments onto user-customizable Radius surfaces.",
    ],
  },
  brandInAction: {
    referenceAssets: [
      radiusBrandInActionReferenceAssets.poster.packagePath,
      radiusBrandInActionReferenceAssets.social.packagePath,
    ],
    patterns: [
      "Poster-like hero compositions with a large image field, restrained type, and the logo as a quiet anchor.",
      "Social/profile lockups that pair the mark with short confident lines and plenty of negative space.",
      "Website moments that lead with imagery and a literal product promise rather than a decorative SaaS layout.",
      "Brand-owned cards or panels that use Cream, Sand, Forest, and Deep Night with Sky as a small point of attention.",
    ],
  },
  messaging: {
    coreLines: [
      "One window. Every task.",
      "One window. All workflows.",
      "One Window. Infinite Workflows.",
      "Radius Browser is everything you need, in one place.",
      "A browser to eliminate context shift.",
      "Built for everyone. Made for you.",
    ],
    voice:
      "Plain, warm, and confident. Short lines should feel like product truth rather than campaign noise. The emotional register is nostalgic and tender without becoming sentimental.",
  },
  assets: radiusBrandAssetLibrary,
  agentRules: [
    "Use @inspector/brand as the source of truth before inventing colors, typography, logo spacing, or imagery direction.",
    "Keep Sky as an accent. Do not make the interface a blue product.",
    "Respect user-customized browser themes. Do not overwrite Radius chrome surfaces, panes, text roles, or borders with brand palette values.",
    "Use Cream and Deep Night as the default warm light-mode foundation for brand-owned pages and editorial surfaces.",
    "Use the outline logomark by default, the solid mark at tiny sizes, and the wordmark variants for low-context placements.",
    "Use brand ornaments only in brand-owned editorial, onboarding, campaign, and storytelling surfaces; never as default product chrome.",
    "Preserve the brandbook's original type tracking in documentation, but keep product CSS letter spacing at 0 unless a brand-owned layout has been verified.",
    "Use DM Sans for product UI. Reserve Atelia for hero/display moments when the licensed font is available.",
    "Use DM Mono only for labels, metadata, and technical precision.",
    "For new imagery, follow the prompt template and use an approved image reference when possible.",
  ],
} as const;

export type RadiusBrand = typeof radiusBrand;
