import { expect, test } from 'claude-code/testing'

import { imageDataUrl, listeningPorts, localUrls, parseTabs, remember } from './register'

test('localUrls picks local URLs only and maps 0.0.0.0 to localhost', async () => {
  const urls = localUrls('Local: http://localhost:5173/app?x=1 and http://0.0.0.0:3000, not https://example.com')
  expect(urls.map(u => u.href)).toEqual(['http://localhost:5173/app?x=1', 'http://localhost:3000/'])
})

test('remember never lets a scraped URL replace a page the browser showed', async () => {
  const visited = remember([], new URL('http://localhost:3000/posts/7'), true)
  const scraped = remember(visited, new URL('http://localhost:3000/'), false)
  expect(scraped[0]?.lastUrl).toBe('http://localhost:3000/posts/7')
  const moved = remember(scraped, new URL('http://localhost:3000/settings'), true)
  expect(moved).toHaveLength(1)
  expect(moved[0]?.lastUrl).toBe('http://localhost:3000/settings')
  expect(remember(moved, new URL('http://localhost:3000/settings'), true)).toBe(moved)
})

test('listeningPorts reads the ports from lsof -Fn output', async () => {
  expect(listeningPorts('p123\nf4\nn*:3000\nn127.0.0.1:5173\nn[::1]:3000\n')).toEqual([3000, 5173])
})

test('imageDataUrl reads both API-shaped and MCP-shaped image blocks', async () => {
  expect(imageDataUrl([{ type: 'text' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAA' } }])).toBe(
    'data:image/jpeg;base64,AAA',
  )
  expect(imageDataUrl([{ type: 'image', data: 'BBB', mimeType: 'image/png' }])).toBe('data:image/png;base64,BBB')
  expect(imageDataUrl([{ type: 'text' }])).toBeUndefined()
})

test('parseTabs reads the tabs even when the prose after the JSON holds braces', async () => {
  const closed =
    '{\n  "browserOpen": false,\n  "tabs": []\n}\nThe Browser pane isn\'t open yet. Call navigate with {"url": "https://…"} to open it.'
  expect(parseTabs(closed)).toEqual([])
  const open = '{\n  "browserOpen": true,\n  "tabs": [\n    {\n      "tabId": "seed",\n      "origin": "http://127.0.0.1:8799"\n    }\n  ]\n}\nThe Browser pane is currently hidden.'
  expect(parseTabs(open)).toEqual([{ tabId: 'seed', origin: 'http://127.0.0.1:8799' }])
})
