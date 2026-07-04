declare module '*?inline' {
  const dataUri: string
  export default dataUri
}

declare module '*.png?inline' {
  const dataUri: string
  export default dataUri
}

declare module '@inspector/brand/assets/logos/logomark.png?inline' {
  const dataUri: string
  export default dataUri
}

declare module '@playwright/test' {
  export const chromium: any
}
