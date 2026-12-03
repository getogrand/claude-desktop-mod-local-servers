export type LocalServer = {
  origin: string
  port: number
  lastUrl: string
  // true once the URL came from the browser itself, not from scraped text
  isVisited: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'local-servers': {
      servers: Shaped<LocalServer[]>
      alivePorts: number[]
      // origin -> the page it was taken of and its picture as a data URL
      thumbs: Shaped<Record<string, { url: string; src: string }>>
    }
  }
}
