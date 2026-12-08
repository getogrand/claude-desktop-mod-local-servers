import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { LocalServer } from '../types'

const PANE = 'local-servers'
const BROWSER = 'Claude_Browser'
const servers = atom({ plugin: 'local-servers', key: 'servers' } as const, [], {
  shape: 'servers-1',
})
const alivePorts = atom({ plugin: 'local-servers', key: 'alivePorts' } as const, [])
const thumbs = atom({ plugin: 'local-servers', key: 'thumbs' } as const, {}, { shape: 'thumbs-1' })
// shortcut: one Markdown drawing holds 100000 characters in all, so a few dozen thumbnails at most;
// past that, page the cards or drop pictures that do not fit
const THUMB_MAX = 30_000

const LOCAL_URL =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]+\.localhost)(?::\d+)?[^\s"'`<>)\]},\\]*/g

export const localUrls = (text: string): URL[] =>
  [...text.matchAll(LOCAL_URL)].flatMap(([raw]) => {
    try {
      const url = new URL(raw.replace('0.0.0.0', 'localhost'))
      return [url]
    } catch {
      return []
    }
  })

export const remember = (list: LocalServer[], url: URL, isVisited: boolean): LocalServer[] => {
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  const known = list.find(one => one.origin === url.origin)
  // a scraped URL (from a log or a command) never overrides a page the browser actually showed
  if (known && known.isVisited && !isVisited) return list
  // unchanged: hand back the same list so no write (and no redraw) follows
  if (known && known.lastUrl === url.href && known.isVisited === isVisited) return list
  const next: LocalServer = { origin: url.origin, port, lastUrl: url.href, isVisited }
  return known ? list.map(one => (one === known ? next : one)) : [...list, next]
}

export const listeningPorts = (lsof: string): number[] =>
  [
    ...new Set(
      lsof.split('\n').flatMap(line => {
        const port = line.match(/^n.*:(\d+)$/)?.[1]
        return port ? [Number(port)] : []
      }),
    ),
  ].sort((a, b) => a - b)

const serverListText = (live: LocalServer[]): string => {
  if (live.length === 0) return 'None of the local servers this session has seen are running.'
  const lines = live.map(server => {
    const url = new URL(server.lastUrl)
    const path = url.pathname + url.search + url.hash
    // a bare root scraped from a log says nothing about a page; one the browser showed does
    const isUnseen = path === '/' && !server.isVisited
    return `- \`${url.hostname}:${server.port}\` ${isUnseen ? '(no path seen yet)' : `\`${path}\``}`
  })
  return ['Local servers (host:port, last path):', ...lines].join('\n')
}

let isPolling = false
let lastError = ''
let timer: { cancel: () => void } | undefined

// one debug line per distinct failure, so a 3s poll does not flood the log
function logOnce($: EngineInterface, where: string, error: unknown) {
  const text = `${where}: ${error instanceof Error ? error.message : String(error)}`
  if (text === lastError) return
  lastError = text
  $.ui.log(`local-servers ${text}`, { to: 'debug' })
}

const textOf = (result: { content: readonly unknown[] }) =>
  result.content.map(block => (block as { text?: string }).text ?? '').join('\n')

// write only on a change: a write every 3s redraws the pane and resets a pressed Button
async function record($: EngineInterface, url: URL, isVisited: boolean) {
  const list = await read($, servers)
  if (remember(list, url, isVisited) !== list) await update($, servers, l => remember(l, url, isVisited))
}

async function browserTabs($: EngineInterface): Promise<{ tabId: string; origin: string }[]> {
  const context = await $.mcp.call(BROWSER, 'tabs_context')
  const raw = textOf(context)
  return context.isError ? [] : parseTabs(raw)
}

// the JSON is followed by prose that may hold braces of its own ({"url": ...}): stop at its closing line
export const parseTabs = (raw: string): { tabId: string; origin: string }[] =>
  (JSON.parse(raw.slice(raw.indexOf('{'), raw.indexOf('\n}') + 2)) as { tabs?: { tabId: string; origin: string }[] })
    .tabs ?? []

type ImageBlock = {
  type: string
  data?: unknown
  mimeType?: string
  source?: { type?: string; data?: unknown; media_type?: string }
}

// the browser answers in the API's shape ({ source: { data, media_type } }), MCP servers in { data, mimeType }
export const imageDataUrl = (blocks: readonly ImageBlock[]): string | undefined => {
  for (const block of blocks) {
    if (block.type !== 'image') continue
    if (typeof block.data === 'string') return `data:${block.mimeType ?? 'image/png'};base64,${block.data}`
    if (block.source?.type === 'base64' && typeof block.source.data === 'string')
      return `data:${block.source.media_type ?? 'image/png'};base64,${block.source.data}`
  }
  return undefined
}

const THUMB_W = 240
const THUMB_H = 150

// a fixed 240x150 frame with rounded corners: the page's picture, or its port while there is none
export const thumbnailSvg = (src: string | undefined, port: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB_W}" height="${THUMB_H}" viewBox="0 0 ${THUMB_W} ${THUMB_H}"><clipPath id="c"><rect width="${THUMB_W}" height="${THUMB_H}" rx="6"/></clipPath>${
    src
      ? `<image clip-path="url(#c)" href="${src}" width="${THUMB_W}" height="${THUMB_H}" preserveAspectRatio="xMidYMin slice"/>`
      : `<rect width="${THUMB_W}" height="${THUMB_H}" rx="6" fill="#808080" fill-opacity="0.12"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-family="system-ui, sans-serif" font-size="28" fill="#808080">:${port}</text>`
  }</svg>`

// one screenshot per page change, shrunk until it fits THUMB_MAX
// pages already shot, so a picture that never fits is not retaken every 3s
const shotUrls = new Set<string>()

async function capture($: EngineInterface, tabId: string, url: URL) {
  if (shotUrls.has(url.href)) return
  shotUrls.add(url.href)
  for (const scale of [0.3, 0.15, 0.08]) {
    const shot = await $.mcp.call(BROWSER, 'computer', { action: 'screenshot', tabId, scale })
    if (shot.isError) throw new Error(textOf(shot))
    const src = imageDataUrl(shot.content)
    if (!src) return
    if (src.length > THUMB_MAX) continue
    await update($, thumbs, all => ({ ...all, [url.origin]: { url: url.href, src } }))
    return
  }
}

async function pollBrowser($: EngineInterface) {
  if (isPolling) return
  isPolling = true
  try {
    const tabs = await browserTabs($)
    // only exec on local tabs: never touch the person's other sites
    for (const tab of tabs.filter(one => localUrls(one.origin).length > 0)) {
      const href = await $.mcp.call(BROWSER, 'javascript_tool', {
        action: 'javascript_exec',
        text: 'location.href',
        tabId: tab.tabId,
      })
      if (href.isError) continue
      const [url] = localUrls(textOf(href))
      if (!url) continue
      await record($, url, true)
      if ((await read($, thumbs))[url.origin]?.url !== url.href) await capture($, tab.tabId, url)
    }
  } catch (error) {
    logOnce($, 'pollBrowser', error)
  } finally {
    isPolling = false
  }
}

// the pane and /local-servers-list must list the same servers
async function liveServers($: EngineInterface): Promise<LocalServer[]> {
  const alive = new Set(await read($, alivePorts))
  return (await read($, servers)).filter(one => alive.has(one.port))
}

async function pollPorts($: EngineInterface) {
  const { stdout } = await $.process.run(['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fn'])
  const ports = listeningPorts(stdout)
  const before = await read($, alivePorts)
  if (ports.join() !== before.join()) await update($, alivePorts, () => ports)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'local-servers',
      description: 'Show the local web servers this session opened',
    })
    await $.command.register({
      name: 'local-servers-list',
      description: 'List the local web servers this session opened, with the last path seen',
    })
    void $.ui.open({ id: PANE, title: 'Local servers' })
    timer?.cancel()
    timer = $.clock.every(3000, () => {
      void pollPorts($).catch(error => logOnce($, 'pollPorts', error))
      void pollBrowser($)
    })

    return next(e)
  })

  on('command.run', { command: 'local-servers' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Local servers', focus: true })

    return { text: 'Opened the local servers pane.' }
  })

  on('command.run', { command: 'local-servers-list' }, async $ => {
    // the 3s timer may not have fired yet in a fresh session
    try {
      await pollPorts($)
    } catch (error) {
      // a chat reply stays on screen, so never answer from a stale port list
      return { text: `Could not check which ports are listening: ${error instanceof Error ? error.message : String(error)}` }
    }

    return { text: serverListText(await liveServers($)) }
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    const isBrowser = e.tool.startsWith(`mcp__${BROWSER}__`)
    if (!isBrowser && e.tool !== 'Bash') return ran
    try {
      // a navigate/preview_start target is the page the browser now shows
      const visited = isBrowser && /__(navigate|preview_start)$/.test(e.tool)
      const found = [
        ...localUrls(JSON.stringify(e)).map(url => [url, visited] as const),
        ...localUrls(ran.text ?? '').map(url => [url, false] as const),
      ]
      for (const [url, isVisited] of found) await record($, url, isVisited)
      if (isBrowser) void pollBrowser($)
    } catch (error) {
      logOnce($, 'tool.call', error) // bookkeeping must never change the tool's result
    }

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = elements
    const drawsPictures = 'Svg' in elements // the terminal draws no images
    const live = await liveServers($)
    const pictures = await read($, thumbs)

    const open = async (server: LocalServer) => {
      // the app never raises a pane over the tab the person is on (this list), so the list closes first;
      // reopening it at once would take the front again, so /local-servers brings it back
      try {
        // reuse the tab already on this server instead of piling up new ones
        const tab = (await browserTabs($)).find(one => one.origin === server.origin)
        if (tab) {
          // show the tab first so the press answers at once; the page then loads in view.
          // Only show_pane must wait: it is refused while the list is still the front tab
          await Promise.all([$.mcp.call(BROWSER, 'tabs_select', { tabId: tab.tabId }), $.ui.close({ id: PANE })])
          const [, moved] = await Promise.all([
            $.mcp.call('ccd_view', 'show_pane', { pane: 'preview' }),
            $.mcp.call(BROWSER, 'navigate', { url: server.lastUrl, tabId: tab.tabId }),
          ])
          if (moved.isError) throw new Error(textOf(moved))
        } else {
          // no tab on this server: navigate opens the pane (or a new tab) at the page
          const [tried] = await Promise.all([
            $.mcp.call(BROWSER, 'navigate', { url: server.lastUrl }),
            $.ui.close({ id: PANE }),
          ])
          if (tried.isError) {
            const started = await $.mcp.call(BROWSER, 'preview_start', { url: server.lastUrl })
            if (started.isError) throw new Error(textOf(started))
          }
          await $.mcp.call('ccd_view', 'show_pane', { pane: 'preview' })
        }
      } catch (error) {
        logOnce($, 'open', error)
        void $.ui.open({ id: PANE, title: 'Local servers' })
        $.ui.toast(`Could not open it in the browser: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    return (
      <Box flexDirection="column" gap="md" padding="sm">
        <Box flexDirection="row" alignItems="center" gap="sm">
          <Text weight="semibold">Local servers</Text>
          <Text dimColor tabular>
            {live.length}
          </Text>
        </Box>
        {live.length === 0 && <Text dimColor>No live servers yet</Text>}
        <Box flexDirection="row" flexWrap="wrap" gap="md">
          {live.map(server => {
            const picture = pictures[server.origin]
            const last = new URL(server.lastUrl)
            return (
              <Box
                key={server.origin}
                flexDirection="column"
                gap="sm"
                padding="sm"
                borderStyle="round"
                borderDimColor
                hover={{ borderColor: 'suggestion' }}
              >
                {drawsPictures && (
                  // a Button holds only text, so the picture is a Markdown image link whose press the mod answers
                  <Markdown
                    key={`thumb-${server.origin}`}
                    text={`[![${last.host}](data:image/svg+xml;base64,${btoa(thumbnailSvg(picture?.src, server.port))})](${server.lastUrl})`}
                    pressableLinks={[server.lastUrl]}
                    onLinkPress={() => open(server)}
                  />
                )}
                <Box flexDirection="column">
                  <Button key={server.origin} plain onPress={() => open(server)}>
                    <Text weight="medium">{last.host}</Text>
                  </Button>
                  <Text dimColor size="footnote" wrap="truncate-middle" maxLines={1}>
                    {last.pathname + last.search}
                  </Text>
                </Box>
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })
}
