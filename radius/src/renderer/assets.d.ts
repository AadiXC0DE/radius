declare module '*?worker&url' {
  const workerUrl: string
  export default workerUrl
}

declare module '*.ts?worker&url' {
  const workerUrl: string
  export default workerUrl
}

declare module '*?inline' {
  const dataUri: string
  export default dataUri
}

declare module '*.png?inline' {
  const dataUri: string
  export default dataUri
}

declare module '*.css' {}
