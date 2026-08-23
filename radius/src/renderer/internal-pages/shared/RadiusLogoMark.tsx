import radiusLogoMarkUrl from '@inspector/brand/assets/logos/logomark-outline.svg'

export function RadiusLogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        backgroundColor: 'currentColor',
        WebkitMaskImage: `url("${radiusLogoMarkUrl}")`,
        maskImage: `url("${radiusLogoMarkUrl}")`,
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
      }}
    />
  )
}
