import { BRAND_ICON_GLYPHS } from './glyphs'
import { memo, type SVGProps } from 'react'

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: string | number
}

export const Cursor = memo<IconProps>(({ size = '1em', className, style, ...rest }) => (
  <svg
    fill="currentColor"
    fillRule="evenodd"
    height={size}
    width={size}
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={{ flex: 'none', lineHeight: 1, ...style }}
    {...rest}
  >
    <title>Cursor</title>
    <path d={BRAND_ICON_GLYPHS.cursor.paths[0]} />
  </svg>
))
Cursor.displayName = 'Cursor'

export const Claude = memo<IconProps>(({ size = '1em', className, style, ...rest }) => (
  <svg
    fill="currentColor"
    fillRule="evenodd"
    height={size}
    width={size}
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={{ flex: 'none', lineHeight: 1, ...style }}
    {...rest}
  >
    <title>Claude</title>
    <path d={BRAND_ICON_GLYPHS.claude.paths[0]} />
  </svg>
))
Claude.displayName = 'Claude'

export const OpenAI = memo<IconProps>(({ size = '1em', className, style, ...rest }) => (
  <svg
    fill="currentColor"
    fillRule="evenodd"
    height={size}
    width={size}
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={{ flex: 'none', lineHeight: 1, ...style }}
    {...rest}
  >
    <title>OpenAI</title>
    <path d={BRAND_ICON_GLYPHS.openai.paths[0]} />
  </svg>
))
OpenAI.displayName = 'OpenAI'

export const Radius = memo<IconProps>(({ size = '1em', className, style, ...rest }) => (
  <>
    <svg
      height={size}
      width={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`dark:hidden ${className ?? ''}`}
      style={{ flex: 'none', lineHeight: 1, ...style }}
      {...rest}
    >
      <title>Radius</title>
      <circle cx="9.76" cy="11.26" r="9.4" fill="black" />
      <path
        d="M9.56836 13.5935C8.93629 12.0392 10.4882 10.4910 12.041 11.1267L20.5361 14.6062C22.0298 15.218 22.1231 17.2977 20.6904 18.0408L18.2998 19.2801C18.0127 19.4289 17.7795 19.6641 17.6318 19.9519L16.4609 22.2332C15.7214 23.6746 13.6308 23.5825 13.0205 22.0818L9.56836 13.5935Z"
        fill="white"
        stroke="black"
        strokeWidth="0.75"
      />
    </svg>
    <svg
      height={size}
      width={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`hidden dark:block ${className ?? ''}`}
      style={{ flex: 'none', lineHeight: 1, ...style }}
      {...rest}
    >
      <title>Radius</title>
      <circle cx="9.76" cy="11.26" r="9.4" fill="white" />
      <path
        d="M9.56836 13.5935C8.93629 12.0392 10.4882 10.4910 12.041 11.1267L20.5361 14.6062C22.0298 15.218 22.1231 17.2977 20.6904 18.0408L18.2998 19.2801C18.0127 19.4289 17.7795 19.6641 17.6318 19.9519L16.4609 22.2332C15.7214 23.6746 13.6308 23.5825 13.0205 22.0818L9.56836 13.5935Z"
        fill="black"
        stroke="white"
        strokeWidth="0.75"
      />
    </svg>
  </>
))
Radius.displayName = 'Radius'

export const ZLM = memo<IconProps>(({ size = '1em', className, style, ...rest }) => (
  <svg
    fill="currentColor"
    fillRule="evenodd"
    height={size}
    width={size}
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={{ flex: 'none', lineHeight: 1, ...style }}
    {...rest}
  >
    <title>Z.AI</title>
    <path d={BRAND_ICON_GLYPHS.zai.paths[0]} />
    <path d={BRAND_ICON_GLYPHS.zai.paths[1]} />
    <path d={BRAND_ICON_GLYPHS.zai.paths[2]} />
  </svg>
))
ZLM.displayName = 'ZLM'
