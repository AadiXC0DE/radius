import React from 'react'
import { BrowserChromeTitleText } from '@renderer/features/tabs/components/browser-chrome-title-text'
import { getBrowserTabChromeTitleAnimationIdentity } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  formatAddressBarFriendlyPathTail,
  getAddressBarUrlDisplayParts,
  parseGoogleSearchUrl,
  type UrlSegments,
} from '@renderer/features/navigation/lib/url'

interface StaticUrlDisplayProps {
  displayTitle?: string | null
  displaySubtitle?: string | null
  displayPathLabel?: string | null
  displayPathLabelTrailingSlash?: boolean
  url: string
  segments: UrlSegments
  isHovered: boolean
  variant?: 'browser' | 'page-popup'
}

function staticUrlDisplayClassName(variant: StaticUrlDisplayProps['variant']): string {
  const padding = variant === 'page-popup' ? 'pl-3.5 pr-3' : 'pl-3.5 pr-28'
  return `pointer-events-none absolute inset-0 flex min-w-0 items-center overflow-hidden ${padding} text-[14px] leading-none tracking-normal`
}

function formatPagePopupUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const tail = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
      return `${parsed.host}${tail}`
    }
    return url
  } catch {
    return url
  }
}

export function StaticUrlDisplay({
  displayTitle,
  displaySubtitle,
  displayPathLabel,
  displayPathLabelTrailingSlash = false,
  url,
  segments,
  isHovered,
  variant = 'browser',
}: StaticUrlDisplayProps) {
  const className = staticUrlDisplayClassName(variant)

  if (variant === 'page-popup') {
    return (
      <div
        className={className}
        style={{ color: 'var(--theme-fg-primary)' }}
      >
        <span className="min-w-0 truncate">{formatPagePopupUrl(url)}</span>
      </div>
    )
  }

  if (displayTitle?.trim()) {
    const subtitle = displaySubtitle?.trim()
    return (
      <div
        className={className}
        style={{ color: 'var(--theme-fg-primary)' }}
      >
        <BrowserChromeTitleText
          animateFromNewChat
          animationIdentity={getBrowserTabChromeTitleAnimationIdentity({
            displayTitleSource: 'chat',
            url,
          })}
          title={displayTitle.trim()}
          className="min-w-0 truncate font-medium"
        />
        {subtitle ? (
          <>
            <span className="mx-1.5 shrink-0 text-[var(--theme-fg-disabled)]">/</span>
            <span className="min-w-0 truncate text-[var(--theme-fg-muted)]">{subtitle}</span>
          </>
        ) : null}
      </div>
    )
  }

  if (!url || url === 'about:blank') {
    return null
  }

  const googleQuery = parseGoogleSearchUrl(url)
  if (googleQuery) {
    return (
      <div
        className={className}
        style={{ color: 'var(--theme-fg-primary)' }}
      >
        <span className="shrink-0 font-medium">Google</span>
        <span className="mx-1.5 shrink-0 text-[var(--theme-fg-disabled)]">/</span>
        <span className="min-w-0 truncate text-[var(--theme-fg-muted)]">{googleQuery}</span>
      </div>
    )
  }

  const hasSegments = segments.host || segments.scheme

  if (!hasSegments) {
    return (
      <div
        className={className}
        style={{ color: 'var(--theme-fg-muted)' }}
      >
        <span className="min-w-0 truncate">{url}</span>
      </div>
    )
  }

  const displayParts = getAddressBarUrlDisplayParts(segments, { isHovered })
  const mutedColor = isHovered
    ? 'var(--theme-fg-muted)'
    : 'color-mix(in srgb, var(--theme-fg-muted) 74%, var(--theme-fg-disabled))'
  const friendlyPathTail = isHovered
    ? ''
    : formatAddressBarFriendlyPathTail(displayPathLabel, {
        trailingSlash: displayPathLabelTrailingSlash,
      })

  return (
    <div
      className={className}
      style={{ color: 'var(--theme-fg-primary)' }}
    >
      <span className="min-w-0 truncate">
        {displayParts.showScheme && displayParts.scheme && (
          <span style={{ color: 'var(--theme-fg-disabled)' }}>{displayParts.scheme}</span>
        )}
        {displayParts.host && <span className="font-medium">{displayParts.host}</span>}
        {!friendlyPathTail && displayParts.port && (
          <span style={{ color: mutedColor }}>{displayParts.port}</span>
        )}
        {friendlyPathTail ? (
          <span style={{ color: mutedColor }}>{friendlyPathTail}</span>
        ) : displayParts.tail ? (
          <span style={{ color: mutedColor }}>{displayParts.tail}</span>
        ) : null}
      </span>
    </div>
  )
}

interface EditingUrlOverlayProps {
  value: string
  valueSegments: UrlSegments
  isSearchQuery: boolean
}

export function EditingUrlOverlay({ value, valueSegments, isSearchQuery }: EditingUrlOverlayProps) {
  if (!value) {
    return null
  }

  if (isSearchQuery) {
    return (
      <div
        className="pointer-events-none absolute inset-0 flex items-center text-[15px] font-medium truncate"
        style={{
          color: 'var(--theme-fg-primary)',
          paddingLeft: '2.125rem',
          paddingRight: '1rem',
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            position: 'absolute',
            left: 12,
            color: 'var(--theme-fg-muted)',
            flexShrink: 0,
          }}
        >
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <span className="truncate">{value}</span>
      </div>
    )
  }

  const hasSegments = valueSegments.host || valueSegments.scheme

  return (
    <div
      className="pointer-events-none absolute inset-0 flex items-center text-[15px] font-medium truncate"
      style={{
        color: 'var(--theme-fg-primary)',
        paddingLeft: '2.125rem',
        paddingRight: '1rem',
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          position: 'absolute',
          left: 12,
          color: 'var(--theme-fg-muted)',
          flexShrink: 0,
        }}
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
      {hasSegments ? (
        <span className="truncate">
          {valueSegments.scheme && (
            <span style={{ color: 'var(--theme-fg-muted)' }}>{valueSegments.scheme}</span>
          )}
          {valueSegments.host && <span>{valueSegments.host}</span>}
          {valueSegments.port && (
            <span style={{ color: 'var(--theme-fg-muted)' }}>{valueSegments.port}</span>
          )}
          {valueSegments.path && (
            <span style={{ color: 'var(--theme-fg-muted)' }}>{valueSegments.path}</span>
          )}
          {valueSegments.query && (
            <span style={{ color: 'var(--theme-fg-muted)' }}>{valueSegments.query}</span>
          )}
        </span>
      ) : (
        <span className="truncate">{value}</span>
      )}
    </div>
  )
}
